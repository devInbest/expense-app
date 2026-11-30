import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

/**
 * App lock: fingerprint / face unlock, falling back to the phone's PIN, pattern or password.
 * A per-device setting (kept in secure storage), off by default. Locks when the app starts and when it
 * comes back after more than `RELOCK_AFTER_MS` in the background.
 */
const KEY = 'security.appLock';
export const RELOCK_AFTER_MS = 30_000;

interface LockState {
  /** Setting loaded from storage. */
  ready: boolean;
  enabled: boolean;
  locked: boolean;
}

let state: LockState = { ready: false, enabled: false, locked: false };
const listeners = new Set<() => void>();
const set = (next: Partial<LockState>) => {
  state = { ...state, ...next };
  listeners.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const useAppLock = () => useSyncExternalStore(subscribe, () => state);

/** Reads the setting once at startup; the app starts locked when it's on. */
export const loadAppLock = async () => {
  if (Platform.OS === 'web') return set({ ready: true });
  try {
    const enabled = (await SecureStore.getItemAsync(KEY)) === '1';
    set({ ready: true, enabled, locked: enabled });
  } catch {
    set({ ready: true });
  }
};

const save = async (enabled: boolean) => {
  if (enabled) await SecureStore.setItemAsync(KEY, '1');
  else await SecureStore.deleteItemAsync(KEY);
  set({ enabled, locked: false });
};

/** What this phone can unlock with, for labels and for whether the lock can be turned on at all. */
export interface LockMethod {
  available: boolean;
  /** "Fingerprint", "Face unlock", "Face ID", "Touch ID" or "Screen lock". */
  label: string;
  icon: string;
}

export const getLockMethod = async (): Promise<LockMethod> => {
  const none: LockMethod = { available: false, label: 'Screen lock', icon: 'lock-outline' };
  if (Platform.OS === 'web') return none;
  try {
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    if (level === LocalAuthentication.SecurityLevel.NONE) return none;
    const biometric = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
    if (biometric) {
      const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
      const ios = Platform.OS === 'ios';
      if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) return { available: true, label: ios ? 'Face ID' : 'Face unlock', icon: 'face-recognition' };
      if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) return { available: true, label: ios ? 'Touch ID' : 'Fingerprint', icon: 'fingerprint' };
    }
    // No biometrics, but a PIN / pattern / password is set: that works too.
    return { available: true, label: 'Screen lock', icon: 'lock-outline' };
  } catch {
    return none;
  }
};

/** True while the system unlock prompt (or the PIN screen it opens) is up; app-state changes then are ours. */
let authenticating = false;

export const authenticate = async (promptMessage: string) => {
  authenticating = true;
  try {
    return await LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel: 'Cancel', disableDeviceFallback: false });
  } finally {
    // The prompt closing can deliver one last 'active' event; let it pass before watching again.
    setTimeout(() => {
      authenticating = false;
    }, 500);
  }
};

/** Outcome of turning the lock on / off: done, cancelled by the user, or failed with a message to show. */
export type LockToggleResult = { status: 'done' } | { status: 'cancelled' } | { status: 'failed'; message: string };

/** Turn the lock on or off. Both need a successful unlock first. */
export const setAppLockEnabled = async (enabled: boolean): Promise<LockToggleResult> => {
  if (enabled) {
    const method = await getLockMethod();
    if (!method.available) {
      return { status: 'failed', message: 'Set up a fingerprint, face unlock or a screen lock (PIN, pattern or password) in your phone’s settings first.' };
    }
  }
  const result = await authenticate(enabled ? 'Confirm to turn on app lock' : 'Confirm to turn off app lock');
  if (!result.success) {
    const cancelled = result.error === 'user_cancel' || result.error === 'system_cancel' || result.error === 'app_cancel';
    return cancelled ? { status: 'cancelled' } : { status: 'failed', message: 'Couldn’t confirm it’s you. Try again.' };
  }
  await save(enabled);
  return { status: 'done' };
};

/** Unlocks after a successful prompt. Returns whether it worked. */
export const unlock = async () => {
  const result = await authenticate('Unlock ExpenseHog');
  if (result.success) set({ locked: false });
  return result;
};

/** Signing out turns the lock off, so the next person to sign in on this phone isn't locked by it. */
export const resetAppLock = async () => {
  if (Platform.OS === 'web') return;
  await SecureStore.deleteItemAsync(KEY).catch(() => undefined);
  set({ enabled: false, locked: false });
};

// Re-lock after a while in the background. Ignored while our own prompt is showing.
let backgroundSince: number | null = null;
AppState.addEventListener('change', (next) => {
  if (!state.enabled || authenticating) return;
  if (next === 'background') backgroundSince ??= Date.now();
  if (next === 'active') {
    if (backgroundSince !== null && Date.now() - backgroundSince > RELOCK_AFTER_MS) set({ locked: true });
    backgroundSince = null;
  }
});
