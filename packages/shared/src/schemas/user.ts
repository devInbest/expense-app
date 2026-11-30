import { z } from 'zod';
import { PAYMENT_ACCOUNT_KIND_VALUES, PLATFORM_VALUES } from '../constants/enums';
import { LIMITS } from '../constants/limits';
import { currencySchema, phoneSchema, upiIdSchema } from './common';

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_.]{3,24}$/, 'Use 3-24 letters, numbers, dots or underscores');

export const notificationPrefsSchema = z.object({
  roomActivity: z.boolean().optional(),
  budgetAlerts: z.boolean().optional(),
  recurringReminders: z.boolean().optional(),
  billReminders: z.boolean().optional(),
  monthlySummary: z.boolean().optional(),
  productUpdates: z.boolean().optional(),
});
export type NotificationPrefs = Required<z.infer<typeof notificationPrefsSchema>>;

/**
 * A balance the user entered, and when. The app keeps it current by adding the transactions and
 * transfers dated from `asOf` on. For a credit card, `amount` is what is owed on it. Minor units.
 */
export const balanceAnchorSchema = z.object({
  amount: z.number().int().min(-LIMITS.MAX_AMOUNT_MINOR).max(LIMITS.MAX_AMOUNT_MINOR),
  asOf: z.string().datetime(),
});
export type BalanceAnchor = z.infer<typeof balanceAnchorSchema>;

/** A bank account or card the user pays from. Only a nickname and the last 4 digits (required) are kept, never full numbers. */
export const paymentAccountSchema = z.object({
  id: z.string().trim().min(8).max(64),
  kind: z.enum(PAYMENT_ACCOUNT_KIND_VALUES),
  name: z.string().trim().min(1, 'Name is required').max(40),
  last4: z
    .string()
    .trim()
    .regex(/^\d{4}$/, 'Enter the last 4 digits'),
  /** Optional starting point for the running balance (amount owed, for a card). */
  balance: balanceAnchorSchema.optional(),
  /** Credit cards only: the card's limit, in minor units. */
  creditLimit: z.number().int().min(0).max(LIMITS.MAX_AMOUNT_MINOR).optional(),
  /** Credit cards only: day of the month the statement is generated (1–31; short months use their last day). */
  statementDay: z.number().int().min(1).max(31).optional(),
  /** Credit cards only: day of the month the bill is due; a reminder is sent a few days before. */
  dueDay: z.number().int().min(1).max(31).optional(),
});
export type PaymentAccount = z.infer<typeof paymentAccountSchema>;

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80).optional(),
  username: usernameSchema.optional(),
  email: z.string().trim().toLowerCase().email('Invalid email').optional().or(z.literal('')),
  avatarUrl: z.string().url().optional().or(z.literal('')),
  defaultCurrency: currencySchema.optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  locale: z.string().trim().min(2).max(16).optional(),
  notificationPrefs: notificationPrefsSchema.optional(),
  /** Shown to room members so they can pay this user back. Empty clears it. */
  upiId: upiIdSchema.optional().or(z.literal('')),
  /** Replaces the full list of saved bank accounts and cards. */
  accounts: z
    .array(paymentAccountSchema)
    .max(LIMITS.MAX_PAYMENT_ACCOUNTS)
    .refine((list) => new Set(list.map((a) => a.id)).size === list.length, 'Duplicate account')
    .optional(),
  /** Cash in hand, kept current the same way as account balances. `null` stops tracking it. */
  cashBalance: balanceAnchorSchema.nullable().optional(),
});
export type UpdateProfileInput = z.input<typeof updateProfileSchema>;

export const completeOnboardingSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  defaultCurrency: currencySchema,
  timezone: z.string().trim().min(1).max(64),
  locale: z.string().trim().min(2).max(16).optional(),
});
export type CompleteOnboardingInput = z.input<typeof completeOnboardingSchema>;

export const registerPushTokenSchema = z.object({
  expoPushToken: z.string().trim().min(10),
  deviceId: z.string().trim().min(1).max(128),
  platform: z.enum(PLATFORM_VALUES),
});
export type RegisterPushTokenInput = z.infer<typeof registerPushTokenSchema>;

export const userSearchQuerySchema = z.object({
  q: z.union([phoneSchema, usernameSchema]),
});

export const deleteAccountSchema = z.object({
  confirm: z.literal('DELETE', { errorMap: () => ({ message: 'Type DELETE to confirm' }) }),
});
