import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { AccountSheet, useSaveAccounts, type AccountEditing } from '@/components/AccountSheet';
import { InfoLabel, OFFLINE_NOTE } from '@/components/InfoLabel';
import { PaymentCard } from '@/components/PaymentCard';
import { popup } from '@/components/popup';
import { formatMoney } from '@expense/shared';
import { AppText, Appear, BackdropSlice, Banner, Button, Card, Divider, ProgressBar, Row, Screen, TAB_BAR_FADE } from '@/components/ui';
import { ACCOUNT_KIND_LABEL, accountLabel, nextCardDue, ordinalDay, useAccounts } from '@/lib/accounts';
import { useUser } from '@/lib/auth';
import { useBalances } from '@/lib/balances';
import { formatDate } from '@/lib/dates';
import { spacing, useTheme } from '@/theme';

const dueText = (dueDay: number) => {
  const { due, daysLeft } = nextCardDue(dueDay);
  const when = daysLeft === 0 ? 'today' : daysLeft === 1 ? 'tomorrow' : `in ${daysLeft} days`;
  return `${formatDate(due.toISOString())} (${when})`;
};

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <Row style={{ paddingVertical: 6 }}>
      <AppText muted style={{ flex: 1 }}>
        {label}
      </AppText>
      <AppText style={{ flex: 2, textAlign: 'right', fontWeight: '500' }}>{value}</AppText>
    </Row>
  );
}

/** A saved bank account or credit card, shown as a payment card with Edit and Remove. */
export default function AccountView() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useUser();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const accounts = useAccounts();
  const { balances, transfersMissing } = useBalances();
  const [editing, setEditing] = useState<AccountEditing>(null);
  const [screenHeight, setScreenHeight] = useState(0);
  const remove = useSaveAccounts(
    () => router.back(),
    (msg) => popup.error('Couldn’t remove', msg),
  );

  const account = accounts.find((a) => a.id === id);
  if (!account) {
    return (
      <Screen edges={['bottom']}>
        <Banner icon="alert-circle-outline" tone="warning" text="This account was removed." />
      </Screen>
    );
  }

  const currency = user.defaultCurrency;
  const card = account.kind === 'card';
  const balance = balances.get(account.id);
  const fmt = (n: number) => formatMoney(n, currency);
  const usedTone =
    balance?.usedPercent === undefined ? colors.primary : balance.usedPercent >= 90 ? colors.danger : balance.usedPercent >= 70 ? colors.warning : colors.primary;
  const openEdit = () => setEditing({ kind: account.kind, account });

  const confirmRemove = () =>
    popup.confirm({
      title: `Remove ${accountLabel(account)}?`,
      message: 'Past transactions keep their amounts; they just won’t show this account any more.',
      icon: 'trash-can-outline',
      confirmLabel: 'Remove',
      destructive: true,
      onConfirm: () => remove.mutate(accounts.filter((a) => a.id !== account.id)),
    });

  return (
    <View style={{ flex: 1 }} onLayout={(e) => setScreenHeight(e.nativeEvent.layout.height)}>
      <Stack.Screen options={{ title: ACCOUNT_KIND_LABEL[account.kind] }} />
      <Screen edges={[]} contentStyle={{ gap: spacing.lg, paddingBottom: 54 + spacing.sm * 2 + TAB_BAR_FADE + spacing.lg + insets.bottom }}>
        <Appear>
          <PaymentCard
            account={account}
            holder={user.name}
            balance={balance ? { label: card ? 'OWED' : 'BALANCE', value: fmt(balance.amount) } : undefined}
          />
        </Appear>

        <Appear index={1}>
          <Card style={{ gap: spacing.sm }}>
            {balance && account.balance ? (
              <>
                <InfoLabel
                  label={card ? 'Amount owed' : 'Balance'}
                  info={
                    (card
                      ? `Starts from what you entered on ${formatDate(account.balance.asOf)}. Card spending since then adds to it; refunds and payments to the card (self transfers into it) lower it.`
                      : `Starts from the balance you entered on ${formatDate(account.balance.asOf)}. Income, spending and self transfers since then keep it up to date.`) +
                    (transfersMissing ? OFFLINE_NOTE : '')
                  }
                />
                <AppText variant="display" color={!card && balance.amount < 0 ? colors.danger : colors.text} style={{ fontVariant: ['tabular-nums'] }}>
                  {fmt(balance.amount)}
                </AppText>
                {card && balance.available !== undefined && account.creditLimit ? (
                  <View style={{ gap: spacing.xs }}>
                    <ProgressBar percent={Math.min(100, balance.usedPercent ?? 0)} height={10} color={usedTone} />
                    <Row>
                      <AppText variant="caption" muted style={{ flex: 1 }}>
                        {fmt(Math.max(0, balance.available))} available
                      </AppText>
                      <AppText variant="caption" muted>
                        {fmt(account.creditLimit)} limit
                      </AppText>
                    </Row>
                  </View>
                ) : null}
              </>
            ) : (
              <>
                <AppText variant="subheading">{card ? 'Track what you owe' : 'Track your balance'}</AppText>
                <AppText muted>
                  {card
                    ? 'Enter what you owe on this card today, and its limit. Card spending and payments will keep it up to date.'
                    : 'Enter this account’s balance today. Transactions and self transfers will keep it up to date.'}
                </AppText>
                <Button title={card ? 'Add amount owed' : 'Add balance'} variant="glass" color={colors.primary} onPress={openEdit} />
              </>
            )}
          </Card>
        </Appear>

        <Appear index={2}>
          <Card style={{ gap: spacing.xs }}>
            <AppText variant="subheading" style={{ marginBottom: spacing.xs }}>
              {account.kind === 'card' ? 'Card details' : 'Account details'}
            </AppText>
            <DetailRow label="Name" value={account.name} />
            <DetailRow label="Type" value={account.kind === 'card' ? 'Credit card' : 'Bank account (debit)'} />
            <Divider />
            <DetailRow label="Last 4 digits" value={account.last4 || '—'} />
            {card ? (
              <>
                <Divider />
                <DetailRow label="Card limit" value={account.creditLimit ? fmt(account.creditLimit) : '—'} />
                <DetailRow label="Statement day" value={account.statementDay ? `${ordinalDay(account.statementDay)} of the month` : '—'} />
                <DetailRow label="Due day" value={account.dueDay ? `${ordinalDay(account.dueDay)} of the month` : '—'} />
                {account.dueDay ? <DetailRow label="Next bill due" value={dueText(account.dueDay)} /> : null}
              </>
            ) : null}
          </Card>
        </Appear>
      </Screen>

      <SafeAreaView
        edges={['bottom']}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: spacing.lg, paddingTop: TAB_BAR_FADE, paddingBottom: spacing.sm }}>
        <BackdropSlice fade={TAB_BAR_FADE} screenHeight={screenHeight || undefined} />
        <Row style={{ gap: spacing.sm }}>
          <Button title="Edit" variant="glass" color={colors.primary} style={{ flex: 1 }} onPress={openEdit} />
          <Button title="Remove" variant="glass" color={colors.danger} style={{ flex: 1 }} loading={remove.isPending} onPress={confirmRemove} />
        </Row>
      </SafeAreaView>

      <AccountSheet key={editing ? `edit-${account.id}` : 'closed'} editing={editing} currentBalance={balance?.amount} onClose={() => setEditing(null)} />
    </View>
  );
}
