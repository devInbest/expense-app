import { merchantKey, type CategoryDTO, type TransactionType } from '@expense/shared';
import { useLocalQuery } from '@/hooks/data';
import { db } from './db';

/** How far back to look for a payee; plenty for "the last time I paid them". */
const LOOKBACK = 2000;

/**
 * The category used the last time this payee was paid (or paid you), from transactions on this phone.
 * Works offline and learns the moment a transaction is saved. Names match the way the server matches
 * bank SMS payees (`merchantKey`: case and extra spaces don't matter).
 */
export const lastCategoryFor = async (recipient: string, type: TransactionType): Promise<string | null> => {
  const key = merchantKey(recipient);
  if (!key) return null;
  const rows = await db.getAllAsync<{ recipient: string; categoryId: string }>(
    `SELECT recipient, category_id AS categoryId FROM transactions
     WHERE deleted = 0 AND binned = 0 AND type = ? AND recipient != ''
     ORDER BY occurred_at DESC LIMIT ${LOOKBACK}`,
    type,
  );
  return rows.find((r) => merchantKey(r.recipient) === key)?.categoryId ?? null;
};

/** `lastCategoryFor` as a hook, limited to categories that can still be picked. */
export function useCategorySuggestion(recipient: string, type: TransactionType, categories: CategoryDTO[]) {
  const key = merchantKey(recipient);
  const { data } = useLocalQuery(() => lastCategoryFor(recipient, type), [key, type]);
  return data && categories.some((c) => c._id === data) ? data : undefined;
}
