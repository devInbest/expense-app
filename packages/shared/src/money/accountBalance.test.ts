import { describe, expect, it } from 'vitest';
import { accountBalance, type BalanceTransfer } from './accountBalance';

const asOf = '2026-11-01T10:00:00.000Z';
const transfer = (over: Partial<BalanceTransfer>): BalanceTransfer => ({
  amount: 1000,
  currency: 'INR',
  fromAccount: 'cash',
  toAccount: 'bank',
  occurredAt: '2026-11-05T10:00:00.000Z',
  ...over,
});

describe('accountBalance', () => {
  it('adds income, subtracts spending and applies transfers for a bank account', () => {
    const result = accountBalance(
      { id: 'bank', anchor: { amount: 50000, asOf }, owed: false, income: 20000, expense: 7000, currency: 'INR' },
      [transfer({ amount: 3000, fromAccount: 'cash', toAccount: 'bank' }), transfer({ amount: 1000, fromAccount: 'bank', toAccount: 'card' })],
    );
    expect(result).toEqual({ amount: 50000 + 20000 - 7000 + 3000 - 1000 });
  });

  it('tracks what is owed on a credit card, with the limit', () => {
    const result = accountBalance(
      { id: 'card', anchor: { amount: 10000, asOf }, owed: true, creditLimit: 100000, income: 500, expense: 25000, currency: 'INR' },
      // Paying the card from the bank lowers what is owed.
      [transfer({ amount: 15000, fromAccount: 'bank', toAccount: 'card' })],
    );
    expect(result.amount).toBe(10000 + 25000 - 500 - 15000);
    expect(result.available).toBe(100000 - 19500);
    expect(result.usedPercent).toBe(20);
  });

  it('ignores transfers before the starting point or in another currency', () => {
    const result = accountBalance({ id: 'cash', anchor: { amount: 2000, asOf }, owed: false, income: 0, expense: 0, currency: 'INR' }, [
      transfer({ fromAccount: 'cash', occurredAt: '2026-10-31T10:00:00.000Z' }),
      transfer({ fromAccount: 'cash', currency: 'USD' }),
    ]);
    expect(result).toEqual({ amount: 2000 });
  });

  it('can go negative, and reports a card over its limit', () => {
    expect(accountBalance({ id: 'bank', anchor: { amount: 1000, asOf }, owed: false, income: 0, expense: 5000, currency: 'INR' }, []).amount).toBe(-4000);
    const over = accountBalance({ id: 'card', anchor: { amount: 0, asOf }, owed: true, creditLimit: 10000, income: 0, expense: 12000, currency: 'INR' }, []);
    expect(over).toEqual({ amount: 12000, available: -2000, usedPercent: 120 });
  });

  it('leaves out limit figures for a card without a limit', () => {
    expect(accountBalance({ id: 'card', anchor: { amount: 300, asOf }, owed: true, income: 0, expense: 200, currency: 'INR' }, [])).toEqual({ amount: 500 });
  });
});
