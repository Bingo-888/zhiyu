/**
 * 界面动效偏好与降级判定纯逻辑（DOM-free，可在 Node 中单元测试）。
 */

export const MOTION_MODES = Object.freeze([
  ['auto', '跟随系统'],
  ['standard', '标准动效'],
  ['reduce', '减弱动效'],
]);

export const DEFAULT_MOTION_MODE = 'auto';
export const MOTION_STORAGE_KEY = 'zhiyu:motion-mode';

const VALID_MODES = new Set(MOTION_MODES.map(([id]) => id));

export function parseStoredMotionMode(input) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input.mode : input;
  if (typeof raw !== 'string') return null;
  const candidate = raw.trim();
  return VALID_MODES.has(candidate) ? candidate : null;
}

export function normalizeMotionMode(input, fallback = DEFAULT_MOTION_MODE) {
  const parsed = parseStoredMotionMode(input);
  if (parsed) return parsed;
  return parseStoredMotionMode(fallback) ?? DEFAULT_MOTION_MODE;
}

export function resolveMotionMode(preference, { systemReduced = false } = {}) {
  const normalized = normalizeMotionMode(preference);
  if (normalized === 'standard' || normalized === 'reduce') return normalized;
  return systemReduced ? 'reduce' : 'standard';
}

export function shouldReduceMotion(preference, options) {
  return resolveMotionMode(preference, options) === 'reduce';
}

export function motionStatusText(preference, options = {}) {
  const normalized = normalizeMotionMode(preference);
  const resolved = resolveMotionMode(normalized, options);
  if (normalized === 'standard') return '始终使用标准动效。';
  if (normalized === 'reduce') return '始终减弱动效，过渡与动画将即时完成。';
  return resolved === 'reduce'
    ? '跟随系统，当前已减弱动效（系统已开启减少动态效果）。'
    : '跟随系统，当前使用标准动效。';
}
