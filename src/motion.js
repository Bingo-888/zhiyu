import { isReducedMotion, onMotionChange } from './appearance.js';
import {
  computeFlipDelta,
  computeRippleGeometry,
  computeSegmentedIndicator,
  createPresenceState,
  evaluateFlipEligibility,
  flipPairMode,
  parseCssDurationMs,
} from './motion-state.js';

const RIPPLE_SELECTOR = [
  '.button',
  '.icon-button',
  '.settings-nav-item',
  '.settings-hub-item',
  '.appearance-card',
  '.theme-swatch-btn',
].join(', ');

const initializedRoots = new WeakSet();

const EXIT_TIMEOUT_BUFFER_MS = 60;

/**
 * 为可进退场的 DOM 元素提供可中断的退场收尾控制（先播退场动画，完成后再卸载/关闭）。
 */
export function createExitController(
  element,
  {
    attr = 'data-motion-state',
    openValue = 'open',
    closingValue = 'closing',
    fallbackMs = 220,
  } = {},
) {
  const presence = createPresenceState();
  let cleanupPending = null;
  let inFlightPromise = null;

  function clearPending() {
    cleanupPending?.();
    cleanupPending = null;
  }

  return {
    element,
    state() {
      return presence.state();
    },
    enter() {
      clearPending();
      const result = presence.enter();
      if (element) {
        if (openValue) element.setAttribute(attr, openValue);
        else element.removeAttribute(attr);
      }
      return result;
    },
    exit({ immediate = false, onComplete } = {}) {
      const reduced = Boolean(immediate || isReducedMotion());
      const decision = presence.requestExit({ immediate: reduced });
      if (decision.action === 'noop') {
        if (presence.state() === 'exiting' && inFlightPromise) return inFlightPromise;
        return Promise.resolve(false);
      }
      if (decision.action === 'complete') {
        clearPending();
        element?.removeAttribute(attr);
        onComplete?.();
        return Promise.resolve(true);
      }

      clearPending();
      if (!element || !element.isConnected) {
        presence.finishExit(decision.token);
        onComplete?.();
        return Promise.resolve(true);
      }

      element.setAttribute(attr, closingValue);
      const style = typeof getComputedStyle === 'function' ? getComputedStyle(element) : null;
      const animName = style?.animationName || 'none';
      const durationMs = parseCssDurationMs(style?.animationDuration, fallbackMs);
      const delayMs = parseCssDurationMs(style?.animationDelay, 0);
      const totalMs = durationMs + Math.max(0, delayMs);

      if (animName === 'none' || totalMs <= 1) {
        presence.finishExit(decision.token);
        element.removeAttribute(attr);
        onComplete?.();
        return Promise.resolve(true);
      }

      inFlightPromise = new Promise(resolve => {
        let settled = false;
        let timer = 0;

        const cleanup = () => {
          if (timer) clearTimeout(timer);
          timer = 0;
          element.removeEventListener('animationend', onAnimationEnd);
          element.removeEventListener('animationcancel', onAnimationEnd);
          if (cleanupPending === abortPending) cleanupPending = null;
          inFlightPromise = null;
        };

        const finish = () => {
          if (settled) return;
          settled = true;
          cleanup();
          if (!presence.finishExit(decision.token)) {
            resolve(false);
            return;
          }
          element.removeAttribute(attr);
          onComplete?.();
          resolve(true);
        };

        const onAnimationEnd = event => {
          if (event.target !== element) return;
          finish();
        };

        const abortPending = () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(false);
        };

        cleanupPending = abortPending;
        element.addEventListener('animationend', onAnimationEnd);
        element.addEventListener('animationcancel', onAnimationEnd);
        timer = setTimeout(finish, Math.ceil(totalMs) + EXIT_TIMEOUT_BUFFER_MS);
      });

      return inFlightPromise;
    },
    cancel() {
      clearPending();
      presence.reset();
      element?.removeAttribute(attr);
    },
  };
}

function isTargetDisabled(target) {
  return Boolean(
    target.disabled
    || target.getAttribute('aria-disabled') === 'true'
    || target.closest('[inert]'),
  );
}

