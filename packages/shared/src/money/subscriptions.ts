import { merchantKey } from '../bank/sms';
import type { PaymentMethod } from '../constants/enums';

/**
 * Subscription detection: the same amount to the same payee about once a month, still going.
 * Pure, so the app can run it over its offline transactions.
 */
export interface SubscriptionPayment {
  recipient: string;
  amount: number;
  currency: string;
  categoryId: string;
  paymentMethod: PaymentMethod;
  accountId: string;
  occurredAt: string;
}

export interface DetectedSubscription {
  recipient: string;
  amount: number;
  currency: string;
  categoryId: string;
  paymentMethod: PaymentMethod;
  accountId: string;
  /** Payments found in the monthly pattern. */
  count: number;
  lastPaidAt: string;
  /** When the next one is expected (on or after yesterday): a recurring rule starts here, so nothing already paid is doubled. */
  nextAt: string;
}

const DAY = 86_400_000;
/** A monthly gap: allows for billing on slightly different days and months of different lengths. */
const MIN_GAP_DAYS = 26;
const MAX_GAP_DAYS = 35;
/** The latest payment must be this recent for the subscription to still be running. */
const ACTIVE_WITHIN_DAYS = 40;
const AMOUNT_TOLERANCE = 0.02;
/** Payees that are subscriptions by nature: two monthly payments are enough. Everyone else needs three. */
const KNOWN = /netflix|spotify|prime|hotstar|jio ?cinema|sony ?liv|zee5|youtube|apple|google ?(one|play)|icloud|adobe|microsoft|office ?365|chatgpt|openai|gym|cult\.?fit|swiggy one|zomato gold|airtel|broadband|fibernet|insurance|\blic\b|\bemi\b|\brent\b/;

/** Same day next month (short months use their last day). Calendar maths in UTC, so it doesn't depend on the device. */
const addMonth = (date: Date) => {
  const day = date.getUTCDate();
  const next = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1, date.getUTCHours(), date.getUTCMinutes()));
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
};

/** One payee's payments, oldest first → a monthly subscription, or null. */
export const detectMonthly = (payments: SubscriptionPayment[], now = new Date()): DetectedSubscription | null => {
  const latest = payments[payments.length - 1];
  if (!latest || now.getTime() - new Date(latest.occurredAt).getTime() > ACTIVE_WITHIN_DAYS * DAY) return null;
  const same = payments.filter((p) => p.currency === latest.currency && Math.abs(p.amount - latest.amount) <= latest.amount * AMOUNT_TOLERANCE);
  // Walk back from the latest payment while each earlier one is about a month before the next.
  let count = 1;
  let head = new Date(latest.occurredAt).getTime();
  for (let i = same.length - 2; i >= 0; i--) {
    const at = new Date(same[i]!.occurredAt).getTime();
    const gap = (head - at) / DAY;
    if (gap < MIN_GAP_DAYS) continue; // another purchase in the same month: not part of the pattern
    if (gap > MAX_GAP_DAYS) break;
    count += 1;
    head = at;
  }
  const needed = KNOWN.test(merchantKey(latest.recipient)) ? 2 : 3;
  if (count < needed) return null;
  let next = addMonth(new Date(latest.occurredAt));
  while (next.getTime() < now.getTime() - DAY) next = addMonth(next);
  return {
    recipient: latest.recipient,
    amount: latest.amount,
    currency: latest.currency,
    categoryId: latest.categoryId,
    paymentMethod: latest.paymentMethod,
    accountId: latest.accountId,
    count,
    lastPaidAt: latest.occurredAt,
    nextAt: next.toISOString(),
  };
};
