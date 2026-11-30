import { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Modal, View } from 'react-native';
import { AppText, Backdrop, Button, Icon } from '@/components/ui';
import { getLockMethod, unlock, useAppLock, type LockMethod } from '@/lib/appLock';
import { useAuth } from '@/lib/auth';
import { APP_NAME } from '@/lib/legal';
import { radius, spacing, useTheme } from '@/theme';

/**
 * Covers the whole app (above any open sheet: it's its own Modal) while the app lock is engaged,
 * and asks for fingerprint / face / screen lock straight away.
 */
export function AppLockScreen({ signedIn }: { signedIn: boolean }) {
  const { colors } = useTheme();
  const { signOut } = useAuth();
  const { locked } = useAppLock();
  const visible = signedIn && locked;
  const [method, setMethod] = useState<LockMethod | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const prompting = useRef(false);
  /** When our last prompt closed: the app turning 'active' right after is the prompt going away, not the user returning. */
  const promptEndedAt = useRef(0);

  const tryUnlock = async () => {
    if (prompting.current) return;
    prompting.current = true;
    try {
      const result = await unlock();
      if (result.success) {
        setMessage(null);
      } else if (result.error === 'not_enrolled' || result.error === 'passcode_not_set' || result.error === 'not_available') {
        setMessage('This phone no longer has a screen lock set up. Add one in settings, or sign out.');
      } else if (result.error === 'lockout') {
        setMessage('Too many attempts. Wait a moment, then try again.');
      } else if (result.error !== 'user_cancel' && result.error !== 'system_cancel' && result.error !== 'app_cancel') {
        setMessage('Couldn’t confirm it’s you. Try again.');
      }
    } finally {
      prompting.current = false;
      promptEndedAt.current = Date.now();
    }
  };

  // Ask as soon as the lock shows, and again whenever the app comes back to the front still locked.
  useEffect(() => {
    if (!visible) return;
    void getLockMethod().then(setMethod);
    const t = setTimeout(() => void tryUnlock(), 300);
    let wasBackground = false;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') wasBackground = true;
      if (next !== 'active') return;
      // Only re-ask when the user actually comes back to the app, never just because a cancelled prompt closed.
      if (wasBackground && !prompting.current && Date.now() - promptEndedAt.current > 1500) void tryUnlock();
      wasBackground = false;
    });
    return () => {
      clearTimeout(t);
      sub.remove();
    };
  }, [visible]);

  const confirmSignOut = () =>
    Alert.alert('Sign out?', 'You can sign in again with your phone number or Google account. Changes that haven’t synced will be lost.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
    ]);

  return (
    <Modal visible={visible} animationType="fade" statusBarTranslucent onRequestClose={() => undefined}>
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <Backdrop />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.md }}>
          <View
            style={{
              width: 88,
              height: 88,
              borderRadius: radius.xl,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.primaryMuted,
            }}>
            <Icon name={method?.icon ?? 'lock-outline'} size={44} color={colors.primary} />
          </View>
          <AppText variant="heading" style={{ textAlign: 'center' }}>
            {APP_NAME} is locked
          </AppText>
          <AppText muted style={{ textAlign: 'center' }}>
            {message ?? `Use ${method?.label === 'Screen lock' ? 'your screen lock' : (method?.label ?? 'your screen lock')} to continue.`}
          </AppText>
        </View>
        <View style={{ padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.sm }}>
          <Button title="Unlock" onPress={() => void tryUnlock()} />
          <Button title="Sign out" variant="ghost" onPress={confirmSignOut} />
        </View>
      </View>
    </Modal>
  );
}