function spawnMd3Ripple(target, point, source) {
  const root = document.documentElement;
  if (root.dataset.ui !== 'md3' || isReducedMotion()) return;
  if (!target?.isConnected || isTargetDisabled(target)) return;

  const rect = target.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const geometry = computeRippleGeometry(rect, point);
  const existing = target.querySelectorAll(':scope > .md3-ripple');
  if (existing.length >= 4) existing[0].remove();

  const ripple = document.createElement('span');
  ripple.className = 'md3-ripple';
  ripple.setAttribute('aria-hidden', 'true');
  ripple.dataset.rippleSource = source;
  ripple.style.width = geometry.diameter + 'px';
  ripple.style.height = geometry.diameter + 'px';
  ripple.style.left = (geometry.x - geometry.radius) + 'px';
  ripple.style.top = (geometry.y - geometry.radius) + 'px';
  target.appendChild(ripple);

  const rootStyle = typeof getComputedStyle === 'function' ? getComputedStyle(root) : null;
  const duration = Math.max(
    120,
    Math.round(parseCssDurationMs(rootStyle?.getPropertyValue('--motion-dur-spatial'), 320)),
  );
  const easing = rootStyle?.getPropertyValue('--ease-decel').trim() || 'cubic-bezier(0.05, 0.7, 0.1, 1)';

  if (typeof ripple.animate === 'function') {
    const animation = ripple.animate(
      [
        { opacity: 0.18, transform: 'scale(0.12)' },
        { opacity: 0, transform: 'scale(1)' },
      ],
      { duration, easing, fill: 'forwards' },
    );
    animation.finished.catch(() => {}).finally(() => ripple.remove());
  } else {
    setTimeout(() => ripple.remove(), duration);
  }
}

/**
 * 为 Material 3 按钮与交互条目挂载坐标感知水波纹（键盘激活回退中心）。
 */
export function attachMd3Ripple(root = document) {
  if (!root || initializedRoots.has(root)) return;
  initializedRoots.add(root);

  const recentPointer = new WeakMap();

  root.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const target = event.target?.closest?.(RIPPLE_SELECTOR);
    if (!target) return;
    recentPointer.set(target, performance.now());
    spawnMd3Ripple(target, { clientX: event.clientX, clientY: event.clientY }, 'pointer');
  }, { capture: true, passive: true });

  root.addEventListener('click', event => {
    const target = event.target?.closest?.(RIPPLE_SELECTOR);
    if (!target) return;
    const pointerTime = recentPointer.get(target);
    recentPointer.delete(target);
    if (pointerTime && performance.now() - pointerTime < 1000 && event.detail !== 0) return;

    if (event.detail === 0) {
      spawnMd3Ripple(target, null, 'keyboard');
      return;
    }
    spawnMd3Ripple(target, { clientX: event.clientX, clientY: event.clientY }, 'pointer');
  }, { capture: true, passive: true });
}

/**
 * 在元素已可见时基于语义动效令牌执行一次克制的原地刷新过渡。
 */
export function pulseInPlace(element) {
  if (!element || isReducedMotion() || typeof element.animate !== 'function') return null;
  const rootStyle = typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement) : null;
  const duration = Math.max(
    80,
    Math.round(parseCssDurationMs(rootStyle?.getPropertyValue('--motion-dur-state'), 120)),
  );
  const easing = rootStyle?.getPropertyValue('--ease-standard').trim() || 'cubic-bezier(0.2, 0, 0, 1)';
  const scale = Number.parseFloat(rootStyle?.getPropertyValue('--motion-scale-enter')) || 0.985;
  return element.animate(
    [
      { opacity: 0.72, transform: 'scale(' + scale + ')' },
      { opacity: 1, transform: 'none' },
    ],
    { duration, easing },
  );
}

let activeRouteTransition = null;
let motionWatcherStop = null;

function readMotionTokens() {
  const root = document.documentElement;
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(root) : null;
  const readNum = (name, fallback) => {
    const val = Number.parseFloat(style?.getPropertyValue(name));
    return Number.isFinite(val) ? val : fallback;
  };
  return {
    ui: root.dataset.ui || 'winui',
    durEnter: Math.max(80, Math.round(parseCssDurationMs(style?.getPropertyValue('--motion-dur-enter'), 180))),
    durExit: Math.max(80, Math.round(parseCssDurationMs(style?.getPropertyValue('--motion-dur-exit'), 140))),
    durSpatial: Math.max(120, Math.round(parseCssDurationMs(style?.getPropertyValue('--motion-dur-spatial'), 260))),
    easeStandard: style?.getPropertyValue('--ease-standard').trim() || 'cubic-bezier(0.2, 0, 0, 1)',
    easeDecel: style?.getPropertyValue('--ease-decel').trim() || 'cubic-bezier(0.1, 0.9, 0.2, 1)',
    easeAccel: style?.getPropertyValue('--ease-accel').trim() || 'cubic-bezier(0.7, 0, 1, 0.5)',
    easeEmphasized: style?.getPropertyValue('--ease-emphasized').trim()
      || style?.getPropertyValue('--ease-decel').trim()
      || 'cubic-bezier(0.2, 0, 0, 1)',
    easeSpring: style?.getPropertyValue('--ease-spring').trim()
      || style?.getPropertyValue('--ease-decel').trim()
      || 'cubic-bezier(0.22, 1.15, 0.36, 1)',
    offsetSm: readNum('--motion-offset-sm', 4),
    offsetMd: readNum('--motion-offset-md', 8),
    offsetLg: readNum('--motion-offset-lg', 20),
  };
}

