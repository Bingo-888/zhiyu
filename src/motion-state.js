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

/**
 * 计算分段页签激活胶囊的位置、尺寸与是否启用横向滑动过渡。
 */
export function computeSegmentedIndicator(
  activeBox,
  { previousBox = null, animate = true, reducedMotion = false } = {},
) {
  const target = normalizeRect(activeBox);
  if (!target) return null;
  const left = Math.round(target.left * 100) / 100;
  const top = Math.round(target.top * 100) / 100;
  const width = Math.round(target.width * 100) / 100;
  const height = Math.round(target.height * 100) / 100;
  const prev = normalizeRect(previousBox);
  const moved = Boolean(
    prev
    && (Math.abs(prev.left - left) >= 0.5 || Math.abs(prev.width - width) >= 0.5),
  );
  return {
    left,
    top,
    width,
    height,
    transform: 'translate(' + left + 'px, ' + top + 'px)',
    animate: Boolean(animate && !reducedMotion && moved),
  };
}

export function createPresenceState() {
  let current = 'idle';
  let token = 0;

  return {
    state() {
      return current;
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

const DEFAULT_FLIP_MAX_AGE_MS = 1500;
const PROJECT_SHELL_TABS = new Set(['', 'home', 'outline', 'more', 'sources', 'cards', 'quizzes']);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function normalizeRect(rect) {
  if (!rect || typeof rect !== 'object') return null;
  const left = Number(rect.left);
  const top = Number(rect.top);
  const width = Number(rect.width);
  const height = Number(rect.height);
  if (![left, top, width, height].every(Number.isFinite)) return null;
  if (width <= 0 || height <= 0) return null;
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  };
}

function normalizeViewport(viewport) {
  if (!viewport || typeof viewport !== 'object') return null;
  const width = Number(viewport.width);
  const height = Number(viewport.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return { width, height };
}

/**
 * 判断元素矩形是否仍在当前视口内，防止滚出视口或边缘微露时出现跨屏飞跃动画。
 */
export function isRectInViewport(rect, viewport, { minVisibleRatio = 0.25, minVisiblePx = 16 } = {}) {
  const box = normalizeRect(rect);
  const vp = normalizeViewport(viewport);
  if (!box || !vp) return false;

  const visibleW = Math.max(0, Math.min(box.right, vp.width) - Math.max(box.left, 0));
  const visibleH = Math.max(0, Math.min(box.bottom, vp.height) - Math.max(box.top, 0));
  if (visibleW <= 0 || visibleH <= 0) return false;

  if (visibleW < Math.min(box.width, minVisiblePx) || visibleH < Math.min(box.height, minVisiblePx)) {
    return false;
  }

  const effectiveArea = Math.min(box.width, vp.width) * Math.min(box.height, vp.height);
  if (effectiveArea <= 0) return false;
  return (visibleW * visibleH) / effectiveArea >= minVisibleRatio;
}

/**
 * 计算轻量 FLIP 所需的反向位移与缩放（对长页面目标高度做视口截断，避免纵轴过度压扁）。
 */
export function computeFlipDelta(sourceRect, targetRect, viewport, { minScale = 0.25, maxScale = 2 } = {}) {
  const source = normalizeRect(sourceRect);
  const target = normalizeRect(targetRect);
  if (!source || !target) return null;

  const vp = normalizeViewport(viewport);
  const effectiveTargetW = Math.max(1, target.width);
  const maxRefH = vp ? Math.max(vp.height, source.height) : target.height;
  const effectiveTargetH = Math.max(1, Math.min(target.height, maxRefH));

  const dx = Math.round((source.left - target.left) * 100) / 100;
  const dy = Math.round((source.top - target.top) * 100) / 100;
  const sx = Math.round(clamp(source.width / effectiveTargetW, minScale, maxScale) * 1000) / 1000;
  const sy = Math.round(clamp(source.height / effectiveTargetH, minScale, maxScale) * 1000) / 1000;
  const isNoop = Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01 && Math.abs(sy - 1) < 0.01;

  return {
    dx,
    dy,
    sx,
    sy,
    isNoop,
    transform: 'translate(' + dx + 'px, ' + dy + 'px) scale(' + sx + ', ' + sy + ')',
  };
}

export function isProjectShellTab(subroute, detailId = '') {
  const tab = String(subroute || '');
  return tab !== 'review' && !(tab === 'quizzes' && Boolean(detailId));
}

function isFocusProjectRoute(routeInfo) {
  if (routeInfo?.route !== 'project') return false;
  return !isProjectShellTab(routeInfo.subroute, routeInfo.detailId);
}

function normalizedProjectSubroute(subroute) {
  const raw = String(subroute || '');
  return raw === '' ? 'home' : raw;
}

function isSameRoute(a, b) {
  if (!a || !b || a.route !== b.route) return false;
  if (a.route === 'projects') return true;
  if (a.route === 'settings') return (a.id || '') === (b.id || '');
  if (a.route === 'resource' || a.route === 'reader') return (a.id || '') === (b.id || '');
  if (a.route === 'project') {
    return (a.id || '') === (b.id || '')
      && normalizedProjectSubroute(a.subroute) === normalizedProjectSubroute(b.subroute)
      && (a.detailId || '') === (b.detailId || '');
  }
  return false;
}

/**
 * 根据前后路由与视口断点判定路由过渡层级、方向及可用的 FLIP 配对标识。
 */
export function routeTransitionKind(fromRoute, toRoute, { wide = false } = {}) {
  if (!fromRoute) {
    return { kind: 'initial', direction: 'none', fallback: 'fade', flipPair: null };
  }
  if (isSameRoute(fromRoute, toRoute)) {
    return { kind: 'refresh', direction: 'none', fallback: 'none', flipPair: null };
  }
  if (fromRoute.route === 'resource' || fromRoute.route === 'reader') {
    return { kind: 'from-reader', direction: 'backward', fallback: 'fade', flipPair: null };
  }
  if (toRoute?.route === 'resource' || toRoute?.route === 'reader') {
    return { kind: 'to-reader', direction: 'forward', fallback: 'push', flipPair: null };
  }

  if (fromRoute.route === 'projects' && toRoute?.route === 'project') {
    if (isFocusProjectRoute(toRoute)) {
      return { kind: 'focus-enter', direction: 'forward', fallback: 'push', flipPair: null };
    }
    const tab = String(toRoute.subroute || '');
    const flipPair = PROJECT_SHELL_TABS.has(tab) ? 'project-card' : null;
    return { kind: 'project-enter', direction: 'forward', fallback: 'push', flipPair };
  }

  if (fromRoute.route === 'project' && toRoute?.route === 'projects') {
    return { kind: 'project-exit', direction: 'backward', fallback: 'pop', flipPair: 'project-back' };
  }

  if (fromRoute.route === 'project' && toRoute?.route === 'project') {
    if ((fromRoute.id || '') !== (toRoute.id || '')) {
      return { kind: 'project-switch', direction: 'none', fallback: 'fade', flipPair: null };
    }
    const fromFocus = isFocusProjectRoute(fromRoute);
    const toFocus = isFocusProjectRoute(toRoute);
    if (!fromFocus && toFocus) {
      return { kind: 'focus-enter', direction: 'forward', fallback: 'push', flipPair: null };
    }
    if (fromFocus && !toFocus) {
      return { kind: 'focus-exit', direction: 'backward', fallback: 'pop', flipPair: null };
    }
    return { kind: 'project-tab', direction: 'none', fallback: 'detail-fade', flipPair: null };
  }

  if (fromRoute.route === 'settings' && toRoute?.route === 'settings') {
    if (wide) {
      return { kind: 'settings-master-detail', direction: 'none', fallback: 'detail-fade', flipPair: null };
    }
    if (!fromRoute.id && toRoute.id) {
      return { kind: 'settings-enter', direction: 'forward', fallback: 'push', flipPair: 'settings-category' };
    }
    if (fromRoute.id && !toRoute.id) {
      return { kind: 'settings-exit', direction: 'backward', fallback: 'pop', flipPair: 'settings-back' };
    }
    return { kind: 'settings-switch', direction: 'none', fallback: 'fade', flipPair: null };
  }

  return { kind: 'top-level', direction: 'none', fallback: 'fade', flipPair: null };
}

export const FLIP_PAIRS = Object.freeze({
  'project-card': Object.freeze({ mode: 'expand', keySource: 'to' }),
  'project-back': Object.freeze({ mode: 'collapse', keySource: 'from' }),
  'settings-category': Object.freeze({ mode: 'expand', keySource: 'to' }),
  'settings-back': Object.freeze({ mode: 'collapse', keySource: 'from' }),
});

export function flipPairMode(flipPair) {
  return FLIP_PAIRS[flipPair]?.mode || '';
}

function expectedFlipKey(flipPair, fromRoute, toRoute) {
  const source = FLIP_PAIRS[flipPair]?.keySource;
  if (source === 'to') return toRoute?.id || '';
  if (source === 'from') return fromRoute?.id || '';
  return '';
}

/**
 * 综合判定当前导航是否满足轻量 FLIP 容器转场条件；不满足时返回明确的降级原因与标准转场方式。
 */
export function evaluateFlipEligibility({
  reducedMotion = false,
  trigger = 'hashchange',
  fromRoute = null,
  toRoute = null,
  wide = false,
  intent = null,
  sourceRect = null,
  targetRect = null,
  viewport = null,
  now = Date.now(),
  maxAgeMs = DEFAULT_FLIP_MAX_AGE_MS,
} = {}) {
  const classification = routeTransitionKind(fromRoute, toRoute, { wide });
  const deny = reason => ({
    eligible: false,
    reason,
    kind: classification.kind,
    direction: classification.direction,
    fallback: classification.fallback,
  });

  if (reducedMotion) return deny('reduced-motion');
  if (!fromRoute) return deny('direct-entry');
  if (!classification.flipPair) {
    return deny(classification.kind === 'from-reader' ? 'from-reader' : 'unsupported-route');
  }
  if (trigger !== 'click') return deny('non-click-navigation');
  if (!intent || intent.flipKind !== classification.flipPair) return deny('missing-intent');

  const expectedKey = expectedFlipKey(classification.flipPair, fromRoute, toRoute);
  if (!expectedKey || intent.flipKey !== expectedKey) return deny('key-mismatch');

  if (Number.isFinite(intent.capturedAt) && now - intent.capturedAt > maxAgeMs) {
    return deny('stale-intent');
  }
  if (!isRectInViewport(sourceRect, viewport)) return deny('source-out-of-viewport');
  if (!isRectInViewport(targetRect, viewport)) return deny('target-out-of-viewport');

  return {
    eligible: true,
    reason: 'ok',
    kind: classification.kind,
    flipPair: classification.flipPair,
    direction: classification.direction,
    fallback: classification.fallback,
  };
}

/**
 * 为对话消息生成轻量渲染签名，用于识别无变化节点与原地更新节点。
 */
export function messageRenderKey(message) {
  if (!message || typeof message !== 'object') return '';
  const results = Array.isArray(message.results)
    ? message.results.map(item => `${item?.ok ? 1 : 0}:${item?.skipped ? 1 : 0}:${item?.code || ''}:${item?.message || ''}`).join('|')
    : '';
  const review = message.review
    ? `${message.review.approved ? 1 : 0}:${message.review.reason || ''}`
    : '';
  return JSON.stringify([
    message.id || '',
    message.role || '',
    message.status || '',
    message.text || '',
    message.error || '',
    Boolean(message.undone),
    Number(message.undoRestored) || 0,
    review,
    Array.isArray(message.operations) ? message.operations.length : 0,
    results,
  ]);
}

/**
 * 对比已渲染的消息列表与目标列表，规划最小更新策略（局部更新/追加或整段替换）。
 */
export function planThreadPatch(rendered, nextMessages, nextConversationId = '') {
  const list = Array.isArray(nextMessages) ? nextMessages : [];
  const prevItems = Array.isArray(rendered?.items) ? rendered.items : [];
  const sameConversation = (rendered?.conversationId || '') === (nextConversationId || '');
  const canPatch = sameConversation
    && prevItems.length > 0
    && list.length >= prevItems.length
    && prevItems.every((item, index) => item?.id && item.id === list[index]?.id);

  if (!canPatch) {
    return {
      mode: 'replace',
      items: list.map(message => ({ message, key: messageRenderKey(message) })),
      updates: [],
      appends: [],
    };
  }

  const updates = [];
  for (let index = 0; index < prevItems.length; index += 1) {
    const message = list[index];
    const key = messageRenderKey(message);
    if (key !== prevItems[index].key) {
      updates.push({ index, message, key });
    }
  }
  const appends = [];
  for (let index = prevItems.length; index < list.length; index += 1) {
    const message = list[index];
    appends.push({ index, message, key: messageRenderKey(message) });
  }
  return { mode: 'patch', items: [], updates, appends };
}

/**
 * 计算复习本轮进度百分比并判定是否需要执行平滑进度插值。
 */
export function computeReviewProgress(done, total, { previousPercent = null, reducedMotion = false } = {}) {
  const safeTotal = Math.max(0, Math.round(Number(total) || 0));
  const safeDone = safeTotal > 0 ? clamp(Math.round(Number(done) || 0), 0, safeTotal) : 0;
  const percent = safeTotal > 0 ? clamp(Math.round((safeDone / safeTotal) * 100), 0, 100) : 0;
  const prev = previousPercent === null || previousPercent === undefined
    ? null
    : clamp(Math.round(Number(previousPercent) || 0), 0, 100);
  return {
    done: safeDone,
    total: safeTotal,
    percent,
    animate: Boolean(!reducedMotion && prev !== null && prev !== percent),
  };
}

/**
 * 计算抽认卡展开答案时的容器高度插值与正面题面稳态偏移，兼容长内容不跳变。
 */
export function computeRevealGeometry(
  cardBefore,
  cardAfter,
  frontBefore,
  frontAfter,
  { reducedMotion = false } = {},
) {
  const none = {
    animateHeight: false,
    fromHeight: 0,
    toHeight: 0,
    animateFrontShift: false,
    frontDeltaY: 0,
  };
  if (reducedMotion) return none;
  const beforeBox = normalizeRect(cardBefore);
  const afterBox = normalizeRect(cardAfter);
  if (!beforeBox || !afterBox) return none;

  const fromHeight = Math.round(beforeBox.height * 100) / 100;
  const toHeight = Math.round(afterBox.height * 100) / 100;
  const animateHeight = Math.abs(toHeight - fromHeight) >= 1;

  const frontA = normalizeRect(frontBefore);
  const frontB = normalizeRect(frontAfter);
  const frontDeltaY = frontA && frontB
    ? Math.round((frontA.top - frontB.top) * 100) / 100
    : 0;
  const animateFrontShift = Math.abs(frontDeltaY) >= 0.5;

  return {
    animateHeight,
    fromHeight,
    toHeight,
    animateFrontShift,
    frontDeltaY,
  };
}

/**
 * 为按钮组或结果条目生成有上限的依次浮现延迟（毫秒）；减弱动效下全部为 0。
 */
export function computeStaggerDelays(
  count,
  { stepMs = 32, maxItems = 6, reducedMotion = false } = {},
) {
  const safeCount = Math.max(0, Math.round(Number(count) || 0));
  if (!safeCount) return [];
  if (reducedMotion) return Array(safeCount).fill(0);
  const safeStep = Math.max(0, Number(stepMs) || 0);
  const safeMax = Math.max(0, Math.round(Number(maxItems) || 0));
  const delays = [];
  for (let index = 0; index < safeCount; index += 1) {
    delays.push(Math.min(index, safeMax) * safeStep);
  }
  return delays;
}

/**
 * 规划测验结果页得分进度条从 0 到目标百分比的填充方案。
 */
export function computeScoreFillPlan(percent, { reducedMotion = false } = {}) {
  const targetPercent = clamp(Math.round(Number(percent) || 0), 0, 100);
  const animate = Boolean(!reducedMotion && targetPercent > 0);
  return {
    fromPercent: animate ? 0 : targetPercent,
    targetPercent,
    animate,
  };
}

/**
 * 追踪可中断学习动效代次，确保快速连击或离开页面时旧收尾回调不生效。
 */
export function createMotionSession() {
  let token = 0;
  let disposed = false;
  return {
    begin() {
      if (disposed) {
        return { token, isCurrent: () => false };
      }
      token += 1;
      const captured = token;
      return {
        token: captured,
        isCurrent: () => !disposed && token === captured,
      };
    },
    cancel() {
      token += 1;
    },
    dispose() {
      disposed = true;
      token += 1;
    },
  };
}
