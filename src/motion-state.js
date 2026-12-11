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


export function parseCssDurationMs(value, fallbackMs = 0) {
  if (typeof value !== 'string') return fallbackMs;
  const parts = value.split(',').map(part => part.trim()).filter(Boolean);
  if (!parts.length) return fallbackMs;
  let maxMs = -1;
  for (const part of parts) {
    const match = part.match(/^(-?(?:\d+\.?\d*|\.\d+))(ms|s)$/i);
    if (!match) continue;
    const numeric = Number(match[1]);
    if (!Number.isFinite(numeric)) continue;
    const ms = match[2].toLowerCase() === 's' ? numeric * 1000 : numeric;
    if (ms > maxMs) maxMs = ms;
  }
  return maxMs >= 0 ? maxMs : fallbackMs;
}

export function computeRippleGeometry(rect, point) {
  const left = Number(rect?.left) || 0;
  const top = Number(rect?.top) || 0;
  const width = Math.max(0, Number(rect?.width) || 0);
  const height = Math.max(0, Number(rect?.height) || 0);
  const hasPointer = Boolean(
    point && Number.isFinite(point.clientX) && Number.isFinite(point.clientY),
  );
  const x = hasPointer
    ? Math.max(0, Math.min(width, point.clientX - left))
    : width / 2;
  const y = hasPointer
    ? Math.max(0, Math.min(height, point.clientY - top))
    : height / 2;
  const radius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
  return {
    x,
    y,
    radius,
    diameter: radius * 2,
    centered: !hasPointer,
  };
}

export function createPresenceState() {
  let current = 'idle';
  let token = 0;

  return {
    state() {
      return current;
    },
    token() {
      return token;
    },
    enter() {
      const interruptedExit = current === 'exiting';
      token += 1;
      current = 'open';
      return { token, interruptedExit };
    },
    requestExit({ immediate = false } = {}) {
      if (current === 'idle') return { action: 'noop', token };
      if (current === 'exiting' && !immediate) return { action: 'noop', token };
      token += 1;
      if (immediate) {
        current = 'idle';
        return { action: 'complete', token };
      }
      current = 'exiting';
      return { action: 'start', token };
    },
    finishExit(exitToken) {
      if (current !== 'exiting' || exitToken !== token) return false;
      current = 'idle';
      return true;
    },
    reset() {
      token += 1;
      current = 'idle';
      return token;
    },
  };
}
