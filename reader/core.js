import {
  HIGHLIGHT_COLORS,
  annotationColor,
  findBookmark,
  groupAnnotations,
  normalizeAnnotation,
  sortAnnotations,
} from '../packages/storage/dist/annotations.js';
import {
  DEFAULT_PDF_SETTINGS,
  DEFAULT_READER_PREFERENCES,
  READER_COLUMN_GAP,
  READER_FONTS,
  READER_FONT_SIZE,
  READER_LAYOUTS,
  READER_LETTER_SPACING,
  READER_LINE_HEIGHT,
  READER_MARGIN,
  READER_PAGE_ANIMATIONS,
  READER_PAGE_WIDTH,
  READER_PARAGRAPH_SPACING,
  READER_TEXT_ALIGNS,
  READER_THEMES,
  normalizeReaderPreferences,
  readerStyleText,
  readerThemePalette,
} from '../packages/storage/dist/reader-preferences.js';
import {
  createPresence,
  focusReturnTarget,
  notices,
  readerFullscreenCapability,
  readerPageTurnMotion,
  readerPanelFocusPolicy,
  readerPanelPresentation,
} from '@zhiyu/design';
import {
  activeCueAt,
  cuesToVtt,
  MAX_SUBTITLE_BYTES,
  parseSubtitles,
  timeLabel,
  VIDEO_PLAYBACK_RATES,
  videoPercent,
} from '../packages/storage/dist/subtitles.js';
import { READER_CSS } from './styles.js';
import { chapterExcerpt, textFromPdfItems } from './text-extract.js';

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const clean = (v, max = 500) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const EXCERPT_LIMIT = 6000;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function btn(text, className = '', attrs = {}) {
  const node = el('button', className, text);
  node.type = 'button';
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  return node;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function focusableIn(node) {
  if (!node) return [];
  return [...node.querySelectorAll(FOCUSABLE_SELECTOR)].filter((item) => {
    if (item.closest('[inert]') || item.disabled) return false;
    return item.getClientRects().length > 0 || item === document.activeElement;
  });
}

function trapFocusIn(event, container) {
  const list = focusableIn(container);
  if (!list.length) {
    event.preventDefault();
    if (container && typeof container.focus === 'function') {
      container.focus({ preventScroll: true });
    }
    return;
  }
  const first = list[0];
  const last = list[list.length - 1];
  const current = document.activeElement;
  if (event.shiftKey && (current === first || !container.contains(current))) {
    event.preventDefault();
    last.focus({ preventScroll: true });
  } else if (!event.shiftKey && (current === last || !container.contains(current))) {
    event.preventDefault();
    first.focus({ preventScroll: true });
  }
}

function isolateReaderBackground(root) {
  const isolated = [];
  const ignored = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE', 'BASE']);
  const mark = (node) => {
    if (!node || node === root || ignored.has(node.tagName) || node.hasAttribute('data-reader-isolated')) return;
    if (node.hasAttribute('inert')) return;
    node.setAttribute('inert', '');
    node.setAttribute('data-reader-isolated', 'true');
    isolated.push(node);
  };
  let node = root;
  while (node && node.parentElement && node.parentElement !== document.documentElement) {
    const parent = node.parentElement;
    for (const sibling of parent.children) {
      if (sibling !== node) mark(sibling);
    }
    node = parent;
  }
  return () => {
    for (const item of isolated) {
      if (item.getAttribute('data-reader-isolated') === 'true') {
        item.removeAttribute('inert');
        item.removeAttribute('data-reader-isolated');
      }
    }
  };
}

function createReaderFullscreen({
  root,
  toggleButton,
  exitButton,
  signal,
  showError,
  enterImmersive,
  exitImmersive,
  onActiveChange,
}) {
  const requestNative = root?.requestFullscreen?.bind(root)
    ?? root?.webkitRequestFullscreen?.bind(root)
    ?? null;
  const exitNativeDocument = document.exitFullscreen?.bind(document)
    ?? document.webkitExitFullscreen?.bind(document)
    ?? null;
  const override = typeof window !== 'undefined' && window.__ZHIYU_READER_FULLSCREEN_ENV;
  const environment = {
    nativeFullscreen: typeof override?.nativeFullscreen === 'boolean'
      ? override.nativeFullscreen
      : Boolean(requestNative),
    nativeImmersive: Boolean(enterImmersive) && (typeof override?.nativeImmersive === 'boolean'
      ? override.nativeImmersive
      : true),
    pseudoFullscreen: typeof override?.pseudoFullscreen === 'boolean'
      ? override.pseudoFullscreen
      : true,
  };
  const capability = readerFullscreenCapability(environment);
  let pseudo = false;
  let immersive = false;
  let disposed = false;

  const nativeActive = () => Boolean(root) && (
    document.fullscreenElement === root || document.webkitFullscreenElement === root
  );
  const active = () => pseudo || immersive || nativeActive();
  const activeMode = () => (pseudo ? 'pseudo' : immersive ? 'immersive' : nativeActive() ? 'native' : null);

  function paint() {
    const on = active();
    const mode = activeMode();
    if (toggleButton) {
      toggleButton.setAttribute('aria-pressed', String(on));
      if (!capability.supported && !on) {
        toggleButton.dataset.unsupported = 'true';
        toggleButton.setAttribute('aria-disabled', 'true');
        toggleButton.textContent = '全屏不可用';
        toggleButton.setAttribute('aria-label', `全屏不可用：${capability.reason}`);
        toggleButton.title = capability.reason;
      } else {
        delete toggleButton.dataset.unsupported;
        toggleButton.removeAttribute('aria-disabled');
        const label = on ? '退出全屏' : '全屏';
        toggleButton.textContent = label;
        toggleButton.setAttribute('aria-label', label);
        toggleButton.title = label;
      }
    }
    if (exitButton) {
      exitButton.hidden = !on;
      exitButton.setAttribute('aria-label', '退出全屏');
      exitButton.textContent = '退出全屏';
    }
    if (root) {
      root.classList.toggle('is-pseudo-fullscreen', pseudo);
      root.dataset.fullscreen = mode || 'none';
      root.dataset.fullscreenSupport = capability.supported ? capability.mode : 'unsupported';
    }
    try {
      onActiveChange?.(on, mode);
    } catch {
      // Fullscreen resizing must never interrupt the reader.
    }
  }

  async function toggle() {
    if (disposed) return false;
    if (pseudo) {
      pseudo = false;
      paint();
      return false;
    }
    if (immersive) {
      try {
        await exitImmersive?.();
      } catch {
        // Keep UI responsive even when the native immersive call rejects.
      }
      immersive = false;
      paint();
      return false;
    }
    if (nativeActive()) {
      try {
        await exitNativeDocument?.();
      } catch {
        // Some embedded webviews exit fullscreen through their own window.
      }
      paint();
      return false;
    }
    if (!capability.supported) {
      showError?.(`无法进入全屏：${capability.reason}`);
      return false;
    }
    if (requestNative && environment.nativeFullscreen) {
      try {
        await requestNative();
        if (nativeActive()) {
          paint();
          return true;
        }
      } catch {
        // Permission, gesture and embedded-webview restrictions fall back below.
      }
    }
    if (enterImmersive && environment.nativeImmersive) {
      try {
        await enterImmersive();
        immersive = true;
        paint();
        return true;
      } catch {
        // Continue to the explicit in-app fallback.
      }
    }
    if (environment.pseudoFullscreen) {
      pseudo = true;
      paint();
      return true;
    }
    showError?.(`无法进入全屏：${capability.reason}`);
    return false;
  }

  async function exit() {
    if (disposed) return;
    if (pseudo) pseudo = false;
    if (immersive) {
      try {
        await exitImmersive?.();
      } catch {
        // ignore exit failures while tearing down
      }
      immersive = false;
    }
    if (nativeActive()) {
      try {
        await exitNativeDocument?.();
      } catch {
        // WebView2 may exit through the host window.
      }
    }
    paint();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    pseudo = false;
    immersive = false;
    if (nativeActive()) exitNativeDocument?.().catch?.(() => {});
    root?.classList.remove('is-pseudo-fullscreen');
    if (exitButton) exitButton.hidden = true;
  }

  toggleButton?.addEventListener('click', () => { void toggle(); }, { signal });
  exitButton?.addEventListener('click', () => { void exit(); }, { signal });
  document.addEventListener('fullscreenchange', paint, { signal });
  document.addEventListener('webkitfullscreenchange', paint, { signal });
  signal.addEventListener('abort', dispose, { once: true });
  paint();

  return { toggle, exit, active, mode: activeMode, capability, dispose };
}

function createPanel({
  name,
  label,
  side,
  signal,
  getStyle,
  getMotion,
  onRequestClose,
  onPhaseChange,
}) {
  const element = el('aside', 'reader-panel');
  element.id = `reader-${name}-panel`;
  element.dataset.readerPanel = name;
  element.dataset.side = side;
  element.hidden = true;
  element.tabIndex = -1;
  element.setAttribute('aria-label', label);

  const grip = el('span', 'reader-panel-grip');
  grip.setAttribute('aria-hidden', 'true');
  const head = el('div', 'reader-panel-head');
  const titleNode = el('span', 'reader-panel-title', label);
  const tools = el('div', 'reader-panel-tools');
  const pinBtn = btn('固定', 'reader-icon-btn', { 'aria-pressed': 'false', 'aria-label': `固定${label}` });
  const closeBtn = btn('关闭', 'reader-icon-btn', { 'aria-label': `关闭${label}` });
  tools.append(pinBtn, closeBtn);
  head.append(titleNode, tools);

  const tabsEl = el('div', 'reader-tabs');
  tabsEl.setAttribute('role', 'tablist');
  tabsEl.setAttribute('aria-label', label);
  const toolbarEl = el('div', 'reader-panel-toolbar');
  toolbarEl.hidden = true;
  const bodyEl = el('div', 'reader-panel-body');

  element.append(grip, head, tabsEl, toolbarEl, bodyEl);

  const records = new Map();
  let order = [];
  let activeId = null;
  let pinned = false;
  let tabHandler = null;
  let pinHandler = null;
  let phase = 'closed';
  let controller = null;
  let controllerRole = 'modal';
  let controllerStyle = getStyle ? getStyle() : 'winui';

  function applyPhase(next) {
    phase = next;
    if (next === 'closed') {
      element.hidden = true;
      element.removeAttribute('data-panel-state');
      element.removeAttribute('aria-hidden');
      element.removeAttribute('inert');
      element.inert = false;
    } else {
      element.hidden = false;
      element.dataset.panelState = next;
      if (next === 'exiting') {
        element.setAttribute('aria-hidden', 'true');
        element.setAttribute('inert', '');
        element.inert = true;
      } else {
        element.removeAttribute('aria-hidden');
        element.removeAttribute('inert');
        element.inert = false;
      }
    }
  }

  function buildController(role) {
    controller?.dispose();
    controllerRole = role;
    controllerStyle = getStyle ? getStyle() : 'winui';
    controller = createPresence({
      role,
      style: controllerStyle,
      getMotion: () => (getMotion ? getMotion() : 'standard'),
      onStateChange: (state) => {
        applyPhase(state.phase);
        onPhaseChange?.(name, state.phase);
      },
    });
  }

  buildController('modal');

  function applyActive() {
    for (const rec of order) {
      const selected = rec.id === activeId;
      rec.button.setAttribute('aria-selected', String(selected));
      rec.button.tabIndex = selected ? 0 : -1;
      rec.pane.hidden = !selected;
    }
  }

  function renderLabel(rec) {
    rec.button.replaceChildren(document.createTextNode(rec.label));
    if (rec.badge) {
      rec.button.append(el('span', 'reader-tab-badge', rec.badge));
    }
    rec.button.setAttribute('aria-label', rec.badge ? `${rec.label} ${rec.badge}` : rec.label);
  }

  function ensureRecord(id, tabLabel) {
    if (records.has(id)) return records.get(id);
    const slug = String(id).replace(/[^a-zA-Z0-9_-]/g, '-') || 'tab';
    const safeName = String(name).replace(/[^a-zA-Z0-9_-]/g, '-') || 'panel';
    const button = btn(tabLabel ?? id, 'reader-tab', {
      role: 'tab',
      id: `reader-${safeName}-tab-${slug}`,
      'aria-controls': `reader-${safeName}-pane-${slug}`,
      'aria-selected': 'false',
      tabindex: '-1',
      'data-reader-tab': id,
    });
    const pane = el('div', 'reader-pane');
    pane.id = `reader-${safeName}-pane-${slug}`;
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('aria-labelledby', button.id);
    pane.tabIndex = 0;
    pane.hidden = true;
    const rec = { id, button, pane, label: String(tabLabel ?? id), badge: '' };
    records.set(id, rec);
    renderLabel(rec);
    return rec;
  }

  function activate(id, notify = false) {
    if (!records.has(id)) return false;
    const changed = activeId !== id;
    activeId = id;
    applyActive();
    if (notify && changed && tabHandler) tabHandler(id);
    return true;
  }

  tabsEl.addEventListener('click', (event) => {
    const target = event.target?.closest?.('[data-reader-tab]');
    if (!target) return;
    activate(String(target.dataset.readerTab), true);
  }, { signal });
  tabsEl.addEventListener('keydown', (event) => {
    if (!order.length) return;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const current = String(event.target?.closest?.('[data-reader-tab]')?.dataset.readerTab ?? activeId);
    let index = order.findIndex((rec) => rec.id === current);
    if (index < 0) index = 0;
    if (event.key === 'ArrowLeft') index = (index - 1 + order.length) % order.length;
    else if (event.key === 'ArrowRight') index = (index + 1) % order.length;
    else if (event.key === 'Home') index = 0;
    else index = order.length - 1;
    event.preventDefault();
    const rec = order[index];
    activate(rec.id, true);
    rec.button.focus({ preventScroll: true });
  }, { signal });

  closeBtn.addEventListener('click', () => onRequestClose?.(), { signal });
  pinBtn.addEventListener('click', () => {
    setPinned(!pinned, true);
  }, { signal });

  function setPinned(value, notify = false) {
    const next = Boolean(value);
    const changed = pinned !== next;
    pinned = next;
    pinBtn.setAttribute('aria-pressed', String(pinned));
    pinBtn.textContent = pinned ? '取消固定' : '固定';
    pinBtn.setAttribute('aria-label', (pinned ? '取消固定' : '固定') + label);
    if (changed && notify && pinHandler) pinHandler(pinned);
  }

  return {
    element,
    setTabs(items = []) {
      const seen = new Set();
      const next = [];
      for (const item of items) {
        const id = String(item.id);
        seen.add(id);
        const rec = ensureRecord(id, item.label);
        if (rec.label !== String(item.label)) {
          rec.label = String(item.label);
          renderLabel(rec);
        }
        next.push(rec);
      }
      for (const [id, rec] of records) {
        if (seen.has(id)) continue;
        rec.button.remove();
        rec.pane.remove();
        records.delete(id);
      }
      order = next;
      for (const rec of order) {
        tabsEl.append(rec.button);
        bodyEl.append(rec.pane);
      }
      if (!records.has(activeId)) activeId = order[0]?.id ?? null;
      applyActive();
    },
    setContent(tabId, node) {
      const rec = records.get(String(tabId)) ?? ensureRecord(String(tabId), String(tabId));
      rec.pane.replaceChildren(...(node ? [node] : []));
    },
    setToolbar(node) {
      toolbarEl.replaceChildren(...(node ? [node] : []));
      toolbarEl.hidden = !node;
    },
    setActiveTab(tabId) {
      return activate(String(tabId), false);
    },
    setBadge(tabId, text) {
      const rec = records.get(String(tabId));
      if (!rec) return;
      rec.badge = text ? String(text) : '';
      renderLabel(rec);
    },
    configure({ role = 'modal', style } = {}) {
      const nextStyle = style ?? (getStyle ? getStyle() : 'winui');
      const nextMotion = getMotion ? getMotion() : 'standard';
      if (controller && role === controllerRole && nextStyle === controllerStyle) {
        controller.setMotion(nextMotion);
        return;
      }
      const wasOpen = phase === 'open';
      buildController(role);
      controller.setMotion(nextMotion);
      if (wasOpen) {
        controller.open();
        applyPhase(controller.getPhase());
      } else {
        applyPhase('closed');
      }
    },
    open(tabId) {
      if (tabId && records.has(String(tabId))) activeId = String(tabId);
      if (!activeId && order.length) activeId = order[0].id;
      applyActive();
      controller.open();
      applyPhase(controller.getPhase());
    },
    close() {
      if (controller.getPhase() === 'closed') return;
      if (controller.getPhase() === 'exiting') return;
      controller.close();
      applyPhase(controller.getPhase());
      if (controller.getPhase() !== 'exiting') return;
      const activeController = controller;
      const epoch = activeController.getSnapshot().epoch;
      const arm = () => {
        activeController.beginExit(epoch);
      };
      const onAnimationStart = (event) => {
        if (!String(event.animationName || '').startsWith('reader-drawer-out-')) return;
        element.removeEventListener('animationstart', onAnimationStart);
        arm();
      };
      element.addEventListener('animationstart', onAnimationStart, { signal });
      // Some environments suppress animation events (for example while the
      // WebView is occluded). Two frames still arm the timer only after the
      // exiting state has been committed and painted.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          element.removeEventListener('animationstart', onAnimationStart);
          arm();
        });
      });
    },
    setPinned(value) {
      setPinned(value, false);
    },
    onTabChange(fn) {
      tabHandler = fn;
    },
    onPinChange(fn) {
      pinHandler = fn;
    },
    get activeTab() { return activeId; },
    get pinned() { return pinned; },
    get phase() { return phase; },
    get isOpen() { return phase === 'open'; },
    get isMounted() { return phase !== 'closed'; },
    dispose() {
      controller?.dispose();
      applyPhase('closed');
    },
  };
}

