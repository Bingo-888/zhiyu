/**
 * 知屿 0.3.0 — 阅读器外壳（电子书 / PDF 共用）
 *
 * createReaderShell(container, { resource, kind, signal, onExit, initialUi, onUiChange })
 *
 * 返回：
 * {
 *   element, stage, topbar, bottombar,
 *   navPanel, settingsPanel,                 // 见下方「面板 API」
 *   setMeta({ title, subtitle }),
 *   setProgress({ percent, chapter, page, total }),
 *   setBookmarked(bookmarked),
 *   setStatus(text, { error = false, busy = false } = {}),
 *   setActionHandler(fn),                    // fn(action, event)；action: back|nav|bookmark|fullscreen|settings
 *   setShortcutHandler(fn),                  // fn(action, event)；action: next|prev|next-chapter|prev-chapter|search|toc|bookmark|fullscreen|escape|tab
 *   setTurnHandler(fn),                      // fn(-1 | 1)
 *   openPanel(name, tab), closePanels(), toggleChrome(),
 *   showSelectionMenu({ rect, actions }), hideSelectionMenu(),
 *   bindDocument(doc),                       // 电子书 iframe：绑定 keydown / pointermove / click（不绑 selectionchange）
 *   fullscreen,                              // { toggle(), exit(), active() }（reader-fullscreen.js 控制器）
 *
 *   // 扩展（便于具体 reader 接入，不属于最小契约）：
 *   progress,                                // <input type="range">；需要拖动时实时跳转可直接监听
 *   onProgressChange(fn),                    // fn(percent 0–100)，滑块 change（松手/键盘提交）时触发
 *   onPanelChange(fn),                       // fn(name | null)，面板打开/关闭时触发
 * }
 *
 * 面板 API（navPanel / settingsPanel 同形，见 src/reader/panel.js）：
 * {
 *   element, setTabs([{ id, label }]), setContent(tabId, node), setActiveTab(tabId),
 *   open(tabId?), close(), setPinned(bool), onTabChange(fn), onPinChange(fn), setBadge(tabId, text),
 *   setContext(text), activeTab, pinned, isOpen,
 * }
 *
 * 行为约定：
 * - 顶栏 / 底栏 / 面板全部绝对定位覆盖舞台，不改变舞台尺寸，避免 Foliate 重新分页。
 * - 进度交互：shell 只更新数字与滑块宽度；拖动滑块在 change 时回调 onProgressChange(percent)，
 *   由 reader 决定 goToFraction / 滚动到对应位置。键盘方向键不会在 input/textarea/select 内拦截。
 * - 快捷键：父文档与 bindDocument 的每个 iframe 都生效；Ctrl/Cmd+F 只回调 'search'，
 *   聚焦搜索框由 reader 完成。Escape 会先回调 'escape'，若 handler 未 preventDefault，
 *   再按「选区菜单 → 非固定面板 → 全屏 → 退出阅读」顺序处理。
 * - bindDocument 需要每个 iframe doc 调一次（WeakSet 去重）；重复调用安全。
 * - showSelectionMenu 的 rect 使用父文档视口坐标（DOMRect / {left,top,right,bottom}）；
 *   actions 为 [{ id, label, icon?, color?, onSelect, keepOpen? }]，onSelect 返回 Promise 时会被兜底捕获。
 * - 面板固定在 docked 布局下生效；modal/sheet 中忽略固定态，Esc/遮罩/点击外部可关闭。
 * - 顶栏 action 的默认行为由 shell 执行（nav/settings/fullscreen），back 会先回调 handler 再 onExit；
 *   bookmark 完全交给 handler（随后用 setBookmarked 更新图标）。
 * - 生命周期：signal abort 时关闭面板/选区、退出全屏、解绑 iframe、清理定时器并还原焦点；
 *   body.reader-active 由外层路由负责，shell 不修改。
 * - 所有动态文本都经过 html()/textContent，不拼接未转义字符串。
 */

import { icon } from '../ui.js';
import { android } from '../platform.js';
import { createExitController, createMotionScope } from '../motion.js';
import { readerDrawerEdge } from '../motion-state.js';
import { createReaderFullscreen } from '../reader-fullscreen.js';
import { createReaderPanel } from './panel.js';

const EDGE_ZONE = 48;
const HIDE_DELAY = 600;
const INITIAL_HIDE_DELAY = 1500;
const PANEL_CLOSE_DELAY = 500;
const EDGE_OPEN_DELAY = 600;

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function finiteOrNull(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function readInitialUi(value) {
  const raw = isRecord(value) ? (isRecord(value.ui) ? value.ui : value) : {};
  return {
    navPinned: Boolean(raw.navPinned),
    settingsPinned: Boolean(raw.settingsPinned),
    navTab: typeof raw.navTab === 'string' ? raw.navTab : '',
    settingsTab: typeof raw.settingsTab === 'string' ? raw.settingsTab : '',
  };
}

const DEFAULT_TABS = {
  book: {
    nav: [
      { id: 'toc', label: '目录' },
      { id: 'bookmarks', label: '书签' },
      { id: 'highlights', label: '高亮' },
      { id: 'notes', label: '笔记' },
    ],
    settings: [
      { id: 'theme', label: '主题' },
      { id: 'layout', label: '布局' },
      { id: 'font', label: '字体' },
      { id: 'more', label: '更多' },
    ],
  },
  pdf: {
    nav: [
      { id: 'toc', label: '目录' },
      { id: 'bookmarks', label: '书签' },
    ],
    settings: [
      { id: 'page', label: '页面' },
      { id: 'more', label: '更多' },
    ],
  },
};

function layoutModeFor(width) {
  const platform = document.documentElement.dataset.ui === 'winui' ? 'winui' : 'md3';
  if (platform === 'winui') return width >= 900 ? 'docked' : 'modal';
  if (width >= 900) return 'docked';
  if (width >= 700) return 'modal';
  return 'sheet';
}

function isCoarsePointer() {
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

function isEditableTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest?.('[contenteditable="true"]'));
}

