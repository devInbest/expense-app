import { useState } from 'react';
import { View } from 'react-native';
import { CASH_ACCOUNT_ID, getCurrency, toMinor, type PaymentAccount, type PaymentMethod } from '@expense/shared';
import { DateField } from '@/components/finance';
import { Button, Chip, Field, Row, Section, Sheet } from '@/components/ui';
import { ACCOUNT_KIND_ICON, accountLabel } from '@/lib/accounts';
import { formatDate, formatMonth, monthRange } from '@/lib/dates';
import type { TransactionFilter } from '@/lib/transactions';
import { spacing } from '@/theme';

/** Activity's filters. Everything but `range` narrows the list; `range` replaces "this month". */
export type RangeKey = 'month' | 'lastMonth' | 'last3' | 'year' | 'custom';
export interface ActivityFilters {
  range: RangeKey;
  /** Custom range, inclusive days. */
  customFrom?: string;
  customTo?: string;
  /** Saved account id, or `cash`. */
  account?: string;
  method?: PaymentMethod;
  recipient: string;
  /** Typed amounts in major units, e.g. "500". */
  min: string;
  max: string;
  search: string;
}

export const DEFAULT_FILTERS: ActivityFilters = { range: 'month', recipient: '', min: '', max: '', search: '' };

const RANGE_LABEL: Record<Exclude<RangeKey, 'custom'>, string> = { month: 'This month', lastMonth: 'Last month', last3: 'Last 3 months', year: 'This year' };
const METHOD_LABEL: Record<PaymentMethod, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank', other: 'Other' };
const METHODS: PaymentMethod[] = ['upi', 'card', 'bank', 'cash', 'other'];

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** The dates a filter covers: `to` is exclusive. `label` titles the Activity card. */
export const resolveRange = (f: ActivityFilters, now = new Date()) => {
  switch (f.range) {
    case 'lastMonth': {
      const r = monthRange(now, -1);
      return { ...r, label: formatMonth(r.from), currentMonth: false };
    }
    case 'last3':
      return { from: monthRange(now, -2).from, to: monthRange(now, 0).to, label: 'Last 3 months', currentMonth: false };
    case 'year':
      return { from: new Date(now.getFullYear(), 0, 1), to: new Date(now.getFullYear() + 1, 0, 1), label: String(now.getFullYear()), currentMonth: false };
    case 'custom': {
      const from = startOfDay(new Date(f.customFrom ?? now));
      const lastDay = startOfDay(new Date(f.customTo ?? now));
      const to = new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1);
      return { from, to, label: `${formatDate(from)} – ${formatDate(lastDay)}`, currentMonth: false };
    }
    default: {
      const r = monthRange(now, 0);
      return { ...r, label: formatMonth(r.from), currentMonth: true };
    }
  }
};

const amountOf = (text: string, currency: string) => {
  const clean = text.replace(/,/g, '').trim();
  return clean && Number.isFinite(Number(clean)) ? toMinor(clean, currency) : undefined;
};

/** The narrowing part, as a local transaction query. */
export const toTransactionFilter = (f: ActivityFilters, currency: string): TransactionFilter => ({
  accountId: f.account,
  paymentMethod: f.method,
  recipient: f.recipient.trim() || undefined,
  minAmount: amountOf(f.min, currency),
  maxAmount: amountOf(f.max, currency),
  search: f.search.trim() || undefined,
});

/** Anything beyond the date range: room shares can't be matched against these, so they're left out. */
export const narrows = (f: ActivityFilters) => Boolean(f.account || f.method || f.recipient.trim() || f.min.trim() || f.max.trim() || f.search.trim());
export const isFiltered = (f: ActivityFilters) => narrows(f) || f.range !== 'month';

/** Removable chips for what's applied, shown under the tabs. */
export const appliedChips = (f: ActivityFilters, accounts: PaymentAccount[], currency: string) => {
  const symbol = getCurrency(currency).symbol;
  const chips: { key: string; label: string; clear: Partial<ActivityFilters> }[] = [];
  if (f.range !== 'month') chips.push({ key: 'range', label: resolveRange(f).label, clear: { range: 'month', customFrom: undefined, customTo: undefined } });
  if (f.account) {
    const a = accounts.find((x) => x.id === f.account);
    chips.push({ key: 'account', label: f.account === CASH_ACCOUNT_ID ? 'Cash' : a ? accountLabel(a) : 'Removed account', clear: { account: undefined } });
  }
  if (f.method) chips.push({ key: 'method', label: METHOD_LABEL[f.method], clear: { method: undefined } });
  if (f.recipient.trim()) chips.push({ key: 'recipient', label: `Paid to “${f.recipient.trim()}”`, clear: { recipient: '' } });
  if (f.min.trim() || f.max.trim()) {
    const label = f.min.trim() && f.max.trim() ? `${symbol}${f.min.trim()}–${symbol}${f.max.trim()}` : f.min.trim() ? `≥ ${symbol}${f.min.trim()}` : `≤ ${symbol}${f.max.trim()}`;
    chips.push({ key: 'amount', label, clear: { min: '', max: '' } });
  }
  return chips;
};

