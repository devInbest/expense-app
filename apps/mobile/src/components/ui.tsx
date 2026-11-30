import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type PressableProps,
  type ScrollViewProps,
  type StyleProp,
  type TextInputInstance,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { GestureDetector, GestureHandlerRootView, useNativeGesture, usePanGesture, type PanGestureActiveEvent } from 'react-native-gesture-handler';
import {
  KeyboardAvoidingView,
  KeyboardAwareScrollView,
  KeyboardStickyView,
  useReanimatedKeyboardAnimation,
} from 'react-native-keyboard-controller';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  makeMutable,
  measure,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { SafeAreaView, useSafeAreaFrame, useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';
import { radius, spacing, useTheme } from '@/theme';

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

export const MOTION = { duration: 280, easing: Easing.out(Easing.cubic) };
export const TAB_BAR_HEIGHT = 64;
/** Height of the fade above the tab bar strip. */
export const TAB_BAR_FADE = 14;
/** Gap between the tab bar pill and the bottom safe-area edge. */
export const TAB_BAR_BOTTOM_GAP = spacing.sm;
/** Gap between the floating action button and the top of the tab bar pill; the button never dips into the strip's fade. */
const FAB_GAP = 14;

/** Bottom space a tab screen must leave so content clears the tab bar strip. */
export const useTabBarInset = () => {
  const insets = useSafeAreaInsets();
  return TAB_BAR_FADE + TAB_BAR_HEIGHT + insets.bottom + TAB_BAR_BOTTOM_GAP;
};

export const linearGradient = (from: string, to: string, angle = 135) => `linear-gradient(${angle}deg, ${from}, ${to})`;

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** Eased scale-down while pressed. */
export function usePressScale(to = 0.97) {
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return {
    style,
    onPressIn: () => scale.set(withTiming(to, MOTION)),
    onPressOut: () => scale.set(withTiming(1, MOTION)),
  };
}

export const Icon = ({ name, size = 22, color }: { name: string; size?: number; color?: string }) => {
  const { colors } = useTheme();
  const glyph = (name in MaterialCommunityIcons.glyphMap ? name : 'tag-outline') as IconName;
  return <MaterialCommunityIcons name={glyph} size={size} color={color ?? colors.text} />;
};

// ---------- motion ----------
/** Vertical scroll offset of the nearest scroll container; null outside one. */
const RevealScroll = createContext<SharedValue<number> | null>(null);
/** The nearest revealing ancestor. Only the innermost reveal animates, so a group holding cards stays still while each card animates. */
const RevealParent = createContext<{ register: () => () => void } | null>(null);
/** How far (px) an element must poke into the screen before it reveals. */
const REVEAL_THRESHOLD = 24;
const REVEAL_DISTANCE = 18;
const REVEAL_TIMING = { duration: 420, easing: Easing.out(Easing.cubic) };

/**
 * Fades and slides an element in every time it scrolls into view: up when it enters from the bottom, down when it
 * enters from the top. It resets once fully off screen. Outside a scroll container it reveals once on mount.
 */
function useReveal(target: AnimatedRef<Animated.View>, index = 0) {
  const scrollY = useContext(RevealScroll);
  const parent = useContext(RevealParent);
  const { height } = useSafeAreaFrame();
  const progress = useSharedValue(0);
  const direction = useSharedValue(1);
  const shown = useSharedValue(false);
  const everShown = useSharedValue(false);
  const laidOut = useSharedValue(false);
  const children = useSharedValue(0);
  const firstDelay = Math.min(index, 10) * 60;

  const [scope] = useState(() => ({
    register: () => {
      children.set(children.get() + 1);
      return () => children.set(children.get() - 1);
    },
  }));
  useEffect(() => parent?.register(), [parent]);

  const check = () => {
    'worklet';
    if (!laidOut.get() || children.get() > 0) return;
    let entering = !scrollY;
    let leaving = false;
    let fromBelow = true;
    if (scrollY) {
      const m = measure(target);
      if (!m) return;
      const top = m.pageY;
      const bottom = m.pageY + m.height;
      entering = top < height - REVEAL_THRESHOLD && bottom > REVEAL_THRESHOLD;
      leaving = bottom <= 0 || top >= height;
      fromBelow = top > height / 2;
    }
    if (!shown.get() && entering) {
      shown.set(true);
      const first = !everShown.get();
      everShown.set(true);
      direction.set(first || fromBelow ? 1 : -1);
      progress.set(withDelay(first ? firstDelay : 0, withTiming(1, REVEAL_TIMING)));
    } else if (shown.get() && leaving) {
      shown.set(false);
      progress.set(0);
    }
  };

  useAnimatedReaction(
    () => (scrollY ? scrollY.get() : 0),
    () => check(),
  );

  const style = useAnimatedStyle(() => {
    if (children.get() > 0) return { opacity: 1, transform: [{ translateY: 0 }] };
    return {
      opacity: progress.get(),
      transform: [{ translateY: (1 - progress.get()) * REVEAL_DISTANCE * direction.get() }],
    };
  });

  return {
    style,
    scope,
    onLayout: () => {
      scheduleOnUI(() => {
        'worklet';
        laidOut.set(true);
        check();
      });
    },
  };
}

/** Reveals children as they scroll into view; `index` staggers siblings on first paint. */
export function Appear({ children, index = 0, style }: { children: ReactNode; index?: number; style?: StyleProp<ViewStyle> }) {
  const target = useAnimatedRef<Animated.View>();
  const reveal = useReveal(target, index);
  return (
    <Animated.View ref={target} onLayout={reveal.onLayout} style={[style, reveal.style]}>
      <RevealParent.Provider value={reveal.scope}>{children}</RevealParent.Provider>
    </Animated.View>
  );
}

/** Scopes reveals to a scroll container (UI-thread handler for Reanimated scroll views). */
function useRevealScroll() {
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.set(e.contentOffset.y);
  });
  return { scrollY, onScroll };
}

/** Scroll tracking for plain `FlatList`/`SectionList`: pass `onScroll` and `scrollEventThrottle` to the list and wrap it in `RevealScope`. */
export function useRevealList() {
  const scrollY = useSharedValue(0);
  return {
    scrollY,
    scrollEventThrottle: 16,
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => scrollY.set(e.nativeEvent.contentOffset.y),
  };
}

export function RevealScope({ scrollY, children }: { scrollY: SharedValue<number> | null; children: ReactNode }) {
  return (
    <RevealParent.Provider value={null}>
      <RevealScroll.Provider value={scrollY}>{children}</RevealScroll.Provider>
    </RevealParent.Provider>
  );
}

