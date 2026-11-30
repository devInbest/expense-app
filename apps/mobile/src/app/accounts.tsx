import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { CASH_ACCOUNT_ID, formatMoney, isUpiNumber, type PaymentAccount, type PaymentAccountKind } from '@expense/shared';
import { AccountSheet, CashSheet, type AccountEditing } from '@/components/AccountSheet';
import { InfoLabel, OFFLINE_NOTE } from '@/components/InfoLabel';
import { AppText, Appear, Card, Divider, Glass, ListItem, Screen, Section } from '@/components/ui';
import { ACCOUNT_KIND_ICON, ACCOUNT_KIND_LABEL, useAccounts } from '@/lib/accounts';
import { useUser } from '@/lib/auth';
import { netBalance, useBalances, type AccountBalance } from '@/lib/balances';
import { cardThemeFor } from '@/lib/cardThemes';
import { radius, spacing, useTheme } from '@/theme';

/** Right-hand amount on an account row: the balance, or what's owed on a card. */
function BalanceText({ balance, card, currency }: { balance?: AccountBalance; card: boolean; currency: string }) {
  const { colors } = useTheme();
  if (!balance) return null;
  return (
    <View style={{ alignItems: 'flex-end' }}>
      <AppText style={{ fontWeight: '700', fontVariant: ['tabular-nums'] }} color={!card && balance.amount < 0 ? colors.danger : colors.text}>
        {formatMoney(balance.amount, currency)}
      </AppText>
      {card ? (
        <AppText variant="caption" muted>
          owed
        </AppText>
      ) : null}
    </View>
  );
}

export default function AccountsScreen() {
  const user = useUser();
  const { colors } = useTheme();
  const accounts = useAccounts();
  const { balances, transfersMissing } = useBalances();
  const [editing, setEditing] = useState<AccountEditing>(null);
  const [cashOpen, setCashOpen] = useState(false);
  const currency = user.defaultCurrency;
  const net = netBalance(balances, accounts);
  const cash = balances.get(CASH_ACCOUNT_ID);

  const subtitleFor = (a: PaymentAccount) => {
    const ending = a.last4 ? `Ending in ${a.last4}` : 'Add the last 4 digits';
    return a.balance ? ending : `${ending} · Add balance`;
  };

  const group = (kind: PaymentAccountKind, title: string, emptyText: string, index: number) => {
    const list = accounts.filter((a) => a.kind === kind);
    return (
      <Appear index={index}>
        <Section title={title}>
          <Card style={{ paddingVertical: spacing.xs, gap: 0 }}>
            {list.map((a, i) => (
              <View key={a.id}>
                {i ? <Divider /> : null}
                <ListItem
                  icon={ACCOUNT_KIND_ICON[kind]}
                  iconColor={cardThemeFor(a).from}
                  title={a.name}
                  subtitle={subtitleFor(a)}
                  right={<BalanceText balance={balances.get(a.id)} card={kind === 'card'} currency={currency} />}
                  onPress={() => router.push({ pathname: '/account/[id]', params: { id: a.id } })}
                />
              </View>
            ))}
            {list.length ? <Divider /> : null}
            <ListItem icon="plus" title={`Add ${ACCOUNT_KIND_LABEL[kind].toLowerCase()}`} subtitle={list.length ? undefined : emptyText} onPress={() => setEditing({ kind })} />
          </Card>
        </Section>
      </Appear>
    );
  };

  return (
    <Screen edges={['bottom']} contentStyle={{ gap: spacing.lg, paddingBottom: spacing.lg }}>
      <Appear>
        <Glass blur rounded={radius.xl} style={{ padding: spacing.lg, gap: spacing.xs }}>
          <InfoLabel
            label="Net balance"
            info={
              'Your cash and bank balances minus what you owe on credit cards. Only accounts with a balance added are counted.' +
              (transfersMissing ? OFFLINE_NOTE : '')
            }
          />
          {net === null ? (
            <AppText muted>Add the current balance to an account or your cash to see your total here.</AppText>
          ) : (
            <AppText variant="display" color={net < 0 ? colors.danger : colors.text} style={{ fontVariant: ['tabular-nums'] }}>
              {formatMoney(net, currency)}
            </AppText>
          )}
        </Glass>
      </Appear>

      <Appear index={1}>
        <Section title="Cash">
          <Card>
            <ListItem
              icon="cash"
              title="Cash"
              subtitle={cash ? undefined : 'Add cash in hand'}
              right={<BalanceText balance={cash} card={false} currency={currency} />}
              onPress={() => setCashOpen(true)}
            />
          </Card>
        </Section>
      </Appear>

      {group('bank', 'Bank accounts', 'Pick which account a bank payment came from', 2)}
      {group('card', 'Credit cards', 'Pick which card a card payment was made with', 3)}

      <Appear index={4}>
        <Section title="UPI">
          <Card>
            <ListItem
              icon="qrcode"
              title="UPI ID"
              subtitle={!user.upiId ? 'Add so room members can pay you' : isUpiNumber(user.upiId) ? 'Change to a UPI ID so members can pay you directly' : user.upiId}
              onPress={() => router.push('/upi')}
            />
          </Card>
        </Section>
      </Appear>

      <AccountSheet key={editing ? (editing.account?.id ?? `new-${editing.kind}`) : 'closed'} editing={editing} onClose={() => setEditing(null)} />
      <CashSheet key={cashOpen ? 'cash-open' : 'cash-closed'} visible={cashOpen} current={cash?.amount} onClose={() => setCashOpen(false)} />
    </Screen>
  );
}
