import { useMutation } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { useState } from 'react';
import { View } from 'react-native';
import {
  fromMinor,
  getCurrency,
  LIMITS,
  paymentAccountSchema,
  toMinor,
  type BalanceAnchor,
  type PaymentAccount,
  type PaymentAccountKind,
} from '@expense/shared';
import { Button, ErrorText, Field, Row, Sheet } from '@/components/ui';
import { ACCOUNT_KIND_LABEL, useAccounts } from '@/lib/accounts';
import { api, errorMessage } from '@/lib/api';
import { useAuth, useUser } from '@/lib/auth';
import { anchorNow } from '@/lib/balances';
import { spacing } from '@/theme';

/** Which sheet is open: adding a new account of `kind`, or editing `account`. */
export type AccountEditing = { kind: PaymentAccountKind; account?: PaymentAccount } | null;

/** Saves the full list of accounts to the profile (the API replaces it wholesale). */
export const useSaveAccounts = (onDone?: () => void, onError?: (msg: string) => void) => {
  const { setUser } = useAuth();
  return useMutation({
    mutationFn: (accounts: PaymentAccount[]) => api.me.update({ accounts }),
    onSuccess: (updated) => {
      setUser(updated);
      onDone?.();
    },
    onError: (err) => onError?.(errorMessage(err)),
  });
};

/** Money typed by the user → minor units; `null` when left empty, `NaN` when it isn't a number. */
const parseMoney = (text: string, currency: string) => {
  const clean = text.replace(/,/g, '').trim();
  if (!clean) return null;
  if (!/^\d+(\.\d{0,2})?$/.test(clean)) return NaN;
  const minor = toMinor(clean, currency);
  return minor > LIMITS.MAX_AMOUNT_MINOR ? NaN : minor;
};
/** "1"–"31" → day of month; `null` when empty, `NaN` when out of range. */
const parseDay = (text: string) => {
  const clean = text.trim();
  if (!clean) return null;
  const day = Number(clean);
  return Number.isInteger(day) && day >= 1 && day <= 31 ? day : NaN;
};
const dayText = (day: number | undefined) => (day === undefined ? '' : String(day));

const moneyText = (minor: number | undefined, currency: string) => (minor === undefined ? '' : String(fromMinor(minor, currency)));

/**
 * The balance to save. Unchanged from what's shown keeps the old starting point (so transactions since
 * still count); a new amount starts again from now; an empty field stops tracking.
 */
const nextAnchor = (typed: number | null, shown: number | undefined, previous: BalanceAnchor | undefined): BalanceAnchor | undefined => {
  if (typed === null) return undefined;
  if (previous && typed === shown) return previous;
  return anchorNow(typed);
};

/**
 * Add or edit a bank account / credit card: a name, the last 4 digits and, optionally, the current
 * balance (amount owed and limit for a card). `currentBalance` is the running balance shown today.
 */