// ---------- backdrop & glass ----------
/** One clock for every backdrop, so overlapping copies (screen + tab bar strip) stay in sync. */
const glowClock = makeMutable(0);
let glowClockStarted = false;

function Glow({ color, size, style, drift }: { color: string; size: number; style: ViewStyle; drift: number }) {
  const t = glowClock;
  useEffect(() => {
    if (glowClockStarted) return;
    glowClockStarted = true;
    t.set(withRepeat(withTiming(1, { duration: 10000, easing: Easing.inOut(Easing.sin) }), -1, true));
  }, [t]);
  const animated = useAnimatedStyle(() => ({
    transform: [{ translateX: (t.get() - 0.5) * 40 * drift }, { translateY: (0.5 - t.get()) * 30 }, { scale: 1 + t.get() * 0.08 }],
  }));
  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          width: size,
          height: size,
          experimental_backgroundImage: `radial-gradient(circle at center, ${color} 0%, rgba(255,79,15,0) 70%)`,
        },
        style,
        animated,
      ]}
    />
  );
}

/** Screen background: base color with slowly drifting orange glows for the glass to sit on. */
export function Backdrop() {
  const { colors } = useTheme();
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors.background, overflow: 'hidden' }]}>
      <Glow color={colors.glow} size={460} style={{ top: -200, right: -170 }} drift={1} />
      <Glow color={colors.glowSoft} size={420} style={{ top: 280, left: -220 }} drift={-1.4} />
      <Glow color={colors.glowSoft} size={380} style={{ bottom: -180, right: -140 }} drift={0.8} />
    </View>
  );
}

const FADE_STEPS = 8;

/**
 * The part of a full-screen backdrop that falls inside this bottom-anchored box, so overlays blend with the screen.
 * RN has no mask support, so the top `fade` px are drawn as thin bands of rising opacity.
 */
export function BackdropSlice({ fade = 0, screenHeight }: { fade?: number; /** Height of the backdrop being matched; defaults to the full window. */ screenHeight?: number }) {
  const safeFrame = useSafeAreaFrame();
  const frame = { height: screenHeight ?? safeFrame.height };
  const [height, setHeight] = useState(0);
  const band = fade / FADE_STEPS;
  const layer = (top: number, h: number, opacity: number, key: string) => (
    <View key={key} style={{ position: 'absolute', left: 0, right: 0, top, height: h, overflow: 'hidden', opacity }}>
      <View style={{ position: 'absolute', left: 0, right: 0, top: height - frame.height - top, height: frame.height }}>
        <Backdrop />
      </View>
    </View>
  );
  return (
    <View pointerEvents="none" onLayout={(e) => setHeight(e.nativeEvent.layout.height)} style={StyleSheet.absoluteFill}>
      {height > 0 ? (
        <>
          {Array.from({ length: fade > 0 ? FADE_STEPS : 0 }, (_, i) => {
            const t = (i + 1) / (FADE_STEPS + 1);
            return layer(i * band, band + 0.5, t * t * (3 - 2 * t), `fade-${i}`);
          })}
          {layer(fade, height - fade, 1, 'solid')}
        </>
      ) : null}
    </View>
  );
}

/**
 * Frosted panel. iOS blurs whatever is behind it; Android can only blur a registered target view,
 * so there `blur` falls back to a denser translucent fill.
 */
export function Glass({
  children,
  style,
  blur,
  strong,
  rounded = radius.lg,
  reveal,
  revealTarget,
}: {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  blur?: boolean;
  strong?: boolean;
  rounded?: number;
  reveal?: ReturnType<typeof useReveal>;
  revealTarget?: AnimatedRef<Animated.View>;
}) {
  const { colors, dark } = useTheme();
  const realBlur = blur && Platform.OS === 'ios';
  return (
    <Animated.View
      ref={revealTarget}
      onLayout={reveal?.onLayout}
      style={[
        {
          borderRadius: rounded,
          backgroundColor: realBlur ? colors.glass : strong || blur ? colors.glassStrong : colors.glass,
          borderWidth: 1,
          borderColor: colors.glassBorder,
          boxShadow: `0 10px 30px ${colors.shadow}`,
        },
        style,
        reveal?.style,
      ]}>
      {realBlur ? (
        <BlurView
          intensity={dark ? 40 : 60}
          tint={dark ? 'systemThinMaterialDark' : 'systemThinMaterialLight'}
          style={[StyleSheet.absoluteFill, { borderRadius: rounded, overflow: 'hidden' }]}
        />
      ) : null}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { borderRadius: rounded, experimental_backgroundImage: `linear-gradient(180deg, ${colors.glassHighlight} 0%, rgba(255,255,255,0) 55%)` },
        ]}
      />
      {children}
    </Animated.View>
  );
}

// ---------- layout ----------
export function Screen({
  children,
  scroll = true,
  edges = ['top'],
  padded = true,
  refreshControl,
  contentStyle,
}: {
  children: ReactNode;
  scroll?: boolean;
  edges?: Edge[];
  padded?: boolean;
  refreshControl?: ScrollViewProps['refreshControl'];
  contentStyle?: StyleProp<ViewStyle>;
}) {
  const inner = [padded && { padding: spacing.lg }, { gap: spacing.lg }, contentStyle];
  const { scrollY, onScroll } = useRevealScroll();
  return (
    <View style={{ flex: 1 }}>
      <Backdrop />
      <SafeAreaView edges={edges} style={{ flex: 1 }}>
        {scroll ? (
          <RevealScope scrollY={scrollY}>
            <KeyboardAwareScrollView
              bottomOffset={spacing.xl}
              contentContainerStyle={[padded && { padding: spacing.lg }, { gap: spacing.lg, paddingBottom: 120 }, contentStyle]}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              refreshControl={refreshControl}
              onScroll={onScroll}>
              {children}
            </KeyboardAwareScrollView>
          </RevealScope>
        ) : (
          <RevealScope scrollY={null}>
            <KeyboardAvoidingView behavior="padding" automaticOffset style={[{ flex: 1 }, inner]}>
              {children}
            </KeyboardAvoidingView>
          </RevealScope>
        )}
      </SafeAreaView>
    </View>
  );
}