// The web host passes an OPFS File. Native supplies the same slice API over HTTP ranges.
/**
 * 视频播放器（Web HTML5 / Windows WebView2 共用）：倍速、播放列表、
 * 本地 SRT/VTT 多轨字幕、断点续播与进度回写。Android 走原生播放器，
 * 因此这里按 Blob（Web）或受控 Range 宿主 URL（Windows）确定媒体地址。
 */
function mountVideo(root, file, source, opts) {
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
  const onExit = typeof opts.onExit === 'function' ? opts.onExit : () => {};
  const onOpenSource = typeof opts.onOpenSource === 'function' ? opts.onOpenSource : null;
  const onLoadError = typeof opts.onLoadError === 'function' ? opts.onLoadError : null;
  const onSubtitles = typeof opts.onSubtitles === 'function' ? opts.onSubtitles : null;
  const abort = new AbortController();
  const { signal } = abort;
  const sourceTitle = String(source.title || source.filename || '未命名资料');

  let appearance = {
    style: opts.appearance?.style === 'md3' ? 'md3' : 'winui',
    theme: opts.appearance?.theme === 'dark' ? 'dark' : 'light',
    reducedMotion: Boolean(opts.appearance?.reducedMotion),
  };

  const styleEl = document.createElement('style');
  styleEl.textContent = READER_CSS;
  root.className = 'reading';
  root.dataset.kind = 'video';
  root.dataset.chrome = 'visible';
  root.dataset.style = appearance.style;
  root.dataset.theme = appearance.theme;
  root.dataset.motion = appearance.reducedMotion ? 'reduced' : 'standard';
  root.dataset.reducedMotion = String(appearance.reducedMotion);
  root.replaceChildren(styleEl);

  const playlist = (Array.isArray(opts.playlist) ? opts.playlist : [])
    .filter((item) => item && item.id)
    .map((item) => ({ id: String(item.id), title: String(item.title || item.filename || item.id) }));
  const playlistIndex = playlist.findIndex((item) => item.id === source.id);

  const topbar = el('header', 'reader-topbar');
  const exitBtn = btn('退出阅读', '', { 'aria-label': '退出阅读' });
  const heading = el('div', 'reader-heading');
  heading.append(
    el('span', 'reader-title', sourceTitle),
    el('span', 'reader-subtitle', '视频'),
  );
  const actionsBar = el('div', 'reader-actions');
  const fullscreenBtn = btn('全屏', '', {
    'aria-label': '全屏',
    'aria-pressed': 'false',
  });
  const fullscreenExitBtn = btn('退出全屏', 'reader-fullscreen-exit', {
    'aria-label': '退出全屏',
  });
  fullscreenExitBtn.hidden = true;
  actionsBar.append(fullscreenBtn);
  let playlistSelect = null;
  let prevVideoBtn = null;
  let nextVideoBtn = null;
  if (playlist.length > 1 && onOpenSource) {
    playlistSelect = el('select', 'reader-toc-select');
    playlistSelect.setAttribute('aria-label', '播放列表');
    for (const item of playlist) playlistSelect.add(new Option(item.title, item.id));
    playlistSelect.value = source.id;
    playlistSelect.addEventListener('change', () => {
      const id = playlistSelect.value;
      if (id && id !== source.id) {
        persist();
        onOpenSource(id);
      }
    });
    if (playlistIndex > 0) {
      prevVideoBtn = btn('上一视频', '', { 'aria-label': '上一视频' });
      prevVideoBtn.addEventListener('click', () => { persist(); onOpenSource(playlist[playlistIndex - 1].id); });
    }
    if (playlistIndex >= 0 && playlistIndex < playlist.length - 1) {
      nextVideoBtn = btn('下一视频', '', { 'aria-label': '下一视频' });
      nextVideoBtn.addEventListener('click', () => { persist(); onOpenSource(playlist[playlistIndex + 1].id); });
    }
  }
  topbar.append(exitBtn, heading, actionsBar);

  const body = el('div', 'reader-body');
  const stage = el('main', 'reader-stage reader-video-stage');
  stage.setAttribute('aria-label', '视频播放区域');

  const video = document.createElement('video');
  video.className = 'reader-video';
  video.controls = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.setAttribute('aria-label', sourceTitle);
  const videoTypes = {
    mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm',
    mov: 'video/quicktime', mkv: 'video/x-matroska', ogv: 'video/ogg', avi: 'video/x-msvideo',
  };
  let objectUrl = null;
  if (typeof opts.videoSrc === 'string' && opts.videoSrc) {
    video.src = opts.videoSrc;
  } else if (typeof Blob !== 'undefined' && file instanceof Blob) {
    const ext = String(file.name || source.filename || '').split('.').pop().toLowerCase();
    const typed = file.type ? file : file.slice(0, file.size, videoTypes[ext] || '');
    objectUrl = URL.createObjectURL(typed);
    video.src = objectUrl;
  } else {
    video.src = 'https://sources.invalid/sources/' + source.id;
  }

  const bar = el('div', 'reader-video-bar');
  const rateLabel = el('label', '', '倍速');
  const rateSelect = el('select');
  rateSelect.setAttribute('aria-label', '播放倍速');
  for (const rate of VIDEO_PLAYBACK_RATES) rateSelect.add(new Option(rate + '×', String(rate)));
  rateSelect.value = '1';
  rateSelect.addEventListener('change', () => {
    video.playbackRate = Number(rateSelect.value);
    persist();
  });
  rateLabel.append(rateSelect);

  const backBtn = btn('后退 10 秒');
  backBtn.addEventListener('click', () => {
    video.currentTime = Math.max(0, video.currentTime - 10);
  });
  const fwdBtn = btn('前进 10 秒');
  fwdBtn.addEventListener('click', () => {
    video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 10);
  });

  const subtitleInput = document.createElement('input');
  subtitleInput.type = 'file';
  subtitleInput.accept = '.srt,.vtt';
  subtitleInput.multiple = true;
  subtitleInput.hidden = true;
  subtitleInput.setAttribute('aria-label', '字幕文件');
  const subtitleBtn = btn('导入字幕');
  subtitleBtn.addEventListener('click', () => subtitleInput.click());
  const subtitleSelect = el('select');
  subtitleSelect.setAttribute('aria-label', '字幕轨道');
  subtitleSelect.add(new Option('关闭字幕', '-1'));

  const status = el('div', 'reader-video-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  bar.append(rateLabel, backBtn, fwdBtn, subtitleBtn, subtitleSelect, status);
  if (prevVideoBtn) bar.append(prevVideoBtn);
  if (playlistSelect) bar.append(playlistSelect);
  if (nextVideoBtn) bar.append(nextVideoBtn);

  const panel = document.createElement('details');
  panel.className = 'reader-video-panel';
  const summary = el('summary', '', '字幕与逐字稿');
  const transcript = el('div', 'reader-video-transcript');
  panel.append(summary, transcript);

  const errorBox = el('div', 'reader-video-error');
  errorBox.hidden = true;
  errorBox.setAttribute('role', 'alert');
  const errorText = el('p', '', '');
  const errorActions = el('div', 'reader-video-error-actions');
  const retryBtn = btn('重试播放', 'primary');
  const errorExitBtn = btn('返回项目');
  errorActions.append(retryBtn, errorExitBtn);
  errorBox.append(errorText, errorActions);

  stage.append(video, errorBox, bar, panel, subtitleInput);
  body.append(stage);
  root.append(topbar, body, fullscreenExitBtn);

  const fullscreen = createReaderFullscreen({
    root,
    toggleButton: fullscreenBtn,
    exitButton: fullscreenExitBtn,
    signal,
    showError: (message) => setVideoStatus(message, true),
    enterImmersive: opts.enterImmersiveFullscreen,
    exitImmersive: opts.exitImmersiveFullscreen,
  });

  let metaDuration = 0;
  try {
    const duration = Number(JSON.parse(source.meta_json || '{}').duration);
    if (Number.isFinite(duration) && duration > 0) metaDuration = duration;
  } catch { /* 元信息损坏时以播放器时长为准 */ }
  let ready = false;
  let lastSaved = 0;
  let tracks = [];
  let selected = -1;
  let cueButtons = [];

  function duration() {
    return Number.isFinite(video.duration) && video.duration > 0 ? video.duration : metaDuration;
  }
  function persist() {
    if (!ready || signal.aborted) return;
    const at = video.currentTime;
    if (!Number.isFinite(at)) return;
    lastSaved = at;
    onProgress(at, videoPercent(at, duration()));
  }
  function setVideoStatus(message, isError = false) {
    status.textContent = message || '';
    status.classList.toggle('is-error', Boolean(isError));
    status.setAttribute('role', isError ? 'alert' : 'status');
    status.setAttribute('aria-live', isError ? 'assertive' : 'polite');
  }
  function showVideoError(message) {
    try { video.pause(); } catch { /* ignore pause errors */ }
    root.dataset.playback = 'error';
    setVideoStatus('播放失败', false);
    errorText.textContent = message;
    errorBox.hidden = false;
    if (onLoadError) onLoadError(message);
  }
  function clearVideoError() {
    delete root.dataset.playback;
    errorBox.hidden = true;
    errorText.textContent = '';
    setVideoStatus('', false);
  }
  function retryPlayback() {
    if (signal.aborted) return;
    clearVideoError();
    root.dataset.playback = 'loading';
    setVideoStatus('正在重试播放…', false);
    try {
      video.load();
    } catch {
      showVideoError('无法重新加载视频文件');
    }
  }
  function renderTranscript() {
    cueButtons = [];
    transcript.replaceChildren();
    const track = tracks[selected];
    if (!track) {
      transcript.textContent = '导入 SRT 或 VTT 字幕后，可以按时间点跳转。';
      return;
    }
    for (const cue of track.cues) {
      const line = btn(timeLabel(cue.start) + '　' + cue.text, 'reader-video-cue');
      line.type = 'button';
      line.addEventListener('click', () => { video.currentTime = cue.start; });
      cueButtons.push(line);
      transcript.append(line);
    }
  }
  function applyTrackSelection() {
    tracks.forEach((track, index) => {
      track.node.default = index === selected;
      try { track.node.track.mode = index === selected ? 'showing' : 'hidden'; } catch { /* 轨道尚未就绪 */ }
    });
    subtitleSelect.value = String(selected);
    renderTranscript();
    markActiveCue();
  }
  function markActiveCue() {
    const track = tracks[selected];
    if (!track) return;
    const active = activeCueAt(track.cues, video.currentTime);
    track.cues.forEach((cue, index) => {
      const on = active === cue;
      cueButtons[index]?.classList.toggle('is-active', on);
      if (on) cueButtons[index]?.setAttribute('aria-current', 'true');
      else cueButtons[index]?.removeAttribute('aria-current');
    });
  }
  subtitleSelect.addEventListener('change', () => {
    selected = Number(subtitleSelect.value);
    applyTrackSelection();
  });
  subtitleInput.addEventListener('change', async () => {
    try {
      for (const file of [...subtitleInput.files]) {
        if (file.size > MAX_SUBTITLE_BYTES) {
          setVideoStatus('字幕文件过大，无法加载', true);
          continue;
        }
        const cues = parseSubtitles(await file.text());
        if (signal.aborted) return;
        if (!cues.length) {
          setVideoStatus('字幕中没有可识别的 SRT 或 VTT 时间轴', true);
          continue;
        }
        const url = URL.createObjectURL(new Blob([cuesToVtt(cues)], { type: 'text/vtt' }));
        const node = document.createElement('track');
        node.kind = 'subtitles';
        node.label = file.name;
        node.srclang = 'und';
        node.src = url;
        video.append(node);
        tracks.push({ label: file.name, cues, url, node });
        subtitleSelect.add(new Option(file.name, String(tracks.length - 1)));
        selected = tracks.length - 1;
        setVideoStatus('已加载字幕：' + file.name, false);
        if (onSubtitles) {
          try {
            await onSubtitles(cues);
            if (!signal.aborted) setVideoStatus('已加载字幕并保存给 AI 读取：' + file.name, false);
          } catch {
            if (!signal.aborted) setVideoStatus('已加载字幕：' + file.name + '（保存给 AI 读取失败）', true);
          }
        }
      }
      if (tracks.length) {
        applyTrackSelection();
        panel.open = true;
      }
    } catch {
      setVideoStatus('字幕加载失败', true);
    } finally {
      subtitleInput.value = '';
    }
  }, { signal });

  video.addEventListener('loadedmetadata', () => {
    ready = true;
    clearVideoError();
    const position = Number(source.position);
    if (Number.isFinite(position) && position > 0 && position < video.duration) {
      try { video.currentTime = position; } catch { /* 不可跳转时从头播放 */ }
    }
    lastSaved = video.currentTime;
  }, { once: true, signal });
  video.addEventListener('error', () => {
    const message = '无法播放此文件。请检查封装和编码，或尝试 H.264/AAC 的 MP4。';
    showVideoError(message);
  }, { signal });
  video.addEventListener('timeupdate', () => {
    markActiveCue();
    if (Math.abs(video.currentTime - lastSaved) >= 4) persist();
  }, { signal });
  for (const event of ['pause', 'seeked', 'ended', 'ratechange']) {
    video.addEventListener(event, persist, { signal });
  }
  video.addEventListener('ended', () => {
    if (onOpenSource && playlistIndex >= 0 && playlistIndex < playlist.length - 1) {
      onOpenSource(playlist[playlistIndex + 1].id);
    }
  }, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persist();
  }, { signal });
  exitBtn.addEventListener('click', () => {
    persist();
    onExit();
  });
  retryBtn.addEventListener('click', retryPlayback, { signal });
  errorExitBtn.addEventListener('click', () => {
    persist();
    onExit();
  }, { signal });

  renderTranscript();

  function cleanup() {
    if (signal.aborted) return;
    persist();
    fullscreen.dispose();
    abort.abort();
    try { video.pause(); } catch { /* 已释放时忽略 */ }
    video.remove();
    video.removeAttribute('src');
    try { video.load(); } catch { /* 已释放时忽略 */ }
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    for (const track of tracks) URL.revokeObjectURL(track.url);
    root.replaceChildren();
  }
  cleanup.setAnnotations = () => {};
  cleanup.setAppearance = (next) => {
    if (signal.aborted || !next) return;
    appearance = {
      style: next.style === 'md3' ? 'md3' : 'winui',
      theme: next.theme === 'dark' ? 'dark' : 'light',
      reducedMotion: Boolean(next.reducedMotion),
    };
    root.dataset.style = appearance.style;
    root.dataset.theme = appearance.theme;
    root.dataset.motion = appearance.reducedMotion ? 'reduced' : 'standard';
    root.dataset.reducedMotion = String(appearance.reducedMotion);
  };
  cleanup.setPreferences = () => {};
  cleanup.handleBack = () => {
    if (signal.aborted) return false;
    if (fullscreen.active()) {
      void fullscreen.exit();
      return true;
    }
    persist();
    onExit();
    return false;
  };
  return cleanup;
}

