export const NATIVE_ANIMATION_SETTLE_GRACE_MS = 100;

/**
 * Native-driven animations still need a JS-owned completion bound so stalled
 * callbacks cannot leave visible content in an intermediate state.
 */
export function animationFallbackDelayMs(
  duration: number,
  reducedMotion = false,
): number {
  if (reducedMotion || !Number.isFinite(duration) || duration <= 0) return 0;
  return duration + NATIVE_ANIMATION_SETTLE_GRACE_MS;
}
