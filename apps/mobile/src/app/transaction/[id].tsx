import { Image } from 'expo-image';
import { Redirect, router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { popup } from '@/components/popup';
import { defaultPaymentMethod, fromMinor, paymentMethodsForUser, toMinor, type PaymentMethod, type TransactionType, LIMITS } from '@expense/shared';
import { AccountPicker, AmountInput, CategoryPicker, DateField } from '@/components/finance';
import { TransferFields } from '@/components/TransferFields';
import { AppText, Appear, Button, Chip, ErrorText, Field, Glass, Loading, Row, Screen, Section, Segmented } from '@/components/ui';
import { useCategories, useLocalQuery } from '@/hooks/data';
import { useCategorySuggestion } from '@/lib/categorySuggest';
import { accountsForMethod, defaultAccountId, useAccounts } from '@/lib/accounts';
import { trackFeature } from '@/lib/analytics';
import { errorMessage, isOffline } from '@/lib/api';
import { useUser } from '@/lib/auth';
import { createTransaction, getTransaction, updateTransaction, type LocalTransaction } from '@/lib/transactions';
import { pickAndUploadImage } from '@/lib/uploads';
import { radius, spacing } from '@/theme';

const METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  bank: 'Bank',
  other: 'Other',
};
const METHOD_ICON: Record<PaymentMethod, string> = {
  cash: 'cash',
  upi: 'qrcode-scan',
  card: 'credit-card-outline',
  bank: 'bank-outline',
  other: 'wallet-outline',
};

type Kind = TransactionType | 'transfer';

/** `new` adds a transaction (`?type=transfer` opens the Transfer tab); any other id edits that saved transaction. */
export default function TransactionForm() {
  const { id, type } = useLocalSearchParams<{ id: string; type?: string }>();
  if (id === 'new') return <TransactionFormBody initialKind={type === 'transfer' || type === 'income' ? type : 'expense'} />;
  return <EditTransactionForm id={id} />;
}

function EditTransactionForm({ id }: { id: string }) {
  const { data: tx } = useLocalQuery(() => getTransaction(id), [id]);
  if (tx === undefined) return <Loading />;
  if (!tx || tx.binned) return <Redirect href={{ pathname: '/transaction/view/[id]', params: { id } }} />;
  return <TransactionFormBody existing={tx} />;
}