export function captureElementRect(element) {
  if (!element || typeof element.getBoundingClientRect !== 'function') return null;
  const rect = element.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

export function currentViewportRect() {
  return {
    width: Number(window.innerWidth) || 0,
    height: Number(window.innerHeight) || 0,
  };
}

function clampRectToViewport(rect, viewport) {
  if (!rect || !viewport) return rect;
  const left = Math.max(0, Math.min(rect.left, viewport.width));
  const top = Math.max(0, Math.min(rect.top, viewport.height));
  const right = Math.min(viewport.width, rect.left + rect.width);
  const bottom = Math.min(viewport.height, rect.top + rect.height);
  const width = Math.max(1, right - left);
  const height = Math.max(1, bottom - top);
  return { left, top, width, height };
}

function clearTransitionStyles(element) {
  if (!element) return;
  element.style.removeProperty('transform');
  element.style.removeProperty('transform-origin');
  element.style.removeProperty('opacity');
  element.style.removeProperty('will-change');
  element.style.removeProperty('z-index');
}

function createFlipVeil(rect) {
  for (const stale of document.querySelectorAll('.flip-container-veil')) stale.remove();
  const veil = document.createElement('div');
  veil.className = 'flip-container-veil';
  veil.setAttribute('aria-hidden', 'true');
  veil.style.left = rect.left + 'px';
  veil.style.top = rect.top + 'px';
  veil.style.width = rect.width + 'px';
  veil.style.height = rect.height + 'px';
  document.body.appendChild(veil);
  return veil;
}

/**
 * 立即中断并清理当前正在运行的路由或 FLIP 容器过渡，避免样式残留影响布局或固定定位。
 */
export function cancelActiveRouteTransition() {
  if (activeRouteTransition) {
    activeRouteTransition.cancel();
    activeRouteTransition = null;
  }
  for (const stale of document.querySelectorAll('.flip-container-veil')) stale.remove();
}

function trackRouteAnimations({ animations = [], elements = [], page = null, veil = null }) {
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    for (const anim of animations) {
      try { anim?.cancel(); } catch { /* ignore */ }
    }
    veil?.remove();
    for (const element of elements) clearTransitionStyles(element);
    if (page?.isConnected && page.dataset.routeTransition && page.dataset.routeTransition !== 'none') {
      page.dataset.routeTransition = 'settled';
    }
    if (activeRouteTransition === handle) activeRouteTransition = null;
  };
  const handle = { cancel: cleanup };
  activeRouteTransition = handle;

  const validAnimations = animations.filter(Boolean);
  if (!validAnimations.length) {
    cleanup();
    return handle;
  }
  Promise.all(validAnimations.map(anim => anim.finished.catch(() => {}))).then(() => {
    if (activeRouteTransition === handle) cleanup();
  });
  return handle;
}

function animateFlipVeil({ fromRect, toRect, initialOpacity = 0.9, tokens }) {
  const veil = createFlipVeil(fromRect);
  const dx = toRect.left - fromRect.left;
  const dy = toRect.top - fromRect.top;
  const sx = toRect.width / Math.max(1, fromRect.width);
  const sy = toRect.height / Math.max(1, fromRect.height);

  veil.style.transformOrigin = 'top left';
  veil.style.willChange = 'transform, opacity';
  const anim = typeof veil.animate === 'function'
    ? veil.animate(
      [
        { transform: 'none', opacity: initialOpacity },
        {
          transform: 'translate(' + dx + 'px, ' + dy + 'px) scale(' + sx + ', ' + sy + ')',
          opacity: 0,
        },
      ],
      { duration: tokens.durSpatial, easing: tokens.easeEmphasized },
    )
    : null;
  return { veil, anim };
}

