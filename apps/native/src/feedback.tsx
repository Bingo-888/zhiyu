import { forwardRef, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  type View,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { controlFeedback, type ControlKind, type DesignMotion, type DesignStyle } from '@zhiyu/design';

export interface PressFeedback {
  readonly scale: Animated.Value;
  readonly plan: ReturnType<typeof controlFeedback>;
  readonly onPressIn: () => void;
  readonly onPressOut: () => void;
  readonly cancel: () => void;
}

/**
 * Shared press feedback: compact style animates a small Animated scale; rounded
 * style leaves scaling at 1 and relies on the native bounded Android ripple or
 * Web CSS ripple. Reduced effective motion always normalizes scale to 1 and
 * cancels any running animation immediately.
 */
export function usePressFeedback(options: {
  style: DesignStyle;
  motion: DesignMotion;
  kind?: ControlKind;
}): PressFeedback {
  const { style, motion, kind = 'button' } = options;
  const plan = controlFeedback(style, motion, kind);
  const scale = useRef(new Animated.Value(1)).current;
  const running = useRef<Animated.CompositeAnimation | null>(null);

  const stop = () => {
    running.current?.stop();
    running.current = null;
  };

  useEffect(() => {
    if (plan.pressScale === 1) {
      stop();
      scale.setValue(1);
    }
  }, [plan.pressScale, scale]);

  useEffect(() => () => {
    stop();
  }, []);

  const animateTo = (toValue: number) => {
    if (plan.pressScale === 1) return;
    stop();
    const curve = plan.curve;
    const animation = Animated.timing(scale, {
      toValue,
      duration: plan.duration,
      easing: Easing.bezier(curve[0], curve[1], curve[2], curve[3]),
      useNativeDriver: true,
    });
    running.current = animation;
    animation.start(() => {
      if (running.current === animation) running.current = null;
    });
  };

  return {
    scale,
    plan,
    onPressIn: () => animateTo(plan.pressScale),
    onPressOut: () => animateTo(1),
    cancel: () => {
      stop();
      scale.setValue(1);
    },
  };
}

export type FeedbackPressableProps = Omit<PressableProps, 'style' | 'children' | 'onPressIn' | 'onPressOut'> & {
  feedbackStyle: DesignStyle;
  motion: DesignMotion;
  kind?: ControlKind;
  rippleColor?: string;
  /** Layout and visual style of the pressable surface. */
  style?: StyleProp<ViewStyle>;
  /** Style of the animated content wrapper (the part that scales). */
  contentStyle?: StyleProp<ViewStyle>;
  children?: ReactNode;
  onPressIn?: (event: GestureResponderEvent) => void;
  onPressOut?: (event: GestureResponderEvent) => void;
};

/**
 * Pressable shell with platform-appropriate feedback:
 * - Android + rounded: native bounded ripple (android_ripple, borderless: false);
 * - compact: ~0.985 button / ~0.95 icon Animated scale;
 * - reduced: no ripple and no scale animation.
 */
export const FeedbackPressable = forwardRef<View, FeedbackPressableProps>(function FeedbackPressable({
  feedbackStyle,
  motion,
  kind = 'button',
  rippleColor,
  style,
  contentStyle,
  children,
  onPressIn,
  onPressOut,
  ...rest
}, ref) {
  const feedback = usePressFeedback({ style: feedbackStyle, motion, kind });
  const [pressed, setPressed] = useState(false);
  const useAndroidRipple = Platform.OS === 'android' && feedback.plan.ripple;
  // Windows has no Material ripple primitive. When the user picks the rounded
  // style there we keep the native selected pill and fall back to an
  // immediate pressed-state dim instead of faking an arbitrary-origin ripple.
  const pressedFallback = Platform.OS !== 'android' && feedback.plan.ripple;
  return (
    <Pressable
      {...rest}
      ref={ref}
      android_ripple={
        useAndroidRipple
          ? { color: rippleColor, borderless: false }
          : undefined
      }
      onPressIn={(event) => {
        setPressed(true);
        feedback.onPressIn();
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        feedback.onPressOut();
        onPressOut?.(event);
      }}
      style={style}
    >
      <Animated.View
        style={[
          contentStyle,
          {
            transform: [{ scale: feedback.scale }],
            opacity: pressedFallback && pressed ? 0.72 : 1,
          },
        ]}
      >
        {children}
      </Animated.View>
    </Pressable>
  );
});
