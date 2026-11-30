import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Switch, View } from 'react-native';
import { popup } from '@/components/popup';
import { qk } from '@expense/api-client';
import { RECURRING_FREQUENCY_VALUES, formatMoney, toMinor, type RecurringFrequency, type RecurringRuleDTO } from '@expense/shared';
import { AmountInput, CategoryPicker, DateField } from '@/components/finance';
import {
  AppText,
  BottomBar,
  Button,
  Card,
  CategoryIcon,
  Chip,
  EmptyState,
  ErrorState,
  ErrorText,
  Field,
  IconButton,
  Loading,
  Row,
  Screen,
  Section,
  Sheet,
} from '@/components/ui';
import { UNKNOWN_CATEGORY, useCategories } from '@/hooks/data';
import { trackFeature } from '@/lib/analytics';
import { api, errorMessage, showError } from '@/lib/api';
import { useUser } from '@/lib/auth';
import { formatDate } from '@/lib/dates';
import { useSubscriptionSuggestions } from '@/lib/subscriptions';
import { SubscriptionCard } from '@/components/SubscriptionCard';
import { spacing, useTheme } from '@/theme';

const FREQ_LABEL: Record<RecurringFrequency, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' };

export default function Recurring() {
  const user = useUser();
  const { colors } = useTheme();
  const queryClient = useQueryClient();
  const { byId } = useCategories();
  const rules = useQuery({ queryKey: qk.recurring, queryFn: api.recurring.list });
  const [creating, setCreating] = useState(false);
  const subscriptions = useSubscriptionSuggestions();

  const invalidate = () => queryClient.invalidateQueries({ queryKey: qk.recurring });
  const toggle = useMutation({
    mutationFn: (r: RecurringRuleDTO) => api.recurring.update(r._id, { active: !r.active }),
    onSuccess: invalidate,
    onError: (err) => showError(err),
  });
  const remove = useMutation({ mutationFn: (id: string) => api.recurring.remove(id), onSuccess: invalidate, onError: (err) => showError(err) });

  if (rules.isLoading) return <Loading />;
  if (rules.error) return <ErrorState message={errorMessage(rules.error)} onRetry={() => void rules.refetch()} />;

  return (
    <View style={{ flex: 1 }}>
      <Screen edges={[]} contentStyle={{ flexGrow: 1, paddingBottom: spacing.lg }}>
        {subscriptions.suggestions.length ? (
          <Section title="Looks like subscriptions">
            {subscriptions.suggestions.map((s) => (
              <SubscriptionCard
                key={s.key}
                suggestion={s}
                accepting={subscriptions.accept.isPending && subscriptions.accept.variables?.key === s.key}
                onAccept={() => subscriptions.accept.mutate(s, { onError: (err) => showError(err) })}
                onDismiss={() => subscriptions.dismiss(s.key)}
              />
            ))}
          </Section>
        ) : null}
        {rules.data?.length ? (
          rules.data.map((r) => {
            const cat = byId.get(r.template.categoryId) ?? UNKNOWN_CATEGORY;
            return (
              <Card key={r._id}>
                <Row>
                  <CategoryIcon icon={cat.icon} color={cat.color} size={36} />
                  <View style={{ flex: 1 }}>
                    <AppText variant="subheading">{r.template.recipient || r.template.note || cat.name}</AppText>
                    <AppText variant="caption" muted>
                      {formatMoney(r.template.amount, user.defaultCurrency)} · {FREQ_LABEL[r.frequency]}
                      {r.active ? ` · next ${formatDate(r.nextRunAt)}` : ' · paused'}
                    </AppText>
                  </View>
                  <Switch value={r.active} onValueChange={() => toggle.mutate(r)} trackColor={{ true: colors.primary }} />
                  <IconButton
                    icon="trash-can-outline"
                    label="Delete"
                    onPress={() =>
                      popup.confirm({
                        title: 'Delete recurring rule?',
                        message: 'Transactions already created are kept.',
                        icon: 'trash-can-outline',
                        confirmLabel: 'Delete',
                        destructive: true,
                        onConfirm: () => remove.mutate(r._id),
                      })
                    }
                  />
                </Row>
              </Card>
            );
          })
        ) : (
          <View style={{ flex: 1, justifyContent: 'center' }}>
            <EmptyState icon="calendar-sync" title="Nothing is Here" message="No recurring transactions yet." />
          </View>
        )}
      </Screen>
      <BottomBar>
        <Button title="Add recurring" icon="plus" onPress={() => setCreating(true)} />
      </BottomBar>
      {creating ? <NewRuleSheet onClose={() => setCreating(false)} /> : null}
    </View>
  );
}

function NewRuleSheet({ onClose }: { onClose: () => void }) {
  const user = useUser();
  const queryClient = useQueryClient();
  const { categories } = useCategories();
  const [type, setType] = useState<'expense' | 'income'>('expense');
  const [amount, setAmount] = useState('');
  const [categoryId, setCategoryId] = useState<string>();
  // A category belongs to one type, so switching type clears the pick.
  const pickType = (t: 'expense' | 'income') => {
    if (t === type) return;
    setType(t);
    setCategoryId(undefined);
  };
  const [note, setNote] = useState('');
  const [frequency, setFrequency] = useState<RecurringFrequency>('monthly');
  const [startDate, setStartDate] = useState(new Date());
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => {
      const minor = toMinor(amount || '0', user.defaultCurrency);
      if (minor <= 0) throw new Error('Enter an amount');
      if (!categoryId) throw new Error('Pick a category');
      return api.recurring.create({
        template: { type, amount: minor, categoryId, note: note.trim() },
        frequency,
        startDate: startDate.toISOString(),
      });
    },
    onSuccess: () => {
      trackFeature('recurring_create');
      void queryClient.invalidateQueries({ queryKey: qk.recurring });
      onClose();
    },
    onError: (err) => setError(errorMessage(err)),
  });

  return (
    <Sheet visible title="New recurring" onClose={onClose}>
      <Row>
        <Chip label="Expense" selected={type === 'expense'} onPress={() => pickType('expense')} />
        <Chip label="Income" selected={type === 'income'} onPress={() => pickType('income')} />
      </Row>
      <AmountInput value={amount} onChange={setAmount} currency={user.defaultCurrency} />
      <Field label="Note" value={note} onChangeText={setNote} placeholder="e.g. Netflix" />
      <Section title="Repeats">
        <Row style={{ flexWrap: 'wrap' }}>
          {RECURRING_FREQUENCY_VALUES.map((f) => (
            <Chip key={f} label={FREQ_LABEL[f]} selected={frequency === f} onPress={() => setFrequency(f)} />
          ))}
        </Row>
      </Section>
      <DateField label="Starts" value={startDate} onChange={setStartDate} />
      <CategoryPicker key={type} categories={categories.filter((c) => c.type === type)} value={categoryId} onChange={setCategoryId} />
      <ErrorText>{error}</ErrorText>
      <Button title="Create" onPress={() => create.mutate()} loading={create.isPending} />
    </Sheet>
  );
}
