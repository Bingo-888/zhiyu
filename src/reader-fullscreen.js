import { Capacitor, registerPlugin } from '@capacitor/core';

const Immersive = registerPlugin('Immersive');
const android = Capacitor.getPlatform() === 'android';

export function mountReaderFullscreen(screen, button, exitButton, signal) {
  const request = screen.requestFullscreen?.bind(screen) ?? screen.webkitRequestFullscreen?.bind(screen);
  const exit = document.exitFullscreen?.bind(document) ?? document.webkitExitFullscreen?.bind(document);
  const element = () => document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
  let pseudo = false;
  let immersive = false;

  const active = () => pseudo || immersive || element() === screen;
  const update = () => {
    const on = active();
    button.textContent = on ? '退出全屏' : '全屏';
    button.setAttribute('aria-pressed', String(on));
    exitButton.hidden = !pseudo;
    screen.classList.toggle('is-pseudo-fullscreen', pseudo);
  };
  const exitPseudo = () => {
    if (!pseudo) return false;
    pseudo = false;
    update();
    return true;
  };
  const exitNative = () => {
    if (element() !== screen || !exit) return;
    Promise.resolve().then(exit).catch(() => {});
  };
  const setImmersive = async on => {
    if (!android) return false;
    try {
      await (on ? Immersive.enter() : Immersive.exit());
      return true;
    } catch {
      return false;
    }
  };

  button.onclick = async () => {
    if (pseudo) { exitPseudo(); return; }
    if (immersive) {
      if (await setImmersive(false)) { immersive = false; update(); }
      return;
    }
    if (element() === screen) { exitNative(); return; }
    if (android) {
      if (await setImmersive(true)) { immersive = true; update(); return; }
    } else if (request) {
      try {
        await request();
        if (element() === screen) { update(); return; }
      } catch { /* Some embedded webviews expose the API but refuse it. */ }
    }
    pseudo = true;
    update();
  };
  exitButton.onclick = () => {
    if (!exitPseudo()) exitNative();
  };
  document.addEventListener('fullscreenchange', update, { signal });
  document.addEventListener('webkitfullscreenchange', update, { signal });
  signal.addEventListener('abort', () => {
    exitPseudo();
    exitNative();
    if (immersive) {
      immersive = false;
      setImmersive(false);
    }
  }, { once: true });
}
