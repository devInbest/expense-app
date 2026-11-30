import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { JOBS } from '../src/jobs';
import { inTz } from '../src/lib/dates';
import { nextDueDate, sendCardDueReminders } from '../src/modules/cards/cardReminder.service';
import { sendMonthlySummaries, summaryText } from '../src/modules/insights/monthlySummary.service';
import { Notification } from '../src/modules/notifications/notification.model';
import { RoomInvite } from '../src/modules/rooms/room.models';
import { DailyStat } from '../src/modules/stats/dailyStat.model';
import { Transaction } from '../src/modules/transactions/transaction.model';
import { nextPhone, signUp, startTestServer, stopTestServer } from './helpers';

let app: Express;
const api = (path: string) => `/api/v1${path}`;

beforeAll(async () => {
  app = await startTestServer();
});

afterAll(stopTestServer);

describe('cron jobs', () => {
  it('creates recurring transactions once per occurrence, with catch-up', async () => {
    const user = await signUp(app, 'Subscriber');
    const cats = await request(app).get(api('/categories')).set(user.auth);
    const startDate = new Date(Date.now() - 2 * 86_400_000).toISOString();
    await request(app)
      .post(api('/recurring'))
      .set(user.auth)
      .send({ template: { amount: 19900, categoryId: cats.body.data[0]._id, note: 'Gym' }, frequency: 'daily', startDate })
      .expect(201);

    await JOBS.recurring!();
    const first = await Transaction.countDocuments({ userId: user.id, note: 'Gym' });
    expect(first).toBeGreaterThanOrEqual(2);

    await JOBS.recurring!();
    expect(await Transaction.countDocuments({ userId: user.id, note: 'Gym' })).toBe(first);
    expect(await Notification.countDocuments({ userId: user.id, type: 'recurring_created' })).toBeGreaterThan(0);

    // Generated rows reach devices through the normal sync pull.
    const pull = await request(app).get(api('/transactions/sync')).set(user.auth).expect(200);
    expect(pull.body.data.changes.filter((t: { note: string }) => t.note === 'Gym')).toHaveLength(first);
  });

  it('sends each budget threshold alert once per period, even when checks race', async () => {
    const user = await signUp(app, 'Overspender');
    const cats = await request(app).get(api('/categories')).set(user.auth);
    const categoryId = cats.body.data[0]._id;
    await request(app).post(api('/budgets')).set(user.auth).send({ amount: 10000, period: 'monthly' }).expect(201);
    const spend = (amount: number) =>
      request(app).post(api('/transactions')).set(user.auth).send({ amount, categoryId, occurredAt: new Date().toISOString() }).expect(201);

    await spend(8500);
    await Promise.all([JOBS.budgets!(), JOBS.budgets!(), JOBS.budgets!()]);
    let alerts = await Notification.find({ userId: user.id, type: 'budget_threshold' }).lean();
    expect(alerts.map((a) => a.title)).toEqual(['Budget alert']);

    await spend(2000);
    await Promise.all([JOBS.budgets!(), JOBS.budgets!()]);
    alerts = await Notification.find({ userId: user.id, type: 'budget_threshold' }).sort({ createdAt: 1 }).lean();
    expect(alerts.map((a) => a.title)).toEqual(['Budget alert', 'Budget exceeded']);
  });

  it('expires stale invites', async () => {
    const owner = await signUp(app, 'Host');
    const room = await request(app).post(api('/rooms')).set(owner.auth).send({ name: 'Old', type: 'split' }).expect(201);
    const inv = await request(app)
      .post(api(`/rooms/${room.body.data._id}/invites`))
      .set(owner.auth)
      .send({ channel: 'phone', phone: nextPhone() })
      .expect(201);
    await RoomInvite.updateOne({ _id: inv.body.data._id }, { expiresAt: new Date(Date.now() - 1000) });

    await JOBS.invites!();
    const after = await RoomInvite.findById(inv.body.data._id).lean();
    expect(after?.status).toBe('expired');
  });

  it('aggregates daily stats for the admin dashboard', async () => {
    await JOBS.stats!();
    const today = new Date().toISOString().slice(0, 10);
    const stat = await DailyStat.findOne({ date: today }).lean();
    expect(stat?.newUsers).toBeGreaterThan(0);
  });
});