export function AccountSheet({ editing, onClose, currentBalance }: { editing: AccountEditing; onClose: () => void; currentBalance?: number }) {
  const user = useUser();
  const accounts = useAccounts();
  const currency = user.defaultCurrency;
  const symbol = getCurrency(currency).symbol;
  const existing = editing?.account;
  const kind = editing?.kind ?? 'bank';
  const card = kind === 'card';
  const shownBalance = existing?.balance ? currentBalance : undefined;
  const [name, setName] = useState(existing?.name ?? '');
  const [last4, setLast4] = useState(existing?.last4 ?? '');
  const [balance, setBalance] = useState(moneyText(shownBalance, currency));
  const [limit, setLimit] = useState(moneyText(existing?.creditLimit, currency));
  const [statementDay, setStatementDay] = useState(dayText(existing?.statementDay));
  const [dueDay, setDueDay] = useState(dayText(existing?.dueDay));
  const [error, setError] = useState<string | null>(null);
  const save = useSaveAccounts(onClose, setError);

  const changed =
    !existing ||
    name.trim() !== existing.name ||
    last4.trim() !== existing.last4 ||
    balance.trim() !== moneyText(shownBalance, currency) ||
    limit.trim() !== moneyText(existing.creditLimit, currency) ||
    statementDay.trim() !== dayText(existing.statementDay) ||
    dueDay.trim() !== dayText(existing.dueDay);

  const submit = () => {
    const typedBalance = parseMoney(balance, currency);
    const typedLimit = card ? parseMoney(limit, currency) : null;
    if (Number.isNaN(typedBalance) || Number.isNaN(typedLimit)) return setError('Enter a valid amount');
    const typedStatement = card ? parseDay(statementDay) : null;
    const typedDue = card ? parseDay(dueDay) : null;
    if (Number.isNaN(typedStatement) || Number.isNaN(typedDue)) return setError('Days must be between 1 and 31');
    const parsed = paymentAccountSchema.safeParse({
      id: existing?.id ?? Crypto.randomUUID(),
      kind,
      name,
      last4: last4.trim(),
      balance: nextAnchor(typedBalance, shownBalance, existing?.balance),
      creditLimit: typedLimit ?? undefined,
      statementDay: typedStatement ?? undefined,
      dueDay: typedDue ?? undefined,
    });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the details');
    if (!existing && accounts.length >= LIMITS.MAX_PAYMENT_ACCOUNTS) return setError(`You can save up to ${LIMITS.MAX_PAYMENT_ACCOUNTS} accounts`);
    setError(null);
    const next = existing ? accounts.map((a) => (a.id === existing.id ? parsed.data : a)) : [...accounts, parsed.data];
    save.mutate(next);
  };

  return (
    <Sheet
      visible={editing !== null}
      showClose={false}
      dragToDismiss
      title={existing ? `Edit ${ACCOUNT_KIND_LABEL[kind].toLowerCase()}` : `Add ${ACCOUNT_KIND_LABEL[kind].toLowerCase()}`}
      onClose={onClose}>
      <Field label="Name" value={name} onChangeText={setName} placeholder={card ? 'e.g. HDFC Regalia' : 'e.g. SBI Savings'} maxLength={40} />
      <Field
        label="Last 4 digits"
        value={last4}
        onChangeText={(v) => setLast4(v.replace(/\D/g, '').slice(0, 4))}
        placeholder="1234"
        keyboardType="number-pad"
        maxLength={4}
      />
      <Field
        label={card ? 'Amount owed now' : 'Current balance'}
        value={balance}
        onChangeText={setBalance}
        placeholder={`${symbol} Optional`}
        keyboardType="decimal-pad"
      />
      {card ? (
        <>
          <Field label="Card limit" value={limit} onChangeText={setLimit} placeholder={`${symbol} Optional`} keyboardType="decimal-pad" />
          <Row gap={spacing.md} style={{ alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}>
              <Field
                label="Statement day"
                value={statementDay}
                onChangeText={(v) => setStatementDay(v.replace(/\D/g, '').slice(0, 2))}
                placeholder="e.g. 20"
                keyboardType="number-pad"
                maxLength={2}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Field
                label="Due day"
                value={dueDay}
                onChangeText={(v) => setDueDay(v.replace(/\D/g, '').slice(0, 2))}
                placeholder="e.g. 12"
                keyboardType="number-pad"
                maxLength={2}
              />
            </View>
          </Row>
        </>
      ) : null}
      <ErrorText>{error}</ErrorText>
      <Button title="Save" loading={save.isPending} disabled={!changed} onPress={submit} />
      <View style={{ height: spacing.lg }} />
    </Sheet>
  );
}

/** Set or change cash in hand. `current` is today's running cash balance, if tracked. */
export function CashSheet({ visible, onClose, current }: { visible: boolean; onClose: () => void; current?: number }) {
  const user = useUser();
  const { setUser } = useAuth();
  const currency = user.defaultCurrency;
  const shown = user.cashBalance ? current : undefined;
  const [amount, setAmount] = useState(moneyText(shown, currency));
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (cashBalance: BalanceAnchor | null) => api.me.update({ cashBalance }),
    onSuccess: (updated) => {
      setUser(updated);
      onClose();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const submit = () => {
    const typed = parseMoney(amount, currency);
    if (Number.isNaN(typed)) return setError('Enter a valid amount');
    save.mutate(nextAnchor(typed, shown, user.cashBalance) ?? null);
  };

  return (
    <Sheet visible={visible} showClose={false} dragToDismiss title="Cash in hand" onClose={onClose}>
      <Field
        label="How much cash do you have?"
        value={amount}
        onChangeText={setAmount}
        placeholder={`${getCurrency(currency).symbol} 0`}
        keyboardType="decimal-pad"
      />
      <ErrorText>{error}</ErrorText>
      <Button title="Save" loading={save.isPending} disabled={amount.trim() === moneyText(shown, currency)} onPress={submit} />
      <View style={{ height: spacing.lg }} />
    </Sheet>
  );
}
