import {
  forwardRef,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  findNodeHandle,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import {
  createPresence,
  dialogPlacement,
  motionTokens,
  notices,
  shape,
  space,
  styleTokens,
  typography,
  type DesignMotion,
  type DesignStyle,
  type PresenceController,
  type PresenceOptions,
  type PresencePhase,
  type PresenceRole,
} from '@zhiyu/design';
import { FeedbackPressable } from './feedback';
import { SheetSafeArea } from './sheet-safe-area';
import type { ThemeColors } from './theme';

type WindowsKeyEvent = {
  nativeEvent: { code: string };
};

type WindowsKeyViewProps = ViewProps & {
  onKeyDown?: (event: WindowsKeyEvent) => void;
  keyDownEvents?: readonly {
    code: 'Escape';
    handledEventPhase: 3;
  }[];
};

// React Native core does not declare RNW's keyboard props. Keep the extension
// narrow and render through the same core View on Android.
const WindowsKeyView = View as unknown as ComponentType<WindowsKeyViewProps>;

/* ------------------------------------------------------------------ */
/* Buttons                                                             */
/* ------------------------------------------------------------------ */

export type AppButtonVariant = 'primary' | 'secondary' | 'text' | 'danger' | 'dangerText';

export type AppButtonProps = {
  /** Visible label; also the stable accessible name unless accessibilityLabel overrides it. */
  label: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  onPress?: () => void;
  variant?: AppButtonVariant;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  colors: ThemeColors;
  busy?: boolean;
  busyLabel?: string;
  disabled?: boolean;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  expanded?: boolean;
  testID?: string;
};

function buttonColors(variant: AppButtonVariant, colors: ThemeColors) {
  switch (variant) {
    case 'primary':
      return { background: colors.accent, foreground: colors.onAccent, border: colors.accent };
    case 'danger':
      return { background: colors.danger, foreground: colors.onDanger, border: colors.danger };
    case 'secondary':
      return { background: colors.surface, foreground: colors.ink, border: colors.controlBorder };
    case 'dangerText':
      return { background: 'transparent', foreground: colors.danger, border: 'transparent' };
    case 'text':
      return { background: 'transparent', foreground: colors.inkSecondary, border: 'transparent' };
    default:
      return { background: colors.accent, foreground: colors.onAccent, border: colors.accent };
  }
}

/** Shared native button: primary / secondary / text / solid danger / quiet danger. */
export const AppButton = forwardRef<View, AppButtonProps>(function AppButton(
  {
    label,
    accessibilityLabel,
    accessibilityHint,
    onPress,
    variant = 'secondary',
    appearanceStyle,
    motion,
    colors,
    busy = false,
    busyLabel,
    disabled = false,
    icon,
    style,
    textStyle,
    expanded,
    testID,
  },
  ref,
) {
  const tokens = styleTokens[appearanceStyle];
  const palette = buttonColors(variant, colors);
  const inactive = disabled || busy;
  const compactText = variant === 'text' || variant === 'dangerText';
  return (
    <FeedbackPressable
      ref={ref}
      feedbackStyle={appearanceStyle}
      motion={motion}
      rippleColor={colors.ripple}
      accessibilityRole="button"
      testID={testID}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{
        disabled: inactive,
        busy,
        ...(expanded === undefined ? {} : { expanded }),
      }}
      disabled={inactive}
      onPress={inactive ? undefined : onPress}
      onAccessibilityTap={inactive ? undefined : onPress}
      style={[
        {
          minWidth: tokens.density.minTarget,
          minHeight: tokens.density.minTarget,
          justifyContent: 'center',
          alignItems: 'center',
          paddingHorizontal: compactText ? space.sm : space.md,
          paddingVertical: space.xs,
          borderRadius: tokens.radii.control,
          borderWidth: variant === 'secondary' ? 1 : 0,
          borderColor: palette.border,
          backgroundColor: palette.background,
          opacity: disabled && !busy ? 0.55 : 1,
        },
        style,
      ]}
      contentStyle={uiStyles.rowCenter}
    >
      {busy ? (
        <ActivityIndicator size="small" color={palette.foreground} />
      ) : (
        icon
      )}
      <Text
        style={[
          {
            color: palette.foreground,
            fontSize: typography.label.size,
            lineHeight: typography.label.lineHeight,
            fontWeight: '600',
            textAlign: 'center',
            flexShrink: 1,
          },
          textStyle,
        ]}
      >
        {busy ? (busyLabel ?? label) : label}
      </Text>
    </FeedbackPressable>
  );
});

