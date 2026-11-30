import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, Linking, Platform, Pressable, View } from 'react-native';
import { FlatList, RefreshControl } from 'react-native-gesture-handler';
import { popup } from '@/components/popup';
import { SafeAreaView } from 'react-native-safe-area-context';
import { qk } from '@expense/api-client';
import type { BankTxnStatus, CategoryDTO } from '@expense/shared';
import { BankTxnRow, SwipeableBankTxnRow, SwipeableIgnoredBankTxnRow } from '@/components/BankTxnRow';
import { TabHeader } from '@/components/TabHeader';
import { AppText, Backdrop, Banner, Button, Card, CategoryIcon, EmptyState, ErrorState, Icon, Loading, Row, Segmented, useTabBarInset } from '@/components/ui';
import { useCategories } from '@/hooks/data';
import { useAccounts } from '@/lib/accounts';
import { trackFeature } from '@/lib/analytics';
import { api, errorMessage, showError } from '@/lib/api';
import { saveBankAsTransaction } from '@/lib/bankLink';
import { isSmsImportEnabled, requestSmsPermission, RESYNC_DAYS, resyncBankSms, scanBankSms, SMS_ACCESS_KEY, smsImportSupported } from '@/lib/bankSms';
import { radius, spacing, useTheme } from '@/theme';

const TABS: { value: BankTxnStatus; label: string }[] = [
  { value: 'pending', label: 'Unmarked' },
  { value: 'linked', label: 'Marked' },
  { value: 'ignored', label: 'Ignored' },
];

const EMPTY_MESSAGE: Record<BankTxnStatus, string> = {
  pending: 'No New Transactions',
  linked: 'No Marked Transactions Yet',
  ignored: 'No Ignored Transactions',
};

type SetupState = 'unsupported' | 'off' | 'on';

