import type { BalanceAnchor } from '../schemas/user';

/** A self transfer, as far as balances care. */
export interface BalanceTransfer {
  amount: number;
  currency: string;
  fromAccount: string;
  toAccount: string;
  occurredAt: string;
}

export interface AccountBalanceInput {
  /** Account id, or `cash`. */
  id: string;
  anchor: BalanceAnchor;
  /** Credit card: the balance is what is owed, so spending raises it and payments lower it. */
  owed: boolean;
  creditLimit?: number;
  /** Income and spending on this account dated at or after `anchor.asOf`, in `currency`. */
  income: number;
  expense: number;
  currency: string;
}

export interface AccountBalanceResult {
  /** Cash in hand / bank balance, or the amount owed on a card. Minor units. */
  amount: number;
  /** Credit cards with a limit: how much of it is left to spend (negative when over the limit). */
  available?: number;
  /** Credit cards with a limit: share of the limit used, rounded, 0 and up. */
  usedPercent?: number;
}

/**
 * Today's balance from the user's starting point plus everything since.
 * - Cash / bank: anchor + income − spending + transfers in − transfers out.
 * - Credit card (owed): anchor + spending − refunds − transfers in (paying the card) + transfers out.
 * Transfers before the anchor, or in another currency, are ignored.
 */
export const accountBalance = (input: AccountBalanceInput, transfers: BalanceTransfer[]): AccountBalanceResult => {
  let transferIn = 0;
  let transferOut = 0;
  for (const t of transfers) {
    if (t.currency !== input.currency || t.occurredAt < input.anchor.asOf) continue;
    if (t.toAccount === input.id) transferIn += t.amount;
    if (t.fromAccount === input.id) transferOut += t.amount;
  }
  const amount = input.owed
    ? input.anchor.amount + input.expense - input.income - transferIn + transferOut
    : input.anchor.amount + input.income - input.expense + transferIn - transferOut;
  if (!input.owed || !input.creditLimit) return { amount };
  return {
    amount,
    available: input.creditLimit - amount,
    usedPercent: Math.round((Math.max(0, amount) / input.creditLimit) * 100),
  };
};