/** Frosted action bar pinned to the bottom of a stack screen. */
export function BottomBar({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardStickyView offset={{ opened: insets.bottom }}>
      <SafeAreaView
        edges={['bottom']}
        style={[
          {
            paddingHorizontal: spacing.lg,
            paddingTop: spacing.md,
            paddingBottom: spacing.sm,
            gap: spacing.sm,
            backgroundColor: colors.glassStrong,
            borderTopWidth: 1,
            borderColor: colors.glassBorder,
            borderTopLeftRadius: radius.xl,
            borderTopRightRadius: radius.xl,
            boxShadow: `0 -8px 24px ${colors.shadow}`,
          },
          style,
        ]}>
        {children}
      </SafeAreaView>
    </KeyboardStickyView>
  );
}

export const Row = ({ children, style, gap = spacing.sm }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) => (
  <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>
);

export const Spacer = () => <View style={{ flex: 1 }} />;

// ---------- text ----------
type Variant = 'display' | 'title' | 'heading' | 'subheading' | 'body' | 'caption' | 'label';
const variantStyle: Record<Variant, TextStyle> = {
  display: { fontSize: 38, fontWeight: '800', letterSpacing: -1 },
  title: { fontSize: 30, fontWeight: '800', letterSpacing: -0.6 },
  heading: { fontSize: 20, fontWeight: '700', letterSpacing: -0.3 },
  subheading: { fontSize: 16, fontWeight: '600', letterSpacing: -0.1 },
  body: { fontSize: 15 },
  caption: { fontSize: 13 },
  label: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1 },
};

export function AppText({
  variant = 'body',
  muted,
  color,
  style,
  ...rest
}: TextProps & { variant?: Variant; muted?: boolean; color?: string }) {
  const { colors } = useTheme();
  return (
    <Text style={[variantStyle[variant], { color: color ?? (muted ? colors.textMuted : colors.text) }, style]} {...rest} />
  );
}

export function ErrorText({ children }: { children?: string | null }) {
  const { colors } = useTheme();
  if (!children) return null;
  return (
    <AppText color={colors.danger} style={{ textAlign: 'center' }}>
      {children}
    </AppText>
  );
}

// ---------- containers ----------
export function Card({
  children,
  style,
  onPress,
  onLongPress,
  delayLongPress,
  blur,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  onLongPress?: () => void;
  delayLongPress?: number;
  blur?: boolean;
}) {
  const press = usePressScale(0.98);
  const target = useAnimatedRef<Animated.View>();
  const reveal = useReveal(target);
  const base: ViewStyle = { padding: spacing.lg, gap: spacing.sm };
  const content = <RevealParent.Provider value={reveal.scope}>{children}</RevealParent.Provider>;
  if (!onPress && !onLongPress) {
    return (
      <Glass blur={blur} style={[base, style]} reveal={reveal} revealTarget={target}>
        {content}
      </Glass>
    );
  }
  return (
    <AnimatedPressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={delayLongPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={press.style}>
      <Glass blur={blur} style={[base, style]} reveal={reveal} revealTarget={target}>
        {content}
      </Glass>
    </AnimatedPressable>
  );
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <View style={{ gap: spacing.sm }}>
      <Appear>
        <Row style={{ paddingHorizontal: spacing.xs, minHeight: 28 }}>
          <AppText variant="label" muted>
            {title}
          </AppText>
          <Spacer />
          {action}
        </Row>
      </Appear>
      <Appear style={{ gap: spacing.sm }}>{children}</Appear>
    </View>
  );
}

/** Icon + title header with an optional pill link, shown above a card. */
export function SectionHeader({ icon, title, actionLabel, onAction }: { icon: string; title: string; actionLabel?: string; onAction?: () => void }) {
  const { colors } = useTheme();
  return (
    <Row gap={spacing.sm}>
      <CategoryIcon icon={icon} color={colors.primary} size={32} square />
      <AppText variant="subheading" style={{ flex: 1 }}>
        {title}
      </AppText>
      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          hitSlop={8}
          accessibilityRole="button"
          style={{ backgroundColor: colors.primaryMuted, borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: 5 }}>
          <Row gap={2}>
            <AppText variant="caption" color={colors.primary} style={{ fontWeight: '700' }}>
              {actionLabel}
            </AppText>
            <Icon name="chevron-right" size={16} color={colors.primary} />
          </Row>
        </Pressable>
      ) : null}
    </Row>
  );
}

// ---------- buttons ----------
type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'warning' | 'glass';

export function Button({
  title,
  onPress,
  variant = 'primary',
  loading,
  disabled,
  icon,
  style,
  compact,
  color,
}: {
  title: string;
  onPress?: PressableProps['onPress'];
  variant?: ButtonVariant;
  loading?: boolean;
  disabled?: boolean;
  icon?: string | ReactElement;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
  /** Overrides the variant's text and icon color. */
  color?: string;
}) {
  const { colors, dark } = useTheme();
  const press = usePressScale(0.96);
  const bg: Record<ButtonVariant, string> = {
    primary: colors.primary,
    secondary: colors.primaryMuted,
    ghost: 'transparent',
    danger: `${colors.danger}1A`,
    warning: `${colors.warning}26`,
    glass: dark ? 'rgba(255,255,255,0.07)' : 'rgba(120,120,128,0.14)',
  };
  const fg: Record<ButtonVariant, string> = {
    primary: colors.onPrimary,
    secondary: colors.primary,
    ghost: colors.primary,
    danger: colors.danger,
    warning: colors.warning,
    glass: colors.text,
  };
  const tint = color ?? fg[variant];
  const inactive = disabled || loading;
  const primary = variant === 'primary';
  return (
    <AnimatedPressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={inactive}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={[
        {
          backgroundColor: bg[variant],
          borderRadius: radius.pill,
          minHeight: compact ? 36 : 54,
          paddingHorizontal: compact ? spacing.md : spacing.xl,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: spacing.sm,
          opacity: inactive ? 0.5 : 1,
        },
        primary && {
          experimental_backgroundImage: linearGradient('#FF6A2E', colors.primaryDeep),
          boxShadow: inactive ? undefined : `0 8px 22px ${colors.primaryGlow}`,
        },
        variant === 'glass' && {
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: dark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.7)',
          boxShadow: dark
            ? 'inset 0 1px 0 rgba(255,255,255,0.18), 0 8px 24px rgba(0,0,0,0.45)'
            : 'inset 0 1px 1px rgba(255,255,255,0.9), inset 0 -2px 6px rgba(0,0,0,0.05), 0 6px 18px rgba(17,17,17,0.06)',
        },
        press.style,
        style,
      ]}>
      {variant === 'glass' ? (
        <>
          {Platform.OS === 'ios' ? (
            <BlurView intensity={dark ? 30 : 40} tint={dark ? 'systemUltraThinMaterialDark' : 'systemUltraThinMaterialLight'} style={StyleSheet.absoluteFill} />
          ) : null}
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                experimental_backgroundImage: dark
                  ? 'linear-gradient(180deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.02) 50%, rgba(255,255,255,0.06) 100%)'
                  : 'linear-gradient(180deg, rgba(255,255,255,0.45) 0%, rgba(255,255,255,0) 50%, rgba(255,255,255,0.15) 100%)',
              },
            ]}
          />
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                experimental_backgroundImage: `radial-gradient(ellipse at 30% 0%, ${dark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.5)'} 0%, rgba(255,255,255,0) 60%)`,
              },
            ]}
          />
        </>
      ) : null}
      {loading ? <ActivityIndicator color={tint} /> : typeof icon === 'string' ? <Icon name={icon} size={compact ? 16 : 20} color={tint} /> : icon}
      <Text style={{ color: tint, fontWeight: '700', fontSize: compact ? 14 : 16, letterSpacing: 0.1 }}>{title}</Text>
    </AnimatedPressable>
  );
}