/** One-tap save with the category learned for this payee, shown on unmarked rows that have one. */
function QuickConfirm({ category, onPress }: { category: CategoryDTO; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={`Save as ${category.name}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        maxWidth: 140,
        paddingHorizontal: spacing.sm,
        paddingVertical: 4,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: `${category.color}66`,
        backgroundColor: `${category.color}1F`,
        opacity: pressed ? 0.6 : 1,
      })}>
      <Icon name="check" size={14} color={category.color} />
      <AppText variant="caption" numberOfLines={1} color={category.color} style={{ fontWeight: '700', flexShrink: 1 }}>
        {category.name}
      </AppText>
    </Pressable>
  );
}

const listQuery = (status: BankTxnStatus) => ({
  queryKey: qk.bankTransactions(status),
  queryFn: ({ pageParam }: { pageParam: string | undefined }) => api.bank.list({ status, cursor: pageParam }),
  initialPageParam: undefined as string | undefined,
});

export default function BankInbox() {
  const { colors } = useTheme();
  const tabInset = useTabBarInset();
  const queryClient = useQueryClient();
  const { byId: categoryById } = useCategories();
  const accounts = useAccounts();
  const [status, setStatus] = useState<BankTxnStatus>('pending');
  const [refreshing, setRefreshing] = useState(false);
  const [resyncing, setResyncing] = useState(false);

  const list = useInfiniteQuery({ ...listQuery(status), getNextPageParam: (last) => last.nextCursor ?? undefined });

  // Load every section up front so switching between them shows cached data instead of a spinner.
  useEffect(() => {
    for (const t of TABS) void queryClient.prefetchInfiniteQuery(listQuery(t.value));
  }, [queryClient]);

  const smsSetup = useQuery({
    queryKey: SMS_ACCESS_KEY,
    queryFn: (): SetupState => (!smsImportSupported ? 'unsupported' : isSmsImportEnabled() ? 'on' : 'off'),
  });
  const setup: SetupState | 'loading' = smsSetup.data ?? 'loading';

  // Access may have been granted in system Settings while the app was in the background.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void queryClient.invalidateQueries({ queryKey: SMS_ACCESS_KEY });
    });
    return () => sub.remove();
  }, [queryClient]);

  const scan = async () => {
    try {
      const added = await scanBankSms();
      await queryClient.invalidateQueries({ queryKey: qk.bankAll });
      return added;
    } catch (err) {
      showError(err, "Couldn't read bank SMS");
      return 0;
    }
  };

  /** Re-reads the last 60 days of SMS, not just what arrived since the last scan. */
  const resync = async () => {
    setResyncing(true);
    try {
      const added = await resyncBankSms();
      await queryClient.invalidateQueries({ queryKey: qk.bankAll });
      trackFeature('bank_sms_resync');
      if (added > 0) popup.success(`Found ${added} new bank transaction${added > 1 ? 's' : ''}`);
      else popup.alert('You’re up to date', `No new bank transactions in the last ${RESYNC_DAYS} days of SMS.`);
    } catch (err) {
      showError(err, "Couldn't read bank SMS");
    } finally {
      setResyncing(false);
    }
  };

  const enable = async () => {
    const result = await requestSmsPermission();
    if (result === 'blocked') {
      popup.confirm({
        title: 'SMS access is off',
        message: 'Allow SMS access for this app in Settings to import bank transactions.',
        icon: 'message-text-lock-outline',
        confirmLabel: 'Open settings',
        onConfirm: () => void Linking.openSettings(),
      });
      return;
    }
    if (result !== 'granted') return;
    trackFeature('bank_sms_enabled');
    await smsSetup.refetch();
    const added = await scan();
    if (added === 0) popup.alert('No bank transactions found', 'We looked at the last 60 days of SMS. New bank alerts will show up here as they arrive.', 'warning');
  };

  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const pending = list.data?.pages[0]?.pending ?? 0;

  const header = (
    <View style={{ gap: spacing.md, marginBottom: spacing.md }}>
      <TabHeader title="Bank Transaction" />
      {pending && status === 'pending' ? <Banner icon="bank-transfer" text={`${pending} bank transaction${pending > 1 ? 's' : ''} to review`} /> : null}
      {setup === 'unsupported' && Platform.OS !== 'android' ? (
        <Banner icon="information-outline" text="Bank SMS can only be read on Android. Transactions imported on your Android phone show up here too." />
      ) : null}
      {setup === 'unsupported' && Platform.OS === 'android' ? (
        // Android but no SMS module: Expo Go, or an old build made before SMS import existed.
        <Banner
          icon="information-outline"
          text="Reading bank SMS (and Resync messages) needs the installed app. It isn't available in Expo Go. Transactions imported there still show up here."
        />
      ) : null}
      <Segmented
        options={TABS}
        value={status}
        onChange={setStatus}
      />
      {setup === 'on' ? (
        <Button title="Resync messages" icon="message-sync" variant="glass" color={colors.primary} compact loading={resyncing} onPress={() => void resync()} />
      ) : null}
    </View>
  );

  if (setup === 'off') {
    return (
      <View style={{ flex: 1 }}>
        <Backdrop />
        <SafeAreaView edges={['top']} style={{ flex: 1, padding: spacing.lg, paddingBottom: tabInset + spacing.lg }}>
          <TabHeader title="Bank Transaction" />
          <View style={{ flex: 1, justifyContent: 'center' }}>
            <EnableCard onEnable={enable} />
          </View>
        </SafeAreaView>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Backdrop />
      <SafeAreaView edges={['top']} style={{ flex: 1 }}>
          <FlatList
            data={items}
            keyExtractor={(t) => t._id}
            contentContainerStyle={{ flexGrow: 1, padding: spacing.lg, paddingBottom: tabInset + spacing.lg }}
            showsVerticalScrollIndicator={false}
            directionalLockEnabled
            windowSize={7}
            initialNumToRender={8}
            maxToRenderPerBatch={8}
            ListHeaderComponent={header}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={async () => {
                  setRefreshing(true);
                  try {
                    if (setup === 'on') await scan();
                    else await queryClient.invalidateQueries({ queryKey: qk.bankAll });
                  } finally {
                    setRefreshing(false);
                  }
                }}
                tintColor={colors.primary}
                colors={[colors.primary]}
              />
            }
            onEndReached={() => list.hasNextPage && void list.fetchNextPage()}
            ListEmptyComponent={
              list.isLoading || setup === 'loading' ? (
                <Loading />
              ) : list.error ? (
                <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
              ) : (
                <EmptyState icon="bank-outline" title="Nothing is Here" message={EMPTY_MESSAGE[status]} />
              )
            }
            renderItem={({ item, index }) => {
              const first = index === 0;
              const last = index === items.length - 1;
              const open = () => router.push({ pathname: '/bank/[id]', params: { id: item._id } });
              const corners = {
                borderTopLeftRadius: first ? radius.lg : 0,
                borderTopRightRadius: first ? radius.lg : 0,
                borderBottomLeftRadius: last ? radius.lg : 0,
                borderBottomRightRadius: last ? radius.lg : 0,
              } as const;
              const shell = {
                paddingHorizontal: spacing.md,
                backgroundColor: colors.surface,
                borderColor: colors.border,
                borderLeftWidth: 1,
                borderRightWidth: 1,
                borderTopWidth: first ? 1 : 0,
                borderBottomWidth: last ? 1 : 0,
              };

              const dropFrom = (key: ReturnType<typeof qk.bankTransactions>) => {
                queryClient.setQueriesData({ queryKey: key }, (old) => {
                  if (!old || typeof old !== 'object' || !('pages' in old)) return old;
                  const data = old as NonNullable<typeof list.data>;
                  return {
                    ...data,
                    pages: data.pages.map((page) => ({
                      ...page,
                      items: page.items.filter((t) => t._id !== item._id),
                      pending: key[2] === 'pending' ? Math.max(0, (page.pending ?? 1) - 1) : page.pending,
                    })),
                  };
                });
              };

              const ignore = async () => {
                dropFrom(qk.bankTransactions('pending'));
                try {
                  await api.bank.ignore(item._id);
                  await queryClient.invalidateQueries({ queryKey: qk.bankAll });
                } catch (err) {
                  await queryClient.invalidateQueries({ queryKey: qk.bankAll });
                  popup.error("Couldn't ignore", errorMessage(err));
                }
              };

              const restore = async () => {
                dropFrom(qk.bankTransactions('ignored'));
                try {
                  await api.bank.restore(item._id);
                  await queryClient.invalidateQueries({ queryKey: qk.bankAll });
                } catch (err) {
                  await queryClient.invalidateQueries({ queryKey: qk.bankAll });
                  popup.error("Couldn't restore", errorMessage(err));
                }
              };

              const remove = async () => {
                dropFrom(qk.bankTransactions('ignored'));
                try {
                  await api.bank.remove(item._id);
                  await queryClient.invalidateQueries({ queryKey: qk.bankAll });
                } catch (err) {
                  await queryClient.invalidateQueries({ queryKey: qk.bankAll });
                  popup.error("Couldn't delete", errorMessage(err));
                }
              };

              const suggested = item.suggestion ? categoryById.get(item.suggestion.categoryId) : undefined;
              const confirm = async () => {
                if (!suggested) return;
                dropFrom(qk.bankTransactions('pending'));
                try {
                  await saveBankAsTransaction(item, { categoryId: suggested._id }, accounts);
                  trackFeature('bank_txn_quick_confirm');
                  await queryClient.invalidateQueries({ queryKey: qk.bankAll });
                } catch (err) {
                  await queryClient.invalidateQueries({ queryKey: qk.bankAll });
                  popup.error("Couldn't save", errorMessage(err));
                }
              };

              return status === 'pending' ? (
                <SwipeableBankTxnRow
                  item={item}
                  onPress={open}
                  onIgnore={ignore}
                  onMark={open}
                  shellStyle={shell}
                  corners={corners}
                  accessory={suggested ? <QuickConfirm category={suggested} onPress={() => void confirm()} /> : undefined}
                />
              ) : status === 'ignored' ? (
                <SwipeableIgnoredBankTxnRow item={item} onPress={open} onRestore={restore} onDelete={remove} shellStyle={shell} corners={corners} />
              ) : (
                <View style={[shell, corners, { overflow: 'hidden' }]}>
                  <BankTxnRow item={item} onPress={open} />
                </View>
              );
            }}
          />
      </SafeAreaView>
    </View>
  );
}

function EnableCard({ onEnable }: { onEnable: () => Promise<void> }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const points = [
    { icon: 'message-text-outline', text: 'Finds debit and credit alerts from any bank in your SMS.' },
    { icon: 'shield-lock-outline', text: 'Messages are read on this phone. Only the amount, date, bank and who it was with are saved.' },
    { icon: 'gesture-tap', text: 'You decide what each one is: an expense, income, or a room payment.' },
  ];
  return (
    <Card style={{ gap: spacing.md }}>
      <Row gap={spacing.md}>
        <CategoryIcon icon="bank-transfer" color={colors.primary} size={44} square />
        <View style={{ flex: 1 }}>
          <AppText variant="subheading">Import from bank SMS</AppText>
          <AppText variant="caption" muted>
            Never miss a UPI or card payment again
          </AppText>
        </View>
      </Row>
      {points.map((p) => (
        <Row key={p.icon} style={{ alignItems: 'flex-start' }}>
          <CategoryIcon icon={p.icon} color={colors.textMuted} size={28} />
          <AppText muted style={{ flex: 1 }}>
            {p.text}
          </AppText>
        </Row>
      ))}
      <Button
        title="Allow SMS access"
        icon="message-lock-outline"
        loading={busy}
        onPress={async () => {
          setBusy(true);
          try {
            await onEnable();
          } finally {
            setBusy(false);
          }
        }}
      />
    </Card>
  );
}
