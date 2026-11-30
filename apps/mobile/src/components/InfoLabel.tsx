import { Pressable } from 'react-native';
import { popup } from '@/components/popup';
import { AppText, Icon, Row } from '@/components/ui';
import { useTheme } from '@/theme';

/** Added to balance explanations while self transfers can't be loaded. */
export const OFFLINE_NOTE = '\n\nSelf transfers will be added when you’re online.';

/** A small caption label with an ⓘ button that explains it in a popup, instead of a long line of text. */
export function InfoLabel({ label, info, infoTitle }: { label: string; info: string; infoTitle?: string }) {
  const { colors } = useTheme();
  return (
    <Row gap={6}>
      <AppText variant="caption" muted style={{ fontWeight: '600' }}>
        {label}
      </AppText>
      <Pressable
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={`About ${label.toLowerCase()}`}
        onPress={() => popup.alert(infoTitle ?? label, info)}
        style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}>
        <Icon name="information-outline" size={16} color={colors.textMuted} />
      </Pressable>
    </Row>
  );
}