describe('credit card bill reminders', () => {
  // 10 Dec 2026, 10:30 in India (the default timezone for new users).
  const morning = new Date('2026-12-10T05:00:00.000Z');
  const card = (id: string, dueDay: number) => ({ id, kind: 'card', name: 'HDFC Regalia', last4: id.slice(-4), dueDay, statementDay: 20 });

  it('reminds once, a few days before the due date, from 9am local time', async () => {
    const user = await signUp(app, 'Card Holder');
    await request(app)
      .patch(api('/me'))
      .set(user.auth)
      .send({ accounts: [card('card-due-0012', 12), card('card-due-0020', 20)] })
      .expect(200);

    // 7:30 in India: too early, nothing yet.
    await sendCardDueReminders(new Date('2026-12-10T02:00:00.000Z'));
    expect(await Notification.countDocuments({ userId: user.id, type: 'card_due' })).toBe(0);

    await Promise.all([sendCardDueReminders(morning), sendCardDueReminders(morning)]);
    await sendCardDueReminders(new Date('2026-12-11T05:00:00.000Z'));
    const sent = await Notification.find({ userId: user.id, type: 'card_due' }).lean();
    // Only the card due on the 12th (2 days away), and only once; the 20th is still too far off.
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toBe('Your HDFC Regalia ••0012 bill is due in 2 days (12 Dec). Pay on time to avoid late fees.');
    expect(sent[0]!.data).toMatchObject({ accountId: 'card-due-0012' });
  });

  it('respects the bill reminders setting', async () => {
    const user = await signUp(app, 'Quiet Holder');
    await request(app)
      .patch(api('/me'))
      .set(user.auth)
      .send({ accounts: [card('card-quiet-0011', 11)], notificationPrefs: { billReminders: false } })
      .expect(200);
    await sendCardDueReminders(morning);
    expect(await Notification.countDocuments({ userId: user.id, type: 'card_due' })).toBe(0);
  });

  it('works out the next due date, using the last day of short months', () => {
    const day = (iso: string) => inTz(new Date(iso), 'Asia/Kolkata').startOf('day');
    expect(nextDueDate(day('2026-02-10T06:00:00Z'), 31).format('YYYY-MM-DD')).toBe('2026-02-28');
    expect(nextDueDate(day('2026-12-29T06:00:00Z'), 5).format('YYYY-MM-DD')).toBe('2027-01-05');
    expect(nextDueDate(day('2026-12-05T06:00:00Z'), 5).format('YYYY-MM-DD')).toBe('2026-12-05');
  });
});

describe('recurring templates', () => {
  it('carry "Paid To" and the account into generated entries, and partial edits keep the rest', async () => {
    const user = await signUp(app, 'Streamer');
    const cats = await request(app).get(api('/categories')).set(user.auth);
    const income = cats.body.data.find((c: { type: string }) => c.type === 'income');
    const startDate = new Date(Date.now() - 86_400_000).toISOString();
    const rule = await request(app)
      .post(api('/recurring'))
      .set(user.auth)
      .send({
        template: { type: 'income', amount: 64900, categoryId: income._id, recipient: 'Acme Corp', accountId: 'bank-acme-01', paymentMethod: 'bank' },
        frequency: 'monthly',
        startDate,
      })
      .expect(201);

    await JOBS.recurring!();
    const made = await Transaction.findOne({ userId: user.id, recurringId: rule.body.data._id }).lean();
    expect(made).toMatchObject({ recipient: 'Acme Corp', accountId: 'bank-acme-01', type: 'income', paymentMethod: 'bank' });

    // Changing only the amount must not reset the type, payment method or "Paid To".
    const edited = await request(app).patch(api(`/recurring/${rule.body.data._id}`)).set(user.auth).send({ template: { amount: 69900 } }).expect(200);
    expect(edited.body.data.template).toMatchObject({ type: 'income', paymentMethod: 'bank', recipient: 'Acme Corp', accountId: 'bank-acme-01', amount: 69900 });
  });
});