function runFlipExpand({ page, sourceRect, targetRect, viewport, tokens }) {
  if (typeof page?.animate !== 'function') return false;
  const delta = computeFlipDelta(sourceRect, targetRect, viewport);
  if (!delta || delta.isNoop) return false;

  page.dataset.routeTransition = 'flip';
  const clampedTarget = {
    ...targetRect,
    height: Math.min(targetRect.height, Math.max(viewport.height, sourceRect.height)),
  };
  const { veil, anim: veilAnim } = animateFlipVeil({
    fromRect: sourceRect,
    toRect: clampedTarget,
    initialOpacity: 0.94,
    tokens,
  });

  page.style.transformOrigin = 'top left';
  page.style.willChange = 'transform, opacity';
  const pageAnim = page.animate(
    [
      { opacity: 0.25, transform: delta.transform },
      { opacity: 1, transform: 'none' },
    ],
    { duration: tokens.durSpatial, easing: tokens.easeEmphasized },
  );

  trackRouteAnimations({
    animations: [veilAnim, pageAnim],
    elements: [page],
    page,
    veil,
  });
  return true;
}

function runFlipCollapse({ page, targetElement, sourceRect, targetRect, viewport, tokens }) {
  if (typeof targetElement?.animate !== 'function') return false;
  const clampedSource = clampRectToViewport(sourceRect, viewport);
  if (!clampedSource || !targetRect) return false;

  if (page) page.dataset.routeTransition = 'flip-back';
  const { veil, anim: veilAnim } = animateFlipVeil({
    fromRect: clampedSource,
    toRect: targetRect,
    initialOpacity: 0.85,
    tokens,
  });

  const pageAnim = typeof page?.animate === 'function'
    ? page.animate(
      [{ opacity: 0.45 }, { opacity: 1 }],
      { duration: Math.round(tokens.durSpatial * 0.85), easing: tokens.easeDecel },
    )
    : null;

  const sourceCenterX = clampedSource.left + clampedSource.width / 2;
  const sourceCenterY = clampedSource.top + clampedSource.height / 2;
  const targetCenterX = targetRect.left + targetRect.width / 2;
  const targetCenterY = targetRect.top + targetRect.height / 2;
  const cardDx = Math.round((sourceCenterX - targetCenterX) * 0.35 * 100) / 100;
  const cardDy = Math.round((sourceCenterY - targetCenterY) * 0.35 * 100) / 100;
  const cardScale = tokens.ui === 'md3' ? 1.08 : 1.04;

  targetElement.style.transformOrigin = 'center center';
  targetElement.style.willChange = 'transform, opacity';
  targetElement.style.zIndex = '2';
  const cardAnim = targetElement.animate(
    [
      { opacity: 0.55, transform: 'translate(' + cardDx + 'px, ' + cardDy + 'px) scale(' + cardScale + ')' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: tokens.durSpatial, easing: tokens.easeEmphasized },
  );

  trackRouteAnimations({
    animations: [veilAnim, pageAnim, cardAnim],
    elements: [page, targetElement].filter(Boolean),
    page,
    veil,
  });
  return true;
}

function runFallbackTransition({ page, detailElement, fallback, kind, tokens }) {
  if (fallback === 'detail-fade') {
    if (!detailElement || typeof detailElement.animate !== 'function') {
      return { mode: 'none', reason: 'no-detail-element' };
    }
    detailElement.style.willChange = 'transform, opacity';
    const anim = detailElement.animate(
      [
        { opacity: 0, transform: 'translateY(' + tokens.offsetSm + 'px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: tokens.durEnter, easing: tokens.easeDecel },
    );
    trackRouteAnimations({ animations: [anim], elements: [detailElement] });
    return { mode: 'detail-fade', kind };
  }

  if (!page) return { mode: 'none', kind };
  if (kind === 'initial') {
    // 首次加载沿用 CSS .page 默认 page-in，避免首屏等待 JS 后才补动画。
    return { mode: 'initial', kind };
  }
  if (fallback === 'none' || kind === 'refresh') {
    page.dataset.routeTransition = 'none';
    return { mode: 'none', kind };
  }

  if (typeof page.animate !== 'function') {
    page.dataset.routeTransition = 'settled';
    return { mode: 'none', kind };
  }

  const isMd3 = tokens.ui === 'md3';
  const slideOffset = isMd3 ? tokens.offsetLg : tokens.offsetMd;
  const duration = fallback === 'push' && isMd3 ? tokens.durSpatial : tokens.durEnter;
  let fromFrame;
  if (fallback === 'push') {
    page.dataset.routeTransition = 'push';
    fromFrame = { opacity: 0, transform: 'translateX(' + slideOffset + 'px)' };
  } else if (fallback === 'pop') {
    page.dataset.routeTransition = 'pop';
    fromFrame = { opacity: 0, transform: 'translateX(-' + slideOffset + 'px)' };
  } else {
    page.dataset.routeTransition = 'fade';
    fromFrame = { opacity: 0, transform: 'translateY(' + tokens.offsetSm + 'px)' };
  }

  page.style.willChange = 'transform, opacity';
  const anim = page.animate(
    [fromFrame, { opacity: 1, transform: 'none' }],
    { duration, easing: tokens.easeDecel },
  );
  trackRouteAnimations({ animations: [anim], elements: [page], page });
  return { mode: fallback, kind };
}

/**
 * 协调路由切换的 FLIP 容器转场与方向/淡入降级过渡，保证可中断且不残留内联变换。
 */
export function runRouteTransition({
  content,
  fromRoute = null,
  toRoute = null,
  wide = false,
  trigger = 'hashchange',
  intent = null,
  findReturnTarget = null,
  detailElement = null,
} = {}) {
  cancelActiveRouteTransition();
  const page = content?.querySelector?.('.page') || null;
  const reduced = isReducedMotion();
  const viewport = currentViewportRect();

  const flipMode = flipPairMode(intent?.flipKind);
  const isExpandFlip = flipMode === 'expand';
  const isReturnFlip = flipMode === 'collapse';
  const returnTarget = isReturnFlip && typeof findReturnTarget === 'function'
    ? findReturnTarget(intent.flipKey)
    : null;
  const flipTargetElement = isReturnFlip ? returnTarget : isExpandFlip ? page : null;
  const targetRect = captureElementRect(flipTargetElement);

  const decision = evaluateFlipEligibility({
    reducedMotion: reduced,
    trigger,
    fromRoute,
    toRoute,
    wide,
    intent,
    sourceRect: intent?.sourceRect || null,
    targetRect,
    viewport,
  });

  if (reduced) {
    if (page && decision.kind !== 'initial') page.dataset.routeTransition = 'none';
    return { mode: 'reduced', reason: decision.reason, kind: decision.kind };
  }

  const tokens = readMotionTokens();
  if (decision.eligible) {
    const started = isExpandFlip
      ? runFlipExpand({
        page,
        sourceRect: intent.sourceRect,
        targetRect,
        viewport,
        tokens,
      })
      : runFlipCollapse({
        page,
        targetElement: returnTarget,
        sourceRect: intent.sourceRect,
        targetRect,
        viewport,
        tokens,
      });
    if (started) {
      return {
        mode: 'flip',
        flipPair: decision.flipPair,
        direction: decision.direction,
        kind: decision.kind,
      };
    }
  }

  return {
    ...runFallbackTransition({
      page,
      detailElement,
      fallback: decision.fallback,
      kind: decision.kind,
      tokens,
    }),
    reason: decision.reason,
  };
}

export function initMotionInteractions() {
  attachMd3Ripple(document);
  if (!motionWatcherStop) {
    motionWatcherStop = onMotionChange(snapshot => {
      if (snapshot?.motion === 'reduce') cancelActiveRouteTransition();
    });
  }
}

const segmentedStates = new WeakMap();

export function captureSegmentedActiveBox(container) {
  const active = container?.querySelector?.('.button[aria-current="page"], .button[aria-pressed="true"]');
  if (!active || active.offsetWidth <= 0 || active.offsetHeight <= 0) return null;
  return {
    left: active.offsetLeft,
    top: active.offsetTop,
    width: active.offsetWidth,
    height: active.offsetHeight,
  };
}

function applyIndicatorBox(indicator, box) {
  indicator.style.transform = 'translate(' + box.left + 'px, ' + box.top + 'px)';
  indicator.style.width = box.width + 'px';
  indicator.style.height = box.height + 'px';
}

/**
 * 同步分段控件的激活胶囊位置；仅在位置确实改变且允许动效时启用横向滑动过渡。
 */
export function syncSegmentedIndicator(
  container,
  { animate = true, previousBox = null } = {},
) {
  if (!container) return null;
  const activeBox = captureSegmentedActiveBox(container);
  let indicator = container.querySelector(':scope > .segmented-indicator');
  if (!activeBox) {
    if (indicator) indicator.hidden = true;
    container.removeAttribute('data-indicator-ready');
    container.removeAttribute('data-indicator-animate');
    const existing = segmentedStates.get(container);
    if (existing) existing.box = null;
    return null;
  }

  if (!indicator) {
    indicator = document.createElement('span');
    indicator.className = 'segmented-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    container.prepend(indicator);
  }

  let state = segmentedStates.get(container);
  if (!state) {
    state = { box: null, observer: null };
    segmentedStates.set(container, state);
  }

  const hasMountedBox = Boolean(state.box);
  const layout = computeSegmentedIndicator(activeBox, {
    previousBox: previousBox || state.box,
    animate,
    reducedMotion: isReducedMotion(),
  });
  if (!layout) return null;

  indicator.hidden = false;
  if (layout.animate && !hasMountedBox && previousBox) {
    container.removeAttribute('data-indicator-animate');
    applyIndicatorBox(indicator, previousBox);
    void indicator.offsetWidth;
  }

  if (layout.animate) {
    container.setAttribute('data-indicator-animate', 'true');
  } else {
    container.removeAttribute('data-indicator-animate');
  }

  applyIndicatorBox(indicator, layout);
  container.setAttribute('data-indicator-ready', 'true');
  state.box = {
    left: layout.left,
    top: layout.top,
    width: layout.width,
    height: layout.height,
  };

  if (!state.observer && typeof ResizeObserver === 'function') {
    state.observer = new ResizeObserver(() => {
      if (!container.isConnected) {
        state.observer?.disconnect();
        state.observer = null;
        return;
      }
      syncSegmentedIndicator(container, { animate: false });
    });
    state.observer.observe(container);
  }

  return layout;
}

/**
 * 在标准动效模式下为一次性入场/替换节点打上瞬态属性，动画结束后自动清理。
 */
export function markTransientAnimation(element, attr = 'data-assistant-enter') {
  if (!element || isReducedMotion()) return;
  element.setAttribute(attr, 'true');
  const clear = event => {
    if (event.target !== element) return;
    element.removeAttribute(attr);
    element.removeEventListener('animationend', clear);
    element.removeEventListener('animationcancel', clear);
  };
  element.addEventListener('animationend', clear);
  element.addEventListener('animationcancel', clear);
}

/**
 * 为学习页等局部交互提供可中断、可随页面 AbortSignal 自动销毁的 WAAPI 动效作用域。
 */
export function createMotionScope(signal) {
  if (signal?.aborted) {
    return {
      reduced: () => true,
      tokens: () => readMotionTokens(),
      cancel() {},
      dispose() {},
      animate(element, keyframes, options, { onFinish = null, transient = null } = {}) {
        onFinish?.();
        transient?.remove?.();
        return null;
      },
    };
  }

  const animations = new Set();
  const cleanups = new Set();
  const transients = new Set();
  let disposed = false;

  function runCleanups() {
    for (const animation of animations) {
      try { animation.cancel(); } catch { /* ignore */ }
    }
    animations.clear();
    for (const cleanup of [...cleanups]) {
      cleanups.delete(cleanup);
      try { cleanup(); } catch { /* ignore */ }
    }
    for (const node of transients) {
      try { node.remove(); } catch { /* ignore */ }
    }
    transients.clear();
  }

  function cancel() {
    runCleanups();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    runCleanups();
    stopMotionWatcher?.();
    signal?.removeEventListener('abort', onAbort);
  }

  const onAbort = () => dispose();
  const stopMotionWatcher = onMotionChange(snapshot => {
    if (snapshot?.motion === 'reduce') cancel();
  });
  signal?.addEventListener('abort', onAbort, { once: true });

  return {
    reduced() {
      return disposed || isReducedMotion();
    },
    tokens() {
      return readMotionTokens();
    },
    cancel,
    dispose,
    animate(element, keyframes, options, { onFinish = null, transient = null } = {}) {
      if (transient) transients.add(transient);
      if (disposed || isReducedMotion() || !element || typeof element.animate !== 'function') {
        onFinish?.();
        if (transient) {
          transients.delete(transient);
          transient.remove();
        }
        return null;
      }

      const animation = element.animate(keyframes, options);
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        animations.delete(animation);
        cleanups.delete(finish);
        onFinish?.();
        if (transient) {
          transients.delete(transient);
          transient.remove();
        }
      };

      animations.add(animation);
      cleanups.add(finish);
      animation.finished.catch(() => {}).finally(finish);
      return animation;
    },
  };
}
