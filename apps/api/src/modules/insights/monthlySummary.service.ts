import mongoose from 'mongoose';
import { formatMoney, NOTIFICATION_TYPES } from '@expense/shared';
import { inTz } from '../../lib/dates';
import { Category } from '../categories/category.model';
import { notify } from '../notifications/notification.service';
import { Transaction } from '../transactions/transaction.model';
import { User } from '../users/user.model';

/** Sent from this hour on the 1st, in the user's own timezone. */
const SEND_FROM_HOUR = 9;
/** If the cron job was down on the 1st, still send on the next couple of days rather than skip the month. */
const SEND_UNTIL_DAY = 3;

/** One row per user per month summarised: claiming it first is what makes each summary go out once. */
const monthlySummarySchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, required: true },
    /** The month summarised, YYYY-MM. */
    month: { type: String, required: true },
  },
  { timestamps: true },
);
monthlySummarySchema.index({ userId: 1, month: 1 }, { unique: true });
monthlySummarySchema.index({ createdAt: 1 }, { expireAfterSeconds: 400 * 86_400 });
export const MonthlySummarySent = mongoose.model('MonthlySummarySent', monthlySummarySchema);

const spendingByCategory = (userId: unknown, currency: string, from: Date, to: Date) =>
  Transaction.aggregate<{ _id: mongoose.Types.ObjectId; total: number }>([
    {
      $match: {
        userId: new mongoose.Types.ObjectId(String(userId)),
        type: 'expense',
        currency,
        deletedAt: null,
        binnedAt: null,
        occurredAt: { $gte: from, $lt: to },
      },
    },
    { $group: { _id: '$categoryId', total: { $sum: '$amount' } } },
    { $sort: { total: -1 } },
  ]);

/** "₹12,340" rather than "₹12,340.00" when there are no paise. */
const money = (minor: number, currency: string) => formatMoney(minor, currency).replace(/\.00$/, '');

/** The notification text, e.g. "You spent ₹12,340 in November, 12% less than October. Top category: Food." */
export const summaryText = (opts: { total: number; previous: number; currency: string; month: string; previousMonth: string; topCategory?: string }) => {
  const parts = [`You spent ${money(opts.total, opts.currency)} in ${opts.month}`];
  if (opts.previous > 0) {
    const change = Math.round(((opts.total - opts.previous) / opts.previous) * 100);
    parts[0] +=
      Math.abs(change) < 1 ? `, about the same as ${opts.previousMonth}` : `, ${Math.abs(change)}% ${change < 0 ? 'less' : 'more'} than ${opts.previousMonth}`;
  }
  return `${parts[0]}.${opts.topCategory ? ` Top category: ${opts.topCategory}.` : ''}`;
};

/** On the 1st of each month, tells each user how last month went. Safe to run as often as you like. */
export const sendMonthlySummaries = async (now = new Date()) => {
  const users = await User.find({ status: 'active', onboarded: true, 'notificationPrefs.monthlySummary': { $ne: false } })
    .select('_id timezone defaultCurrency')
    .lean();
  let sent = 0;
  for (const user of users) {
    const local = inTz(now, user.timezone);
    if (local.date() > SEND_UNTIL_DAY || local.hour() < SEND_FROM_HOUR) continue;
    const thisMonth = local.startOf('month');
    const lastMonth = thisMonth.subtract(1, 'month');
    const monthBefore = lastMonth.subtract(1, 'month');
    try {
      await MonthlySummarySent.create({ userId: user._id, month: lastMonth.format('YYYY-MM') });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) continue; // already sent for that month
      throw err;
    }

    const currency = user.defaultCurrency ?? 'INR';
    const [last, before] = await Promise.all([
      spendingByCategory(user._id, currency, lastMonth.toDate(), thisMonth.toDate()),
      spendingByCategory(user._id, currency, monthBefore.toDate(), lastMonth.toDate()),
    ]);
    const total = last.reduce((s, c) => s + c.total, 0);
    if (total === 0) continue; // nothing logged: a summary would only nag
    const top = last[0] ? await Category.findById(last[0]._id).select('name').lean() : null;

    sent += await notify({
      userIds: [String(user._id)],
      type: NOTIFICATION_TYPES.MONTHLY_SUMMARY,
      title: `Your ${lastMonth.format('MMMM')} summary`,
      body: summaryText({
        total,
        previous: before.reduce((s, c) => s + c.total, 0),
        currency,
        month: lastMonth.format('MMMM'),
        previousMonth: monthBefore.format('MMMM'),
        topCategory: top?.name,
      }),
      data: { screen: 'insights', month: lastMonth.format('YYYY-MM') },
      pref: 'monthlySummary',
    });
  }
  return { checked: users.length, sent };
};
