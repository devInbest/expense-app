import * as Crypto from 'expo-crypto';
import type { BankTransactionDTO, CreateTransactionInput, PaymentAccount } from '@expense/shared';
import { accountsForMethod, defaultAccountId } from './accounts';
import { api } from './api';
import { applyServerIfClean, emitTransactionsChanged } from './transactions';

export interface BankAsTransactionFields {
  categoryId: string;
  /** Defaults to the SMS amount. */
  amount?: number;
  recipient?: string;
  note?: string;
  /** Saved bank account / card it was paid from; `undefined` picks the one matching the SMS digits. */
  accountId?: string;
  /** Lets a form keep the same id across retries. */
  clientId?: string;
}

/** The saved account the SMS was sent about, matched by its masked digits. */
export const smsAccountId = (item: BankTransactionDTO, accounts: PaymentAccount[]) =>
  defaultAccountId(accountsForMethod(accounts, item.paymentMethod), item.accountMask);

/**
 * Saves a bank SMS transaction as a personal expense (debit) or income (credit), and puts the result
 * straight into the offline store so it shows in Activity without waiting for a sync.
 * Used by the SMS detail page and by one-tap confirm in the Bank tab.
 */
export const saveBankAsTransaction = async (item: BankTransactionDTO, fields: BankAsTransactionFields, accounts: PaymentAccount[]) => {
  const res = await api.bank.link(item._id, {
    kind: 'transaction',
    transaction: {
      clientId: fields.clientId ?? Crypto.randomUUID(),
      type: item.direction === 'credit' ? 'income' : 'expense',
      amount: fields.amount ?? item.amount,
      currency: item.currency as CreateTransactionInput['currency'],
      categoryId: fields.categoryId,
      note: (fields.note ?? '').trim(),
      recipient: (fields.recipient ?? item.counterparty ?? '').trim(),
      paymentMethod: item.paymentMethod,
      accountId: fields.accountId ?? smsAccountId(item, accounts),
      occurredAt: item.occurredAt,
      tags: [],
    },
  });
  if (res.transaction) {
    await applyServerIfClean(res.transaction);
    emitTransactionsChanged();
  }
  return res;
};
