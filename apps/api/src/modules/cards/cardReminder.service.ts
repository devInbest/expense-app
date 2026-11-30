import mongoose from 'mongoose';
import { LIMITS, NOTIFICATION_TYPES } from '@expense/shared';
import { inTz } from '../../lib/dates';
import { notify } from '../notifications/notification.service';
import { User } from '../users/user.model';

/** Reminders go out from this hour, in the user's own timezone, so nobody is woken at midnight. */
const SEND_FROM_HOUR = 9;

/** One row per card per due date: claiming it first is what makes each reminder go out exactly once. */
const cardReminderSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, required: true },
    accountId: { type: String, required: true },
    /** The due date reminded about, YYYY-MM-DD in the user's timezone. */
    dueDate: { type: String, required: true },
  },
  { timestamps: true },
);
cardReminderSchema.index({ userId: 1, accountId: 1, dueDate: 1 }, { unique: true });
cardReminderSchema.index({ createdAt: 1 }, { expireAfterSeconds: 120 * 86_400 });
export const CardReminder = mongoose.model('CardReminder', cardReminderSchema);

type Day = ReturnType<typeof inTz>;

/** The next due date on or after `today` for a card due on `dueDay` (short months use their last day). */
export const nextDueDate = (today: Day, dueDay: number): Day => {
  const inMonth = (month: Day) => month.date(Math.min(dueDay, month.daysInMonth()));
  const thisMonth = inMonth(today.startOf('month'));
  return thisMonth.isBefore(today, 'day') ? inMonth(today.startOf('month').add(1, 'month')) : thisMonth;
};

const whenText = (daysLeft: number, due: Day) =>
  daysLeft === 0 ? 'today' : daysLeft === 1 ? `tomorrow (${due.format('D MMM')})` : `in ${daysLeft} days (${due.format('D MMM')})`;

/** Sends "your card bill is due soon" reminders. Safe to run as often as you like. */
export const sendCardDueReminders = async (now = new Date()) => {
  const users = await User.find({ status: 'active', accounts: { $elemMatch: { kind: 'card', dueDay: { $gte: 1 } } } })
    .select('_id accounts timezone')
    .lean();
  let sent = 0;
  for (const user of users) {
    const local = inTz(now, user.timezone);
    if (local.hour() < SEND_FROM_HOUR) continue;
    const today = local.startOf('day');
    for (const card of user.accounts ?? []) {
      if (card.kind !== 'card' || !card.dueDay) continue;
      const due = nextDueDate(today, card.dueDay);
      const daysLeft = due.diff(today, 'day');
      if (daysLeft > LIMITS.CARD_DUE_REMIND_DAYS) continue;
      try {
        await CardReminder.create({ userId: user._id, accountId: card.id, dueDate: due.format('YYYY-MM-DD') });
      } catch (err) {
        if ((err as { code?: number }).code === 11000) continue; // already reminded for this due date
        throw err;
      }
      const name = card.last4 ? `${card.name} ••${card.last4}` : card.name;
      sent += await notify({
        userIds: [String(user._id)],
        type: NOTIFICATION_TYPES.CARD_DUE,
        title: daysLeft === 0 ? 'Card bill due today' : 'Card bill due soon',
        body: `Your ${name} bill is due ${whenText(daysLeft, due)}. Pay on time to avoid late fees.`,
        data: { accountId: card.id },
        pref: 'billReminders',
      });
    }
  }
  return { checked: users.length, sent };
};