export function IconButton({
  icon,
  onPress,
  color,
  size = 22,
  label,
  glass,
}: {
  icon: string;
  onPress: () => void;
  color?: string;
  size?: number;
  label: string;
  /** Renders as a round frosted button. */
  glass?: boolean;
}) {
  const { colors } = useTheme();
  const press = usePressScale(0.88);
  return (
    <AnimatedPressable
      accessibilityLabel={label}
      accessibilityRole="button"
      hitSlop={10}
      onPress={onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={[
        glass
          ? {
              width: 42,
              height: 42,
              borderRadius: 21,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.glass,
              borderWidth: 1,
              borderColor: colors.glassBorder,
              boxShadow: `0 4px 14px ${colors.shadow}`,
            }
          : { padding: spacing.xs },
        press.style,
      ]}>
      <Icon name={icon} size={glass ? Math.min(size, 20) : size} color={color} />
    </AnimatedPressable>
  );
}

/** `safeBottom` is for screens without a tab bar, where the button must clear the home indicator. */
export function Fab({ onPress, icon = 'plus', label, safeBottom }: { onPress: () => void; icon?: string; label: string; safeBottom?: boolean }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const tabInset = useTabBarInset();
  const press = usePressScale(0.9);
  return (
    <Animated.View
      entering={FadeIn.delay(200).duration(300)}
      style={{ position: 'absolute', right: spacing.lg, bottom: safeBottom ? spacing.lg + insets.bottom : tabInset + Math.max(0, FAB_GAP - TAB_BAR_FADE) }}>
      <AnimatedPressable
        accessibilityLabel={label}
        accessibilityRole="button"
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={[
          {
            width: 60,
            height: 60,
            borderRadius: 30,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.primary,
            experimental_backgroundImage: linearGradient('#FF6A2E', colors.primaryDeep),
            boxShadow: `0 10px 26px ${colors.primaryGlow}`,
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.35)',
          },
          press.style,
        ]}>
        <Icon name={icon} size={30} color={colors.onPrimary} />
      </AnimatedPressable>
    </Animated.View>
  );
}

// ---------- inputs ----------
/** Box style shared by text inputs and tap-to-pick fields. */
export const useFieldBoxStyle = (): ViewStyle => {
  const { colors } = useTheme();
  return {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.glass,
    borderWidth: 1.5,
    borderColor: colors.glassBorder,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: 14,
    boxShadow: `0 4px 14px ${colors.shadow}`,
  };
};