/** Live-updating filters: every tap applies straight away, so "HDFC card, last month" is two taps. */
export function ActivityFilterSheet({
  visible,
  value,
  onChange,
  onClose,
  accounts,
  currency,
}: {
  visible: boolean;
  value: ActivityFilters;
  onChange: (next: ActivityFilters) => void;
  onClose: () => void;
  accounts: PaymentAccount[];
  currency: string;
}) {
  const set = (patch: Partial<ActivityFilters>) => onChange({ ...value, ...patch });
  const symbol = getCurrency(currency).symbol;
  const [today] = useState(() => new Date());
  const custom = resolveRange({ ...value, range: 'custom' });

  return (
    <Sheet visible={visible} showClose={false} dragToDismiss title="Filters" onClose={onClose}>
      <Section title="Date">
        <Row style={{ flexWrap: 'wrap' }}>
          {(Object.keys(RANGE_LABEL) as Exclude<RangeKey, 'custom'>[]).map((k) => (
            <Chip key={k} label={RANGE_LABEL[k]} selected={value.range === k} onPress={() => set({ range: k })} />
          ))}
          <Chip
            label="Custom"
            icon="calendar-range"
            selected={value.range === 'custom'}
            onPress={() => set({ range: 'custom', customFrom: value.customFrom ?? monthRange(today, 0).from.toISOString(), customTo: value.customTo ?? today.toISOString() })}
          />
        </Row>
        {value.range === 'custom' ? (
          <Row gap={spacing.md} style={{ alignItems: 'flex-start', marginTop: spacing.sm }}>
            <View style={{ flex: 1 }}>
              <DateField label="From" value={custom.from} maximumDate={today} onChange={(d) => set({ customFrom: d.toISOString() })} />
            </View>
            <View style={{ flex: 1 }}>
              <DateField
                label="To"
                value={new Date(custom.to.getTime() - 86_400_000)}
                maximumDate={today}
                onChange={(d) => set({ customTo: d.toISOString() })}
              />
            </View>
          </Row>
        ) : null}
      </Section>

      <Section title="Account">
        <Row style={{ flexWrap: 'wrap' }}>
          <Chip label="Cash" icon="cash" selected={value.account === CASH_ACCOUNT_ID} onPress={() => set({ account: value.account === CASH_ACCOUNT_ID ? undefined : CASH_ACCOUNT_ID })} />
          {accounts.map((a) => (
            <Chip key={a.id} label={accountLabel(a)} icon={ACCOUNT_KIND_ICON[a.kind]} selected={value.account === a.id} onPress={() => set({ account: value.account === a.id ? undefined : a.id })} />
          ))}
        </Row>
      </Section>

      <Section title="Payment method">
        <Row style={{ flexWrap: 'wrap' }}>
          {METHODS.map((m) => (
            <Chip key={m} label={METHOD_LABEL[m]} selected={value.method === m} onPress={() => set({ method: value.method === m ? undefined : m })} />
          ))}
        </Row>
      </Section>

      <Field label="Paid To" value={value.recipient} onChangeText={(recipient) => set({ recipient })} placeholder="e.g. Swiggy" autoCorrect={false} />
      <Row gap={spacing.md} style={{ alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <Field label="Min amount" value={value.min} onChangeText={(min) => set({ min })} placeholder={`${symbol} 0`} keyboardType="decimal-pad" />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Max amount" value={value.max} onChangeText={(max) => set({ max })} placeholder={`${symbol} Any`} keyboardType="decimal-pad" />
        </View>
      </Row>

      <Row gap={spacing.sm} style={{ paddingBottom: spacing.lg }}>
        <Button title="Reset" variant="glass" style={{ flex: 1 }} onPress={() => onChange({ ...DEFAULT_FILTERS, search: value.search })} />
        <Button title="Show results" style={{ flex: 1 }} onPress={onClose} />
      </Row>
    </Sheet>
  );
}
