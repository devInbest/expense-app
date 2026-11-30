import { describe, expect, it } from 'vitest';
import { detectMonthly, type SubscriptionPayment } from './subscriptions';

const pay = (occurredAt: string, amount = 64900, recipient = 'Gold Gym Andheri'): SubscriptionPayment => ({
  recipient,
  amount,
  currency: 'INR',
  categoryId: 'cat-fitness',
  paymentMethod: 'upi',
  accountId: 'bank-1',
  occurredAt,
});

describe('detectMonthly', () => {
  const now = new Date('2026-12-10T10:00:00.000Z');

  it('finds three monthly payments of the same amount, and expects the next one a month after the last', () => {
    const payments = [pay('2026-09-05T08:00:00.000Z'), pay('2026-10-05T08:00:00.000Z'), pay('2026-11-04T08:00:00.000Z')];
    const hit = detectMonthly(payments, new Date('2026-11-20T10:00:00.000Z'));
    expect(hit).toMatchObject({ recipient: 'Gold Gym Andheri', amount: 64900, count: 3, accountId: 'bank-1', nextAt: '2026-12-04T08:00:00.000Z' });
    // Once that date has passed without the payment being logged, start from the month after instead of
    // back-creating one the user may still add by hand.
    expect(detectMonthly(payments, now)?.nextAt).toBe('2027-01-04T08:00:00.000Z');
  });

  it('needs only two payments for a known subscription service', () => {
    const netflix = (d: string) => pay(d, 64900, 'NETFLIX.COM');
    expect(detectMonthly([netflix('2026-10-20T08:00:00.000Z'), netflix('2026-11-20T08:00:00.000Z')], now)?.count).toBe(2);
    // …but an ordinary shop paid the same amount twice is not enough.
    const grocer = (d: string) => pay(d, 64900, 'Sharma Kirana Store');
    expect(detectMonthly([grocer('2026-10-20T08:00:00.000Z'), grocer('2026-11-20T08:00:00.000Z')], now)).toBeNull();
  });

  it('ignores different amounts and extra purchases in the same month', () => {
    const hit = detectMonthly(
      [
        pay('2026-09-05T08:00:00.000Z'),
        pay('2026-09-18T08:00:00.000Z', 12000), // a protein bar, not the membership
        pay('2026-10-05T08:00:00.000Z'),
        pay('2026-10-06T08:00:00.000Z'), // paid twice by mistake in the same month
        pay('2026-11-05T08:00:00.000Z', 65500), // within 2%: a small price change
      ],
      now,
    );
    expect(hit).toMatchObject({ count: 3, amount: 65500 });
  });

  it('skips payments that stopped, or that are not monthly', () => {
    const stopped = [pay('2026-07-05T08:00:00.000Z'), pay('2026-08-05T08:00:00.000Z'), pay('2026-09-05T08:00:00.000Z')];
    expect(detectMonthly(stopped, now)).toBeNull();
    const weekly = [pay('2026-11-19T08:00:00.000Z'), pay('2026-11-26T08:00:00.000Z'), pay('2026-12-03T08:00:00.000Z')];
    expect(detectMonthly(weekly, now)).toBeNull();
  });

  it('keeps word boundaries in the known list ("premium" is not an EMI)', () => {
    const premium = (d: string) => pay(d, 50000, 'Premium Bakery');
    expect(detectMonthly([premium('2026-10-20T08:00:00.000Z'), premium('2026-11-20T08:00:00.000Z')], now)).toBeNull();
  });

  it('uses the last day of short months for the next date', () => {
    const hit = detectMonthly([pay('2026-11-01T08:00:00.000Z', 99900, 'Spotify'), pay('2026-12-01T08:00:00.000Z', 99900, 'Spotify')], new Date('2026-12-02T00:00:00.000Z'));
    expect(hit?.nextAt).toBe('2027-01-01T08:00:00.000Z');
    const endOfMonth = detectMonthly([pay('2026-12-31T08:00:00.000Z', 99900, 'Spotify'), pay('2027-01-31T08:00:00.000Z', 99900, 'Spotify')], new Date('2027-02-01T00:00:00.000Z'));
    expect(endOfMonth?.nextAt).toBe('2027-02-28T08:00:00.000Z');
  });
});