function TransactionFormBody({ existing, initialKind = 'expense' }: { existing?: LocalTransaction; initialKind?: Kind }) {
  const user = useUser();
  const { categories } = useCategories();

  // Self transfers can only be added here; a saved transaction can't be turned into one.
  const [kind, setKind] = useState<Kind>(existing?.type ?? initialKind);
  const type: TransactionType = kind === 'income' ? 'income' : 'expense';
  const [maxDate] = useState(() => new Date(Date.now() + 86_400_000));
  const [amount, setAmount] = useState(existing ? String(fromMinor(existing.amount, existing.currency)) : '');
  const [pickedCategory, setPickedCategory] = useState<string | undefined>(existing?.categoryId);
  const [recipient, setRecipient] = useState(existing?.recipient ?? '');
  const [note, setNote] = useState(existing?.note ?? '');
  const [method, setMethod] = useState<PaymentMethod>(existing?.paymentMethod ?? defaultPaymentMethod(user));
  const savedAccounts = useAccounts();
  const accountOptions = useMemo(() => accountsForMethod(savedAccounts, method), [savedAccounts, method]);
  const [accountId, setAccountId] = useState(() => existing?.accountId ?? defaultAccountId(accountOptions));
  const [date, setDate] = useState(() => (existing ? new Date(existing.occurredAt) : new Date()));
  const [receiptUrl, setReceiptUrl] = useState<string | null>(existing?.receiptUrl ?? null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const currency = existing?.currency ?? user.defaultCurrency;
  const visibleCategories = useMemo(() => categories.filter((c) => c.type === type), [categories, type]);
  // Until a category is picked by hand, follow the one used last time for whoever is in "Paid To".
  const suggestion = useCategorySuggestion(recipient, type, visibleCategories);
  const categoryId = pickedCategory ?? suggestion;
  const paymentMethods = useMemo(() => paymentMethodsForUser(user, method), [user, method]);

  const save = async () => {
    const minor = toMinor(amount || '0', currency);
    if (minor <= 0) return setError('Enter an amount');
    if (minor > LIMITS.MAX_AMOUNT_MINOR) return setError('That amount is too large');
    if (!categoryId) return setError('Pick a category');
    setSaving(true);
    try {
      const input = {
        type,
        amount: minor,
        currency,
        categoryId,
        recipient: recipient.trim(),
        note: note.trim(),
        paymentMethod: method,
        accountId: accountOptions.some((a) => a.id === accountId) ? accountId : '',
        occurredAt: date.toISOString(),
        receiptUrl,
        tags: existing?.tags ?? [],
      };
      if (existing) {
        await updateTransaction(existing.clientId, input);
        trackFeature('transaction_edit');
      } else {
        await createTransaction(input);
        trackFeature('transaction_add');
      }
      router.back();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const attach = async (source: 'library' | 'camera') => {
    setUploading(true);
    try {
      const url = await pickAndUploadImage('receipt', source);
      if (url) {
        setReceiptUrl(url);
        trackFeature('receipt_upload');
      }
    } catch (err) {
      popup.error('Upload failed', isOffline(err) ? 'Receipts need an internet connection.' : errorMessage(err));
    } finally {
      setUploading(false);
    }
  };

  const chooseReceiptSource = () =>
    popup.menu({
      title: 'Add receipt',
      actions: [
        {
          label: 'Take photo',
          icon: 'camera-outline',
          onPress: () => void attach('camera'),
        },
        {
          label: 'Choose from library',
          icon: 'image-outline',
          onPress: () => void attach('library'),
        },
      ],
    });

  return (
    <Screen edges={['bottom']} contentStyle={{ paddingBottom: spacing.lg }}>
      <Stack.Screen options={{ title: existing ? 'Edit transaction' : 'Add transaction' }} />
      <Appear>
        <Glass blur style={{ padding: spacing.md, gap: spacing.xs }} rounded={radius.xl}>
          <Segmented<Kind>
            glass
            options={[
              { value: 'expense', label: 'Expense' },
              { value: 'income', label: 'Income' },
              ...(existing ? [] : [{ value: 'transfer' as const, label: 'Transfer' }]),
            ]}
            value={kind}
            onChange={(k) => {
              if (k === kind) return;
              setKind(k);
              setPickedCategory(undefined);
              setError(null);
            }}
          />
          <AmountInput value={amount} onChange={setAmount} currency={currency} autoFocus={!existing} />
        </Glass>
      </Appear>

      {kind === 'transfer' ? (
        <TransferFields amount={amount} currency={currency} />
      ) : (
        <>
          <Appear index={1}>
            <CategoryPicker
              key={type}
              categories={visibleCategories}
              value={categoryId}
              onChange={setPickedCategory}
              hint={
                !pickedCategory && suggestion ? (
                  <AppText variant="caption" muted>
                    Picked from the last time you {type === 'income' ? 'were paid by' : 'paid'} {recipient.trim()}
                  </AppText>
                ) : null
              }
            />
          </Appear>

          <Appear index={2} style={{ gap: spacing.lg }}>
            <Field label="Paid To" value={recipient} onChangeText={setRecipient} placeholder="Recipient name" maxLength={LIMITS.MAX_RECIPIENT_LENGTH} />
            <Field label="Note" value={note} onChangeText={setNote} placeholder="What was it for?" maxLength={280} />

            <Section title={type === 'income' ? 'Received via' : 'Paid with'}>
              <Row>
                {paymentMethods.map((m) => (
                  <Chip
                    key={m}
                    label={METHOD_LABEL[m]}
                    icon={METHOD_ICON[m]}
                    selected={method === m}
                    onPress={() => {
                      if (m === method) return;
                      setMethod(m);
                      setAccountId(defaultAccountId(accountsForMethod(savedAccounts, m)));
                    }}
                    style={{
                      flex: 1,
                      justifyContent: 'center',
                      paddingHorizontal: spacing.sm,
                    }}
                  />
                ))}
              </Row>
            </Section>

            <AccountPicker accounts={accountOptions} value={accountId} onChange={setAccountId} />

            <DateField label="Date" value={date} onChange={setDate} maximumDate={maxDate} />

            <View style={{ gap: spacing.sm }}>
              <Section title="Receipt">
                {receiptUrl ? (
                  <View style={{ gap: spacing.sm }}>
                    <Image
                      source={{ uri: receiptUrl }}
                      style={{
                        width: '100%',
                        height: 200,
                        borderRadius: radius.lg,
                      }}
                      contentFit="cover"
                    />
                    <Button title="Remove receipt" variant="ghost" compact onPress={() => setReceiptUrl(null)} />
                  </View>
                ) : (
                  <Button title="Attach receipt" icon="camera-outline" variant="glass" loading={uploading} onPress={chooseReceiptSource} />
                )}
              </Section>
              <ErrorText>{error}</ErrorText>
              <Button title={existing ? 'Save changes' : 'Save'} icon="check" onPress={save} loading={saving} />
            </View>
          </Appear>
        </>
      )}
    </Screen>
  );
}