export function Field({
  label,
  error,
  invalid = false,
  hint,
  /** Start locked; a pencil on the right unlocks editing. */
  lockable = false,
  /** Controlled unlock — only one field should be `true` at a time. */
  editing,
  onRequestEdit,
  style,
  onFocus,
  onBlur,
  editable,
  ...input
}: TextInputProps & {
  label?: string;
  error?: string | null;
  /** Red border only, with no message under the field. */
  invalid?: boolean;
  hint?: string;
  lockable?: boolean;
  editing?: boolean;
  onRequestEdit?: () => void;
}) {
  const { colors } = useTheme();
  const inputRef = useRef<TextInputInstance>(null);
  const [focused, setFocused] = useState(false);
  const [unlockedLocal, setUnlockedLocal] = useState(!lockable);
  const controlled = lockable && editing !== undefined;
  const unlocked = lockable ? (controlled ? editing : unlockedLocal) : true;
  const canEdit = lockable ? unlocked : editable !== false;
  const invalidField = Boolean(error) || invalid;
  const active = focused && unlocked;

  // Focus follows `editing`; the input's own focus/blur events keep `focused` in step.
  useEffect(() => {
    if (!controlled) return;
    if (editing) {
      // Wait until `editable` flips before focusing — Android ignores focus on a locked input.
      const t = setTimeout(() => inputRef.current?.focus(), 0);
      return () => clearTimeout(t);
    }
    inputRef.current?.blur();
  }, [controlled, editing]);

  const unlock = () => {
    if (controlled) {
      onRequestEdit?.();
      return;
    }
    setUnlockedLocal(true);
    setFocused(true);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  return (
    <View style={{ gap: spacing.xs }}>
      {label ? (
        <AppText variant="caption" muted style={{ fontWeight: '600', paddingHorizontal: spacing.xs }}>
          {label}
        </AppText>
      ) : null}
      {/* Padding lives on the wrapper: Android TextInput drops its own horizontal padding on re-render. */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: active ? colors.glassStrong : colors.glass,
          borderColor: invalidField ? colors.danger : active ? colors.primary : colors.glassBorder,
          borderWidth: 1.5,
          borderRadius: radius.md,
          paddingHorizontal: spacing.lg,
          boxShadow: invalidField ? `0 0 0 4px ${colors.danger}26` : active ? `0 0 0 4px ${colors.primaryMuted}` : `0 4px 14px ${colors.shadow}`,
        }}>
        <TextInput
          ref={inputRef}
          editable={canEdit}
          placeholderTextColor={colors.textSubtle}
          selectionColor={colors.primary}
          cursorColor={colors.primary}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[{ flex: 1, paddingHorizontal: 0, paddingVertical: 14, fontSize: 16, color: colors.text }, style]}
          {...input}
        />
        {lockable && !unlocked ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label ? `Edit ${label}` : 'Edit'}
            hitSlop={8}
            onPress={unlock}
            style={({ pressed }) => ({ paddingLeft: spacing.sm, opacity: pressed ? 0.6 : 1 })}>
            <Icon name="pencil-outline" size={18} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <AppText variant="caption" color={colors.danger} style={{ paddingHorizontal: spacing.xs }}>
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="caption" muted style={{ paddingHorizontal: spacing.xs }}>
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  compact,
  glass,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  compact?: boolean;
  /** Frosted track with a liquid-glass indicator instead of a solid one. */
  glass?: boolean;
}) {
  const { colors, dark } = useTheme();
  const [width, setWidth] = useState(0);
  const pad = compact ? 3 : 4;
  const segment = width > 0 ? (width - pad * 2) / options.length : 0;
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const x = useSharedValue(0);
  useEffect(() => {
    x.set(withTiming(index * segment, MOTION));
  }, [index, segment, x]);
  const indicator = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));

  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={[
        {
          flexDirection: 'row',
          backgroundColor: colors.glass,
          borderWidth: 1,
          borderColor: colors.glassBorder,
          borderRadius: radius.pill,
          padding: pad,
        },
        glass && {
          backgroundColor: dark ? 'rgba(255,255,255,0.06)' : 'rgba(120,120,128,0.12)',
          borderColor: dark ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.6)',
          boxShadow: dark ? 'inset 0 1px 3px rgba(0,0,0,0.4)' : 'inset 0 1px 3px rgba(0,0,0,0.06)',
        },
      ]}>
      {segment > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              top: pad,
              bottom: pad,
              left: pad,
              width: segment,
              borderRadius: radius.pill,
              backgroundColor: dark ? 'rgba(255,255,255,0.14)' : '#FFFFFF',
              boxShadow: `0 3px 10px ${colors.shadow}`,
            },
            glass && {
              overflow: 'hidden',
              backgroundColor: dark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.55)',
              borderWidth: 1,
              borderColor: dark ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.9)',
              boxShadow: dark
                ? 'inset 0 1px 0 rgba(255,255,255,0.2), 0 4px 12px rgba(0,0,0,0.4)'
                : 'inset 0 1px 1px rgba(255,255,255,0.95), inset 0 -2px 5px rgba(0,0,0,0.04), 0 4px 12px rgba(17,17,17,0.08)',
              experimental_backgroundImage: dark
                ? 'linear-gradient(180deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.02) 55%, rgba(255,255,255,0.06) 100%)'
                : 'linear-gradient(180deg, rgba(255,255,255,0.7) 0%, rgba(255,255,255,0.15) 55%, rgba(255,255,255,0.35) 100%)',
            },
            indicator,
          ]}
        />
      ) : null}
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(o.value)}
            style={{ flex: 1, paddingVertical: compact ? 6 : 10, paddingHorizontal: compact ? spacing.sm : undefined, alignItems: 'center' }}>
            <Text style={{ fontSize: compact ? 12 : 14, fontWeight: active ? '700' : '600', color: active ? colors.primary : colors.textMuted }}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  icon,
  style,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  icon?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const press = usePressScale(0.94);
  return (
    <AnimatedPressable
      onPress={onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingHorizontal: spacing.md + 2,
          paddingVertical: 8,
          borderRadius: radius.pill,
          borderWidth: 1,
          borderColor: selected ? 'rgba(255,255,255,0.3)' : colors.glassBorder,
          backgroundColor: selected ? colors.primary : colors.glass,
        },
        selected && {
          experimental_backgroundImage: linearGradient('#FF6A2E', colors.primaryDeep),
          boxShadow: `0 6px 16px ${colors.primaryGlow}`,
        },
        style,
        press.style,
      ]}>
      {icon ? <Icon name={icon} size={14} color={selected ? colors.onPrimary : colors.textMuted} /> : null}
      <Text style={{ color: selected ? colors.onPrimary : colors.text, fontWeight: selected ? '700' : '500', fontSize: 14 }}>{label}</Text>
    </AnimatedPressable>
  );
}

export function ToggleRow({
  label,
  description,
  value,
  onChange,
  disabled,
}: {
  label: string;
  description?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Row style={{ paddingVertical: spacing.xs }}>
      <View style={{ flex: 1 }}>
        <AppText>{label}</AppText>
        {description ? (
          <AppText variant="caption" muted>
            {description}
          </AppText>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: colors.primary, false: colors.surfaceAlt }}
        thumbColor="#FFFFFF"
        ios_backgroundColor={colors.surfaceAlt}
      />
    </Row>
  );
}

// ---------- lists ----------
export function ListItem({
  title,
  subtitle,
  left,
  right,
  onPress,
  icon,
  iconColor,
  destructive,
}: {
  title: string;
  subtitle?: string;
  left?: ReactNode;
  right?: ReactNode;
  onPress?: () => void;
  icon?: string;
  iconColor?: string;
  destructive?: boolean;
}) {
  const { colors } = useTheme();
  const tint = destructive ? colors.danger : (iconColor ?? colors.primary);
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        paddingVertical: spacing.sm + 2,
        opacity: pressed ? 0.6 : 1,
      })}>
      {left ??
        (icon ? (
          <View style={{ width: 36, height: 36, borderRadius: 11, backgroundColor: `${tint}1F`, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={icon} size={19} color={tint} />
          </View>
        ) : null)}
      <View style={{ flex: 1 }}>
        <AppText color={destructive ? colors.danger : undefined} numberOfLines={1} style={{ fontWeight: '500' }}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" muted numberOfLines={2}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right ?? (onPress ? <Icon name="chevron-right" size={20} color={colors.textSubtle} /> : null)}
    </Pressable>
  );
}

export const Divider = () => {
  const { colors } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />;
};

/** Profile photo, or the first letter of the name when there is no photo (or it fails to load). */
export function Avatar({ name, uri, size = 36, color }: { name: string; uri?: string | null; size?: number; color?: string }) {
  const { colors } = useTheme();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const letter = name.trim().charAt(0).toUpperCase();
  const showPhoto = Boolean(uri) && failedUri !== uri;
  return (
    <View
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          overflow: 'hidden',
          backgroundColor: color ?? colors.primary,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: size >= 40 ? 2 : 0,
          borderColor: colors.glassBorder,
        },
        !color && !showPhoto && { experimental_backgroundImage: linearGradient('#FF8A50', colors.primaryDeep) },
      ]}>
      {showPhoto ? (
        <Image
          source={{ uri: uri! }}
          style={{ width: size, height: size }}
          contentFit="cover"
          transition={150}
          cachePolicy="memory-disk"
          onError={() => setFailedUri(uri ?? null)}
          accessibilityLabel={`${name}'s photo`}
        />
      ) : (
        <Text style={{ color: color ? colors.primary : colors.onPrimary, fontWeight: '800', fontSize: size * 0.42 }}>{letter || '?'}</Text>
      )}
    </View>
  );
}

