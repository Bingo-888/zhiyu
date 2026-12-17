import { motionTokens, type DesignMotion, type DesignStyle } from '@zhiyu/design';
import type { SettingsTransitionDirection } from '@zhiyu/storage';

export const SETTINGS_TRANSITION_SETTLE_GRACE_MS = 100;

export type SettingsTransitionPlan = {
  readonly translateX: number;
  readonly duration: number;
  readonly fallbackDelayMs: number;
  readonly curve: readonly [number, number, number, number] | null;
};

/**
 * Settings content stays visible for the whole transition. Only translation
 * is animated, and a timer independent of the native animation restores the
 * final layout if that animation is delayed or interrupted.
 */
export function settingsTransitionPlan(
  direction: SettingsTransitionDirection,
  appearanceStyle: DesignStyle,
  motion: DesignMotion,
): SettingsTransitionPlan {
  if (direction === 'none' || motion === 'reduced') {
    return { translateX: 0, duration: 0, fallbackDelayMs: 0, curve: null };
  }
  const effective = motionTokens(appearanceStyle, motion);
  return {
    translateX:
      direction === 'forward'
        ? effective.offsets.medium
        : -effective.offsets.medium,
    duration: effective.durations.enter,
    fallbackDelayMs:
      effective.durations.enter + SETTINGS_TRANSITION_SETTLE_GRACE_MS,
    curve: effective.curves.decelerate,
  };
}
