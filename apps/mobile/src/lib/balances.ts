import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { qk } from '@expense/api-client';
import { accountBalance, CASH_ACCOUNT_ID, type AccountBalanceResult, type BalanceAnchor, type PaymentAccount } from '@expense/shared';
import { useLocalQuery } from '@/hooks/data';
import { api } from './api';
import { useUser } from './auth';
import { db } from './db';

/**
 * Running balances for cash and saved accounts.
 *
 * The user enters a balance once (an "anchor": amount + when). From then on the app adds everything
 * dated at or after that moment: transactions from the local database (so offline entries count straight
 * away) and self transfers from the server.
 *
 * The arithmetic itself is `accountBalance` in @expense/shared (unit tested there).
 */
export type AccountBalance = AccountBalanceResult;

interface Endpoint {
  id: string;
  anchor: BalanceAnchor;
  owed: boolean;
  creditLimit?: number;
}

const endpointsFor = (accounts: PaymentAccount[], cash: BalanceAnchor | undefined): Endpoint[] => [
  ...(cash ? [{ id: CASH_ACCOUNT_ID, anchor: cash, owed: false }] : []),
  ...accounts.flatMap((a) => (a.balance ? [{ id: a.id, anchor: a.balance, owed: a.kind === 'card', creditLimit: a.creditLimit }] : [])),
];

/** Income and spending per endpoint since its anchor, in the user's currency. */
const transactionFlows = async (endpoints: Endpoint[], currency: string) => {
  const flows = new Map<string, { income: number; expense: number }>();
  for (const e of endpoints) {
    const where = e.id === CASH_ACCOUNT_ID ? "payment_method = 'cash'" : 'account_id = ?';
    const params = e.id === CASH_ACCOUNT_ID ? [currency, e.anchor.asOf] : [e.id, currency, e.anchor.asOf];
    const rows = await db.getAllAsync<{ type: string; total: number }>(
      `SELECT type, SUM(amount) AS total FROM transactions
       WHERE deleted = 0 AND binned = 0 AND ${where} AND currency = ? AND occurred_at >= ?
       GROUP BY type`,
      ...params,
    );
    flows.set(e.id, {
      income: rows.find((r) => r.type === 'income')?.total ?? 0,
      expense: rows.find((r) => r.type === 'expense')?.total ?? 0,
    });
  }
  return flows;
};

/** Balances keyed by account id (`cash` for cash in hand). Accounts without a balance set are absent. */
export function useBalances() {
  const user = useUser();
  const currency = user.defaultCurrency;
  const endpoints = useMemo(() => endpointsFor(user.accounts ?? [], user.cashBalance), [user.accounts, user.cashBalance]);
  const earliest = useMemo(() => endpoints.reduce<string | null>((min, e) => (!min || e.anchor.asOf < min ? e.anchor.asOf : min), null), [endpoints]);
  const key = endpoints.map((e) => `${e.id}:${e.anchor.asOf}`).join('|');

  const flows = useLocalQuery(() => transactionFlows(endpoints, currency), [key, currency]);
  // Under the 'transfers' key, so adding / editing / deleting a transfer refreshes balances too.
  const transfers = useQuery({
    queryKey: [...qk.transfersAll, 'balances', earliest],
    queryFn: () => api.transfers.list({ from: earliest! }),
    enabled: Boolean(earliest),
  });

  const balances = useMemo(() => {
    const map = new Map<string, AccountBalance>();
    if (!flows.data) return map;
    for (const e of endpoints) {
      const flow = flows.data.get(e.id) ?? { income: 0, expense: 0 };
      map.set(e.id, accountBalance({ ...e, ...flow, currency }, transfers.data ?? []));
    }
    return map;
  }, [endpoints, flows.data, transfers.data, currency]);

  return {
    balances,
    /** Transfers need the server; until they load (or while offline) balances leave them out. */
    transfersMissing: Boolean(earliest) && !transfers.data,
    loading: flows.loading,
  };
}

/** Cash + bank balances − card debt, over what the user is tracking. `null` when nothing is tracked. */
export const netBalance = (balances: Map<string, AccountBalance>, accounts: PaymentAccount[]) => {
  if (!balances.size) return null;
  let total = 0;
  for (const [id, b] of balances) {
    const card = accounts.find((a) => a.id === id)?.kind === 'card';
    total += card ? -b.amount : b.amount;
  }
  return total;
};

/** A new anchor for an amount the user just typed, timed now. */
export const anchorNow = (amount: number): BalanceAnchor => ({ amount, asOf: new Date().toISOString() });