export function createReaderShell(container, options = {}) {
  if (!container || typeof container.append !== 'function') {
    throw new TypeError('createReaderShell 需要一个容器元素');
  }

  const resource = isRecord(options.resource) ? options.resource : {};
  const kind = (options.kind || resource.kind) === 'pdf' ? 'pdf' : 'book';
  const ownController = options.signal ? null : new AbortController();
  const signal = options.signal || ownController.signal;
  const onExit = typeof options.onExit === 'function' ? options.onExit : () => {};
  const uiChange = typeof options.onUiChange === 'function' ? options.onUiChange : null;
  const initialUi = readInitialUi(options.initialUi);
  const previousFocus = document.activeElement;

  const element = document.createElement('section');
  element.className = 'reader-screen';
  element.dataset.kind = kind;
  element.dataset.chrome = 'visible';
  element.setAttribute('aria-label', '阅读器');
  element.innerHTML = '<div class="reader-stage" tabindex="0" aria-label="阅读区域"></div>'
    + '<header class="reader-topbar reader-chrome" data-reader-chrome>'
    + '<button type="button" class="reader-icon-button reader-exit" data-reader-action="back"'
    + ' aria-label="退出阅读（返回）" title="退出阅读">' + icon('chevronLeft') + '</button>'
    + '<div class="reader-heading">'
    + '<button type="button" class="reader-heading-open" data-reader-action="nav"'
    + ' aria-controls="reader-nav-panel" aria-expanded="false" aria-label="打开目录" title="打开目录">'
    + '<span class="reader-title"></span>'
    + '<span class="reader-meta"><span class="reader-subtitle"></span>'
    + '<span class="reader-top-percent" aria-hidden="true">0%</span></span>'
    + '</button></div>'
    + '<div class="reader-actions">'
    + '<button type="button" class="reader-icon-button" data-reader-action="nav"'
    + ' aria-controls="reader-nav-panel" aria-expanded="false" aria-label="目录" title="目录">' + icon('toc') + '</button>'
    + '<button type="button" class="reader-icon-button reader-bookmark" data-reader-action="bookmark"'
    + ' aria-pressed="false" aria-label="添加书签" title="添加书签">' + icon('bookmark') + '</button>'
    + '<button type="button" class="reader-icon-button reader-fullscreen" data-reader-action="fullscreen"'
    + ' aria-pressed="false" aria-label="全屏" title="全屏">' + icon('fullscreen') + '</button>'
    + '<button type="button" class="reader-icon-button" data-reader-action="settings"'
    + ' aria-controls="reader-settings-panel" aria-expanded="false" aria-label="阅读设置" title="阅读设置">'
    + icon('sliders') + '</button>'
    + '</div></header>'
    + '<footer class="reader-bottombar reader-chrome" data-reader-chrome>'
    + '<div class="reader-turn reader-turn-prev">'
    + '<button type="button" class="button ghost small reader-chapter-step" data-chapter-step="-1"'
    + ' aria-label="上一章" title="上一章">上一章</button>'
    + '<button type="button" class="reader-icon-button reader-turn-page" data-turn="-1"'
    + ' aria-label="上一页" title="上一页">' + icon('chevronLeft') + '</button>'
    + '</div>'
    + '<div class="reader-progress-area">'
    + '<input class="reader-progress" data-reader-progress type="range" min="0" max="100" step="0.1"'
    + ' value="0" aria-label="阅读进度" aria-valuetext="阅读进度 0%">'
    + '<div class="reader-progress-meta">'
    + '<span class="reader-percent" data-reader-percent>0%</span>'
    + '<span class="reader-chapter" data-reader-chapter></span>'
    + '<span class="reader-page" data-reader-page></span>'
    + '</div></div>'
    + '<div class="reader-turn reader-turn-next">'
    + '<button type="button" class="reader-icon-button reader-turn-page" data-turn="1"'
    + ' aria-label="下一页" title="下一页">' + icon('chevronRight') + '</button>'
    + '<button type="button" class="button ghost small reader-chapter-step" data-chapter-step="1"'
    + ' aria-label="下一章" title="下一章">下一章</button>'
    + '</div></footer>'
    + '<span class="sr-only" role="status" aria-live="polite" data-reader-announce></span>'
    + '<button type="button" class="reader-edge reader-edge-left" aria-label="打开目录" title="打开目录">'
    + '<span class="reader-edge-grip" aria-hidden="true"></span></button>'
    + '<button type="button" class="reader-edge reader-edge-right" aria-label="打开阅读设置" title="打开阅读设置">'
    + '<span class="reader-edge-grip" aria-hidden="true"></span></button>'
    + '<div class="reader-scrim" hidden aria-hidden="true"></div>'
    + '<div class="reader-selection-menu" role="toolbar" aria-label="选中文字操作" hidden></div>'
    + '<p class="reader-status" role="status" aria-live="polite">正在打开…</p>'
    + '<button type="button" class="reader-fullscreen-exit" hidden>' + icon('fullscreenExit')
    + '<span>退出全屏</span></button>';
  container.append(element);

  const stage = element.querySelector('.reader-stage');
  const topbar = element.querySelector('.reader-topbar');
  const bottombar = element.querySelector('.reader-bottombar');
  const titleNode = element.querySelector('.reader-title');
  const headingButton = element.querySelector('.reader-heading-open');
  const subtitleNode = element.querySelector('.reader-subtitle');
  const topPercentNode = element.querySelector('.reader-top-percent');
  const bookmarkButton = element.querySelector('.reader-bookmark');
  const fullscreenButton = element.querySelector('.reader-fullscreen');
  const fullscreenExitButton = element.querySelector('.reader-fullscreen-exit');
  const navTriggers = [...element.querySelectorAll('[data-reader-action="nav"]')];
  const settingsTriggers = [...element.querySelectorAll('[data-reader-action="settings"]')];
  const edgeLeft = element.querySelector('.reader-edge-left');
  const edgeRight = element.querySelector('.reader-edge-right');
  const scrim = element.querySelector('.reader-scrim');
  const selectionMenu = element.querySelector('.reader-selection-menu');
  const status = element.querySelector('.reader-status');
  const progressInput = element.querySelector('[data-reader-progress]');
  const percentNode = element.querySelector('[data-reader-percent]');
  const chapterNode = element.querySelector('[data-reader-chapter]');
  const pageNode = element.querySelector('[data-reader-page]');
  const announceNode = element.querySelector('[data-reader-announce]');
  const kindLabel = kind === 'pdf' ? 'PDF' : '电子书';
  let contextTitle = String(resource.title || '');
  let subtitleFallback = kind === 'pdf' ? 'PDF 文档' : '电子书';

  const panels = {
    nav: createReaderPanel({
      name: 'nav',
      label: '阅读导航',
      side: 'left',
      signal,
      onRequestClose: () => closePanel('nav'),
    }),
    settings: createReaderPanel({
      name: 'settings',
      label: '阅读设置',
      side: 'right',
      signal,
      onRequestClose: () => closePanel('settings'),
    }),
  };
  element.insertBefore(panels.nav.element, scrim);
  element.insertBefore(panels.settings.element, scrim);

  const scope = createMotionScope(signal);
  const panelControllers = {
    nav: createExitController(panels.nav.element, {
      attr: 'data-panel-state',
      openValue: 'open',
      closingValue: 'closing',
      fallbackMs: 260,
    }),
    settings: createExitController(panels.settings.element, {
      attr: 'data-panel-state',
      openValue: 'open',
      closingValue: 'closing',
      fallbackMs: 260,
    }),
  };
  const scrimController = createExitController(scrim, {
    attr: 'data-scrim-state',
    openValue: 'open',
    closingValue: 'closing',
    fallbackMs: 220,
  });

  /** @type {'nav'|'settings'|null} */
  let openName = null;
  let panelReturnFocus = null;
  let chromeVisible = true;
  let chromeHover = false;
  let chromeFocus = false;
  let edgeActive = false;
  let hideTimer = 0;
  let panelCloseTimer = 0;
  let resizeFrame = 0;
  let destroyed = false;
  let bookmarkAnimation = null;
  let actionHandler = null;
  let shortcutHandler = null;
  let turnHandler = null;
  let progressHandler = null;
  let panelChangeHandler = null;
  let lastProgress = { percent: 0, chapter: '', page: null, total: null };
  let progressDragging = false;
  const edgeClearers = new Map();
  const boundDocs = new WeakSet();
  const docBindings = [];

  const fullscreen = createReaderFullscreen({
    screen: element,
    button: fullscreenButton,
    exitButton: fullscreenExitButton,
    signal,
    onChange(active) {
      fullscreenButton.innerHTML = icon(active ? 'fullscreenExit' : 'fullscreen');
      fullscreenButton.classList.toggle('is-active', active);
    },
  });

  titleNode.textContent = String(resource.title || '');
  subtitleNode.textContent = subtitleFallback;
  headingButton.setAttribute('aria-label', resource.title ? '打开目录：' + String(resource.title) : '打开目录');
  if (resource.title) element.setAttribute('aria-label', '阅读器 · ' + String(resource.title));

  function layoutMode() {
    return layoutModeFor(window.innerWidth);
  }

  function refreshSubtitle() {
    subtitleNode.textContent = lastProgress.chapter || subtitleFallback;
  }

  function updateContext() {
    const parts = [contextTitle, kindLabel];
    const percent = Math.round(lastProgress.percent);
    if (percent > 0) parts.push(percent + '%');
    const context = parts.filter(Boolean).join(' · ');
    panels.nav.setContext(context);
    panels.settings.setContext(context);
  }

  function emitUiChange() {
    if (!uiChange || signal.aborted) return;
    try {
      uiChange({
        navPinned: panels.nav.pinned,
        settingsPinned: panels.settings.pinned,
        navTab: panels.nav.activeTab || '',
        settingsTab: panels.settings.activeTab || '',
      });
    } catch (error) {
      console.error('保存阅读器界面状态失败', error);
    }
  }
  function panelByName(name) {
    return name === 'nav' || name === 'settings' ? panels[name] : null;
  }

  function panelLocked(name) {
    return Boolean(panels[name]?.pinned) && layoutMode() === 'docked';
  }

  function triggerFor(name) {
    return name === 'nav'
      ? element.querySelector('.reader-actions [data-reader-action="nav"]')
      : element.querySelector('[data-reader-action="settings"]');
  }

  function updateTriggers() {
    const navOpen = openName === 'nav';
    const settingsOpen = openName === 'settings';
    for (const trigger of navTriggers) trigger.setAttribute('aria-expanded', String(navOpen));
    for (const trigger of settingsTriggers) trigger.setAttribute('aria-expanded', String(settingsOpen));
    edgeLeft.hidden = panels.nav.pinned || navOpen;
    edgeRight.hidden = panels.settings.pinned || settingsOpen;
  }

  function applyPanelMode() {
    const mode = layoutMode();
    const ui = document.documentElement.dataset.ui === 'winui' ? 'winui' : 'md3';
    element.dataset.panelLayout = mode;
    for (const panel of Object.values(panels)) {
      panel.element.dataset.drawerEdge = readerDrawerEdge({
        side: panel.element.dataset.side,
        layout: mode,
        ui,
      });
      if (mode === 'docked') {
        panel.element.removeAttribute('role');
        panel.element.removeAttribute('aria-modal');
      } else {
        panel.element.setAttribute('role', 'dialog');
        panel.element.setAttribute('aria-modal', 'true');
      }
    }
    updateTriggers();
  }

  function updateScrim() {
    const modal = Boolean(openName) && layoutMode() !== 'docked';
    if (modal) {
      scrim.hidden = false;
      scrimController.enter();
    } else if (scrimController.state() !== 'exiting') {
      scrimController.cancel();
      scrim.hidden = true;
    }
  }

  function hideScrim({ immediate = false } = {}) {
    if (scrim.hidden) {
      scrimController.cancel();
      return;
    }
    if (scrimController.state() === 'idle') scrimController.enter();
    scrimController.exit({
      immediate,
      onComplete: () => {
        if (destroyed || signal.aborted) return;
        if (openName && layoutMode() !== 'docked') return;
        scrim.hidden = true;
      },
    });
  }

  function focusableIn(node) {
    const selector = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]),'
      + ' select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return [...node.querySelectorAll(selector)].filter(item => item.offsetParent !== null
      || item === document.activeElement);
  }

  function focusPanel(panel) {
    if (signal.aborted) return;
    const target = panel.element.querySelector('[role="tab"][aria-selected="true"]')
      || panel.element.querySelector('[role="tab"]')
      || panel.element;
    try { target.focus({ preventScroll: true }); } catch { /* focus can fail in detached windows. */ }
  }

  function restoreFocus(name) {
    const panel = panels[name];
    const fallback = triggerFor(name);
    let target = panelReturnFocus;
    panelReturnFocus = null;
    if (!target || target === document.body || target === document.documentElement
        || !target.isConnected || target.getClientRects().length === 0
        || panel.element.contains(target)) {
      target = fallback;
    }
    if (target && target.isConnected) {
      try { target.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
  }

  function openPanel(name, tab) {
    const panel = panelByName(name);
    if (!panel) return null;
    const wasOpen = openName === name;
    const active = document.activeElement;
    if (!openName) {
      panelReturnFocus = active && active !== document.body && element.contains(active) ? active : null;
    }
    if (openName && openName !== name) closePanel(openName, { restoreFocus: false, keepScrim: true });
    hideSelectionMenu();
    clearTimeout(hideTimer);
    clearTimeout(panelCloseTimer);
    clearEdgeTimers();
    const previousTab = panel.activeTab;
    openName = name;
    element.dataset.panelOpen = name;
    applyPanelMode();
    panel.open(tab);
    panelControllers[name].enter();
    updateScrim();
    showChrome();
    if (!wasOpen) focusPanel(panel);
    if (previousTab !== panel.activeTab) emitUiChange();
    if (panelChangeHandler) panelChangeHandler(name);
    return panel;
  }

  function closePanel(name, { restoreFocus: restore = true, keepScrim = false, immediate = false } = {}) {
    const panel = panelByName(name);
    if (!panel || openName !== name) return;
    openName = null;
    clearTimeout(panelCloseTimer);
    element.removeAttribute('data-panel-open');
    updateTriggers();
    if (!keepScrim) hideScrim({ immediate });
    scheduleHide(1200);
    if (panelControllers[name].state() === 'idle') panelControllers[name].enter();
    panelControllers[name].exit({
      immediate,
      onComplete: () => {
        if (destroyed || signal.aborted) return;
        if (openName === name) return;
        panel.close();
        if (!openName) {
          if (restore) {
            const active = document.activeElement;
            if (!active || active === document.body || active === document.documentElement
                || panel.element.contains(active)) {
              restoreFocus(name);
            }
          }
          if (panelChangeHandler) panelChangeHandler(null);
        }
      },
    });
  }

  function closePanels(config = {}) {
    if (openName) closePanel(openName, config);
  }

  function togglePanel(name) {
    if (openName === name) closePanel(name);
    else openPanel(name);
  }

  function trapTab(event) {
    if (!openName || layoutMode() === 'docked') return;
    const panel = panels[openName];
    const list = focusableIn(panel.element);
    if (!list.length) {
      event.preventDefault();
      panel.element.focus({ preventScroll: true });
      return;
    }
    const first = list[0];
    const last = list[list.length - 1];
    const current = document.activeElement;
    if (event.shiftKey && (current === first || !panel.element.contains(current))) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!event.shiftKey && (current === last || !panel.element.contains(current))) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  }

  function showChrome({ hideAfter = 0 } = {}) {
    clearTimeout(hideTimer);
    if (!chromeVisible) {
      chromeVisible = true;
      element.dataset.chrome = 'visible';
    }
    if (hideAfter > 0) hideTimer = setTimeout(() => hideChrome(), hideAfter);
  }

  function hideChrome(force = false) {
    clearTimeout(hideTimer);
    if (!force && (openName || chromeHover || chromeFocus || edgeActive)) return;
    if (!chromeVisible) return;
    if (topbar.contains(document.activeElement) || bottombar.contains(document.activeElement)) {
      try { stage.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
    chromeVisible = false;
    element.dataset.chrome = 'hidden';
    edgeActive = false;
  }

  function scheduleHide(delay = HIDE_DELAY) {
    clearTimeout(hideTimer);
    if (openName || chromeHover || chromeFocus || edgeActive) return;
    hideTimer = setTimeout(() => hideChrome(), delay);
  }

  function toggleChrome() {
    clearTimeout(hideTimer);
    if (openName) {
      if (!panelLocked(openName)) closePanels();
      return;
    }
    if (chromeVisible) hideChrome(true);
    else showChrome({ hideAfter: 2600 });
  }

  function fireShortcut(action, event) {
    if (!shortcutHandler) return false;
    try { shortcutHandler(action, event); } catch (error) { console.error('阅读器快捷键处理失败', error); }
    return true;
  }

  function callAction(action, event) {
    if (!actionHandler) return;
    try { actionHandler(action, event); } catch (error) { console.error('阅读器操作处理失败', error); }
  }

  function runExit(event) {
    try {
      const result = onExit(event);
      if (result && typeof result.catch === 'function') {
        result.catch(error => console.error('退出阅读失败', error));
      }
    } catch (error) {
      console.error('退出阅读失败', error);
    }
  }

  function dispatchAction(action, event) {
    if (!action) return;
    hideSelectionMenu();
    showChrome();
    if (action === 'back') {
      callAction('back', event);
      runExit(event);
      return;
    }
    if (action === 'nav') {
      togglePanel('nav');
      callAction('nav', event);
      return;
    }
    if (action === 'settings') {
      togglePanel('settings');
      callAction('settings', event);
      return;
    }
    if (action === 'fullscreen') {
      Promise.resolve(fullscreen.toggle()).catch(() => {});
      callAction('fullscreen', event);
      return;
    }
    callAction(action, event);
  }

  function turnTo(direction) {
    if (direction !== -1 && direction !== 1) return;
    hideSelectionMenu();
    if (turnHandler) {
      try { turnHandler(direction); } catch (error) { console.error('阅读器翻页失败', error); }
    }
  }

  function handleEscape() {
    if (!selectionMenu.hidden) {
      hideSelectionMenu();
      return;
    }
    if (openName) {
      if (!panelLocked(openName)) closePanel(openName);
      return;
    }
    if (fullscreen.active()) {
      Promise.resolve(fullscreen.exit()).catch(() => {});
      return;
    }
    runExit();
  }

  function handleKeydown(event) {
    if (event.defaultPrevented || event.isComposing) return;
    if (document.querySelector('dialog[open]')) return;
    if (isEditableTarget(event.target)) return;

    const key = event.key;
    const mod = event.ctrlKey || event.metaKey;

    if ((key === ' ' || key === 'Spacebar')
        && event.target?.closest?.('button, a, summary, [role="button"], [role="tab"]')) {
      return;
    }

    if (key === 'Tab') {
      if (openName) trapTab(event);
      if (!event.defaultPrevented) showChrome();
      fireShortcut('tab', event);
      return;
    }

    if (mod && !event.altKey && !event.shiftKey && (key === 'f' || key === 'F')) {
      event.preventDefault();
      showChrome();
      if (!fireShortcut('search', event)) openPanel('nav');
      return;
    }

    if (mod && event.shiftKey && !event.altKey && (key === 'b' || key === 'B')) {
      event.preventDefault();
      if (!fireShortcut('bookmark', event)) dispatchAction('bookmark', event);
      return;
    }

    if (mod && !event.shiftKey && !event.altKey && (key === 'b' || key === 'B')) {
      event.preventDefault();
      if (!fireShortcut('toc', event)) {
        if (openName === 'nav') closePanel('nav');
        else openPanel('nav', 'toc');
      }
      return;
    }

    if (mod && event.altKey && (key === 'ArrowRight' || key === 'ArrowLeft')) {
      event.preventDefault();
      fireShortcut(key === 'ArrowRight' ? 'next-chapter' : 'prev-chapter', event);
      return;
    }

    if (key === 'F11') {
      event.preventDefault();
      fireShortcut('fullscreen', event);
      Promise.resolve(fullscreen.toggle()).catch(() => {});
      return;
    }

    if (key === 'Escape') {
      fireShortcut('escape', event);
      if (!event.defaultPrevented) handleEscape();
      return;
    }

    if (mod || event.altKey) return;

    if (['ArrowRight', 'ArrowDown', ' ', 'Spacebar', 'PageDown'].includes(key)) {
      event.preventDefault();
      if (!fireShortcut('next', event)) turnTo(1);
      return;
    }

    if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(key)) {
      event.preventDefault();
      if (!fireShortcut('prev', event)) turnTo(-1);
    }
  }

  function paintProgress(percent) {
    const value = clamp(Number(percent) || 0, 0, 100);
    const label = Math.round(value) + '%';
    progressInput.style.setProperty('--reader-progress', value.toFixed(2) + '%');
    percentNode.textContent = label;
    topPercentNode.textContent = label;
    const chapter = lastProgress.chapter;
    chapterNode.textContent = chapter;
    chapterNode.hidden = !chapter;

    let pageText = '';
    if (lastProgress.page !== null) {
      const total = lastProgress.total;
      if (kind === 'pdf') {
        pageText = total !== null && total > 0
          ? '第 ' + lastProgress.page + ' / ' + total + ' 页'
          : '第 ' + lastProgress.page + ' 页';
      } else if (total !== null && total > 0) {
        pageText = chapter ? '本章 ' + lastProgress.page + '/' + total + ' 页'
          : '第 ' + lastProgress.page + ' / ' + total + ' 页';
      } else {
        pageText = chapter ? '本章第 ' + lastProgress.page + ' 页' : '第 ' + lastProgress.page + ' 页';
      }
    }
    pageNode.textContent = pageText;
    pageNode.hidden = !pageText;
    progressInput.setAttribute('aria-valuetext', '阅读进度 ' + label + (chapter ? '，' + chapter : ''));
  }

  function setMeta(meta = {}) {
    const title = meta.title === null || meta.title === undefined ? '' : String(meta.title);
    const subtitle = meta.subtitle === null || meta.subtitle === undefined ? '' : String(meta.subtitle);
    titleNode.textContent = title;
    subtitleFallback = subtitle || kindLabel;
    refreshSubtitle();
    headingButton.setAttribute('aria-label', title ? '打开目录：' + title : '打开目录');
    element.setAttribute('aria-label', title ? '阅读器 · ' + title : '阅读器');
    contextTitle = title;
    updateContext();
  }

  function setProgress(progress = {}) {
    const requested = Number(progress.percent);
    const page = finiteOrNull(progress.page);
    const total = finiteOrNull(progress.total);
    lastProgress = {
      percent: Number.isFinite(requested) ? clamp(requested, 0, 100) : lastProgress.percent,
      chapter: progress.chapter === null || progress.chapter === undefined ? '' : String(progress.chapter),
      page: page === null ? null : Math.max(1, Math.round(page)),
      total: total === null ? null : Math.max(0, Math.round(total)),
    };
    if (!progressDragging) progressInput.value = String(lastProgress.percent);
    paintProgress(lastProgress.percent);
    refreshSubtitle();
    updateContext();
    announceNode.textContent = '阅读进度 ' + Math.round(lastProgress.percent) + '%'
      + (lastProgress.chapter ? '，' + lastProgress.chapter : '')
      + (pageNode.textContent ? '，' + pageNode.textContent : '');
  }

  function setBookmarked(bookmarked, { animate = false } = {}) {
    const value = Boolean(bookmarked);
    const label = value ? '移除书签' : '添加书签';
    bookmarkButton.setAttribute('aria-pressed', String(value));
    bookmarkButton.setAttribute('aria-label', label);
    bookmarkButton.title = label;
    bookmarkButton.classList.toggle('is-active', value);
    bookmarkButton.innerHTML = icon(value ? 'bookmarkFilled' : 'bookmark');
    if (animate && !scope.reduced()) {
      bookmarkAnimation?.cancel();
      const target = bookmarkButton.querySelector('.icon') || bookmarkButton;
      const tokens = scope.tokens();
      const md3 = document.documentElement.dataset.ui !== 'winui';
      const keyframes = value
        ? (md3
          ? [
            { transform: 'scale(0.76)' },
            { transform: 'scale(1.16)', offset: 0.55 },
            { transform: 'scale(1)' },
          ]
          : [
            { transform: 'scale(0.86)' },
            { transform: 'scale(1.08)', offset: 0.5 },
            { transform: 'scale(1)' },
          ])
        : [
          { transform: 'scale(1.1)' },
          { transform: 'scale(0.92)', offset: 0.45 },
          { transform: 'scale(1)' },
        ];
      const anim = scope.animate(target, keyframes, {
        duration: tokens.durEnter,
        easing: md3 ? tokens.easeSpring : tokens.easeDecel,
      }, {
        onFinish: () => {
          if (bookmarkAnimation === anim) bookmarkAnimation = null;
        },
      });
      bookmarkAnimation = anim;
    }
  }

  function setStatus(text, { error = false, busy = false } = {}) {
    const message = text === null || text === undefined ? '' : String(text);
    status.hidden = !message;
    if (!message) {
      status.textContent = '';
      status.classList.remove('error-text', 'is-busy');
      return;
    }
    status.textContent = message;
    status.classList.toggle('error-text', Boolean(error));
    status.classList.toggle('is-busy', Boolean(busy) && !error);
    status.setAttribute('aria-live', error ? 'assertive' : 'polite');
  }

  function hideSelectionMenu() {
    if (selectionMenu.hidden) return;
    selectionMenu.hidden = true;
    selectionMenu.classList.remove('is-sheet');
    selectionMenu.style.removeProperty('left');
    selectionMenu.style.removeProperty('top');
    selectionMenu.style.removeProperty('right');
    selectionMenu.style.removeProperty('bottom');
    selectionMenu.style.removeProperty('visibility');
    selectionMenu.replaceChildren();
  }

  function showSelectionMenu(config = {}) {
    const actions = (Array.isArray(config.actions) ? config.actions : []).filter(action => action && action.id);
    if (!actions.length) {
      hideSelectionMenu();
      return null;
    }
    selectionMenu.replaceChildren();
    for (const action of actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'reader-selection-action';
      button.dataset.selectionAction = String(action.id);
      if (action.color) {
        const swatch = document.createElement('span');
        swatch.className = 'reader-swatch';
        swatch.dataset.color = String(action.color);
        swatch.setAttribute('aria-hidden', 'true');
        button.append(swatch);
      } else if (action.icon) {
        const glyph = document.createElement('span');
        glyph.className = 'icon';
        glyph.setAttribute('aria-hidden', 'true');
        glyph.innerHTML = icon(String(action.icon));
        button.append(glyph);
      }
      const rawLabel = action.label;
      const label = rawLabel === null || rawLabel === undefined || String(rawLabel).trim() === ''
        ? String(action.id)
        : String(rawLabel);
      const text = document.createElement('span');
      text.className = 'reader-selection-label';
      text.textContent = label;
      button.append(text);
      button.setAttribute('aria-label', label);
      button.title = label;
      button.addEventListener('click', () => {
        try {
          const result = typeof action.onSelect === 'function' ? action.onSelect() : null;
          if (result && typeof result.catch === 'function') result.catch(error => console.error('阅读器选区操作失败', error));
        } catch (error) {
          console.error('阅读器选区操作失败', error);
        }
        if (!action.keepOpen) hideSelectionMenu();
      });
      selectionMenu.append(button);
    }

    const sheet = isCoarsePointer() || window.innerWidth < 700;
    selectionMenu.style.removeProperty('visibility');
    selectionMenu.classList.toggle('is-sheet', sheet);
    selectionMenu.hidden = false;
    if (sheet) {
      selectionMenu.style.removeProperty('left');
      selectionMenu.style.removeProperty('top');
      selectionMenu.style.removeProperty('right');
      selectionMenu.style.removeProperty('bottom');
      return selectionMenu;
    }

    selectionMenu.style.visibility = 'hidden';
    const size = selectionMenu.getBoundingClientRect();
    const rect = isRecord(config.rect) ? config.rect : null;
    let left;
    let top;
    if (rect) {
      const leftEdge = Number(rect.left);
      const rightEdge = Number.isFinite(Number(rect.right))
        ? Number(rect.right)
        : leftEdge + (Number(rect.width) || 0);
      const topEdge = Number(rect.top);
      const bottomEdge = Number.isFinite(Number(rect.bottom))
        ? Number(rect.bottom)
        : topEdge + (Number(rect.height) || 0);
      if ([leftEdge, rightEdge, topEdge, bottomEdge].every(Number.isFinite)) {
        left = (leftEdge + rightEdge) / 2 - size.width / 2;
        top = topEdge - size.height - 8;
        if (top < 8) top = bottomEdge + 8;
      }
    }
    if (!Number.isFinite(left)) left = (window.innerWidth - size.width) / 2;
    if (!Number.isFinite(top)) top = (window.innerHeight - size.height) / 2;
    left = clamp(left, 8, Math.max(8, window.innerWidth - size.width - 8));
    top = clamp(top, 8, Math.max(8, window.innerHeight - size.height - 8));
    selectionMenu.style.left = Math.round(left) + 'px';
    selectionMenu.style.top = Math.round(top) + 'px';
    selectionMenu.style.visibility = '';
    return selectionMenu;
  }

  function bindDocument(doc) {
    if (signal.aborted || !doc || typeof doc.addEventListener !== 'function' || boundDocs.has(doc)) return;
    boundDocs.add(doc);

    const onKeydown = event => handleKeydown(event);

    const onPointermove = event => {
      const frame = doc.defaultView?.frameElement;
      if (!frame || !frame.isConnected) return;
      const rect = frame.getBoundingClientRect();
      if (!rect.height) return;
      const y = rect.top + event.clientY;
      const inEdge = y <= EDGE_ZONE || y >= window.innerHeight - EDGE_ZONE;
      if (inEdge) {
        edgeActive = true;
        showChrome();
      } else if (edgeActive) {
        edgeActive = false;
        scheduleHide(HIDE_DELAY);
      }
    };

    const contentRatio = (target, x) => {
      const elementTarget = target && target.nodeType === 1 ? target : target?.parentElement;
      if (!elementTarget?.closest || elementTarget.closest('a, button, input, textarea, select, label, summary, svg, [contenteditable="true"]')) return null;
      const frame = doc.defaultView?.frameElement;
      const width = frame?.getBoundingClientRect().width || doc.documentElement?.clientWidth || 0;
      return width ? x / width : null;
    };
    const isCenter = ratio => ratio !== null && ratio >= 0.18 && ratio <= 0.82;
    const activateContent = ratio => {
      const selection = doc.getSelection?.();
      if (selection && !selection.isCollapsed) return false;
      if (!selectionMenu.hidden) {
        hideSelectionMenu();
        return true;
      }
      if (openName) {
        if (!panelLocked(openName)) closePanels();
        return true;
      }
      if (isCenter(ratio)) {
        toggleChrome();
        return true;
      }
      if (!chromeVisible) turnTo(ratio < 0.18 ? -1 : 1);
    };
    let tap = null;
    let lastTouch = null;
    const onTouchStart = event => {
      lastTouch = null;
      const touch = event.touches[0];
      tap = event.touches.length === 1 && isCenter(contentRatio(event.target, touch.clientX))
        ? { id: touch.identifier, x: touch.clientX, y: touch.clientY, time: event.timeStamp } : null;
    };
    const stayedStill = touch => tap && touch?.identifier === tap.id
      && Math.hypot(touch.clientX - tap.x, touch.clientY - tap.y) <= 10;
    const onTouchMove = event => {
      if (event.touches.length !== 1 || !stayedStill(event.touches[0])) tap = null;
    };
    const onTouchEnd = event => {
      const touch = event.changedTouches[0];
      if (!touch) return;
      const ratio = contentRatio(event.target, touch.clientX);
      if (isCenter(ratio) && !event.touches.length && stayedStill(touch)
        && event.timeStamp - tap.time <= 300 && activateContent(ratio)) {
        lastTouch = { x: touch.clientX, y: touch.clientY, time: event.timeStamp };
      }
      tap = null;
    };
    const onTouchCancel = () => { tap = null; };
    const onClick = event => {
      if (event.defaultPrevented || event.button > 0 || event.detail > 1) return;
      const ratio = contentRatio(event.target, event.clientX);
      if (ratio === null) return;
      if (isCenter(ratio) && lastTouch && event.sourceCapabilities?.firesTouchEvents !== false
        && event.timeStamp - lastTouch.time < 500
        && Math.hypot(event.clientX - lastTouch.x, event.clientY - lastTouch.y) <= 10) return;
      activateContent(ratio);
    };

    const touchListeners = { touchstart: onTouchStart, touchmove: onTouchMove, touchend: onTouchEnd, touchcancel: onTouchCancel };
    if (android) {
      for (const [type, handler] of Object.entries(touchListeners)) {
        doc.addEventListener(type, handler, { capture: true, passive: true });
      }
    }

    doc.addEventListener('keydown', onKeydown);
    doc.addEventListener('pointermove', onPointermove, { passive: true });
    doc.addEventListener('click', onClick);
    docBindings.push({
      doc,
      cleanup() {
        if (android) {
          for (const [type, handler] of Object.entries(touchListeners)) doc.removeEventListener(type, handler, true);
        }
        doc.removeEventListener('keydown', onKeydown);
        doc.removeEventListener('pointermove', onPointermove);
        doc.removeEventListener('click', onClick);
      },
    });
    if (signal.aborted) cleanupDocuments();
  }

  function cleanupDocuments() {
    while (docBindings.length) docBindings.pop().cleanup();
  }

  function clearEdgeTimers() {
    for (const clear of edgeClearers.values()) clear();
  }

  function bindEdge(edge, name) {
    let timer = 0;
    const clear = () => {
      if (timer) clearTimeout(timer);
      timer = 0;
    };
    edgeClearers.set(name, clear);
    edge.addEventListener('pointerenter', () => {
      clear();
      if (isCoarsePointer() || layoutMode() !== 'docked') return;
      showChrome();
      timer = setTimeout(() => {
        timer = 0;
        if (!openName) openPanel(name);
      }, EDGE_OPEN_DELAY);
    }, { signal });
    edge.addEventListener('pointerleave', () => {
      clear();
      scheduleHide(900);
    }, { signal });
    edge.addEventListener('click', () => {
      clear();
      openPanel(name);
    }, { signal });
    edge.addEventListener('focus', () => showChrome(), { signal });
  }
  bindEdge(edgeLeft, 'nav');
  bindEdge(edgeRight, 'settings');

  element.addEventListener('click', event => {
    const actionButton = event.target.closest('[data-reader-action]');
    if (actionButton && element.contains(actionButton)) {
      event.preventDefault();
      dispatchAction(actionButton.dataset.readerAction, event);
      return;
    }
    const turnButton = event.target.closest('[data-turn]');
    if (turnButton && element.contains(turnButton)) {
      event.preventDefault();
      turnTo(Number(turnButton.dataset.turn) || 0);
      return;
    }
    const chapterButton = event.target.closest('[data-chapter-step]');
    if (chapterButton && element.contains(chapterButton)) {
      event.preventDefault();
      fireShortcut(chapterButton.dataset.chapterStep === '1' ? 'next-chapter' : 'prev-chapter', event);
      return;
    }
    if (event.defaultPrevented || !stage.contains(event.target)) return;
    if (event.target.closest('.reader-chrome, .reader-panel, .reader-edge, .reader-selection-menu')) return;
    if (event.target.closest('a, button, input, textarea, select, label, summary, svg, [contenteditable="true"]')) return;
    const selection = document.getSelection?.();
    if (selection && !selection.isCollapsed) return;
    if (openName) {
      if (!panelLocked(openName)) closePanels();
      return;
    }
    const stageRect = stage.getBoundingClientRect();
    if (!stageRect.width) return;
    const ratio = (event.clientX - stageRect.left) / stageRect.width;
    if (ratio >= 0.18 && ratio <= 0.82) {
      toggleChrome();
      return;
    }
    if (!chromeVisible && isCoarsePointer()) turnTo(ratio < 0.18 ? -1 : 1);
  }, { signal });

  element.addEventListener('pointermove', event => {
    const y = event.clientY;
    const inEdge = y <= EDGE_ZONE || y >= window.innerHeight - EDGE_ZONE;
    if (inEdge) {
      edgeActive = true;
      showChrome();
    } else if (edgeActive) {
      edgeActive = false;
      scheduleHide(HIDE_DELAY);
    }
  }, { passive: true, signal });

  element.addEventListener('pointerleave', () => {
    edgeActive = false;
    scheduleHide(HIDE_DELAY);
  }, { signal });

  for (const bar of [topbar, bottombar]) {
    bar.addEventListener('pointerenter', () => {
      chromeHover = true;
      showChrome();
    }, { signal });
    bar.addEventListener('pointerleave', () => {
      chromeHover = false;
      scheduleHide(900);
    }, { signal });
    bar.addEventListener('focusin', () => {
      chromeFocus = true;
      showChrome();
    }, { signal });
    bar.addEventListener('focusout', event => {
      if (!bar.contains(event.relatedTarget)) {
        chromeFocus = false;
        scheduleHide(900);
      }
    }, { signal });
  }

  for (const [name, panel] of Object.entries(panels)) {
    panel.element.addEventListener('pointerenter', () => clearTimeout(panelCloseTimer), { signal });
    panel.element.addEventListener('pointerleave', () => {
      clearTimeout(panelCloseTimer);
      if (openName !== name || panel.pinned || layoutMode() !== 'docked') return;
      panelCloseTimer = setTimeout(() => {
        if (openName === name && !panel.pinned) closePanel(name);
      }, PANEL_CLOSE_DELAY);
    }, { signal });
  }

  scrim.addEventListener('click', () => {
    if (!openName) return;
    if (!panelLocked(openName)) closePanel(openName);
  }, { signal });

  element.addEventListener('pointerdown', event => {
    if (!selectionMenu.hidden && !selectionMenu.contains(event.target)) hideSelectionMenu();
    if (!openName) return;
    if (panels[openName].element.contains(event.target)) return;
    if (event.target.closest?.('[data-reader-chrome], .reader-edge')) return;
    if (layoutMode() !== 'docked') return;
    if (!panelLocked(openName)) closePanel(openName);
  }, { signal });

  progressInput.addEventListener('input', () => {
    progressDragging = true;
    paintProgress(clamp(Number(progressInput.value) || 0, 0, 100));
  }, { signal });
  progressInput.addEventListener('change', () => {
    progressDragging = false;
    const value = clamp(Number(progressInput.value) || 0, 0, 100);
    paintProgress(value);
    if (progressHandler) {
      try { progressHandler(value); } catch (error) { console.error('阅读器进度跳转失败', error); }
    }
  }, { signal });
  progressInput.addEventListener('pointerdown', () => { progressDragging = true; }, { signal });
  progressInput.addEventListener('pointerup', () => { progressDragging = false; }, { signal });
  progressInput.addEventListener('blur', () => { progressDragging = false; }, { signal });

  document.addEventListener('keydown', handleKeydown, { signal });
  document.addEventListener('pointerdown', event => {
    if (selectionMenu.hidden) return;
    if (selectionMenu.contains(event.target)) return;
    hideSelectionMenu();
  }, { capture: true, signal });

  window.addEventListener('resize', () => {
    if (resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      applyPanelMode();
      updateScrim();
      hideSelectionMenu();
    });
  }, { signal });

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearTimeout(hideTimer);
    clearTimeout(panelCloseTimer);
    clearEdgeTimers();
    if (resizeFrame) cancelAnimationFrame(resizeFrame);
    resizeFrame = 0;
    hideSelectionMenu();
    cleanupDocuments();
    bookmarkAnimation?.cancel();
    bookmarkAnimation = null;
    panelControllers.nav.cancel();
    panelControllers.settings.cancel();
    scrimController.cancel();
    if (openName) {
      panels[openName].close();
      openName = null;
      element.removeAttribute('data-panel-open');
    }
    const active = document.activeElement;
    if (active && element.contains(active) && typeof active.blur === 'function') active.blur();
    if (previousFocus && previousFocus !== document.body && previousFocus.isConnected
        && !element.contains(previousFocus)) {
      try { previousFocus.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
    element.remove();
  }
  signal.addEventListener('abort', destroy, { once: true });

  panels.nav.onTabChange(() => emitUiChange());
  panels.settings.onTabChange(() => emitUiChange());

  panels.nav.setTabs(DEFAULT_TABS[kind].nav);
  panels.settings.setTabs(DEFAULT_TABS[kind].settings);
  if (initialUi.navTab) panels.nav.setActiveTab(initialUi.navTab);
  if (initialUi.settingsTab) panels.settings.setActiveTab(initialUi.settingsTab);
  panels.nav.setPinned(initialUi.navPinned);
  panels.settings.setPinned(initialUi.settingsPinned);

  panels.nav.onPinChange(() => {
    updateTriggers();
    emitUiChange();
  });
  panels.settings.onPinChange(() => {
    updateTriggers();
    emitUiChange();
  });

  paintProgress(0);
  refreshSubtitle();
  applyPanelMode();
  updateContext();
  hideTimer = setTimeout(() => hideChrome(), INITIAL_HIDE_DELAY);

  if (signal.aborted) destroy();

  return {
    element,
    stage,
    topbar,
    bottombar,
    navPanel: panels.nav,
    settingsPanel: panels.settings,
    setMeta,
    setProgress,
    setBookmarked,
    setStatus,
    setActionHandler(handler) {
      actionHandler = typeof handler === 'function' ? handler : null;
    },
    setShortcutHandler(handler) {
      shortcutHandler = typeof handler === 'function' ? handler : null;
    },
    setTurnHandler(handler) {
      turnHandler = typeof handler === 'function' ? handler : null;
    },
    openPanel,
    closePanels,
    toggleChrome,
    showSelectionMenu,
    hideSelectionMenu,
    bindDocument,
    fullscreen,
    progress: progressInput,
    onProgressChange(handler) {
      progressHandler = typeof handler === 'function' ? handler : null;
    },
    onPanelChange(handler) {
      panelChangeHandler = typeof handler === 'function' ? handler : null;
    },
  };
}
