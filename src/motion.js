import { isReducedMotion } from './appearance.js';
import {
  computeRippleGeometry,
  createPresenceState,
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

export function initMotionInteractions() {
  attachMd3Ripple(document);
}