export type IconButtonProps = {
  label: string;
  onPress?: () => void;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  colors: ThemeColors;
  disabled?: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
};

/** Icon-only control with a required accessible name. */
export const IconButton = forwardRef<View, IconButtonProps>(function IconButton(
  { label, onPress, appearanceStyle, motion, colors, disabled = false, children, style },
  ref,
) {
  const tokens = styleTokens[appearanceStyle];
  return (
    <FeedbackPressable
      ref={ref}
      feedbackStyle={appearanceStyle}
      motion={motion}
      kind="icon"
      rippleColor={colors.ripple}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
      onAccessibilityTap={disabled ? undefined : onPress}
      style={[
        {
          width: tokens.density.minTarget,
          height: tokens.density.minTarget,
          minWidth: tokens.density.minTarget,
          minHeight: tokens.density.minTarget,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: tokens.radii.control,
          opacity: disabled ? 0.55 : 1,
        },
        style,
      ]}
      contentStyle={uiStyles.center}
    >
      {children}
    </FeedbackPressable>
  );
});

/** Two local strokes drawn as a close (×) glyph, never an emoji. */
export function CloseGlyph({ color }: { color: string }) {
  return (
    <View style={uiStyles.glyphBox} accessible={false} importantForAccessibility="no-hide-descendants">
      <View style={[uiStyles.glyphLine, uiStyles.glyphForward, { backgroundColor: color }]} />
      <View style={[uiStyles.glyphLine, uiStyles.glyphBack, { backgroundColor: color }]} />
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Field / badge / card / progress                                     */
/* ------------------------------------------------------------------ */

export type AppTextFieldProps = Omit<TextInputProps, 'style'> & {
  label: string;
  error?: string;
  appearanceStyle: DesignStyle;
  colors: ThemeColors;
  style?: StyleProp<TextStyle>;
};

export const AppTextField = forwardRef<TextInput, AppTextFieldProps>(function AppTextField(
  { label, error, appearanceStyle, colors, style, ...rest },
  ref,
) {
  const tokens = styleTokens[appearanceStyle];
  return (
    <View style={uiStyles.field}>
      <Text style={[uiStyles.fieldLabel, { color: colors.ink }]}>{label}</Text>
      <TextInput
        {...rest}
        ref={ref}
        accessibilityLabel={label}
        placeholderTextColor={colors.inkTertiary}
        style={[
          {
            minHeight: tokens.density.controlHeight,
            borderWidth: 1,
            borderColor: error ? colors.danger : colors.controlBorder,
            borderRadius: tokens.radii.control,
            backgroundColor: colors.inset,
            color: colors.ink,
            paddingHorizontal: space.sm,
            paddingVertical: space.xs,
            fontSize: typography.body.size,
            lineHeight: typography.body.lineHeight,
          },
          style,
        ]}
      />
      {error ? (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[uiStyles.fieldError, { color: colors.danger }]}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
});

export type BadgeTone = 'neutral' | 'accent' | 'danger' | 'buoy';

export function Badge({
  label,
  tone = 'neutral',
  appearanceStyle,
  colors,
}: {
  label: string;
  tone?: BadgeTone;
  appearanceStyle: DesignStyle;
  colors: ThemeColors;
}) {
  const tokens = styleTokens[appearanceStyle];
  const palette =
    tone === 'accent'
      ? { background: colors.accentSoft, foreground: colors.accent, border: colors.accent }
      : tone === 'danger'
        ? { background: colors.dangerSoft, foreground: colors.danger, border: colors.danger }
        : tone === 'buoy'
          ? { background: colors.buoySoft, foreground: colors.ink, border: colors.buoy }
          : { background: colors.inset, foreground: colors.inkSecondary, border: colors.line };
  return (
    <View
      style={[
        uiStyles.badge,
        {
          backgroundColor: palette.background,
          borderColor: palette.border,
          borderRadius: tokens.radii.pill,
        },
      ]}
    >
      <Text
        style={[
          uiStyles.badgeText,
          { color: palette.foreground, fontSize: typography.label.size, lineHeight: typography.label.lineHeight },
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

/**
 * 潮线：只表达真实任务点比例的海玻璃进度轨；数字与文字同时出现，
 * 当前节点不使用浮标橙（橙色留给下一项任务与当前卡）。
 */
export function TideProgress({
  done,
  total,
  appearanceStyle,
  colors,
}: {
  done: number;
  total: number;
  appearanceStyle: DesignStyle;
  colors: ThemeColors;
}) {
  const tokens = styleTokens[appearanceStyle];
  const safeTotal = Math.max(0, Math.floor(Number(total) || 0));
  const safeDone = Math.min(Math.max(0, Math.floor(Number(done) || 0)), safeTotal);
  const percent = safeTotal > 0 ? Math.round((safeDone / safeTotal) * 100) : 0;
  const text = `已完成 ${safeDone} / ${safeTotal} 个任务点`;
  const valueText = safeTotal > 0 ? `${text}，${percent}%` : '还没有任务点（已完成 0 / 0）';
  return (
    <View style={uiStyles.tide}>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={valueText}
        accessibilityValue={{ min: 0, max: safeTotal, now: safeDone, text: valueText }}
        style={[
          uiStyles.tideTrack,
          {
            backgroundColor: colors.inset,
            borderColor: colors.line,
            borderRadius: tokens.radii.pill,
          },
        ]}
      >
        <View
          style={[
            uiStyles.tideFill,
            { width: `${percent}%`, backgroundColor: colors.accent, borderRadius: tokens.radii.pill },
          ]}
        />
        {safeTotal > 0 ? (
          <View
            style={[
              uiStyles.tideNode,
              {
                left: `${percent}%`,
                marginLeft: percent === 0 ? 0 : percent === 100 ? -14 : -7,
                backgroundColor: colors.surface,
                borderColor: colors.accent,
              },
            ]}
          />
        ) : null}
      </View>
      <View style={uiStyles.tideTextRow}>
        <Text style={[uiStyles.tideLabel, { color: colors.ink }]}>{text}</Text>
        <Text style={[uiStyles.tideMeta, { color: colors.inkSecondary }]}>
          {safeTotal > 0 ? `${percent}%` : '还没有任务点'}
        </Text>
      </View>
    </View>
  );
}

export type SurfaceCardProps = ViewProps & {
  appearanceStyle: DesignStyle;
  theme: 'light' | 'dark';
  colors: ThemeColors;
};

export function SurfaceCard({
  appearanceStyle,
  theme,
  colors,
  style,
  children,
  ...rest
}: SurfaceCardProps) {
  const tokens = styleTokens[appearanceStyle];
  const elevation = tokens.nativeElevation[theme].card;
  return (
    <View
      {...rest}
      style={[
        {
          backgroundColor: colors.surface,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.line,
          borderRadius: tokens.radii.card,
          padding: tokens.density.cardPadding,
          shadowColor: elevation.shadowColor,
          shadowOpacity: elevation.shadowOpacity,
          shadowRadius: elevation.shadowRadius,
          shadowOffset: elevation.shadowOffset,
          elevation: elevation.elevation,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Empty / loading / error states                                      */
/* ------------------------------------------------------------------ */

export function LoadingState({
  label,
  appearanceStyle,
  theme,
  colors,
}: {
  label: string;
  appearanceStyle: DesignStyle;
  theme: 'light' | 'dark';
  colors: ThemeColors;
}) {
  const tokens = styleTokens[appearanceStyle];
  return (
    <View style={uiStyles.loading} accessibilityLiveRegion="polite">
      <View style={uiStyles.loadingRow}>
        <ActivityIndicator color={colors.accent} accessible={false} />
        <Text style={[uiStyles.loadingLabel, { color: colors.inkSecondary }]}>{label}</Text>
      </View>
      {[0, 1].map((index) => (
        <SurfaceCard
          key={index}
          appearanceStyle={appearanceStyle}
          theme={theme}
          colors={colors}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={uiStyles.skeletonCard}
        >
          <View
            style={[uiStyles.skeletonTitle, { backgroundColor: colors.inset, borderRadius: tokens.radii.inset }]}
          />
          <View
            style={[uiStyles.skeletonLine, { backgroundColor: colors.inset, borderRadius: tokens.radii.inset }]}
          />
          <View
            style={[uiStyles.skeletonTrack, { backgroundColor: colors.inset, borderRadius: tokens.radii.pill }]}
          />
          <View
            style={[uiStyles.skeletonLineShort, { backgroundColor: colors.inset, borderRadius: tokens.radii.inset }]}
          />
        </SurfaceCard>
      ))}
    </View>
  );
}

export function EmptyState({
  title,
  description,
  action,
  appearanceStyle,
  theme,
  colors,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  appearanceStyle: DesignStyle;
  theme: 'light' | 'dark';
  colors: ThemeColors;
}) {
  return (
    <SurfaceCard
      appearanceStyle={appearanceStyle}
      theme={theme}
      colors={colors}
      style={uiStyles.stateCard}
    >
      <Text accessibilityRole="header" style={[uiStyles.stateTitle, { color: colors.ink }]}>
        {title}
      </Text>
      <Text style={[uiStyles.stateDescription, { color: colors.inkSecondary }]}>{description}</Text>
      {action ? <View style={uiStyles.stateAction}>{action}</View> : null}
    </SurfaceCard>
  );
}

export function ErrorState({
  title,
  message,
  retryLabel = '重试',
  onRetry,
  appearanceStyle,
  motion,
  theme,
  colors,
}: {
  title: string;
  message: string;
  retryLabel?: string;
  onRetry: () => void;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  colors: ThemeColors;
}) {
  return (
    <SurfaceCard
      appearanceStyle={appearanceStyle}
      theme={theme}
      colors={colors}
      style={[uiStyles.stateCard, { borderColor: colors.danger, backgroundColor: colors.dangerSoft }]}
    >
      <Text
        accessibilityRole="header"
        accessibilityLiveRegion="assertive"
        style={[uiStyles.stateTitle, { color: colors.ink }]}
      >
        {title}
      </Text>
      {message ? (
        <Text style={[uiStyles.stateDescription, { color: colors.ink }]}>{message}</Text>
      ) : null}
      <View style={uiStyles.stateAction}>
        <AppButton
          label={retryLabel}
          onPress={onRetry}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
        />
      </View>
    </SurfaceCard>
  );
}

/* ------------------------------------------------------------------ */
/* Toast                                                               */
/* ------------------------------------------------------------------ */

export type ToastMessage = { id: number; message: string };

/** Single-instance status message; a new result replaces the current one. */
export function useToast(durationMs = notices.toastVisibleMs) {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sequence = useRef(0);

  const show = useCallback(
    (message: string) => {
      if (timer.current) clearTimeout(timer.current);
      const id = ++sequence.current;
      setToast({ id, message });
      timer.current = setTimeout(() => {
        timer.current = null;
        setToast((current) => (current?.id === id ? null : current));
      }, durationMs);
    },
    [durationMs],
  );

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  return { toast, show };
}

export function Toast({
  toast,
  appearanceStyle,
  motion,
  theme,
  colors,
  bottom = 24,
}: {
  toast: ToastMessage | null;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  colors: ThemeColors;
  bottom?: number;
}) {
  const tokens = styleTokens[appearanceStyle];
  const elevation = tokens.nativeElevation[theme].raised;
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!toast) return;
    if (motion === 'reduced') {
      pulse.stopAnimation();
      pulse.setValue(1);
      return;
    }
    const effective = motionTokens(appearanceStyle, motion);
    const curve = effective.curves.decelerate;
    pulse.stopAnimation();
    pulse.setValue(effective.scales.enter);
    const animation = Animated.timing(pulse, {
      toValue: 1,
      duration: effective.durations.state,
      easing: Easing.bezier(curve[0], curve[1], curve[2], curve[3]),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [toast, appearanceStyle, motion, pulse]);

  return (
    <View pointerEvents="none" style={[uiStyles.toastRegion, { bottom }]}>
      <Animated.View
        pointerEvents="none"
        style={[
          uiStyles.toast,
          {
            opacity: toast ? 1 : 0,
            transform: [{ scale: pulse }],
            backgroundColor: colors.surface,
            borderColor: colors.accent,
            borderRadius: tokens.radii.pill,
            shadowColor: elevation.shadowColor,
            shadowOpacity: elevation.shadowOpacity,
            shadowRadius: elevation.shadowRadius,
            shadowOffset: elevation.shadowOffset,
            elevation: elevation.elevation,
          },
        ]}
      >
        <Text
          accessibilityLiveRegion="polite"
          style={[uiStyles.toastText, { color: colors.ink }]}
        >
          {toast?.message ?? ''}
        </Text>
      </Animated.View>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Modal dialog / bottom sheet with shared presence                    */
/* ------------------------------------------------------------------ */

type MutablePresenceOptions = { -readonly [K in keyof PresenceOptions]: PresenceOptions[K] };

export function useNativePresence(
  role: PresenceRole,
  appearanceStyle: DesignStyle,
  motion: DesignMotion,
  open: boolean,
): PresencePhase {
  const motionRef = useRef(motion);
  motionRef.current = motion;
  const styleRef = useRef(appearanceStyle);
  styleRef.current = appearanceStyle;
  const openRef = useRef(open);
  openRef.current = open;
  const [phase, setPhase] = useState<PresencePhase>('closed');
  const optionsRef = useRef<MutablePresenceOptions | null>(null);
  const controllerRef = useRef<PresenceController | null>(null);

  // Create the controller inside the effect so React StrictMode's
  // mount → cleanup → mount cycle gets a live controller, not a disposed one.
  useEffect(() => {
    const options: MutablePresenceOptions = {
      role,
      style: styleRef.current,
      getMotion: () => motionRef.current,
      onStateChange: (state) => setPhase(state.phase),
    };
    const controller = createPresence(options);
    optionsRef.current = options;
    controllerRef.current = controller;
    controller.setMotion(motionRef.current);
    if (openRef.current) controller.open();
    else controller.close();
    setPhase(controller.getPhase());
    return () => {
      controller.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
      if (optionsRef.current === options) optionsRef.current = null;
    };
  }, [role]);

  useEffect(() => {
    if (optionsRef.current) optionsRef.current.style = appearanceStyle;
  }, [appearanceStyle]);

  useEffect(() => {
    controllerRef.current?.setMotion(motion);
  }, [motion]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (open) controller.open();
    else controller.close();
  }, [open]);

  useEffect(() => {
    if (phase !== 'exiting') return undefined;
    const controller = controllerRef.current;
    if (!controller) return undefined;
    const epoch = controller.getSnapshot().epoch;
    // Component animation effects start in this commit; the next frame is
    // when the native Animated value and this timer can advance together.
    const frame = requestAnimationFrame(() => {
      controller.beginExit(epoch);
    });
    return () => cancelAnimationFrame(frame);
  }, [phase]);

  return phase;
}

export type AppModalProps = {
  visible: boolean;
  title: string;
  onRequestClose: () => void;
  onClosed?: () => void;
  busy?: boolean;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  colors: ThemeColors;
  windowWidth: number;
  windowHeight: number;
  initialFocusRef?: RefObject<unknown>;
  returnFocusRef?: RefObject<unknown>;
  children: ReactNode;
  actions?: ReactNode;
};

/**
 * Shared native modal. Rounded style on a narrow viewport slides up as a
 * bottom sheet with a handle and safe-area padding; everything else is a
 * centered dialog. Entry/exit run through the shared presence controller so
 * rapid reopen never lets an old exit close the new instance, and reduced
 * motion lands directly in the final state.
 */
export function AppModal({
  visible,
  title,
  onRequestClose,
  onClosed,
  busy = false,
  appearanceStyle,
  motion,
  theme,
  colors,
  windowWidth,
  windowHeight,
  initialFocusRef,
  returnFocusRef,
  children,
  actions,
}: AppModalProps) {
  const phase = useNativePresence('modal', appearanceStyle, motion, visible);
  const mounted = phase !== 'closed';
  const placement = dialogPlacement(appearanceStyle, windowWidth);
  const tokens = styleTokens[appearanceStyle];
  const effective = motionTokens(appearanceStyle, motion);
  const enterDuration = effective.durations.enter;
  const exitDuration = effective.durations.exit;
  const enterCurve = effective.curves.decelerate;
  const exitCurve = effective.curves.accelerate;
  const reduced = effective.reduced;
  const progress = useRef(new Animated.Value(0)).current;

  const initialFocusLatest = useRef(initialFocusRef);
  initialFocusLatest.current = initialFocusRef;
  const returnFocusLatest = useRef(returnFocusRef);
  returnFocusLatest.current = returnFocusRef;
  const onClosedLatest = useRef(onClosed);
  onClosedLatest.current = onClosed;
  const wasOpenRef = useRef(false);
  const previousPhaseRef = useRef<PresencePhase>('closed');

  useEffect(() => {
    if (!mounted) {
      progress.setValue(0);
      return undefined;
    }
    const target = phase === 'open' ? 1 : 0;
    if (reduced) {
      progress.stopAnimation();
      progress.setValue(target);
      return undefined;
    }
    const curve = phase === 'open' ? enterCurve : exitCurve;
    const animation = Animated.timing(progress, {
      toValue: target,
      duration: phase === 'open' ? enterDuration : exitDuration,
      easing: Easing.bezier(curve[0], curve[1], curve[2], curve[3]),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [phase, mounted, reduced, enterDuration, exitDuration, enterCurve, exitCurve, progress]);

  useEffect(() => {
    const previous = previousPhaseRef.current;
    previousPhaseRef.current = phase;
    if (phase === 'open') {
      wasOpenRef.current = true;
      const target = initialFocusLatest.current?.current;
      if (target) {
        try {
          const focusable = target as { focus?: () => void };
          if (typeof focusable.focus === 'function') focusable.focus();
          const handle = findNodeHandle(target as never);
          if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
        } catch {
          // accessibility focus is best-effort across Android and Windows
        }
      }
      return undefined;
    }
    if (phase === 'closed' && previous !== 'closed' && wasOpenRef.current) {
      wasOpenRef.current = false;
      const target = returnFocusLatest.current?.current;
      if (target) {
        try {
          const handle = findNodeHandle(target as never);
          if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
        } catch {
          // keep the dialog usable even if the platform refuses focus changes
        }
      }
      onClosedLatest.current?.();
      return undefined;
    }
    return undefined;
  }, [phase]);

  if (!mounted) return null;

  const requestClose = () => {
    if (!busy) onRequestClose();
  };
  const windowsKeyProps: Pick<WindowsKeyViewProps, 'onKeyDown' | 'keyDownEvents'> =
    Platform.OS === 'windows'
      ? {
          onKeyDown: (event) => {
            if (event.nativeEvent.code === 'Escape') requestClose();
          },
          keyDownEvents: [{ code: 'Escape', handledEventPhase: 3 }],
        }
      : {};

  const cardWidth = Math.min(windowWidth - 32, 480);
  const cardMaxHeight = Math.max(240, windowHeight - 48);
  const overlayElevation = tokens.nativeElevation[theme].overlay;
  const animationStyle =
    placement === 'sheet'
      ? {
          opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1], extrapolate: 'clamp' }),
          transform: [
            {
              translateY: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [windowHeight, 0],
                extrapolate: 'clamp',
              }),
            },
          ],
        }
      : {
          opacity: progress,
          transform: [
            {
              translateY: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [effective.offsets.medium, 0],
                extrapolate: 'clamp',
              }),
            },
            {
              scale: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [effective.scales.enter, 1],
                extrapolate: 'clamp',
              }),
            },
          ],
        };

  return (
    <Modal
      visible
      transparent
      animationType="none"
      onRequestClose={requestClose}
      statusBarTranslucent={Platform.OS === 'android'}
    >
      <WindowsKeyView
        {...windowsKeyProps}
        style={[
          uiStyles.modalRoot,
          placement === 'sheet' ? uiStyles.modalRootSheet : uiStyles.modalRootCenter,
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim, opacity: progress }]}
        />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'android' ? 'height' : undefined}
          style={[
            uiStyles.modalKeyboard,
            placement === 'sheet' ? uiStyles.justifyEnd : uiStyles.justifyCenter,
          ]}
        >
          <Animated.View
            accessibilityViewIsModal
            onAccessibilityEscape={requestClose}
            style={[
              uiStyles.modalCard,
              {
                width: placement === 'sheet' ? '100%' : cardWidth,
                maxHeight: cardMaxHeight,
                backgroundColor: colors.surface,
                borderColor: colors.line,
                borderTopLeftRadius: tokens.radii.card,
                borderTopRightRadius: tokens.radii.card,
                borderBottomLeftRadius: placement === 'sheet' ? 0 : tokens.radii.card,
                borderBottomRightRadius: placement === 'sheet' ? 0 : tokens.radii.card,
                shadowColor: overlayElevation.shadowColor,
                shadowOpacity: overlayElevation.shadowOpacity,
                shadowRadius: overlayElevation.shadowRadius,
                shadowOffset: overlayElevation.shadowOffset,
                elevation: overlayElevation.elevation,
              },
              placement === 'sheet' ? uiStyles.modalCardSheet : null,
              animationStyle,
            ]}
          >
            <SheetSafeArea enabled={placement === 'sheet'}>
              <ScrollView
                keyboardShouldPersistTaps="handled"
                style={uiStyles.modalScroll}
                contentContainerStyle={uiStyles.modalScrollContent}
              >
                {placement === 'sheet' ? (
                  <View style={[uiStyles.sheetHandle, { backgroundColor: colors.controlBorder }]} />
                ) : null}
                <View style={uiStyles.modalHeader}>
                  <Text
                    accessibilityRole="header"
                    style={[uiStyles.modalTitle, { color: colors.ink }]}
                  >
                    {title}
                  </Text>
                  <IconButton
                    label={`关闭${title}`}
                    onPress={requestClose}
                    disabled={busy}
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                  >
                    <CloseGlyph color={colors.inkSecondary} />
                  </IconButton>
                </View>
                <View style={uiStyles.modalBody}>{children}</View>
                {actions ? <View style={uiStyles.modalActions}>{actions}</View> : null}
              </ScrollView>
            </SheetSafeArea>
          </Animated.View>
        </KeyboardAvoidingView>
      </WindowsKeyView>
    </Modal>
  );
}

const uiStyles = StyleSheet.create({
  rowCenter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs },
  center: { alignItems: 'center', justifyContent: 'center' },
  glyphBox: { width: 18, height: 18, position: 'relative' },
  glyphLine: { position: 'absolute', left: 0, top: 8, width: 18, height: 2, borderRadius: shape.circle },
  glyphForward: { transform: [{ rotate: '45deg' }] },
  glyphBack: { transform: [{ rotate: '-45deg' }] },

  field: { gap: space.xs },
  fieldLabel: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  fieldError: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },

  badge: {
    borderWidth: 1,
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  badgeText: { fontWeight: '600' },

  tide: { gap: space.xs },
  tideTrack: {
    height: 10,
    borderWidth: 1,
    position: 'relative',
    justifyContent: 'center',
  },
  tideFill: { position: 'absolute', left: 0, top: 0, bottom: 0, maxWidth: '100%' },
  tideNode: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: shape.circle,
    borderWidth: 3,
    top: -3,
  },
  tideTextRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  tideLabel: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  tideMeta: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
  },

  loading: { gap: space.sm },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  loadingLabel: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  skeletonCard: { gap: space.sm, minHeight: 176 },
  skeletonTitle: { width: '58%', height: 24 },
  skeletonLine: { width: '82%', height: 14 },
  skeletonLineShort: { width: '46%', height: 14 },
  skeletonTrack: { width: '100%', height: 10 },

  stateCard: { alignItems: 'center', gap: space.sm, paddingVertical: space.xxl, paddingHorizontal: space.lg },
  stateTitle: {
    fontSize: typography.section.size,
    lineHeight: typography.section.lineHeight,
    fontWeight: '600',
    textAlign: 'center',
  },
  stateDescription: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    textAlign: 'center',
  },
  stateAction: { marginTop: space.xs },

  toastRegion: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 60,
  },
  toast: {
    maxWidth: '88%',
    borderWidth: 1,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  toastText: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
    textAlign: 'center',
  },

  modalRoot: { flex: 1 },
  modalRootSheet: { justifyContent: 'flex-end' },
  modalRootCenter: { justifyContent: 'center', alignItems: 'center', padding: space.md },
  modalKeyboard: { width: '100%' },
  justifyCenter: { alignItems: 'center', justifyContent: 'center' },
  justifyEnd: { justifyContent: 'flex-end', alignItems: 'stretch' },
  modalCard: {
    borderWidth: 1,
    overflow: 'hidden',
  },
  modalCardSheet: { alignSelf: 'stretch', borderBottomWidth: 0 },
  modalScroll: { flexGrow: 0 },
  modalScrollContent: { padding: space.xl, gap: space.md },
  modalHeader: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  modalTitle: {
    flex: 1,
    fontSize: typography.section.size,
    lineHeight: typography.section.lineHeight,
    fontWeight: '600',
    minWidth: 0,
  },
  modalBody: { gap: space.sm },
  modalActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: space.xs,
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: shape.circle,
    alignSelf: 'center',
  },
});