export function CategoryIcon({
  icon,
  color,
  size = 40,
  square,
}: {
  icon: string;
  color: string;
  size?: number;
  square?: boolean;
}) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: square ? size * 0.32 : size / 2,
        backgroundColor: `${color}1F`,
        borderWidth: 1,
        borderColor: `${color}26`,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Icon name={icon} size={size * 0.5} color={color} />
    </View>
  );
}

// ---------- states ----------
export function EmptyState({ icon, title, message, action }: { icon: string; title: string; message?: string; action?: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xxl, gap: spacing.sm }}>
      <Glass rounded={36} style={{ width: 84, height: 84, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm }}>
        <Icon name={icon} size={38} color={colors.primary} />
      </Glass>
      <AppText variant="subheading" style={{ textAlign: 'center' }}>
        {title}
      </AppText>
      {message ? (
        <AppText muted style={{ textAlign: 'center' }}>
          {message}
        </AppText>
      ) : null}
      {action}
    </View>
  );
}

export function Loading() {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xxl }}>
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <EmptyState
      icon="cloud-off-outline"
      title="Couldn't load"
      message={message}
      action={onRetry ? <Button title="Try again" variant="secondary" compact onPress={onRetry} /> : undefined}
    />
  );
}

export function ProgressBar({ percent, color, height = 8 }: { percent: number; color?: string; height?: number }) {
  const { colors } = useTheme();
  const tone = color ?? (percent >= 100 ? colors.danger : percent >= 80 ? colors.warning : colors.primary);
  const target = Math.min(100, Math.max(0, percent));
  const width = useSharedValue(0);
  useEffect(() => {
    width.set(withTiming(target, { duration: 900, easing: Easing.out(Easing.cubic) }));
  }, [target, width]);
  const fill = useAnimatedStyle(() => ({ width: `${width.get()}%` }));
  return (
    <View style={{ height, backgroundColor: colors.surfaceAlt, borderRadius: height / 2, overflow: 'hidden' }}>
      <Animated.View
        style={[
          { height: '100%', borderRadius: height / 2, backgroundColor: tone, experimental_backgroundImage: `linear-gradient(90deg, ${tone}B3, ${tone})` },
          fill,
        ]}
      />
    </View>
  );
}

const OVERLAY_ENTER = { duration: 320, easing: Easing.out(Easing.cubic) };
const OVERLAY_EXIT = { duration: 200, easing: Easing.in(Easing.cubic) };

/** Drives a modal overlay in and out. `onHidden` runs after the close animation. */
export function useOverlayMotion(visible: boolean, onHidden?: () => void, dragY?: SharedValue<number>) {
  const progress = useSharedValue(0);
  const [present, setPresent] = useState(visible);
  const onHiddenRef = useRef(onHidden);

  const hide = useCallback(() => {
    setPresent(false);
    onHiddenRef.current?.();
  }, []);

  useEffect(() => {
    onHiddenRef.current = onHidden;
  }, [onHidden]);

  if (visible && !present) setPresent(true);

  useEffect(() => {
    if (!present) return;
    if (visible) {
      progress.set(0);
      progress.set(withTiming(1, OVERLAY_ENTER));
      return;
    }
    progress.set(
      withTiming(0, OVERLAY_EXIT, (finished) => {
        if (finished) scheduleOnRN(hide);
      }),
    );
  }, [visible, present, hide, progress]);

  const scrimStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const cardStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ scale: 0.94 + progress.get() * 0.06 }],
  }));
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.get()) * 800 + (dragY ? dragY.get() : 0) }],
  }));
  const toastStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ translateY: (1 - progress.get()) * -18 }],
  }));

  return { mounted: present, scrimStyle, cardStyle, sheetStyle, toastStyle };
}

/** Frosted panel used by dialogs and sheets. iOS blurs; Android uses a solid surface. */
export function FrostedSurface({
  children,
  style,
  rounded = radius.xl,
  edge = 'all',
  fill = false,
}: {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  rounded?: number;
  edge?: 'all' | 'top';
  /** Let the content grow with the surface; the first child stays at the top, the last at the bottom. */
  fill?: boolean;
}) {
  const { colors, dark } = useTheme();
  const blur = Platform.OS === 'ios';
  const corners =
    edge === 'top'
      ? { borderTopLeftRadius: rounded, borderTopRightRadius: rounded }
      : { borderRadius: rounded };
  return (
    <View
      style={[
        {
          overflow: 'hidden',
          backgroundColor: blur ? colors.glassStrong : colors.surface,
          borderWidth: 1,
          borderColor: colors.glassBorder,
          boxShadow: `0 24px 60px ${colors.shadow}`,
          ...corners,
        },
        style,
      ]}>
      {blur ? (
        <BlurView
          pointerEvents="none"
          intensity={dark ? 55 : 80}
          tint={dark ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight'}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { experimental_backgroundImage: `linear-gradient(180deg, ${colors.glassHighlight} 0%, rgba(255,255,255,0) 46%)` },
        ]}
      />
      <View style={fill ? { zIndex: 1, flexGrow: 1, justifyContent: 'space-between' } : { zIndex: 1 }}>{children}</View>
    </View>
  );
}

export function OverlayScrim({ style, onPress }: { style?: object; onPress?: () => void }) {
  const { colors, dark } = useTheme();
  const wash = Platform.OS === 'ios' ? (dark ? 'rgba(0,0,0,0.45)' : 'rgba(0,0,0,0.22)') : colors.scrim;
  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]}>
      <Pressable accessibilityLabel="Dismiss" style={StyleSheet.absoluteFill} onPress={onPress}>
        {Platform.OS === 'ios' ? (
          <BlurView pointerEvents="none" intensity={28} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
        ) : null}
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: wash }]} />
      </Pressable>
    </Animated.View>
  );
}

type SheetDragControls = {
  dragY: SharedValue<number>;
  atTop: SharedValue<boolean>;
  onClose: () => void;
  /** Present when the sheet can be pulled up to full screen: progress 0 = natural height, 1 = full screen. */
  expand?: { progress: SharedValue<number>; baseHeight: SharedValue<number>; fullHeight: number };
};

const SheetDragContext = createContext<SheetDragControls | null>(null);

const EXPAND_TIMING = { duration: 240, easing: Easing.out(Easing.cubic) };