describe('monthly summary', () => {
  // 1 Dec 2026, 10:30 in India.
  const firstOfMonth = new Date('2026-12-01T05:00:00.000Z');

  it('sends last month’s total, the change from the month before and the top category, once', async () => {
    const user = await signUp(app, 'Monthly Reader');
    const cats = await request(app).get(api('/categories')).set(user.auth);
    const expenses = cats.body.data.filter((c: { type: string }) => c.type === 'expense');
    const [food, other] = [expenses[0], expenses[1]];
    const spend = (amount: number, categoryId: string, occurredAt: string) =>
      request(app).post(api('/transactions')).set(user.auth).send({ amount, categoryId, occurredAt }).expect(201);
    await spend(800000, food._id, '2026-11-05T06:00:00.000Z');
    await spend(434000, other._id, '2026-11-20T06:00:00.000Z');
    await spend(1500000, other._id, '2026-10-10T06:00:00.000Z');
    const binned = await spend(999900, food._id, '2026-11-21T06:00:00.000Z');
    await request(app).post(api(`/transactions/${binned.body.data._id}/bin`)).set(user.auth).expect(200);

    // 7:30 in India: too early.
    await sendMonthlySummaries(new Date('2026-12-01T02:00:00.000Z'));
    expect(await Notification.countDocuments({ userId: user.id, type: 'monthly_summary' })).toBe(0);

    await Promise.all([sendMonthlySummaries(firstOfMonth), sendMonthlySummaries(firstOfMonth)]);
    await sendMonthlySummaries(new Date('2026-12-02T05:00:00.000Z'));
    const sent = await Notification.find({ userId: user.id, type: 'monthly_summary' }).lean();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.title).toBe('Your November summary');
    // 12,340 vs 15,000 in October: 18% less. The binned entry doesn't count.
    expect(sent[0]!.body).toBe(`You spent ₹12,340 in November, 18% less than October. Top category: ${food.name}.`);
    expect(sent[0]!.data).toMatchObject({ screen: 'insights', month: '2026-11' });
  });

  it('stays quiet for an empty month or when turned off', async () => {
    const empty = await signUp(app, 'Nothing Logged');
    const off = await signUp(app, 'Summary Off');
    const cats = await request(app).get(api('/categories')).set(off.auth);
    await request(app).post(api('/transactions')).set(off.auth).send({ amount: 5000, categoryId: cats.body.data[0]._id, occurredAt: '2026-11-05T06:00:00.000Z' }).expect(201);
    await request(app).patch(api('/me')).set(off.auth).send({ notificationPrefs: { monthlySummary: false } }).expect(200);
    await sendMonthlySummaries(firstOfMonth);
    expect(await Notification.countDocuments({ userId: { $in: [empty.id, off.id] }, type: 'monthly_summary' })).toBe(0);
  });

  it('words the comparison', () => {
    const base = { currency: 'INR', month: 'November', previousMonth: 'October' };
    expect(summaryText({ ...base, total: 1200000, previous: 1000000 })).toBe('You spent ₹12,000 in November, 20% more than October.');
    expect(summaryText({ ...base, total: 1000050, previous: 1000000, topCategory: 'Rent' })).toBe(
      'You spent ₹10,000.50 in November, about the same as October. Top category: Rent.',
    );
    expect(summaryText({ ...base, total: 50000, previous: 0 })).toBe('You spent ₹500 in November.');
  });
});
