import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { qk } from '@expense/api-client';
import { detectMonthly, merchantKey, type DetectedSubscription, type RecurringRuleDTO, type SubscriptionPayment } from '@expense/shared';
import { useLocalQuery } from '@/hooks/data';
import { trackFeature } from './analytics';
import { api } from './api';
import { db, kv } from './db';

/**
 * Spots subscriptions in the user's own spending: the same amount to the same payee ("Paid To") about
 * once a month, and still going. Runs on the phone over local transactions, so it works offline.
 */
export type SubscriptionSuggestion = DetectedSubscription & {
  /** `merchantKey` of the payee. */
  key: string;
};

const LOOKBACK_DAYS = 200;
const DAY = 86_400_000;
const DISMISSED_KEY = 'subscriptions.dismissed';

type Row = SubscriptionPayment;

const findSubscriptions = async (): Promise<SubscriptionSuggestion[]> => {
  const since = new Date(Date.now() - LOOKBACK_DAYS * DAY).toISOString();
  const rows = await db.getAllAsync<Row>(
    `SELECT recipient, amount, currency, category_id AS categoryId, payment_method AS paymentMethod,
            account_id AS accountId, occurred_at AS occurredAt
     FROM transactions
     WHERE deleted = 0 AND binned = 0 AND type = 'expense' AND recipient != '' AND recurring_id IS NULL AND occurred_at >= ?
     ORDER BY occurred_at ASC`,
    since,
  );
  const byPayee = new Map<string, Row[]>();
  for (const r of rows) {
    const key = merchantKey(r.recipient);
    if (key) byPayee.set(key, [...(byPayee.get(key) ?? []), r]);
  }
  const found: SubscriptionSuggestion[] = [];
  for (const [key, payments] of byPayee) {
    const hit = detectMonthly(payments);
    if (hit) found.push({ key, ...hit });
  }
  return found.sort((a, b) => b.amount - a.amount);
};

/** Payees already covered by a recurring rule (by its "Paid To", or its note for older rules). */
const coveredKeys = (rules: RecurringRuleDTO[]) =>
  new Set(rules.flatMap((r) => [merchantKey(r.template.recipient ?? ''), merchantKey(r.template.note ?? '')]).filter(Boolean));

/** Subscription suggestions not yet made recurring or dismissed, with actions to accept or dismiss them. */
export function useSubscriptionSuggestions() {
  const queryClient = useQueryClient();
  const found = useLocalQuery(findSubscriptions, []);
  const rules = useQuery({ queryKey: qk.recurring, queryFn: api.recurring.list });
  const [dismissed, setDismissed] = useState<Set<string> | null>(null);

  useEffect(() => {
    void kv.get<string[]>(DISMISSED_KEY).then((keys) => setDismissed(new Set(keys ?? [])));
  }, []);

  const suggestions = useMemo(() => {
    if (!found.data || !rules.data || !dismissed) return [];
    const covered = coveredKeys(rules.data);
    return found.data.filter((s) => !covered.has(s.key) && !dismissed.has(s.key));
  }, [found.data, rules.data, dismissed]);

  const dismiss = useCallback((key: string) => {
    setDismissed((prev) => {
      const next = new Set(prev ?? []);
      next.add(key);
      void kv.set(DISMISSED_KEY, [...next]);
      return next;
    });
    trackFeature('subscription_dismiss');
  }, []);

  const accept = useMutation({
    mutationFn: (s: SubscriptionSuggestion) =>
      api.recurring.create({
        template: {
          type: 'expense',
          amount: s.amount,
          categoryId: s.categoryId,
          note: '',
          recipient: s.recipient,
          accountId: s.accountId,
          paymentMethod: s.paymentMethod,
        },
        frequency: 'monthly',
        startDate: s.nextAt,
      }),
    onSuccess: () => {
      trackFeature('subscription_accept');
      return queryClient.invalidateQueries({ queryKey: qk.recurring });
    },
  });

  return { suggestions, dismiss, accept };
}
