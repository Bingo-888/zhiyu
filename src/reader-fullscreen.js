/**
 * 阅读器全屏控制器。
 *
 * createReaderFullscreen({ screen, button, exitButton, signal, onChange, bindButton })
 *   -> { toggle(), exit(), active(), onChange(fn), dispose() }
 *
 * - 保留 Android Immersive 插件、原生 Fullscreen API 与伪全屏三级降级。
 * - 只更新按钮的 aria-pressed / aria-label / title（以及 .is-active 类），
 *   不覆盖 innerHTML / textContent，图标由调用方（shell）维护。
 * - bindButton=false 时不绑定按钮 click（shell 通过 data-reader-action 统一分发，
 *   避免一次点击触发两次 toggle）；旧调用点默认 true。
 * - 伪全屏通过 .is-pseudo-fullscreen 与 .reader-fullscreen-exit 呈现；
 *   Android 沉浸式不显示退出按钮，再次点击全屏按钮退出。
 * - signal abort 时自动退出全屏并还原按钮。
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

const Immersive = registerPlugin('Immersive');
const android = Capacitor.getPlatform() === 'android';

const nativeElement = () => document.fullscreenElement ?? document.webkitFullscreenElement ?? null;

export function createReaderFullscreen(options = {}) {
  const screen = options.screen ?? null;
  const button = options.button ?? null;
  const exitButton = options.exitButton ?? null;
  const signal = options.signal;
  const labelOn = options.labelOn ?? '退出全屏';
  const labelOff = options.labelOff ?? '全屏';
  const bindButton = options.bindButton !== false;
  const listeners = new Set();
  let pseudo = false;
  let immersive = false;
  let disposed = false;

  const request = screen?.requestFullscreen?.bind(screen) ?? screen?.webkitRequestFullscreen?.bind(screen) ?? null;
  const exitDocument = document.exitFullscreen?.bind(document) ?? document.webkitExitFullscreen?.bind(document) ?? null;

  function active() {
    return Boolean(screen) && (pseudo || immersive || nativeElement() === screen);
  }

  function notify() {
    const on = active();
    if (button) {
      button.setAttribute('aria-pressed', String(on));
      button.setAttribute('aria-label', on ? labelOn : labelOff);
      button.setAttribute('title', on ? labelOn : labelOff);
      button.classList.toggle('is-active', on);
      // 0.2.0 的按钮只有文字；0.3.0 shell 的按钮内部有图标，绝不覆盖。
      if (!button.querySelector('.icon')) button.textContent = on ? labelOn : labelOff;
    }
    if (exitButton) exitButton.hidden = !pseudo;
    if (screen) screen.classList.toggle('is-pseudo-fullscreen', pseudo);
    for (const listener of listeners) {
      try { listener(on); } catch (error) { console.error('阅读器全屏状态回调失败', error); }
    }
  }

  function exitPseudo() {
    if (!pseudo) return false;
    pseudo = false;
    notify();
    return true;
  }

  function exitNative() {
    if (!screen || nativeElement() !== screen || !exitDocument) return;
    Promise.resolve().then(exitDocument).catch(() => {});
  }

  async function setImmersive(on) {
    if (!android) return false;
    try {
      await (on ? Immersive.enter() : Immersive.exit());
      return true;
    } catch {
      return false;
    }
  }

  async function toggle() {
    if (disposed) return;
    if (pseudo) {
      exitPseudo();
      return;
    }
    if (immersive) {
      if (await setImmersive(false)) {
        immersive = false;
        notify();
      }
      return;
    }
    if (screen && nativeElement() === screen) {
      exitNative();
      return;
    }
    if (android) {
      if (await setImmersive(true)) {
        immersive = true;
        notify();
        return;
      }
    } else if (request) {
      try {
        await request();
        if (screen && nativeElement() === screen) {
          notify();
          return;
        }
      } catch { /* Some embedded webviews expose the API but refuse it. */ }
    }
    pseudo = true;
    notify();
  }

  async function exit() {
    if (pseudo) exitPseudo();
    if (screen && nativeElement() === screen) exitNative();
    if (immersive) {
      if (await setImmersive(false)) {
        immersive = false;
        notify();
      }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    pseudo = false;
    if (screen) screen.classList.remove('is-pseudo-fullscreen');
    if (exitButton) exitButton.hidden = true;
    exitNative();
    if (immersive) {
      immersive = false;
      setImmersive(false);
    }
  }

  function onChange(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  if (typeof options.onChange === 'function') listeners.add(options.onChange);

  if (bindButton) {
    button?.addEventListener('click', () => {
      Promise.resolve(toggle()).catch(() => {});
    }, { signal });
  }
  exitButton?.addEventListener('click', () => {
    Promise.resolve(exit()).catch(() => {});
  }, { signal });

  document.addEventListener('fullscreenchange', notify, { signal });
  document.addEventListener('webkitfullscreenchange', notify, { signal });
  signal?.addEventListener('abort', dispose, { once: true });
  if (signal?.aborted) dispose();

  notify();

  return { toggle, exit, active, onChange, dispose };
}

/** 0.2.0 调用点兼容包装；新代码应使用 createReaderFullscreen 并传入 screen/button。 */
export function mountReaderFullscreen(screen, button, exitButton, signal) {
  return createReaderFullscreen({ screen, button, exitButton, signal });
}