/**
 * Pull the sheet down to close. Upward movement stays with the list, unless the sheet is
 * expandable: then pulling up grows it to full screen, and pulling down shrinks it back first.
 */
function DismissibleSheet({ header, children, tall = false }: { header: ReactNode; children: ReactNode; tall?: boolean }) {
  const drag = useContext(SheetDragContext);
  const dragY = drag?.dragY;
  const atTop = drag?.atTop;
  const closeSheet = drag?.onClose;
  const expand = drag?.expand;
  const startExpanded = useSharedValue(0);
  const native = useNativeGesture();
  const pan = usePanGesture(
    useMemo(
      () => ({
        enabled: atTop,
        simultaneousWith: native,
        activeOffsetY: (expand ? [-12, 12] : [-10000, 12]) as [number, number],
        ...(expand ? {} : { failOffsetY: [-16, 10000] as [number, number] }),
        failOffsetX: [-28, 28] as [number, number],
        cancelsTouchesInView: true,
        onActivate: () => {
          'worklet';
          startExpanded.set(expand ? expand.progress.get() : 0);
        },
        onUpdate: (event: PanGestureActiveEvent) => {
          'worklet';
          if (!dragY || !atTop?.get()) return;
          const ty = event.translationY;
          if (expand) {
            const room = Math.max(1, expand.fullHeight - expand.baseHeight.get());
            if (startExpanded.get() >= 1) {
              expand.progress.set(1 - Math.min(1, Math.max(0, ty) / room));
              return;
            }
            if (ty < 0) {
              expand.progress.set(Math.min(1, -ty / room));
              dragY.set(0);
              return;
            }
            expand.progress.set(0);
          }
          dragY.set(Math.max(0, ty));
        },
        onDeactivate: (event: PanGestureActiveEvent) => {
          'worklet';
          if (!dragY || !closeSheet) return;
          const top = atTop?.get() ?? true;
          const ty = event.translationY;
          const vy = event.velocityY;
          if (expand) {
            if (startExpanded.get() >= 1) {
              const collapse = top && (ty > 80 || vy > 800);
              expand.progress.set(withTiming(collapse ? 0 : 1, EXPAND_TIMING));
              return;
            }
            if (ty < 0) {
              expand.progress.set(withTiming(ty < -60 || vy < -800 ? 1 : 0, EXPAND_TIMING));
              return;
            }
          }
          const y = top ? Math.max(0, ty) : 0;
          if (y > 90 || (top && vy > 800)) {
            scheduleOnRN(closeSheet);
            return;
          }
          dragY.set(withTiming(0, { duration: 180 }));
        },
      }),
      [atTop, closeSheet, dragY, expand, native, startExpanded],
    ),
  );
  const { height } = useSafeAreaFrame();
  const insets = useSafeAreaInsets();
  const [headerHeight, setHeaderHeight] = useState(64);
  // Tall sheets: while the keyboard is open the sheet reaches the top of the app (see SheetFrame), so the
  // form gets whatever room is left above the keyboard. Driven by the keyboard animation itself.
  const keyboard = useReanimatedKeyboardAnimation();
  const maxScroll = tall
    ? Math.max(120, height - insets.top - headerHeight - Math.max(insets.bottom, spacing.sm) - 2)
    : Math.max(240, height * 0.78);
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    scrollY.set(event.contentOffset.y);
    if (atTop) atTop.set(event.contentOffset.y <= 1);
  });
  const scrollRoom = useAnimatedStyle(() => ({ maxHeight: Math.max(120, maxScroll - Math.abs(keyboard.height.get())) }));
  const scroller = (
    <KeyboardAwareScrollView
      style={tall ? undefined : { maxHeight: maxScroll }}
      // The frame's KeyboardAvoidingView already lifts the sheet above the keyboard. Letting this
      // scroller also pad itself by the keyboard height made the sheet stretch to the top on focus.
      enabled={false}
      bottomOffset={spacing.md}
      contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xl, gap: spacing.lg }}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      showsVerticalScrollIndicator={false}
      onScroll={onScroll}>
      {children}
    </KeyboardAwareScrollView>
  );
  if (!drag) {
    return (
      <View>
        <View onLayout={(e) => setHeaderHeight(e.nativeEvent.layout.height)}>{header}</View>
        {/* Sheets reveal on open, not on scroll: items measured while the sheet is still sliding up would stay hidden. */}
        <RevealScope scrollY={null}>{tall ? <Animated.View style={scrollRoom}>{scroller}</Animated.View> : scroller}</RevealScope>
      </View>
    );
  }
  return (
    <GestureDetector gesture={pan}>
      <View>
        <View onLayout={(e) => setHeaderHeight(e.nativeEvent.layout.height)}>{header}</View>
        <RevealScope scrollY={null}>
          <GestureDetector gesture={native}>{tall ? <Animated.View style={scrollRoom}>{scroller}</Animated.View> : scroller}</GestureDetector>
        </RevealScope>
      </View>
    </GestureDetector>
  );
}


