import { View } from 'react-native';
import { formatMoney } from '@expense/shared';
import { AppText, Button, Card, CategoryIcon, Row } from '@/components/ui';
import { UNKNOWN_CATEGORY, useCategories } from '@/hooks/data';
import { formatDate } from '@/lib/dates';
import type { SubscriptionSuggestion } from '@/lib/subscriptions';
import { spacing, useTheme } from '@/theme';

/** "Netflix · ₹649 every month — Make it recurring?" with accept / dismiss. */
export function SubscriptionCard({
  suggestion,
  onAccept,
  onDismiss,
  accepting,
}: {
  suggestion: SubscriptionSuggestion;
  onAccept: () => void;
  onDismiss: () => void;
  accepting?: boolean;
}) {
  const { colors } = useTheme();
  const { byId } = useCategories();
  const cat = byId.get(suggestion.categoryId) ?? UNKNOWN_CATEGORY;
  return (
    <Card style={{ gap: spacing.md }}>
      <Row gap={spacing.md}>
        <CategoryIcon icon={cat.icon} color={cat.color} size={40} />
        <View style={{ flex: 1 }}>
          <AppText variant="subheading" numberOfLines={1}>
            {suggestion.recipient}
          </AppText>
          <AppText variant="caption" muted>
            {formatMoney(suggestion.amount, suggestion.currency)} every month · next {formatDate(suggestion.nextAt)}
          </AppText>
        </View>
      </Row>
      <AppText muted>Looks like a subscription. Make it recurring so it’s added automatically each month?</AppText>
      <Row gap={spacing.sm}>
        <Button title="Make recurring" compact style={{ flex: 1 }} loading={accepting} onPress={onAccept} />
        <Button title="Not now" compact variant="glass" color={colors.textMuted} style={{ flex: 1 }} onPress={onDismiss} />
      </Row>
    </Card>
  );
}