export function mount(root, file, source, opts = {}) {
  if (source.kind === 'video') return mountVideo(root, file, source, opts);
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
  const onExit = typeof opts.onExit === 'function' ? opts.onExit : () => {};
  const onAssistantExcerpt = typeof opts.onAssistantExcerpt === 'function' ? opts.onAssistantExcerpt : null;
  const onLoadError = typeof opts.onLoadError === 'function' ? opts.onLoadError : null;
  const onSaveAnnotation = typeof opts.onSaveAnnotation === 'function' ? opts.onSaveAnnotation : null;
  const onDeleteAnnotation = typeof opts.onDeleteAnnotation === 'function' ? opts.onDeleteAnnotation : null;
  const onSavePreferences = typeof opts.onSavePreferences === 'function' ? opts.onSavePreferences : null;

  const abort = new AbortController();
  const { signal } = abort;
  const kind = source.kind === 'pdf' ? 'pdf' : 'book';
  const sourceTitle = String(source.title || source.filename || '未命名资料');

  let appearance = {
    style: opts.appearance?.style === 'md3' ? 'md3' : 'winui',
    theme: opts.appearance?.theme === 'dark' ? 'dark' : 'light',
    reducedMotion: Boolean(opts.appearance?.reducedMotion),
  };
  let preferences = normalizeReaderPreferences(opts.preferences);
  let customized = Boolean(opts.customized);
  let pdfSettings = {
    mode: opts.pdfSettings?.mode === 'single' ? 'single' : DEFAULT_PDF_SETTINGS.mode,
    fit: opts.pdfSettings?.fit === 'page' ? 'page' : DEFAULT_PDF_SETTINGS.fit,
  };
  let uiState = {
    navPinned: Boolean(opts.ui?.navPinned),
    settingsPinned: Boolean(opts.ui?.settingsPinned),
    navTab: typeof opts.ui?.navTab === 'string' && opts.ui.navTab ? opts.ui.navTab : 'toc',
    settingsTab: typeof opts.ui?.settingsTab === 'string' && opts.ui.settingsTab ? opts.ui.settingsTab : (kind === 'pdf' ? 'page' : 'theme'),
  };

  let annotations = sortAnnotations(
    (Array.isArray(opts.annotations) ? opts.annotations : [])
      .map((item) => normalizeAnnotation(item))
      .filter(Boolean),
  );

  const styleEl = document.createElement('style');
  styleEl.textContent = READER_CSS;

  root.className = 'reading';
  root.dataset.kind = kind;
  root.dataset.chrome = 'visible';
  root.dataset.style = appearance.style;
  root.dataset.theme = appearance.theme;
  root.dataset.motion = appearance.reducedMotion ? 'reduced' : 'standard';
  root.dataset.reducedMotion = String(appearance.reducedMotion);
  root.replaceChildren(styleEl);

  const topbar = el('header', 'reader-topbar');
  const exitBtn = btn('退出阅读', '', { 'aria-label': '退出阅读' });
  const heading = el('div', 'reader-heading');
  const titleNode = el('span', 'reader-title', sourceTitle);
  const subtitleNode = el('span', 'reader-subtitle', kind === 'pdf' ? 'PDF 文档' : '电子书');
  heading.append(titleNode, subtitleNode);
  const learnLabel = kind === 'pdf' ? '用 AI 学习本页' : '用 AI 学习本章';
  const learnBtn = btn(learnLabel);
  learnBtn.disabled = true;

  const actionsBar = el('div', 'reader-actions');
  const tocSelect = el('select', 'reader-toc-select');
  tocSelect.setAttribute('aria-label', '阅读目录');
  tocSelect.add(new Option('目录', ''));
  const navBtn = btn('导航', '', {
    'aria-label': '阅读导航',
    'aria-controls': 'reader-nav-panel',
    'aria-expanded': 'false',
  });
  const searchBtn = btn('搜索', '', { 'aria-label': '全文搜索' });
  const bookmarkBtn = btn('书签', '', {
    'aria-label': '添加书签',
    'aria-pressed': 'false',
  });
  const minusBtn = btn('−', 'reader-icon-btn', { 'aria-label': '缩小' });
  const plusBtn = btn('＋', 'reader-icon-btn', { 'aria-label': '放大' });
  const fullscreenBtn = btn('全屏', '', {
    'aria-label': '全屏',
    'aria-pressed': 'false',
  });
  const settingsBtn = btn('设置', '', {
    'aria-label': '阅读设置',
    'aria-controls': 'reader-settings-panel',
    'aria-expanded': 'false',
  });
  actionsBar.append(tocSelect, navBtn, searchBtn, bookmarkBtn, minusBtn, plusBtn, fullscreenBtn, settingsBtn);
  topbar.append(exitBtn, heading);
  if (onAssistantExcerpt) topbar.append(learnBtn);
  topbar.append(actionsBar);

  const body = el('div', 'reader-body');
  const stage = el('main', 'reader-stage');
  stage.tabIndex = 0;
  stage.setAttribute('aria-label', '阅读区域');

  const scrim = el('div', 'reader-scrim');
  scrim.hidden = true;
  scrim.setAttribute('aria-hidden', 'true');

  const navPanel = createPanel({
    name: 'nav',
    label: '阅读导航',
    side: 'left',
    signal,
    getStyle: () => appearance.style,
    getMotion: () => (appearance.reducedMotion ? 'reduced' : 'standard'),
    onRequestClose: () => closePanel('nav'),
    onPhaseChange: handlePanelPhaseChange,
  });
  const settingsPanel = createPanel({
    name: 'settings',
    label: '阅读设置',
    side: 'right',
    signal,
    getStyle: () => appearance.style,
    getMotion: () => (appearance.reducedMotion ? 'reduced' : 'standard'),
    onRequestClose: () => closePanel('settings'),
    onPhaseChange: handlePanelPhaseChange,
  });

  body.append(navPanel.element, stage, settingsPanel.element);

  const bottombar = el('footer', 'reader-bottombar');
  const prevGroup = el('div', 'reader-turn-group');
  const prevChapterBtn = btn('上一章', '', { 'aria-label': '上一章' });
  const prevBtn = btn('上一页', '', { 'aria-label': '上一页' });
  prevGroup.append(prevChapterBtn, prevBtn);

  const progressWrap = el('div', 'reader-progress-wrap');
  const progressSlider = document.createElement('input');
  progressSlider.type = 'range';
  progressSlider.min = '0';
  progressSlider.max = '100';
  progressSlider.step = '0.5';
  progressSlider.value = '0';
  progressSlider.setAttribute('aria-label', '阅读进度');
  const progressMeta = el('div', 'reader-progress-meta');
  const statusOutput = el('output', '', '正在打开…');
  const percentOutput = el('span', '', '0%');
  progressMeta.append(statusOutput, percentOutput);
  progressWrap.append(progressSlider, progressMeta);

  const nextGroup = el('div', 'reader-turn-group');
  const nextBtn = btn('下一页', '', { 'aria-label': '下一页' });
  const nextChapterBtn = btn('下一章', '', { 'aria-label': '下一章' });
  nextGroup.append(nextBtn, nextChapterBtn);
  bottombar.append(prevGroup, progressWrap, nextGroup);

  const selectionMenu = el('div', 'reader-selection-menu');
  selectionMenu.setAttribute('role', 'toolbar');
  selectionMenu.setAttribute('aria-label', '选中文字操作');
  selectionMenu.hidden = true;

  const noteOverlay = el('div', 'reader-note-overlay');
  noteOverlay.hidden = true;
  noteOverlay.setAttribute('role', 'dialog');
  noteOverlay.setAttribute('aria-modal', 'true');
  noteOverlay.setAttribute('aria-label', '编辑笔记');

  const statusToast = el('p', 'reader-status-toast');
  statusToast.hidden = true;
  statusToast.setAttribute('role', 'status');
  statusToast.setAttribute('aria-live', 'polite');

  const fullscreenExitBtn = btn('退出全屏', 'reader-fullscreen-exit', {
    'aria-label': '退出全屏',
  });
  fullscreenExitBtn.hidden = true;

  root.append(
    topbar,
    body,
    bottombar,
    scrim,
    selectionMenu,
    noteOverlay,
    statusToast,
    fullscreenExitBtn,
  );

  const restoreBackground = isolateReaderBackground(root);

  let chromeVisible = true;
  let hideTimer = 0;
  let toastTimer = 0;
  let disposeInner = null;
  let selectionSnapshot = null;
  let searchInput = null;
  let searchQuery = '';
  let searchToken = 0;
  let searchActive = false;
  let excerptLoading = false;
  let noteReturnFocus = null;
  let panelReturnFocus = new Map();
  const panelOrder = [];
  const panels = { nav: navPanel, settings: settingsPanel };

  // Inner reader hooks populated by pdf() or book()
  let engine = {
    stepPage: async () => {},
    stepChapter: async () => {},
    jumpPercent: async () => {},
    jumpAnnotation: async () => {},
    refreshAnnotations: () => {},
    removeAnnotation: () => {},
    refreshPreferences: () => {},
    refreshPdfZoom: async () => {},
    refreshPdfLayout: async () => {},
    runSearch: async () => {},
    clearSearch: () => {},
    toggleBookmark: async () => {},
    getTocItems: () => [],
    jumpTocIndex: async () => {},
    getCurrentChapter: () => '',
  };
  let engineReady = false;
  let annotationsReady = Array.isArray(opts.annotations);
  let pendingInitialAnnotationId = typeof opts.initialAnnotationId === 'string'
    ? opts.initialAnnotationId.trim()
    : '';

  // 「回到原文」只携带一次性标注 id：等真实引擎与宿主权威标注都就绪后再跳，
  // 不写回 source.position，也不因重排/改外观再次触发。
  async function tryJumpInitialTarget() {
    if (signal.aborted || engineReady !== true || !annotationsReady || !pendingInitialAnnotationId) return;
    const targetId = pendingInitialAnnotationId;
    pendingInitialAnnotationId = '';
    const record = annotations.find((item) => item.id === targetId);
    if (!record) {
      showToast('未找到这条摘录，已回到上次阅读位置', true);
      return;
    }
    try {
      const jumped = await engine.jumpAnnotation(record);
      if (signal.aborted) return;
      if (jumped === false) {
        showToast('无法定位到这条摘录，已回到上次阅读位置', true);
        return;
      }
      showToast('已定位到摘录');
    } catch {
      if (!signal.aborted) showToast('无法定位到这条摘录，已回到上次阅读位置', true);
    }
  }

  async function deliverExcerpt(text, locator) {
    if (signal.aborted) return;
    const trimmed = text?.trim();
    if (!trimmed) {
      showToast(kind === 'pdf' ? '本页没有可读文字' : '本章没有可读文字', true);
      return;
    }
    await onAssistantExcerpt({ text: trimmed.slice(0, EXCERPT_LIMIT), locator });
  }

  learnBtn.addEventListener('click', async () => {
    if (excerptLoading) return;
    excerptLoading = true;
    learnBtn.disabled = true;
    try {
      const excerpt = await engine.readExcerpt();
      await deliverExcerpt(excerpt.text, excerpt.locator);
    } catch (error) {
      if (!signal.aborted) showToast(error?.message || '无法读取摘录', true);
    } finally {
      excerptLoading = false;
      if (!signal.aborted) learnBtn.disabled = false;
    }
  }, { signal });

  function showToast(message, isError = false) {
    clearTimeout(toastTimer);
    if (!message) {
      statusToast.hidden = true;
      statusToast.replaceChildren();
      return;
    }
    const mark = el('span', 'reader-toast-mark', isError ? '!' : '✓');
    mark.setAttribute('aria-hidden', 'true');
    const text = el('span', 'reader-toast-text', String(message));
    statusToast.replaceChildren(mark, text);
    statusToast.setAttribute('role', isError ? 'alert' : 'status');
    statusToast.setAttribute('aria-live', isError ? 'assertive' : 'polite');
    statusToast.classList.toggle('is-error', isError);
    // 底栏在窄屏可能换行变高：有可见底栏时把提示抬到它的上方，不遮住翻页/进度。
    const bottomBar = root.querySelector('.reader-bottombar');
    const spaceSm = Number.parseFloat(getComputedStyle(root).getPropertyValue('--space-sm'));
    const barRect = bottomBar?.getBoundingClientRect();
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
    if (root.dataset.chrome !== 'hidden' && barRect && barRect.height > 0 && barRect.top > 0 && viewportHeight > 0) {
      const gap = Number.isFinite(spaceSm) ? spaceSm : 0;
      statusToast.style.bottom = `${Math.ceil(Math.max(0, viewportHeight - barRect.top) + gap)}px`;
    } else {
      statusToast.style.bottom = '';
    }
    statusToast.hidden = false;
    if (!isError) {
      toastTimer = setTimeout(() => {
        statusToast.hidden = true;
        statusToast.replaceChildren();
      }, notices.toastVisibleMs);
    }
  }

  const feedbackTimers = new WeakMap();
  function flashFeedback(node, tone = 'saved') {
    if (!node) return;
    const previous = feedbackTimers.get(node);
    if (previous) clearTimeout(previous);
    node.dataset.feedback = tone;
    const handle = setTimeout(() => {
      if (node.dataset.feedback === tone) delete node.dataset.feedback;
      feedbackTimers.delete(node);
    }, tone === 'error' ? notices.feedbackErrorVisibleMs : notices.feedbackVisibleMs);
    feedbackTimers.set(node, handle);
  }

  function syncBookmarkButton(bookmarked) {
    const on = Boolean(bookmarked);
    const label = on ? '移除书签' : '添加书签';
    bookmarkBtn.setAttribute('aria-pressed', String(on));
    bookmarkBtn.setAttribute('aria-label', label);
    bookmarkBtn.title = label;
    bookmarkBtn.textContent = on ? '已书签' : '书签';
  }

  function clearHideTimer() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = 0;
    }
  }

  function setChromeVisible(visible) {
    chromeVisible = Boolean(visible);
    root.dataset.chrome = chromeVisible ? 'visible' : 'hidden';
    if (chromeVisible) scheduleChromeHide();
    else clearHideTimer();
  }

  function canAutoHideChrome() {
    if (signal.aborted) return false;
    if (navPanel.isOpen || settingsPanel.isOpen || !selectionMenu.hidden || !noteOverlay.hidden) return false;
    const active = document.activeElement;
    if (active && (topbar.contains(active) || bottombar.contains(active))) return false;
    return true;
  }

  function scheduleChromeHide(delay = 2400) {
    clearHideTimer();
    if (!chromeVisible || !canAutoHideChrome()) return;
    hideTimer = setTimeout(() => {
      hideTimer = 0;
      if (canAutoHideChrome()) setChromeVisible(false);
    }, delay);
  }

  function hideSelectionMenu() {
    selectionMenu.hidden = true;
    selectionMenu.classList.remove('is-sheet');
    selectionMenu.replaceChildren();
    selectionSnapshot = null;
    scheduleChromeHide();
  }

  function panelPresentation(which) {
    return readerPanelPresentation(
      appearance.style,
      window.innerWidth,
      which === 'nav' ? 'left' : 'right',
      panels[which].pinned,
    );
  }

  function panelPolicy(which) {
    return readerPanelFocusPolicy(panelPresentation(which), panels[which].pinned);
  }

  function activePanelName() {
    return panelOrder[panelOrder.length - 1] || null;
  }

  function pushPanelOrder(which) {
    const index = panelOrder.indexOf(which);
    if (index >= 0) panelOrder.splice(index, 1);
    panelOrder.push(which);
  }

  function removePanelOrder(which) {
    const index = panelOrder.indexOf(which);
    if (index >= 0) panelOrder.splice(index, 1);
  }

  function updateTriggers() {
    navBtn.setAttribute('aria-expanded', String(navPanel.phase !== 'closed'));
    settingsBtn.setAttribute('aria-expanded', String(settingsPanel.phase !== 'closed'));
  }

  function syncScrim() {
    const modalPanels = [navPanel, settingsPanel].filter((panel) => (
      panelPresentation(panel.element.dataset.readerPanel).modal
    ));
    const hasOpen = modalPanels.some((panel) => panel.phase === 'open');
    const hasExiting = modalPanels.some((panel) => panel.phase === 'exiting');
    if (hasOpen) {
      scrim.hidden = false;
      scrim.dataset.scrimState = 'open';
    } else if (hasExiting) {
      scrim.hidden = false;
      scrim.dataset.scrimState = 'exiting';
    } else {
      scrim.hidden = true;
      scrim.removeAttribute('data-scrim-state');
    }
  }

  function syncStageIsolation() {
    const isolated = !noteOverlay.hidden
      || panelOrder.some((name) => panelPolicy(name).isolateBackground)
      || [navPanel, settingsPanel].some((panel) => (
        panel.phase !== 'closed' && panelPresentation(panel.element.dataset.readerPanel).modal
      ));
    if (isolated) {
      stage.setAttribute('inert', '');
      stage.setAttribute('aria-hidden', 'true');
    } else {
      stage.removeAttribute('inert');
      stage.removeAttribute('aria-hidden');
    }
  }

  function focusPanel(panel) {
    if (!panel || signal.aborted) return;
    const target = panel.element.querySelector('[role="tab"][aria-selected="true"]')
      || panel.element.querySelector('[role="tab"]')
      || panel.element;
    try {
      target.focus({ preventScroll: true });
    } catch {
      // Focus can fail in detached iframes/windows; the panel stays usable.
    }
  }

  function savedReturnFocus(which) {
    const fallback = which === 'nav' ? navBtn : settingsBtn;
    const saved = panelReturnFocus.get(which);
    panelReturnFocus.delete(which);
    if (saved && saved.isConnected && saved.getClientRects().length > 0
      && !panels[which].element.contains(saved)) return saved;
    return fallback;
  }

  function handlePanelPhaseChange(_name, nextPhase) {
    if (signal.aborted) return;
    updateTriggers();
    syncScrim();
    syncStageIsolation();
    if (nextPhase === 'closed' && !activePanelName()) {
      scheduleChromeHide();
    }
  }

  function syncPanelLayout() {
    const navPres = panelPresentation('nav');
    const settingsPres = panelPresentation('settings');
    root.dataset.panelLayout = navPres.mode;
    for (const [name, panel, pres] of [
      ['nav', navPanel, navPres],
      ['settings', settingsPanel, settingsPres],
    ]) {
      panel.element.dataset.drawerEdge = pres.edge;
      panel.element.dataset.panelMode = pres.mode;
      panel.element.dataset.safeArea = pres.safeArea;
      if (pres.role === 'dialog') {
        panel.element.setAttribute('role', 'dialog');
        panel.element.setAttribute('aria-modal', 'true');
      } else {
        panel.element.removeAttribute('aria-modal');
        panel.element.setAttribute('role', 'complementary');
      }
      panel.configure({
        role: pres.modal ? 'modal' : 'nonModal',
        style: appearance.style,
      });
    }
    updateTriggers();
    syncScrim();
    syncStageIsolation();
  }

  function openPanel(which, tab) {
    const panel = panels[which];
    if (!panel) return;
    syncPanelLayout();
    const otherName = which === 'nav' ? 'settings' : 'nav';
    const other = panels[otherName];
    const pres = panelPresentation(which);
    const wasClosed = panel.phase === 'closed';
    if (wasClosed || !panelReturnFocus.has(which)) {
      const active = document.activeElement;
      const saveActive = active && active !== document.body && active !== document.documentElement
        && root.contains(active) && !panel.element.contains(active);
      panelReturnFocus.set(which, saveActive ? active : (which === 'nav' ? navBtn : settingsBtn));
    }
    if (other.isMounted && (pres.mode !== 'docked' || !other.pinned || panelPresentation(otherName).mode !== 'docked')) {
      closePanel(otherName, { restoreFocus: false, keepScrim: true });
    }
    hideSelectionMenu();
    clearHideTimer();
    pushPanelOrder(which);
    panel.open(tab);
    updateTriggers();
    syncScrim();
    syncStageIsolation();
    setChromeVisible(true);
    clearHideTimer();
    requestAnimationFrame(() => {
      if (!signal.aborted && activePanelName() === which && panel.isOpen) focusPanel(panel);
    });
  }

  function closePanel(which, { restoreFocus = true, keepScrim = false } = {}) {
    const panel = panels[which];
    if (!panel) return;
    const wasActive = activePanelName() === which;
    const focusWasInside = panel.element.contains(document.activeElement);
    removePanelOrder(which);
    const policy = panelPolicy(which);
    panel.close();
    if (which === 'nav' && searchActive) {
      searchActive = false;
      engine.clearSearch();
      rebuildNavTabs();
    }
    updateTriggers();
    syncScrim();
    syncStageIsolation();
    if (wasActive) {
      const next = activePanelName();
      if (next && panels[next].isOpen) {
        requestAnimationFrame(() => {
          if (!signal.aborted && activePanelName() === next) focusPanel(panels[next]);
        });
      } else if (restoreFocus) {
        const decision = focusReturnTarget(
          policy.restoreFocus === 'always' ? 'modal' : 'nonModal',
          focusWasInside,
        );
        if (decision === 'trigger') {
          const target = savedReturnFocus(which);
          if (target?.isConnected) {
            try {
              target.focus({ preventScroll: true });
            } catch {
              // focus return is best-effort inside embedded views
            }
          }
        }
      }
    }
    if (!panelOrder.length && !keepScrim) scheduleChromeHide();
  }

  function closeAllPanels({ forcePinned = false, restoreFocus = true, keepScrim = false } = {}) {
    const names = [...panelOrder].reverse();
    let restored = false;
    for (const name of names) {
      const panel = panels[name];
      const dockedPinned = panel.pinned && panelPresentation(name).mode === 'docked';
      if (forcePinned || !dockedPinned) {
        closePanel(name, { restoreFocus: false, keepScrim: true });
      }
    }
    if (restoreFocus && !panelOrder.length && names.length) {
      for (const name of names) {
        if (!panelReturnFocus.has(name)) continue;
        const target = savedReturnFocus(name);
        if (target?.isConnected) {
          try {
            target.focus({ preventScroll: true });
          } catch {
            // ignore focus failures
          }
        }
        restored = true;
        break;
      }
    }
    if (!restored && !keepScrim) {
      updateTriggers();
      syncScrim();
      syncStageIsolation();
    }
    if (!panelOrder.length) scheduleChromeHide();
  }

  function applyRootAppearance() {
    root.dataset.style = appearance.style;
    root.dataset.theme = appearance.theme;
    root.dataset.motion = appearance.reducedMotion ? 'reduced' : 'standard';
    root.dataset.reducedMotion = String(appearance.reducedMotion);
    const turn = readerPageTurnMotion(
      preferences.pageAnimation,
      appearance.reducedMotion ? 'reduced' : 'standard',
    );
    root.dataset.pageAnimation = turn.mode;
    root.dataset.pageAnimationReason = turn.reason;
    syncPanelLayout();
    engine.refreshPreferences();
    engine.refreshAnnotations();
    syncSettingsControls();
  }

  function persistPrefs(patch) {
    if (!onSavePreferences) return;
    Promise.resolve(onSavePreferences(patch))
      .then((res) => {
        if (signal.aborted || !res) return;
        if (res.preferences) preferences = normalizeReaderPreferences(res.preferences);
        if (typeof res.customized === 'boolean') customized = res.customized;
        if (res.pdfSettings) pdfSettings = { ...pdfSettings, ...res.pdfSettings };
        if (res.ui) uiState = { ...uiState, ...res.ui };
        engine.refreshPreferences();
        syncSettingsControls();
      })
      .catch((err) => showToast(err?.message || '保存阅读偏好失败', true));
  }

  function applyPrefPatch(patch) {
    preferences = normalizeReaderPreferences({ ...preferences, ...patch });
    customized = true;
    engine.refreshPreferences();
    syncSettingsControls();
    persistPrefs({ scope: 'resource', sourceId: source.id, preferences });
  }

  function saveUiState(patch) {
    uiState = { ...uiState, ...patch };
    persistPrefs({ scope: 'ui', ui: uiState });
  }

  function savePdfSettings(patch) {
    pdfSettings = { ...pdfSettings, ...patch };
    customized = true;
    engine.refreshPdfLayout();
    syncSettingsControls();
    persistPrefs({ scope: 'resourcePdf', sourceId: source.id, pdfSettings });
  }

  function closeNoteOverlay({ restoreFocus = true } = {}) {
    if (noteOverlay.hidden) return;
    noteOverlay.hidden = true;
    noteOverlay.replaceChildren();
    syncStageIsolation();
    scheduleChromeHide();
    if (restoreFocus) {
      const target = noteReturnFocus;
      noteReturnFocus = null;
      if (target && target.isConnected && typeof target.focus === 'function') {
        try {
          target.focus({ preventScroll: true });
        } catch {
          // Return to the reading stage if the original selection target vanished.
        }
      } else {
        try { stage.focus({ preventScroll: true }); } catch { /* ignore */ }
      }
    }
  }

  function openNoteDialog({ quote = '', existing = null, onSubmit }) {
    const active = document.activeElement;
    noteReturnFocus = active && active !== document.body && root.contains(active) ? active : stage;
    noteOverlay.replaceChildren();
    const card = el('form', 'reader-note-card');
    card.append(el('h3', '', existing ? '编辑笔记' : '添加笔记'));
    if (quote) {
      const q = el('p', 'reader-annotation-meta', quote);
      card.append(q);
    }
    const textarea = document.createElement('textarea');
    textarea.name = 'note';
    textarea.required = true;
    textarea.maxLength = 4000;
    textarea.placeholder = '输入你的笔记内容…';
    textarea.setAttribute('aria-label', '笔记内容');
    textarea.value = existing?.note || '';

    const row = el('div', 'reader-annotation-actions');
    const cancelBtn = btn('取消');
    const saveBtn = btn('保存', 'primary');
    saveBtn.type = 'submit';
    row.append(cancelBtn, saveBtn);
    const errorNode = el('p', 'reader-note-error', '');
    errorNode.hidden = true;
    errorNode.setAttribute('role', 'alert');
    textarea.setAttribute('aria-describedby', 'reader-note-error');
    errorNode.id = 'reader-note-error';
    card.append(textarea, errorNode, row);

    const close = () => {
      closeNoteOverlay();
    };
    cancelBtn.addEventListener('click', close);
    card.addEventListener('submit', async (event) => {
      event.preventDefault();
      const noteText = textarea.value.trim();
      if (!noteText) {
        showToast('请输入笔记内容', true);
        return;
      }
      saveBtn.disabled = true;
      errorNode.hidden = true;
      errorNode.textContent = '';
      try {
        await onSubmit(noteText);
        close();
      } catch (err) {
        const message = err?.message || '保存笔记失败';
        errorNode.textContent = `保存失败：${message}`;
        errorNode.hidden = false;
        flashFeedback(textarea, 'error');
        showToast(message, true);
        saveBtn.disabled = false;
        textarea.focus();
      }
    });

    noteOverlay.append(card);
    noteOverlay.hidden = false;
    clearHideTimer();
    syncStageIsolation();
    requestAnimationFrame(() => textarea.focus());
  }

  async function saveAnnotationRecord(input) {
    if (!onSaveAnnotation) {
      const local = normalizeAnnotation({
        id: input.id || ('local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6)),
        projectId: source.project_id || 'local',
        sourceId: source.id,
        ...input,
        createdAt: input.createdAt || Date.now(),
        updatedAt: Date.now(),
      });
      if (!local) throw new Error('标注内容无效');
      annotations = sortAnnotations([...annotations.filter((a) => a.id !== local.id), local]);
      renderAnnotationTabs();
      engine.refreshAnnotations();
      return local;
    }
    const saved = normalizeAnnotation(await onSaveAnnotation({ ...input, sourceId: source.id }));
    if (!saved) throw new Error('标注保存结果无效');
    annotations = sortAnnotations([...annotations.filter((a) => a.id !== saved.id), saved]);
    renderAnnotationTabs();
    engine.refreshAnnotations();
    return saved;
  }

  async function deleteAnnotationRecord(id) {
    const target = annotations.find((item) => item.id === id);
    if (onDeleteAnnotation) await onDeleteAnnotation(id);
    annotations = annotations.filter((item) => item.id !== id);
    renderAnnotationTabs();
    if (target) {
      try {
        // PDF 高亮/笔记由 refreshAnnotations 重绘；引擎清理失败不能把已提交删除误报为失败。
        await engine.removeAnnotation?.(target);
      } catch {
        // 持久化已成功，随后仍须重绘，不向用户暴露引擎内部错误。
      }
    }
    engine.refreshAnnotations();
  }

  function watchSelectionChanges(doc, checkSelection) {
    let timer;
    doc.addEventListener('selectionchange', () => {
      clearTimeout(timer);
      timer = setTimeout(checkSelection, 80);
    }, { signal });
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  }

  function showSelectionToolbar(snapshot) {
    if (selectionSnapshot?.text === snapshot.text
      && selectionSnapshot.page === snapshot.page && selectionSnapshot.cfi === snapshot.cfi
      && selectionSnapshot.rect.left === snapshot.rect.left && selectionSnapshot.rect.top === snapshot.rect.top) return;
    selectionSnapshot = snapshot;
    selectionMenu.replaceChildren();
    selectionMenu.classList.toggle('is-sheet', window.innerWidth < 700);
    const keepSelection = (node) => {
      node.addEventListener('pointerdown', (event) => event.preventDefault());
      node.addEventListener('mousedown', (event) => event.preventDefault());
    };
    const clearError = () => {
      selectionMenu.querySelector('.reader-selection-feedback')?.remove();
    };
    const setError = (message) => {
      let node = selectionMenu.querySelector('.reader-selection-feedback');
      if (!node) {
        node = el('span', 'reader-selection-feedback');
        node.setAttribute('role', 'alert');
        selectionMenu.append(node);
      }
      node.textContent = `保存失败：${message}`;
    };
    for (const color of HIGHLIGHT_COLORS) {
      const b = btn('', '', { 'aria-label': `高亮${color.label}` });
      const dot = el('span', 'reader-color-dot');
      dot.style.background = color.light;
      b.append(dot, document.createTextNode(color.label));
      keepSelection(b);
      b.addEventListener('click', async () => {
        const snap = selectionSnapshot;
        if (!snap) return;
        if (b.disabled) return;
        clearError();
        b.disabled = true;
        b.setAttribute('aria-busy', 'true');
        try {
          await saveAnnotationRecord({
            kind: 'highlight',
            cfi: snap.cfi || '',
            page: snap.page ?? null,
            rects: snap.rects || [],
            chapter: snap.chapter || engine.getCurrentChapter(),
            quote: clean(snap.text, 500),
            color: color.id,
            percent: snap.percent ?? 0,
          });
          flashFeedback(b, 'saved');
          showToast('已添加高亮');
          if (selectionSnapshot === snap) {
            // 保持选区的辅助操作栏可能让延迟的 selectionchange 在关闭后又把它打开。
            // 保存成功后先真的清掉文档选区，再收起菜单；窄屏“连续换色”由用户重新选择文本触发。
            document.getSelection?.()?.removeAllRanges();
            hideSelectionMenu();
          }
        } catch (error) {
          const message = error?.message || '高亮失败';
          b.disabled = false;
          b.removeAttribute('aria-busy');
          flashFeedback(b, 'error');
          setError(message);
          showToast(message, true);
        }
      });
      selectionMenu.append(b);
    }

    const noteBtn = btn('笔记', '', { 'aria-label': '添加笔记' });
    keepSelection(noteBtn);
    noteBtn.addEventListener('click', () => {
      const snap = selectionSnapshot;
      hideSelectionMenu();
      if (!snap) return;
      openNoteDialog({
        quote: clean(snap.text, 240),
        onSubmit: async (noteText) => {
          await saveAnnotationRecord({
            kind: 'note',
            cfi: snap.cfi || '',
            page: snap.page ?? null,
            rects: snap.rects || [],
            chapter: snap.chapter || engine.getCurrentChapter(),
            quote: clean(snap.text, 500),
            note: noteText,
            percent: snap.percent ?? 0,
          });
          showToast('已保存笔记');
        },
      });
    });

    const copyBtn = btn('复制', '', { 'aria-label': '复制选中文字' });
    keepSelection(copyBtn);
    copyBtn.addEventListener('click', async () => {
      const text = selectionSnapshot?.text || '';
      hideSelectionMenu();
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        showToast('已复制');
      } catch {
        showToast('无法访问剪贴板', true);
      }
    });

    const findBtn = btn('搜全文', '', { 'aria-label': '搜索选中文字' });
    keepSelection(findBtn);
    findBtn.addEventListener('click', () => {
      const text = clean(selectionSnapshot?.text || '', 120);
      hideSelectionMenu();
      if (!text) return;
      if (searchInput) searchInput.value = text;
      openPanel('nav', 'toc');
      void triggerSearch(text);
    });

    if (onAssistantExcerpt) {
      const aiBtn = btn('AI 学习');
      keepSelection(aiBtn);
      aiBtn.addEventListener('click', async () => {
        const snap = selectionSnapshot;
        hideSelectionMenu();
        if (!snap) return;
        try {
          await deliverExcerpt(snap.text, snap.page ? `第 ${snap.page} 页` : snap.chapter || '当前章节');
        } catch (error) {
          if (!signal.aborted) showToast(error?.message || '无法发送摘录', true);
        }
      });
      selectionMenu.append(aiBtn);
    }
    selectionMenu.append(noteBtn, copyBtn, findBtn);
    selectionMenu.hidden = false;
    if (selectionMenu.classList.contains('is-sheet')) {
      selectionMenu.style.removeProperty('top');
      selectionMenu.style.removeProperty('left');
      clearHideTimer();
      return;
    }
    const rect = snapshot.rect;
    const menuRect = selectionMenu.getBoundingClientRect();
    const top = Math.max(56, rect.top - menuRect.height - 8);
    const left = clamp(rect.left, 8, Math.max(8, window.innerWidth - menuRect.width - 8));
    selectionMenu.style.top = `${Math.round(top)}px`;
    selectionMenu.style.left = `${Math.round(left)}px`;
    clearHideTimer();
  }

  function renderAnnotationCard(record) {
    const card = el('div', 'reader-annotation-card');
    const label = record.quote || record.note || (record.page ? `第 ${record.page} 页` : record.chapter) || '标注位置';
    const jump = btn(label, 'reader-annotation-jump', { 'aria-label': `跳转到标注：${label}` });
    jump.addEventListener('click', () => {
      void engine.jumpAnnotation(record);
      if (panelPresentation('nav').mode !== 'docked' || !navPanel.pinned) closePanel('nav');
    });
    card.append(jump);

    if (record.kind === 'note' && record.note) {
      card.append(el('div', 'reader-annotation-note', record.note));
    }

    const metaParts = [];
    if (record.page) metaParts.push(`第 ${record.page} 页`);
    if (record.chapter) metaParts.push(record.chapter);
    metaParts.push(`${Math.round(record.percent || 0)}%`);
    card.append(el('p', 'reader-annotation-meta', metaParts.join(' · ')));

    const actions = el('div', 'reader-annotation-actions');
    if (record.kind === 'highlight') {
      const colorSel = document.createElement('select');
      colorSel.setAttribute('aria-label', '修改高亮颜色');
      for (const c of HIGHLIGHT_COLORS) {
        const opt = new Option(c.label, c.id, false, record.color === c.id);
        colorSel.add(opt);
      }
      colorSel.addEventListener('change', () => {
        if (colorSel.disabled) return;
        const previous = record.color;
        const next = colorSel.value;
        colorSel.disabled = true;
        void saveAnnotationRecord({ ...record, color: next })
          .then(() => {
            colorSel.disabled = false;
            flashFeedback(colorSel, 'saved');
            showToast('已更新颜色');
          })
          .catch((e) => {
            colorSel.disabled = false;
            colorSel.value = previous;
            flashFeedback(colorSel, 'error');
            showToast(e?.message || '更新颜色失败', true);
          });
      });
      actions.append(colorSel);
    }

    if (record.kind === 'note') {
      const editBtn = btn('编辑', '', { 'aria-label': `编辑笔记 ${record.note.slice(0, 20)}` });
      editBtn.addEventListener('click', () => {
        openNoteDialog({
          quote: record.quote,
          existing: record,
          onSubmit: async (noteText) => {
            await saveAnnotationRecord({ ...record, note: noteText });
            showToast('已更新笔记');
          },
        });
      });
      actions.append(editBtn);
    }

    const delBtn = btn('删除', 'danger', { 'aria-label': `删除标注 ${label.slice(0, 20)}` });
    delBtn.addEventListener('click', () => {
      if (delBtn.disabled) return;
      delBtn.disabled = true;
      void deleteAnnotationRecord(record.id)
        .then(() => {
          delBtn.disabled = false;
          flashFeedback(delBtn, 'saved');
          showToast('已删除标注');
        })
        .catch(() => {
          delBtn.disabled = false;
          flashFeedback(delBtn, 'error');
          showToast('删除标注失败，请重试', true);
        });
    });
    actions.append(delBtn);
    card.append(actions);
    return card;
  }

  function renderAnnotationTabs() {
    const groups = groupAnnotations(annotations);
    const specs = [
      { id: 'bookmarks', items: groups.bookmarks, empty: '还没有书签。点击顶部「书签」添加。' },
      { id: 'highlights', items: groups.highlights, empty: '还没有高亮。选中文本后可添加高亮。' },
      { id: 'notes', items: groups.notes, empty: '还没有笔记。选中文本后可记笔记。' },
    ];
    for (const spec of specs) {
      navPanel.setBadge(spec.id, spec.items.length ? String(spec.items.length) : '');
      if (!spec.items.length) {
        navPanel.setContent(spec.id, el('p', 'reader-empty', spec.empty));
      } else {
        const list = el('div', 'reader-annotation-list');
        for (const item of spec.items) list.append(renderAnnotationCard(item));
        navPanel.setContent(spec.id, list);
      }
    }
  }

  function renderTocTab() {
    const items = engine.getTocItems();
    if (!items.length) {
      navPanel.setContent('toc', el('p', 'reader-empty', '此资料没有可用的目录。'));
      return;
    }
    const ul = el('ul', 'reader-toc-list');
    items.forEach((item, index) => {
      const li = document.createElement('li');
      li.style.paddingInlineStart = `calc(var(--space-sm) * ${Math.min(item.depth || 0, 5)})`;
      const b = btn(item.label, 'reader-toc-btn', { 'aria-label': item.label });
      if (item.current) b.setAttribute('aria-current', 'location');
      b.addEventListener('click', () => {
        void engine.jumpTocIndex(index);
        if (panelPresentation('nav').mode !== 'docked' || !navPanel.pinned) closePanel('nav');
      });
      li.append(b);
      ul.append(li);
    });
    navPanel.setContent('toc', ul);
  }

  function rebuildNavTabs() {
    const base = [
      { id: 'toc', label: '目录' },
      { id: 'bookmarks', label: '书签' },
      { id: 'highlights', label: '高亮' },
      { id: 'notes', label: '笔记' },
    ];
    if (searchActive) base.push({ id: 'search', label: '搜索' });
    navPanel.setTabs(base);
    renderTocTab();
    renderAnnotationTabs();
  }

  async function triggerSearch(raw) {
    const q = clean(raw, 240);
    if (!q) return;
    searchQuery = q;
    searchActive = true;
    const token = ++searchToken;
    rebuildNavTabs();
    openPanel('nav', 'search');
    const stateBox = el('div', 'reader-search-results');
    stateBox.append(el('p', 'reader-empty', '正在搜索…'));
    navPanel.setContent('search', stateBox);
    await engine.runSearch(q, token, (groups, total, done) => {
      if (token !== searchToken || signal.aborted) return;
      if (!done) {
        stateBox.replaceChildren(el('p', 'reader-empty', `正在搜索…已找到 ${total} 处`));
        return;
      }
      navPanel.setBadge('search', total ? String(total) : '');
      const resBox = el('div', 'reader-search-results');
      resBox.append(el('p', 'reader-empty', total ? `共找到 ${total} 处匹配` : `没有找到「${searchQuery}」。`));
      for (const group of groups) {
        const details = document.createElement('details');
        details.open = true;
        details.append(el('summary', '', `${group.label} (${group.items.length})`));
        for (const item of group.items) {
          const itemBtn = btn(item.snippet || '（匹配位置）', 'reader-search-item');
          itemBtn.addEventListener('click', () => {
            void item.jump();
            if (panelPresentation('nav').mode !== 'docked' || !navPanel.pinned) closePanel('nav');
          });
          details.append(itemBtn);
        }
        resBox.append(details);
      }
      navPanel.setContent('search', resBox);
    });
  }

  function buildSearchToolbar() {
    const form = el('form', 'reader-search-form');
    form.setAttribute('role', 'search');
    const input = document.createElement('input');
    input.type = 'search';
    input.placeholder = kind === 'pdf' ? '搜索 PDF 全文…' : '搜索全书内容…';
    input.setAttribute('aria-label', '全文搜索输入框');
    const submit = btn('搜索', 'primary', { 'aria-label': '执行搜索' });
    submit.type = 'submit';
    form.append(input, submit);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      void triggerSearch(input.value);
    }, { signal });
    searchInput = input;
    navPanel.setToolbar(form);
  }

  let settingsRefs = {};
  function syncSettingsControls() {
    const turn = readerPageTurnMotion(
      preferences.pageAnimation,
      appearance.reducedMotion ? 'reduced' : 'standard',
    );
    root.dataset.pageAnimation = turn.mode;
    root.dataset.pageAnimationReason = turn.reason;
    if (!settingsRefs.ready) return;
    for (const [id, b] of settingsRefs.themeBtns || []) b.setAttribute('aria-pressed', String(preferences.theme === id));
    for (const [id, b] of settingsRefs.layoutBtns || []) b.setAttribute('aria-pressed', String(preferences.layout === id));
    for (const [id, b] of settingsRefs.animBtns || []) b.setAttribute('aria-pressed', String(preferences.pageAnimation === id));
    for (const [id, b] of settingsRefs.alignBtns || []) b.setAttribute('aria-pressed', String(preferences.textAlign === id));
    for (const [id, b] of settingsRefs.pdfModeBtns || []) b.setAttribute('aria-pressed', String(pdfSettings.mode === id));
    for (const [id, b] of settingsRefs.pdfFitBtns || []) {
      b.setAttribute('aria-pressed', String(pdfSettings.fit === id));
      b.disabled = id === 'page' && pdfSettings.mode === 'continuous';
    }
    if (settingsRefs.fontSelect) settingsRefs.fontSelect.value = preferences.fontFamily;
    if (settingsRefs.fontSizeOut) settingsRefs.fontSizeOut.textContent = `${preferences.fontSize} px`;
    if (settingsRefs.lineHeight) {
      settingsRefs.lineHeight.input.value = String(preferences.lineHeight);
      settingsRefs.lineHeight.out.textContent = String(preferences.lineHeight);
    }
    if (settingsRefs.paragraphSpacing) {
      settingsRefs.paragraphSpacing.input.value = String(preferences.paragraphSpacing);
      settingsRefs.paragraphSpacing.out.textContent = `${preferences.paragraphSpacing} em`;
    }
    if (settingsRefs.letterSpacing) {
      settingsRefs.letterSpacing.input.value = String(preferences.letterSpacing);
      settingsRefs.letterSpacing.out.textContent = `${preferences.letterSpacing} em`;
    }
    if (settingsRefs.margin) {
      settingsRefs.margin.input.value = String(preferences.margin);
      settingsRefs.margin.out.textContent = `${preferences.margin} px`;
    }
    if (settingsRefs.pageWidth) {
      settingsRefs.pageWidth.input.value = String(preferences.pageWidth);
      settingsRefs.pageWidth.out.textContent = `${preferences.pageWidth} px`;
    }
    if (settingsRefs.columnGap) {
      settingsRefs.columnGap.input.value = String(preferences.columnGap);
      settingsRefs.columnGap.out.textContent = `${preferences.columnGap}%`;
    }
    if (settingsRefs.animHint) {
      settingsRefs.animHint.textContent = turn.reason === 'disabled'
        ? '当前资料已选择无动画。'
        : turn.reason === 'appearance-reduced'
          ? '已开启全局减弱动效，当前自动降级为无动画。'
          : '当前生效：平滑滑动';
    }
    if (settingsRefs.scopeNode) {
      settingsRefs.scopeNode.textContent = customized ? '当前资料使用独立阅读偏好。' : '当前资料跟随全局阅读偏好。';
    }
  }

  function makeRange(label, spec, initial, format, onCommit) {
    const block = el('label', 'reader-setting-block');
    const head = el('span', 'reader-setting-head');
    const out = el('output', '', format(initial));
    head.append(document.createTextNode(label), out);
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(spec.min);
    input.max = String(spec.max);
    input.step = String(spec.step);
    input.value = String(initial);
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => { out.textContent = format(Number(input.value)); });
    input.addEventListener('change', () => onCommit(Number(input.value)));
    block.append(head, input);
    return { block, input, out };
  }

  function makeSegmented(label, items, onPick) {
    const block = el('div', 'reader-setting-block');
    block.append(el('span', 'reader-setting-head', label));
    const group = el('div', 'reader-segmented');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    const map = new Map();
    for (const [id, text] of items) {
      const b = btn(text, '', { 'aria-label': text });
      b.addEventListener('click', () => onPick(id));
      map.set(id, b);
      group.append(b);
    }
    block.append(group);
    return { block, map };
  }

  function buildSettingsPanel() {
    const animSec = makeSegmented('翻页动画', READER_PAGE_ANIMATIONS, (id) => applyPrefPatch({ pageAnimation: id }));
    const animHint = el('p', 'reader-annotation-meta', '');
    const themeBlock = el('div', 'reader-setting-block');
    themeBlock.append(el('span', 'reader-setting-head', '背景主题'));
    const themeGrid = el('div', 'reader-theme-grid');
    const themeBtns = new Map();
    for (const [id, label] of READER_THEMES) {
      const b = btn(label, '', { 'aria-label': `主题 ${label}` });
      b.addEventListener('click', () => applyPrefPatch({ theme: id }));
      themeBtns.set(id, b);
      themeGrid.append(b);
    }
    themeBlock.append(themeGrid);

    const moreGroup = el('div', 'reader-settings-group');
    const scopeNode = el('p', 'reader-annotation-meta', '');
    const followBtn = btn('跟随全局偏好', '', { 'aria-label': '跟随全局偏好' });
    followBtn.addEventListener('click', () => persistPrefs({ scope: 'resetResource', sourceId: source.id }));
    const makeGlobalBtn = btn('设为全局默认', '', { 'aria-label': '设为全局默认' });
    makeGlobalBtn.addEventListener('click', () =>
      persistPrefs({ scope: 'makeGlobal', sourceId: source.id, preferences, pdfSettings }));
    const resetBookBtn = btn('重置本书设置', '', { 'aria-label': '重置本书设置' });
    resetBookBtn.addEventListener('click', () => {
      applyPrefPatch(DEFAULT_READER_PREFERENCES);
      if (kind === 'pdf') savePdfSettings(DEFAULT_PDF_SETTINGS);
    });
    moreGroup.append(scopeNode, followBtn, makeGlobalBtn, resetBookBtn);

    if (kind === 'pdf') {
      settingsPanel.setTabs([{ id: 'page', label: '页面' }, { id: 'more', label: '更多' }]);
      const pageGroup = el('div', 'reader-settings-group');
      const modeSeg = makeSegmented('阅读模式', [['continuous', '连续滚动'], ['single', '单页']], (id) => savePdfSettings({ mode: id }));
      const fitSeg = makeSegmented('页面适配', [['width', '适宽'], ['page', '适页']], (id) => savePdfSettings({ fit: id }));
      const fitHint = el('p', 'reader-annotation-meta', '「适页」仅在单页模式下生效。');
      pageGroup.append(modeSeg.block, fitSeg.block, fitHint, animSec.block, animHint, themeBlock);
      settingsPanel.setContent('page', pageGroup);
      settingsPanel.setContent('more', moreGroup);
      settingsRefs = {
        ready: true,
        themeBtns,
        animBtns: animSec.map,
        pdfModeBtns: modeSeg.map,
        pdfFitBtns: fitSeg.map,
        animHint,
        scopeNode,
      };
    } else {
      settingsPanel.setTabs([
        { id: 'theme', label: '主题' },
        { id: 'layout', label: '布局' },
        { id: 'font', label: '字体' },
        { id: 'more', label: '更多' },
      ]);
      const themeGroup = el('div', 'reader-settings-group');
      themeGroup.append(themeBlock);

      const layoutGroup = el('div', 'reader-settings-group');
      const layoutSeg = makeSegmented('阅读布局', READER_LAYOUTS, (id) => applyPrefPatch({ layout: id }));
      const margin = makeRange('页边距（px）', READER_MARGIN, preferences.margin, (v) => `${v} px`, (v) => applyPrefPatch({ margin: v }));
      const pageWidth = makeRange('版心宽度（px）', READER_PAGE_WIDTH, preferences.pageWidth, (v) => `${v} px`, (v) => applyPrefPatch({ pageWidth: v }));
      const columnGap = makeRange('栏间距（%）', READER_COLUMN_GAP, preferences.columnGap, (v) => `${v}%`, (v) => applyPrefPatch({ columnGap: v }));
      layoutGroup.append(layoutSeg.block, animSec.block, animHint, margin.block, pageWidth.block, columnGap.block);

      const fontGroup = el('div', 'reader-settings-group');
      const fontWrap = el('label', 'reader-setting-block');
      fontWrap.append(el('span', 'reader-setting-head', '阅读字体'));
      const fontSelect = document.createElement('select');
      fontSelect.setAttribute('aria-label', '阅读字体');
      for (const f of READER_FONTS) fontSelect.add(new Option(f.label, f.id, false, f.id === preferences.fontFamily));
      fontSelect.addEventListener('change', () => applyPrefPatch({ fontFamily: fontSelect.value }));
      fontWrap.append(fontSelect);

      const sizeRow = el('div', 'reader-setting-block');
      sizeRow.append(el('span', 'reader-setting-head', '字号'));
      const stepper = el('div', 'reader-segmented');
      const dec = btn('A−', '', { 'aria-label': '缩小字号' });
      const sizeOut = el('output', '', `${preferences.fontSize} px`);
      const inc = btn('A＋', '', { 'aria-label': '增大字号' });
      dec.addEventListener('click', () => applyPrefPatch({ fontSize: preferences.fontSize - 1 }));
      inc.addEventListener('click', () => applyPrefPatch({ fontSize: preferences.fontSize + 1 }));
      stepper.append(dec, sizeOut, inc);
      sizeRow.append(stepper);

      const lineHeight = makeRange('行高', READER_LINE_HEIGHT, preferences.lineHeight, (v) => String(v), (v) => applyPrefPatch({ lineHeight: v }));
      const paragraphSpacing = makeRange('段间距（em）', READER_PARAGRAPH_SPACING, preferences.paragraphSpacing, (v) => `${v} em`, (v) => applyPrefPatch({ paragraphSpacing: v }));
      const letterSpacing = makeRange('字间距（em）', READER_LETTER_SPACING, preferences.letterSpacing, (v) => `${v} em`, (v) => applyPrefPatch({ letterSpacing: v }));
      const alignSeg = makeSegmented('对齐方式', READER_TEXT_ALIGNS, (id) => applyPrefPatch({ textAlign: id }));
      fontGroup.append(fontWrap, sizeRow, lineHeight.block, paragraphSpacing.block, letterSpacing.block, alignSeg.block);

      settingsPanel.setContent('theme', themeGroup);
      settingsPanel.setContent('layout', layoutGroup);
      settingsPanel.setContent('font', fontGroup);
      settingsPanel.setContent('more', moreGroup);
      settingsRefs = {
        ready: true,
        themeBtns,
        layoutBtns: layoutSeg.map,
        animBtns: animSec.map,
        alignBtns: alignSeg.map,
        fontSelect,
        fontSizeOut: sizeOut,
        lineHeight,
        paragraphSpacing,
        letterSpacing,
        margin,
        pageWidth,
        columnGap,
        animHint,
        scopeNode,
      };
    }
    syncSettingsControls();
  }

  // Wire topbar / bottombar / keyboard / stage auto-hide events
  exitBtn.addEventListener('click', onExit, { signal });
  navBtn.addEventListener('click', () => {
    if (navPanel.isOpen) closePanel('nav');
    else openPanel('nav', uiState.navTab || 'toc');
  }, { signal });
  settingsBtn.addEventListener('click', () => {
    if (settingsPanel.isOpen) closePanel('settings');
    else openPanel('settings', uiState.settingsTab || (kind === 'pdf' ? 'page' : 'theme'));
  }, { signal });
  searchBtn.addEventListener('click', () => {
    openPanel('nav', searchActive ? 'search' : 'toc');
    requestAnimationFrame(() => searchInput?.focus());
  }, { signal });
  bookmarkBtn.addEventListener('click', () => {
    if (bookmarkBtn.disabled) return;
    bookmarkBtn.disabled = true;
    void engine.toggleBookmark()
      .then(() => {
        bookmarkBtn.disabled = false;
        flashFeedback(bookmarkBtn, 'saved');
      })
      .catch((e) => {
        bookmarkBtn.disabled = false;
        flashFeedback(bookmarkBtn, 'error');
        showToast(e?.message || '操作书签失败', true);
      });
  }, { signal });
  scrim.addEventListener('click', () => closeAllPanels(), { signal });

  navPanel.onTabChange((tab) => saveUiState({ navTab: tab }));
  settingsPanel.onTabChange((tab) => saveUiState({ settingsTab: tab }));
  navPanel.onPinChange((pinned) => { saveUiState({ navPinned: pinned }); syncPanelLayout(); });
  settingsPanel.onPinChange((pinned) => { saveUiState({ settingsPinned: pinned }); syncPanelLayout(); });

  let zoom = 1;
  minusBtn.addEventListener('click', () => {
    zoom = Math.max(0.5, zoom - 0.25);
    void engine.refreshPdfZoom();
  }, { signal });
  plusBtn.addEventListener('click', () => {
    zoom = Math.min(3, zoom + 0.25);
    void engine.refreshPdfZoom();
  }, { signal });
  prevBtn.addEventListener('click', () => void engine.stepPage(-1), { signal });
  nextBtn.addEventListener('click', () => void engine.stepPage(1), { signal });
  prevChapterBtn.addEventListener('click', () => void engine.stepChapter(-1), { signal });
  nextChapterBtn.addEventListener('click', () => void engine.stepChapter(1), { signal });
  progressSlider.addEventListener('change', () => void engine.jumpPercent(Number(progressSlider.value)), { signal });
  tocSelect.addEventListener('change', () => {
    const idx = tocSelect.selectedIndex - 1;
    tocSelect.selectedIndex = 0;
    if (idx >= 0) void engine.jumpTocIndex(idx);
  }, { signal });

  const fullscreen = createReaderFullscreen({
    root,
    toggleButton: fullscreenBtn,
    exitButton: fullscreenExitBtn,
    signal,
    showError: (message) => showToast(message, true),
    enterImmersive: opts.enterImmersiveFullscreen,
    exitImmersive: opts.exitImmersiveFullscreen,
    onActiveChange: (active, mode) => {
      if (active && mode === 'pseudo') {
        setChromeVisible(false);
      } else if (active) {
        clearHideTimer();
      } else {
        setChromeVisible(true);
      }
      syncPanelLayout();
    },
  });

  function handleBack() {
    if (signal.aborted) return false;
    if (!noteOverlay.hidden) {
      closeNoteOverlay();
      return true;
    }
    if (!selectionMenu.hidden) {
      hideSelectionMenu();
      return true;
    }
    const active = activePanelName();
    if (active) {
      closePanel(active);
      return true;
    }
    if (fullscreen.active()) {
      void fullscreen.exit();
      return true;
    }
    onExit();
    return false;
  }

  function handleKeydown(event) {
    if (signal.aborted || event.defaultPrevented || event.isComposing) return;
    const target = event.target;
    const isInput = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
    if (event.key === 'Tab') {
      if (!noteOverlay.hidden) {
        trapFocusIn(event, noteOverlay.querySelector('.reader-note-card') || noteOverlay);
      } else {
        const active = activePanelName();
        if (active && panelPolicy(active).trapFocus) trapFocusIn(event, panels[active].element);
      }
      setChromeVisible(true);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!isInput || !noteOverlay.hidden || !selectionMenu.hidden || activePanelName() || fullscreen.active()) {
        handleBack();
      }
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      openPanel('nav', searchActive ? 'search' : 'toc');
      requestAnimationFrame(() => { searchInput?.focus(); searchInput?.select(); });
      return;
    }
    if (event.key === 'F11') {
      event.preventDefault();
      void fullscreen.toggle();
      return;
    }
    if (isInput) return;
    if (activePanelName() || !noteOverlay.hidden) return;
    if (event.key === 'ArrowLeft' || event.key === 'PageUp') void engine.stepPage(-1);
    else if (event.key === 'ArrowRight' || event.key === 'PageDown') void engine.stepPage(1);
  }

  document.addEventListener('keydown', handleKeydown, { signal });
  document.addEventListener('focusin', (event) => {
    if (signal.aborted || root.contains(event.target)) return;
    if (!noteOverlay.hidden) {
      noteOverlay.querySelector('textarea')?.focus({ preventScroll: true });
      return;
    }
    const active = activePanelName();
    if (active && panelPolicy(active).trapFocus) {
      focusPanel(panels[active]);
      return;
    }
    if (!active) stage.focus({ preventScroll: true });
  }, { signal });
  root.addEventListener('pointerdown', (event) => {
    const active = activePanelName();
    if (!active) return;
    const panel = panels[active];
    if (panel.element.contains(event.target)) return;
    if (event.target.closest?.('.reader-topbar, .reader-bottombar, .reader-fullscreen-exit')) return;
    if (panelPolicy(active).isolateBackground) closePanel(active);
  }, { capture: true, signal });
  window.addEventListener('resize', syncPanelLayout, { signal });

  // Auto-hide chrome interactions
  root.addEventListener('pointermove', (event) => {
    const topEdge = topbar.getBoundingClientRect().bottom;
    const bottomEdge = bottombar.getBoundingClientRect().top;
    if (event.clientY <= topEdge || event.clientY >= bottomEdge) {
      setChromeVisible(true);
    }
  }, { signal });
  topbar.addEventListener('pointerenter', clearHideTimer, { signal });
  bottombar.addEventListener('pointerenter', clearHideTimer, { signal });
  topbar.addEventListener('pointerleave', () => scheduleChromeHide(1500), { signal });
  bottombar.addEventListener('pointerleave', () => scheduleChromeHide(1500), { signal });
  root.addEventListener('focusin', (e) => {
    if (topbar.contains(e.target) || bottombar.contains(e.target)) setChromeVisible(true);
  }, { signal });
  root.addEventListener('focusout', () => scheduleChromeHide(1500), { signal });

  function handleStageTap(doc) {
    const sel = doc.getSelection?.();
    if (sel && !sel.isCollapsed && sel.toString().trim()) return;
    if (!selectionMenu.hidden) {
      hideSelectionMenu();
      return;
    }
    setChromeVisible(!chromeVisible);
  }

  buildSearchToolbar();
  rebuildNavTabs();
  buildSettingsPanel();
  syncPanelLayout();
  if (uiState.navPinned && panelPresentation('nav').mode === 'docked') {
    navPanel.setPinned(true);
    openPanel('nav', uiState.navTab || 'toc');
  }
  if (uiState.settingsPinned && panelPresentation('settings').mode === 'docked') {
    settingsPanel.setPinned(true);
    openPanel('settings', uiState.settingsTab || (kind === 'pdf' ? 'page' : 'theme'));
  }
  syncPanelLayout();

  function populateSelectToc(items) {
    while (tocSelect.options.length > 1) tocSelect.remove(1);
    for (const item of items) {
      tocSelect.add(new Option('　'.repeat(item.depth || 0) + item.label, String(tocSelect.options.length - 1)));
    }
  }

  function failed(error) {
    if (signal.aborted) return;
    console.error(error);
    const detail = error?.message ? `（${error.message.slice(0, 160)}）` : '';
    statusOutput.textContent = `无法阅读，请检查文件是否完整或受 DRM 保护${detail}`;
    if (onLoadError) {
      onLoadError(statusOutput.textContent);
      return;
    }
    showToast(statusOutput.textContent, true);
  }

  async function pdf() {
    const js = await import('pdfjs-dist/legacy/build/pdf.mjs');
    signal.throwIfAborted();
    const base = new URL('/pdf-assets/', location.href).href;
    const worker = base + 'legacy/build/pdf.worker.min.mjs';
    let workerURL;
    if (location.hostname === 'reader.invalid' && /Android/.test(navigator.userAgent)) {
      const response = await fetch(worker, { signal }).catch(() => { throw Error('无法请求 PDF 阅读组件'); });
      if (!response.ok) throw Error('无法加载 PDF 阅读组件');
      const script = await response.blob();
      signal.throwIfAborted();
      workerURL = URL.createObjectURL(script);
    }
    js.GlobalWorkerOptions.workerSrc = workerURL ?? worker;
    const range = new js.PDFDataRangeTransport(file.size, new Uint8Array());
    range.requestDataRange = (start, end) => {
      file.slice(start, end).arrayBuffer().then((bytes) => {
        if (!signal.aborted) range.onDataRange(start, new Uint8Array(bytes));
      }).catch(failed);
    };
    const loading = js.getDocument({
      range,
      disableStream: true,
      disableAutoFetch: true,
      rangeChunkSize: 262144,
      cMapUrl: base + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/',
      wasmUrl: base + 'wasm/',
    });
    disposeInner = () => {
      pageObserver?.disconnect();
      resizeObserver?.disconnect();
      if (workerURL) URL.revokeObjectURL(workerURL);
      return loading.destroy();
    };
    const doc = await loading.promise;
    signal.throwIfAborted();

    const numPages = doc.numPages;
    let page = clamp(Number(source.position) || 1, 1, numPages);
    const pageSizes = [null];
    for (let p = 1; p <= numPages; p++) {
      signal.throwIfAborted();
      const sheet = await doc.getPage(p);
      const vp = sheet.getViewport({ scale: 1 });
      pageSizes[p] = { width: vp.width, height: vp.height };
    }

    const rawOutline = await doc.getOutline();
    const outlineItems = [];
    async function walkOutline(nodes, depth = 0) {
      for (const item of nodes || []) {
        let destPage = null;
        try {
          const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
          const ref = dest?.[0];
          if (ref != null) {
            destPage = 1 + (typeof ref === 'number' ? ref : await doc.getPageIndex(ref));
          }
        } catch {
          destPage = null;
        }
        outlineItems.push({ label: clean(item.title || '未命名章节', 240), page: destPage, depth });
        if (item.items?.length) await walkOutline(item.items, depth + 1);
      }
    }
    await walkOutline(rawOutline, 0);
    const tocItems = outlineItems.length
      ? outlineItems
      : Array.from({ length: numPages }, (_, i) => ({ label: `第 ${i + 1} 页`, page: i + 1, depth: 0 }));
    populateSelectToc(tocItems);

    const scroll = el('div', 'reader-pdf-scroll');
    const pagesWrap = el('div', 'reader-pdf-pages');
    scroll.append(pagesWrap);
    stage.replaceChildren(scroll);

    const pageNodes = new Map();
    const renderTasks = new Map();
    const textCache = new Map();
    let pageObserver = null;
    let resizeObserver = null;
    let scrollFrame = 0;

    function chapterForPage(p) {
      let matched = '';
      for (const item of outlineItems) {
        if (item.page && item.page <= p) matched = item.label;
      }
      return matched;
    }

    function computeScale(p) {
      const sz = pageSizes[p] || pageSizes[1] || { width: 612, height: 792 };
      const availW = Math.max(160, scroll.clientWidth - 28);
      const fitWidth = availW / sz.width;
      const availH = Math.max(160, scroll.clientHeight - 144);
      const baseScale = pdfSettings.fit === 'page' && pdfSettings.mode === 'single'
        ? Math.min(fitWidth, availH / sz.height)
        : fitWidth;
      return Math.max(0.25, baseScale * zoom);
    }

    function drawPageAnnotations(p) {
      const node = pageNodes.get(p);
      if (!node) return;
      let svg = node.querySelector('svg.pdf-annotation-layer');
      if (!svg) {
        svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'pdf-annotation-layer');
        svg.setAttribute('viewBox', '0 0 1 1');
        svg.setAttribute('preserveAspectRatio', 'none');
        node.append(svg);
      }
      svg.replaceChildren();
      const pageRecords = annotations.filter((a) => a.page === p && a.rects.length > 0);
      const isDark = preferences.theme === 'dark' || (preferences.theme === 'auto' && appearance.theme === 'dark');
      for (const rec of pageRecords) {
        for (const r of rec.rects) {
          if (rec.kind === 'highlight') {
            const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
            rect.setAttribute('x', String(r.x));
            rect.setAttribute('y', String(r.y));
            rect.setAttribute('width', String(r.w));
            rect.setAttribute('height', String(r.h));
            rect.setAttribute('fill', annotationColor(rec.color, isDark) || 'rgba(250, 204, 21, 0.4)');
            svg.append(rect);
          } else if (rec.kind === 'note') {
            const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
            rect.setAttribute('x', String(r.x));
            rect.setAttribute('y', String(r.y));
            rect.setAttribute('width', String(r.w));
            rect.setAttribute('height', String(r.h));
            rect.setAttribute('fill', 'rgba(0, 95, 184, 0.14)');
            const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            line.setAttribute('x1', String(r.x));
            line.setAttribute('y1', String(r.y + r.h));
            line.setAttribute('x2', String(r.x + r.w));
            line.setAttribute('y2', String(r.y + r.h));
            line.setAttribute('stroke', '#005fb8');
            line.setAttribute('stroke-width', '0.004');
            svg.append(rect, line);
          }
        }
      }
    }

    function cancelPageRender(p) {
      const active = renderTasks.get(p);
      if (!active) return;
      renderTasks.delete(p);
      active.task?.cancel();
      active.textLayer?.cancel?.();
    }

    async function renderPage(p) {
      if (signal.aborted || renderTasks.has(p)) return;
      const node = pageNodes.get(p);
      if (!node || node.dataset.renderedScale === String(computeScale(p))) return;
      const scale = computeScale(p);
      const token = { task: null, textLayer: null };
      renderTasks.set(p, token);
      try {
        const sheet = await doc.getPage(p);
        if (signal.aborted || renderTasks.get(p) !== token) return;
        const size = sheet.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const resScale = Math.min(scale * dpr, Math.sqrt(8000000 / Math.max(1, size.width * size.height)));
        const renderVp = sheet.getViewport({ scale: resScale });
        const cssVp = sheet.getViewport({ scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(renderVp.width));
        canvas.height = Math.max(1, Math.floor(renderVp.height));
        token.task = sheet.render({ canvas, viewport: renderVp });
        await token.task.promise;
        if (signal.aborted || renderTasks.get(p) !== token) return;

        const textContent = await sheet.getTextContent();
        if (signal.aborted || renderTasks.get(p) !== token) return;
        const plain = textContent.items.map((it) => it.str || '').join(' ').replace(/\s+/g, ' ').trim();
        textCache.set(p, plain);

        const textDiv = el('div', 'textLayer');
        textDiv.style.setProperty('--total-scale-factor', String(scale));
        if (typeof js.TextLayer === 'function') {
          const textLayer = new js.TextLayer({ textContentSource: textContent, container: textDiv, viewport: cssVp });
          token.textLayer = textLayer;
          await textLayer.render();
        }
        if (signal.aborted || renderTasks.get(p) !== token) return;

        node.querySelector('canvas')?.remove();
        node.querySelector('.textLayer')?.remove();
        node.prepend(canvas);
        node.append(textDiv);
        node.dataset.renderedScale = String(scale);
        drawPageAnnotations(p);
        sheet.cleanup();
      } catch (e) {
        if (e?.name !== 'RenderingCancelledException' && !signal.aborted) console.warn('PDF 渲染失败', e);
      } finally {
        if (renderTasks.get(p) === token) renderTasks.delete(p);
      }
    }

    function updateStatus(save = true) {
      const percent = numPages ? (page / numPages) * 100 : 0;
      const chap = chapterForPage(page);
      subtitleNode.textContent = chap || `PDF · 第 ${page} 页`;
      statusOutput.textContent = `第 ${page} / ${numPages} 页`;
      percentOutput.textContent = `${Math.round(percent)}%`;
      progressSlider.value = String(Math.round(percent * 10) / 10);
      syncBookmarkButton(Boolean(findBookmark(annotations, { page })));
      if (save) onProgress(page, percent);
    }

    function buildPages({ animateTurn = false } = {}) {
      pageObserver?.disconnect();
      for (const p of [...renderTasks.keys()]) cancelPageRender(p);
      pageNodes.clear();
      pagesWrap.replaceChildren();
      pagesWrap.classList.toggle('is-single', pdfSettings.mode === 'single');

      const list = pdfSettings.mode === 'single' ? [page] : Array.from({ length: numPages }, (_, i) => i + 1);
      for (const p of list) {
        const node = el('div', 'pdf-page');
        node.dataset.page = String(p);
        const scale = computeScale(p);
        const sz = pageSizes[p] || pageSizes[1];
        node.style.width = `${Math.floor(sz.width * scale)}px`;
        node.style.height = `${Math.floor(sz.height * scale)}px`;
        if (animateTurn && pdfSettings.mode === 'single'
          && readerPageTurnMotion(
            preferences.pageAnimation,
            appearance.reducedMotion ? 'reduced' : 'standard',
          ).mode === 'slide') {
          node.classList.add('is-turning');
        }
        pagesWrap.append(node);
        pageNodes.set(p, node);
        drawPageAnnotations(p);
      }

      if (pdfSettings.mode === 'single') {
        scroll.scrollTop = 0;
        void renderPage(page);
      } else {
        if (typeof IntersectionObserver === 'function') {
          pageObserver = new IntersectionObserver((entries) => {
            for (const entry of entries) {
              const p = Number(entry.target.dataset.page);
              if (entry.isIntersecting) void renderPage(p);
            }
          }, { root: scroll, rootMargin: '120% 0px' });
          for (const node of pageNodes.values()) pageObserver.observe(node);
        }
        const targetNode = pageNodes.get(page);
        if (targetNode) targetNode.scrollIntoView({ block: 'start' });
        for (const p of [page - 1, page, page + 1]) {
          if (p >= 1 && p <= numPages) void renderPage(p);
        }
      }
    }

    async function goToPage(target, { save = true, animate = false } = {}) {
      const next = clamp(Math.round(target), 1, numPages);
      const changed = next !== page;
      page = next;
      if (pdfSettings.mode === 'single') {
        buildPages({ animateTurn: animate && changed });
      } else {
        const node = pageNodes.get(page);
        if (node) {
          node.scrollIntoView({ block: 'start' });
          void renderPage(page);
        }
      }
      updateStatus(save);
    }

    scroll.addEventListener('scroll', () => {
      if (pdfSettings.mode === 'single' || scrollFrame) return;
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = 0;
        const center = scroll.scrollTop + scroll.clientHeight / 2;
        let best = page;
        let dist = Infinity;
        for (const [p, node] of pageNodes) {
          const mid = node.offsetTop + node.offsetHeight / 2;
          const d = Math.abs(mid - center);
          if (d < dist) { dist = d; best = p; }
        }
        if (best !== page) {
          page = best;
          updateStatus(true);
        }
      });
    }, { passive: true, signal });

    // PDF text selection handling
    function checkPdfSelection() {
      if (signal.aborted) return;
      const sel = document.getSelection?.();
      if (!sel || sel.isCollapsed) return;
      const text = sel.toString().trim();
      if (!text) return;
      const range = sel.getRangeAt(0);
      const ancestor = range.commonAncestorContainer;
      const elNode = ancestor.nodeType === 1 ? ancestor : ancestor.parentElement;
      const pageNode = elNode?.closest?.('.pdf-page');
      if (!pageNode || !stage.contains(pageNode)) return;
      const p = Number(pageNode.dataset.page);
      const pageRect = pageNode.getBoundingClientRect();
      if (!pageRect.width || !pageRect.height) return;
      const rects = [];
      for (const r of range.getClientRects()) {
        if (r.width < 2 || r.height < 2) continue;
        rects.push({
          x: clamp((r.left - pageRect.left) / pageRect.width, 0, 1),
          y: clamp((r.top - pageRect.top) / pageRect.height, 0, 1),
          w: clamp(r.width / pageRect.width, 0, 1),
          h: clamp(r.height / pageRect.height, 0, 1),
        });
      }
      if (!rects.length) return;
      showSelectionToolbar({
        text,
        page: p,
        rects,
        chapter: chapterForPage(p),
        percent: numPages ? (p / numPages) * 100 : 0,
        rect: range.getBoundingClientRect(),
      });
    }

    pagesWrap.addEventListener('mouseup', () => setTimeout(checkPdfSelection, 30), { signal });
    pagesWrap.addEventListener('touchend', () => setTimeout(checkPdfSelection, 60), { signal });
    if (onAssistantExcerpt) watchSelectionChanges(document, checkPdfSelection);
    stage.addEventListener('click', (e) => {
      if (e.target.closest?.('.reader-selection-menu')) return;
      handleStageTap(document);
    }, { signal });

    engine = {
      stepPage: async (delta) => goToPage(page + delta, { animate: true }),
      stepChapter: async (delta) => {
        const pages = outlineItems.filter((i) => i.page).map((i) => i.page);
        if (!pages.length) return goToPage(page + delta, { animate: true });
        const target = delta > 0 ? pages.find((p) => p > page) : [...pages].reverse().find((p) => p < page);
        if (target) await goToPage(target, { animate: true });
      },
      jumpPercent: async (pct) => goToPage(Math.max(1, Math.round((clamp(pct, 0, 100) / 100) * numPages))),
      jumpAnnotation: async (record) => {
        const targetPage = Number(record?.page);
        if (!Number.isInteger(targetPage) || targetPage < 1 || targetPage > numPages) return false;
        await goToPage(targetPage);
        const node = pageNodes.get(targetPage);
        if (node) {
          const rect = Array.isArray(record.rects) ? record.rects[0] : null;
          if (rect) {
            const nodeTop = node.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop;
            const targetTop = nodeTop + (Number(rect.y) || 0) * node.offsetHeight - scroll.clientHeight * 0.32;
            scroll.scrollTo({
              top: Math.max(0, Math.min(targetTop, scroll.scrollHeight)),
              behavior: appearance.reducedMotion ? 'auto' : 'smooth',
            });
          }
          node.classList.add('is-search-hit');
          setTimeout(() => node.classList.remove('is-search-hit'), 1600);
        }
        return true;
      },
      refreshAnnotations: () => {
        for (const p of pageNodes.keys()) drawPageAnnotations(p);
        updateStatus(false);
      },
      removeAnnotation: () => {},
      refreshPreferences: () => {
        const effectiveTheme = preferences.theme === 'auto' ? appearance.theme : preferences.theme;
        scroll.dataset.pdfTheme = effectiveTheme;
      },
      refreshPdfZoom: async () => {
        scroll.dataset.pdfTheme = preferences.theme === 'auto' ? appearance.theme : preferences.theme;
    buildPages();
        updateStatus(false);
      },
      refreshPdfLayout: async () => {
        scroll.dataset.pdfTheme = preferences.theme === 'auto' ? appearance.theme : preferences.theme;
    buildPages();
        updateStatus(false);
      },
      runSearch: async (query, token, onUpdate) => {
        const needle = query.toLowerCase();
        const groups = [];
        let total = 0;
        for (let p = 1; p <= numPages; p++) {
          if (token !== searchToken || signal.aborted) return;
          let text = textCache.get(p);
          if (text === undefined) {
            try {
              const s = await doc.getPage(p);
              const c = await s.getTextContent();
              text = c.items.map((it) => it.str || '').join(' ').replace(/\s+/g, ' ').trim();
            } catch {
              text = '';
            }
            textCache.set(p, text);
          }
          const lower = text.toLowerCase();
          const items = [];
          let idx = lower.indexOf(needle);
          while (idx >= 0 && items.length < 40) {
            const snippet = clean(text.slice(Math.max(0, idx - 28), idx + query.length + 60), 260);
            items.push({ snippet, jump: () => goToPage(p) });
            idx = lower.indexOf(needle, idx + needle.length);
          }
          if (items.length) {
            total += items.length;
            groups.push({ label: `第 ${p} 页`, items });
            onUpdate(groups, total, false);
            if (total >= 300) break;
          }
        }
        onUpdate(groups, total, true);
      },
      clearSearch: () => {},
      toggleBookmark: async () => {
        const existing = findBookmark(annotations, { page });
        if (existing) {
          await deleteAnnotationRecord(existing.id);
          showToast('已移除书签');
          return;
        }
        await saveAnnotationRecord({
          kind: 'bookmark',
          page,
          chapter: chapterForPage(page),
          quote: `第 ${page} 页`,
          percent: numPages ? (page / numPages) * 100 : 0,
        });
        showToast('已添加书签');
      },
      getTocItems: () => tocItems.map((it) => ({ ...it, current: it.page === page })),
      jumpTocIndex: async (index) => {
        const item = tocItems[index];
        if (item?.page) await goToPage(item.page);
      },
      getCurrentChapter: () => chapterForPage(page),
      readExcerpt: async () => {
        const currentPage = page;
        const content = await (await doc.getPage(currentPage)).getTextContent();
        return { text: textFromPdfItems(content.items), locator: `第 ${currentPage} 页` };
      },
    };

    scroll.dataset.pdfTheme = preferences.theme === 'auto' ? appearance.theme : preferences.theme;
    buildPages();
    if (typeof ResizeObserver === 'function') {
      let lastWidth = scroll.clientWidth;
      resizeObserver = new ResizeObserver(() => {
        if (signal.aborted || !scroll.isConnected) return;
        if (Math.abs(scroll.clientWidth - lastWidth) < 2) return;
        lastWidth = scroll.clientWidth;
        scroll.dataset.pdfTheme = preferences.theme === 'auto' ? appearance.theme : preferences.theme;
    buildPages();
        updateStatus(false);
      });
      resizeObserver.observe(scroll);
    }
    renderTocTab();
    renderAnnotationTabs();
    updateStatus(true);
    learnBtn.disabled = false;
    scheduleChromeHide(2500);
    engineReady = true;
    void tryJumpInitialTarget();
  }

  async function book() {
    const [, overlayerMod] = await Promise.all([
      import('../vendor/foliate/view.js'),
      import('../vendor/foliate/overlayer.js'),
    ]);
    signal.throwIfAborted();
    const Overlayer = overlayerMod?.Overlayer;

    const view = document.createElement('foliate-view');
    view.addEventListener('external-link', (e) => e.preventDefault());
    stage.replaceChildren(view);
    await view.open(file);
    disposeInner = () => { view.close(); view.book?.destroy?.(); };
    if (signal.aborted) return disposeInner();

    const fixedLayout = Boolean(view.isFixedLayout);
    const fractions = view.getSectionFractions().map((x) => Math.round(x * 1e8) / 1e6);
    const tocList = [];
    function walkToc(rows, depth = 0) {
      for (const item of rows || []) {
        tocList.push({ label: clean(item.label || '未命名章节', 240), href: item.href || '', depth });
        if (item.subitems?.length) walkToc(item.subitems, depth + 1);
      }
    }
    walkToc(view.book.toc, 0);

    const indices = [];
    const anchors = [];
    for (const target of tocList) {
      signal.throwIfAborted();
      const resolved = await view.resolveNavigation(target.href);
      const index = resolved?.index ?? resolved;
      indices.push(Number.isInteger(index) && index >= 0 ? index : (indices.at(-1) ?? 0));
      anchors.push(resolved?.anchor);
    }
    const starts = tocList.length ? indices.map((i) => fractions[i]) : fractions.slice(0, -1);
    const titles = tocList.map((item) => item.label);
    const finalToc = tocList.length
      ? tocList
      : starts.map((_, i) => ({ label: `第 ${i + 1} 章`, href: '', index: i, depth: 0 }));
    populateSelectToc(finalToc);

    let lastChapter = '';
    let lastPercent = 0;
    let lastCfi = '';
    let lastRange = null;
    let lastSection = -1;
    let lastTocIndex = -1;
    let previousKey = '';
    let bySection = new Map();

    function currentPalette() {
      const explicit = readerThemePalette(preferences.theme);
      if (explicit) return explicit;
      return appearance.theme === 'dark'
        ? readerThemePalette('dark')
        : readerThemePalette('light');
    }

    function applyBookPreferences() {
      const palette = currentPalette();
      if (palette?.paper) stage.style.setProperty('--reader-paper', palette.paper);
      if (!view.renderer) return;
      if (fixedLayout) {
        view.renderer.setAttribute('zoom', String(zoom));
        return;
      }
      if (typeof view.renderer.setStyles === 'function') {
        const scaled = { ...preferences, fontSize: Math.round(clamp(preferences.fontSize * zoom, 12, 42)) };
        view.renderer.setStyles(readerStyleText(scaled, palette));
      }
      if (typeof view.renderer.setAttribute === 'function') {
        view.renderer.setAttribute('flow', preferences.layout === 'scroll' ? 'scrolled' : 'paginated');
        view.renderer.setAttribute('max-column-count', preferences.layout === 'double' ? '2' : '1');
        view.renderer.setAttribute('margin', `${preferences.margin}px`);
        view.renderer.setAttribute('max-inline-size', `${preferences.pageWidth}px`);
        view.renderer.setAttribute('gap', `${preferences.columnGap}%`);
      }
      if (typeof view.renderer.toggleAttribute === 'function') {
        const anim = readerPageTurnMotion(
          preferences.pageAnimation,
          appearance.reducedMotion ? 'reduced' : 'standard',
        );
        view.renderer.toggleAttribute('animated', anim.mode === 'slide');
      }
    }

    function rebuildSectionMap() {
      bySection = new Map();
      for (const rec of annotations) {
        if (!rec.cfi || rec.kind === 'bookmark') continue;
        try {
          const resolved = view.resolveNavigation(rec.cfi);
          if (!Number.isFinite(resolved?.index)) continue;
          const list = bySection.get(resolved.index) || [];
          list.push(rec);
          bySection.set(resolved.index, list);
        } catch {
          // ignore invalid CFI
        }
      }
    }

    function seedSection(index) {
      const list = bySection.get(index) || [];
      const seen = new Set();
      for (const rec of list) {
        if (seen.has(rec.cfi)) continue;
        seen.add(rec.cfi);
        try {
          view.addAnnotation({ value: rec.cfi, annotation: rec });
        } catch {
          // ignore
        }
      }
    }

    view.addEventListener('create-overlay', ({ detail }) => {
      if (!signal.aborted && detail?.index !== undefined) seedSection(detail.index);
    }, { signal });

    view.addEventListener('draw-annotation', ({ detail }) => {
      if (!detail || typeof detail.draw !== 'function' || !Overlayer) return;
      const rec = detail.annotation?.annotation ?? detail.annotation;
      const cfi = rec?.cfi;
      if (!cfi) return;
      const siblings = annotations.filter((a) => a.cfi === cfi && a.kind !== 'bookmark');
      const hl = siblings.find((a) => a.kind === 'highlight');
      const note = siblings.find((a) => a.kind === 'note');
      const isDark = currentPalette()?.colorScheme === 'dark';
      const hlColor = hl ? annotationColor(hl.color, isDark) : '';
      try {
        if (hl && note) {
          detail.draw((rects, o) => {
            const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            g.append(Overlayer.highlight(rects, { ...o, color: hlColor }));
            g.append(Overlayer.underline(rects, { ...o, color: currentPalette()?.link || '#005fb8', width: 2 }));
            return g;
          }, {});
        } else if (hl) {
          detail.draw(Overlayer.highlight, { color: hlColor });
        } else if (note) {
          detail.draw(Overlayer.underline, { color: currentPalette()?.link || '#005fb8', width: 2 });
        }
      } catch {
        // ignore draw failures
      }
    }, { signal });

    view.addEventListener('load', ({ detail }) => {
      const doc = detail?.doc;
      if (!doc || signal.aborted) return;
      doc.addEventListener('keydown', handleKeydown, { signal });
      doc.addEventListener('click', () => handleStageTap(doc), { signal });
      const onSel = () => {
        if (signal.aborted) return;
        const sel = doc.getSelection?.();
        if (!sel || sel.isCollapsed) return;
        const text = sel.toString().trim();
        if (!text) return;
        const range = sel.getRangeAt(0);
        const content = view.renderer.getContents().find((item) => item.doc === doc);
        if (!content) return;
        let cfi = '';
        try { cfi = view.getCFI(content.index, range); } catch { cfi = ''; }
        if (!cfi) return;
        const r = range.getBoundingClientRect();
        const frame = doc.defaultView?.frameElement?.getBoundingClientRect();
        showSelectionToolbar({
          text,
          cfi,
          chapter: view.getProgressOf(content.index, range).tocItem?.label || lastChapter,
          percent: lastPercent,
          rect: {
            left: r.left + (frame?.left || 0),
            top: r.top + (frame?.top || 0),
            right: r.right + (frame?.left || 0),
            bottom: r.bottom + (frame?.top || 0),
          },
        });
      };
      doc.addEventListener('mouseup', () => setTimeout(onSel, 30), { signal });
      doc.addEventListener('touchend', () => setTimeout(onSel, 60), { signal });
      if (onAssistantExcerpt) watchSelectionChanges(doc, onSel);
    }, { signal });

    view.addEventListener('relocate', ({ detail: { section, fraction, cfi, tocItem, range } }) => {
      if (!Number.isFinite(fraction) || !section || !cfi) return;
      const percent = Math.min(fractions[section.current + 1], Math.round(fraction * 1e8) / 1e6);
      let chapter = section.current + 1;
      if (tocList.length) {
        const end = range?.cloneRange();
        end?.collapse(false);
        const visible = end && view.getProgressOf(section.current, end).tocItem;
        chapter = (visible?.id ?? tocItem?.id ?? indices.findLastIndex((i) => i <= section.current)) + 1;
      }
      lastPercent = Number.isFinite(percent) ? percent : 0;
      lastCfi = cfi;
      lastRange = range || null;
      lastSection = section.current;
      lastTocIndex = tocList.length ? chapter - 1 : -1;
      lastChapter = titles[chapter - 1] || tocItem?.label || (chapter ? `第 ${chapter} 章` : '前言');
      if (!excerptLoading) learnBtn.disabled = false;
      const key = [chapter, percent, cfi].join('|');
      if (key === previousKey || !Number.isFinite(percent)) return;
      previousKey = key;

      subtitleNode.textContent = lastChapter;
      statusOutput.textContent = chapter ? `第 ${chapter} / ${starts.length} 章 · ${Math.round(percent)}%` : '前言';
      percentOutput.textContent = `${Math.round(percent)}%`;
      progressSlider.value = String(Math.round(percent * 10) / 10);
      const bookmarked = Boolean(findBookmark(annotations, { cfi: lastCfi }));
      syncBookmarkButton(bookmarked);
      hideSelectionMenu();
      onProgress(chapter, percent, { cfi, starts, titles });
    }, { signal });

    engine = {
      stepPage: async (delta) => (delta > 0 ? view.next() : view.prev()),
      stepChapter: async (delta) => {
        const fn = delta > 0 ? view.renderer?.nextSection : view.renderer?.prevSection;
        if (typeof fn === 'function') await fn.call(view.renderer);
      },
      jumpPercent: async (pct) => view.goToFraction(clamp(pct / 100, 0, 1)),
      jumpAnnotation: async (record) => {
        const cfi = typeof record?.cfi === 'string' ? record.cfi.trim() : '';
        if (!cfi) return false;
        try {
          // Foliate 的 view.goTo 会吞掉解析/渲染异常并返回 undefined；仅当它
          // 真正解析出所在 section 才视为已定位，不能对坏 CFI 虚报成功。
          const resolved = await view.goTo(cfi);
          return Boolean(
            resolved &&
            typeof resolved === 'object' &&
            Number.isInteger(resolved.index) &&
            resolved.index >= 0,
          );
        } catch {
          return false;
        }
      },
      refreshAnnotations: () => {
        rebuildSectionMap();
        const contents = view.renderer?.getContents?.() || [];
        for (const item of contents) {
          if (item?.index !== undefined) seedSection(item.index);
        }
        const bookmarked = Boolean(findBookmark(annotations, { cfi: lastCfi }));
        syncBookmarkButton(bookmarked);
      },
      removeAnnotation: (record) => {
        if (!record?.cfi || record.kind === 'bookmark') return;
        try {
          view.deleteAnnotation({ value: record.cfi });
        } catch {
          // ignore
        }
      },
      refreshPreferences: applyBookPreferences,
      refreshPdfZoom: async () => applyBookPreferences(),
      refreshPdfLayout: async () => {},
      runSearch: async (query, token, onUpdate) => {
        const groups = [];
        let total = 0;
        try { view.clearSearch?.(); } catch { /* ignore */ }
        for await (const group of view.search({ query })) {
          if (token !== searchToken || signal.aborted) break;
          const items = (group?.subitems || []).slice(0, 300 - total).map((it) => ({
            snippet: clean(it.excerpt, 260),
            jump: () => view.goTo(it.cfi),
          }));
          if (items.length) {
            total += items.length;
            groups.push({ label: clean(group.label, 200) || '匹配位置', items });
            onUpdate(groups, total, false);
          }
          if (total >= 300) break;
        }
        onUpdate(groups, total, true);
      },
      clearSearch: () => {
        try { view.clearSearch?.(); } catch { /* ignore */ }
      },
      toggleBookmark: async () => {
        if (!lastCfi) return;
        const existing = findBookmark(annotations, { cfi: lastCfi });
        if (existing) {
          await deleteAnnotationRecord(existing.id);
          showToast('已移除书签');
          return;
        }
        const excerpt = clean(lastRange?.toString?.() || '', 200) || lastChapter || '当前位置';
        await saveAnnotationRecord({
          kind: 'bookmark',
          cfi: lastCfi,
          chapter: lastChapter,
          quote: excerpt,
          percent: lastPercent,
        });
        showToast('已添加书签');
      },
      getTocItems: () => finalToc,
      jumpTocIndex: async (index) => {
        const item = finalToc[index];
        if (item) await view.goTo(item.href || item.index || index);
      },
      getCurrentChapter: () => lastChapter,
      readExcerpt: async () => {
        const locator = lastChapter || '当前章节';
        const start = lastTocIndex >= 0 ? indices[lastTocIndex] : lastSection;
        const startAnchor = anchors[lastTocIndex];
        const next = tocList.findIndex((item, i) => i > lastTocIndex && indices[i] >= start
          && (lastTocIndex < 0 || item.depth <= tocList[lastTocIndex].depth));
        const stop = next >= 0 ? indices[next] : lastTocIndex < 0 ? start + 1 : view.book.sections.length;
        const text = await chapterExcerpt(view.book.sections, { start, startAnchor, stop, stopAnchor: anchors[next], limit: EXCERPT_LIMIT, signal });
        return { text, locator };
      },
    };

    rebuildSectionMap();
    renderTocTab();
    renderAnnotationTabs();
    applyBookPreferences();
    let resumeCfi;
    try {
      const parsed = JSON.parse(source.position || '{}');
      if (typeof parsed?.cfi === 'string') resumeCfi = parsed.cfi;
    } catch {
      resumeCfi = undefined;
    }
    await view.init({ lastLocation: resumeCfi, showTextStart: true });
    scheduleChromeHide(2500);
    engineReady = true;
    void tryJumpInitialTarget();
  }

  (kind === 'pdf' ? pdf() : book()).catch(failed);

  let cleaned = false;
  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    fullscreen.dispose();
    abort.abort();
    clearHideTimer();
    clearTimeout(toastTimer);
    selectionMenu.hidden = true;
    selectionMenu.replaceChildren();
    selectionSnapshot = null;
    noteOverlay.hidden = true;
    noteOverlay.replaceChildren();
    navPanel.dispose();
    settingsPanel.dispose();
    restoreBackground();
    disposeInner?.();
    root.replaceChildren();
  }

  cleanup.setAnnotations = (list) => {
    if (signal.aborted) return;
    annotations = sortAnnotations((Array.isArray(list) ? list : []).map((it) => normalizeAnnotation(it)).filter(Boolean));
    annotationsReady = true;
    renderAnnotationTabs();
    engine.refreshAnnotations();
    void tryJumpInitialTarget();
  };
  cleanup.setAppearance = (next) => {
    if (signal.aborted || !next) return;
    appearance = {
      style: next.style === 'md3' ? 'md3' : 'winui',
      theme: next.theme === 'dark' ? 'dark' : 'light',
      reducedMotion: Boolean(next.reducedMotion),
    };
    applyRootAppearance();
  };
  cleanup.setPreferences = (next) => {
    if (signal.aborted || !next) return;
    if (next.preferences) preferences = normalizeReaderPreferences(next.preferences);
    if (typeof next.customized === 'boolean') customized = next.customized;
    if (next.pdfSettings) pdfSettings = { ...pdfSettings, ...next.pdfSettings };
    applyRootAppearance();
  };
  cleanup.handleBack = handleBack;
  return cleanup;
}