/** Animated bottom sheet shell. Content hugs its height up to most of the screen. */
export function SheetFrame({
  visible,
  onClose,
  onHidden,
  dismissOnScrim = false,
  dragToDismiss = false,
  expandable = false,
  tall = false,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  onHidden?: () => void;
  dismissOnScrim?: boolean;
  /** Header can be pulled down to close. */
  dragToDismiss?: boolean;
  /** With `dragToDismiss`: pull up to grow to full screen, pull down to shrink back, then again to close. */
  expandable?: boolean;
  /** Content may grow until the sheet's top meets the app's header bar (instead of most of the screen). */
  tall?: boolean;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { height: screenHeight } = useSafeAreaFrame();
  const dragY = useSharedValue(0);
  const atTop = useSharedValue(true);
  const expandProgress = useSharedValue(0);
  const baseHeight = useSharedValue(0);
  const bottomPad = Math.max(insets.bottom, spacing.sm);
  /** Content height when fully expanded (the sheet's own padding sits outside it). */
  const fullHeight = screenHeight * 0.94 - bottomPad;
  const canExpand = dragToDismiss && expandable;
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const close = useCallback(() => onCloseRef.current(), []);
  const dragControls = useMemo<SheetDragControls>(
    () => ({
      dragY,
      atTop,
      onClose: close,
      expand: canExpand ? { progress: expandProgress, baseHeight, fullHeight } : undefined,
    }),
    [dragY, atTop, close, canExpand, expandProgress, baseHeight, fullHeight],
  );
  const { mounted, scrimStyle, sheetStyle } = useOverlayMotion(visible, onHidden, dragY);
  // Only the content wrapper grows, and only while pulled up: collapsed, the sheet hugs its content.
  const expandStyle = useAnimatedStyle(() => {
    const p = expandProgress.get();
    if (p <= 0) return { minHeight: 0 };
    const base = baseHeight.get();
    return { minHeight: base + Math.max(0, fullHeight - base) * p };
  });

  useLayoutEffect(() => {
    if (visible) {
      dragY.set(0);
      atTop.set(true);
      expandProgress.set(0);
    }
  }, [visible, dragY, atTop, expandProgress]);

  // Tall sheets stay attached to the bottom of the screen and, while the keyboard is open, stretch all the
  // way up to the top of the app (just under the status bar). Instead of the whole sheet being lifted, a
  // spacer at its bottom grows with the keyboard, so the content sits right above it.
  const keyboard = useReanimatedKeyboardAnimation();
  const keyboardSpacer = useAnimatedStyle(() => ({ height: Math.abs(keyboard.height.get()) }));
  const appHeight = screenHeight - insets.top;
  // Grows with the keyboard animation, from the content's own height up to the whole app.
  const reachTop = useAnimatedStyle(() => ({ minHeight: keyboard.progress.get() * appHeight }));

  const frame = (
    <View style={{ flex: 1 }}>
      <OverlayScrim style={scrimStyle} onPress={dismissOnScrim ? onClose : undefined} />
      <KeyboardAvoidingView behavior="padding" enabled={!tall} pointerEvents="box-none" style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Animated.View
          style={[
            { width: '100%' },
            { maxHeight: tall ? appHeight : '94%' },
            tall ? reachTop : null,
            sheetStyle,
          ]}>
          <FrostedSurface edge="top" fill={tall} style={[{ paddingBottom: bottomPad }, tall ? { flexGrow: 1 } : null]}>
            <SheetDragContext.Provider value={dragToDismiss ? dragControls : null}>
              {canExpand ? (
                <Animated.View
                  style={expandStyle}
                  onLayout={(e) => {
                    // Natural height, measured while collapsed; the expanded height grows from here.
                    if (expandProgress.get() === 0) baseHeight.set(e.nativeEvent.layout.height);
                  }}>
                  {children}
                </Animated.View>
              ) : (
                children
              )}
            </SheetDragContext.Provider>
            {tall ? <Animated.View style={keyboardSpacer} /> : null}
          </FrostedSurface>
        </Animated.View>
      </KeyboardAvoidingView>
    </View>
  );
  return (
    <Modal visible={mounted} transparent statusBarTranslucent animationType="none" onRequestClose={onClose}>
      {dragToDismiss ? <GestureHandlerRootView style={{ flex: 1 }}>{frame}</GestureHandlerRootView> : frame}
    </Modal>
  );
}

/** Bottom sheet with a title bar; content scrolls. */
export function Sheet({
  visible,
  title,
  icon,
  onClose,
  showClose = true,
  dragToDismiss = false,
  expandable = false,
  tall = false,
  children,
}: {
  visible: boolean;
  title?: string;
  icon?: string;
  onClose: () => void;
  /** Hide the header close button. The sheet still closes from the scrim or a downward drag. */
  showClose?: boolean;
  /** Pull the header down to close. */
  dragToDismiss?: boolean;
  /** With `dragToDismiss`: pull up to go full screen. */
  expandable?: boolean;
  /** With `dragToDismiss`: hug the content, but allow it to grow up to the app's header bar. */
  tall?: boolean;
  children: ReactNode;
}) {
  const { height } = useSafeAreaFrame();
  const { onScroll } = useRevealScroll();
  const header = <SheetHeader title={title} icon={icon} onClose={onClose} showClose={showClose} />;
  return (
    <SheetFrame visible={visible} onClose={onClose} dismissOnScrim dragToDismiss={dragToDismiss} expandable={expandable} tall={tall && dragToDismiss}>
      {dragToDismiss ? (
        <DismissibleSheet header={header} tall={tall}>
          {children}
        </DismissibleSheet>
      ) : (
        <>
          {header}
          <RevealScope scrollY={null}>
            <KeyboardAwareScrollView
              style={{ maxHeight: Math.max(240, height * 0.78) }}
              bottomOffset={spacing.md}
              contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, gap: spacing.lg }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              onScroll={onScroll}>
              {children}
            </KeyboardAwareScrollView>
          </RevealScope>
        </>
      )}
    </SheetFrame>
  );
}

export function SheetHeader({ title, icon, onClose, showClose = true }: { title?: string; icon?: string; onClose: () => void; showClose?: boolean }) {
  const { colors } = useTheme();
  const showTitleRow = Boolean(title || icon || showClose);
  return (
    <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: showTitleRow ? spacing.md : spacing.sm, gap: spacing.md }}>
      <View style={{ alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: colors.textSubtle, opacity: 0.45 }} />
      {showTitleRow ? (
        <Row style={{ gap: spacing.sm }}>
          {icon ? <Icon name={icon} size={22} color={colors.primary} /> : null}
          {title ? (
            <AppText variant="heading" style={{ flex: 1 }}>
              {title}
            </AppText>
          ) : (
            <View style={{ flex: 1 }} />
          )}
          {showClose ? <IconButton icon="close" label="Close" glass onPress={onClose} /> : null}
        </Row>
      ) : null}
    </View>
  );
}

export function Banner({
  icon,
  text,
  tone = 'info',
  onPress,
}: {
  icon?: string;
  text: string;
  tone?: 'info' | 'success' | 'warning' | 'danger';
  onPress?: () => void;
}) {
  const { colors } = useTheme();
  const color = { info: colors.primary, success: colors.success, warning: colors.warning, danger: colors.danger }[tone];
  return (
    <Animated.View entering={FadeInDown.duration(350)}>
      <Pressable
        onPress={onPress}
        disabled={!onPress}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
          padding: spacing.md,
          borderRadius: radius.md,
          backgroundColor: `${color}14`,
          borderWidth: 1,
          borderColor: `${color}33`,
          opacity: pressed ? 0.7 : 1,
        })}>
        {icon ? (
          <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: `${color}22`, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={icon} size={16} color={color} />
          </View>
        ) : null}
        <AppText variant="caption" color={color} style={{ flex: 1, lineHeight: 18, fontWeight: '600' }}>
          {text}
        </AppText>
        {onPress ? <Icon name="chevron-right" size={18} color={color} /> : null}
      </Pressable>
    </Animated.View>
  );
}
