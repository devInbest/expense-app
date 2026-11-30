import { merchantKey } from '@expense/shared';
import { MerchantRule } from './bankTransaction.model';

/**
 * Remembers the category picked for a payee, so the next bank SMS from them (and the Add transaction
 * form) can suggest it. Fire-and-forget: a failure here never fails the save that triggered it.
 */
export const rememberCategory = (userId: unknown, counterparty: string, categoryId: string | undefined, type: 'expense' | 'income') => {
  const key = merchantKey(counterparty);
  if (!key || !categoryId) return;
  MerchantRule.updateOne({ userId, key, type }, { $set: { categoryId } }, { upsert: true }).catch((err) =>
    console.error('Failed to save merchant rule:', err.message),
  );
};

/** Learns from a saved personal transaction that names who was paid ("Paid To"). Binned ones don't count. */
export const learnFromTransaction = (
  userId: unknown,
  t: { recipient?: string | null; categoryId?: unknown; type?: string | null; binnedAt?: Date | null },
) => {
  if (!t.recipient || t.binnedAt || (t.type !== 'expense' && t.type !== 'income')) return;
  rememberCategory(userId, t.recipient, t.categoryId ? String(t.categoryId) : undefined, t.type);
};
