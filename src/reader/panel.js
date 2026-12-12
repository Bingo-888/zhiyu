/**
 * 阅读器通用面板（左侧导航 / 右侧设置共用）。
 *
 * createReaderPanel({ name, label, side, signal, onRequestClose })
 *
 * 返回：
 * {
 *   element,                                   // <aside class="reader-panel" data-reader-panel="…">
 *   setTabs([{ id, label }]),                   // 重建 tabs（保留同名 tab 的内容与选中态）
 *   setContent(tabId, node),                    // node 为 DOM 节点；替换该 tab 的内容
 *   setToolbar(node),                           // 固定工具栏（搜索框等）；切换 tab 保持
 *   setActiveTab(tabId),                        // 仅切换选中态，不触发 onTabChange
 *   open(tabId?), close(),                      // 显隐面板；tab 参数可顺带切 tab
 *   setPinned(bool),                            // 固定态（aria-pressed + 回调）
 *   onTabChange(fn), onPinChange(fn),           // fn(tabId) / fn(pinned)
 *   setBadge(tabId, text),                      // 可选的小徽标（搜索结果数等）
 *   setContext(text),                           // 面板顶部书名/格式/进度摘要
 *   activeTab, pinned, isOpen,                  // 只读状态（getter）
 * }
 *
 * 面板只负责 tabs、aria、选中态与 pin 的 DOM；打开/关闭带来的遮罩、焦点圈定、
 * 布局形态（docked / modal / sheet）由 shell.js 统一调度。
 */
import { html, icon } from '../ui.js';

const slug = value => String(value).replace(/[^a-zA-Z0-9_-]/g, '-') || 'tab';

export function createReaderPanel(options = {}) {
  const name = slug(options.name || 'panel');
  const label = String(options.label || '阅读面板');
  const side = options.side === 'right' ? 'right' : 'left';
  const signal = options.signal;
  const requestClose = typeof options.onRequestClose === 'function' ? options.onRequestClose : null;
  const pinGlyph = side === 'left' ? 'panelLeft' : 'panelRight';

  const element = document.createElement('aside');
  element.className = 'reader-panel reader-panel-' + name;
  element.id = 'reader-' + name + '-panel';
  element.dataset.readerPanel = name;
  element.dataset.side = side;
  element.hidden = true;
  element.tabIndex = -1;
  element.setAttribute('aria-label', label);
  element.innerHTML = '<span class="reader-panel-grip" aria-hidden="true"></span>'
    + '<div class="reader-panel-head">'
    + '<p class="reader-panel-context" hidden></p>'
    + '<div class="reader-panel-tools">'
    + '<button type="button" class="reader-icon-button reader-panel-pin" aria-pressed="false"'
    + ' aria-label="' + html('固定' + label) + '" title="' + html('固定' + label) + '">'
    + icon(pinGlyph) + '</button>'
    + '<button type="button" class="reader-icon-button reader-panel-close" aria-label="'
    + html('关闭' + label) + '" title="关闭">' + icon('close') + '</button>'
    + '</div></div>'
    + '<div class="reader-tabs" role="tablist" aria-label="' + html(label) + '"></div>'
    + '<div class="reader-panel-toolbar" hidden></div>'
    + '<div class="reader-panel-body"></div>';

  const tabsElement = element.querySelector('.reader-tabs');
  const toolbarElement = element.querySelector('.reader-panel-toolbar');
  const bodyElement = element.querySelector('.reader-panel-body');
  const contextElement = element.querySelector('.reader-panel-context');
  const pinButton = element.querySelector('.reader-panel-pin');
  const closeButton = element.querySelector('.reader-panel-close');

  /** id -> { id, button, pane, label, badge } */
  const records = new Map();
  /** 当前 tab 顺序 */
  let order = [];
  let activeId = null;
  let pinned = false;
  let tabHandler = null;
  let pinHandler = null;

  function paneId(id) {
    return 'reader-' + name + '-pane-' + slug(id);
  }

  function ensureRecord(id, tabLabel) {
    if (records.has(id)) return records.get(id);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'reader-tab';
    button.id = 'reader-' + name + '-tab-' + slug(id);
    button.dataset.readerTab = id;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', paneId(id));
    button.setAttribute('aria-selected', 'false');
    button.tabIndex = -1;

    const pane = document.createElement('div');
    pane.className = 'reader-pane';
    pane.id = paneId(id);
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('aria-labelledby', button.id);
    pane.tabIndex = 0;
    pane.hidden = true;
    pane.innerHTML = '<p class="reader-empty">暂无内容</p>';

    const record = {
      id,
      button,
      pane,
      label: String(tabLabel ?? id),
      badge: '',
    };
    records.set(id, record);
    renderLabel(record);
    return record;
  }

  function renderLabel(record) {
    record.button.replaceChildren(document.createTextNode(record.label));
    if (record.badge) {
      const badge = document.createElement('span');
      badge.className = 'reader-tab-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = record.badge;
      record.button.append(badge);
    }
    record.button.setAttribute('aria-label', record.badge ? record.label + ' ' + record.badge : record.label);
    record.button.title = record.label;
    record.pane.setAttribute('aria-label', record.label);
  }

  function applyActive() {
    for (const record of order) {
      const selected = record.id === activeId;
      record.button.setAttribute('aria-selected', String(selected));
      record.button.tabIndex = selected ? 0 : -1;
      record.pane.hidden = !selected;
    }
  }

  function activate(id, { focus = false, notify = false } = {}) {
    const record = records.get(id);
    if (!record) return false;
    const changed = activeId !== id;
    activeId = id;
    applyActive();
    if (notify && changed && tabHandler) tabHandler(id);
    if (focus) record.button.focus({ preventScroll: true });
    return true;
  }

  function setTabs(items = []) {
    const seen = new Set();
    const next = [];
    for (const item of Array.isArray(items) ? items : []) {
      if (!item || item.id === undefined || item.id === null) continue;
      const id = String(item.id);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const record = ensureRecord(id, item.label);
      const nextLabel = String(item.label ?? id);
      if (record.label !== nextLabel) {
        record.label = nextLabel;
        renderLabel(record);
      }
      next.push(record);
    }
    for (const [id, record] of records) {
      if (seen.has(id)) continue;
      record.button.remove();
      record.pane.remove();
      records.delete(id);
    }
    order = next;
    for (const record of order) {
      tabsElement.append(record.button);
      bodyElement.append(record.pane);
    }
    if (!records.has(activeId)) activeId = order[0]?.id ?? null;
    applyActive();
  }

  function setContent(tabId, node) {
    const id = String(tabId);
    const record = records.get(id) ?? ensureRecord(id, id);
    if (node === null || node === undefined) record.pane.replaceChildren();
    else record.pane.replaceChildren(node);
  }

  function setToolbar(node) {
    if (node === null || node === undefined) {
      toolbarElement.replaceChildren();
      toolbarElement.hidden = true;
      return;
    }
    toolbarElement.replaceChildren(node);
    toolbarElement.hidden = false;
  }

  function setActiveTab(tabId) {
    return activate(String(tabId), { notify: false });
  }

  function open(tabId) {
    if (tabId !== undefined && tabId !== null && records.has(String(tabId))) {
      activeId = String(tabId);
    }
    if (!activeId && order.length) activeId = order[0].id;
    applyActive();
    element.hidden = false;
    element.classList.add('is-open');
    return element;
  }

  function close() {
    element.hidden = true;
    element.classList.remove('is-open');
  }

  function setPinned(value) {
    const next = Boolean(value);
    const changed = pinned !== next;
    pinned = next;
    element.classList.toggle('is-pinned', pinned);
    pinButton.setAttribute('aria-pressed', String(pinned));
    const text = (pinned ? '取消固定' : '固定') + label;
    pinButton.setAttribute('aria-label', text);
    pinButton.title = text;
    if (changed && pinHandler) pinHandler(pinned);
  }

  function setBadge(tabId, text) {
    const record = records.get(String(tabId));
    if (!record) return;
    record.badge = text === null || text === undefined ? '' : String(text);
    renderLabel(record);
  }

  function setContext(text) {
    const value = text === null || text === undefined ? '' : String(text);
    contextElement.textContent = value;
    contextElement.hidden = !value;
  }

  function onTabChange(fn) {
    tabHandler = typeof fn === 'function' ? fn : null;
  }

  function onPinChange(fn) {
    pinHandler = typeof fn === 'function' ? fn : null;
  }

  closeButton.addEventListener('click', () => {
    if (requestClose) requestClose();
  }, { signal });

  pinButton.addEventListener('click', () => {
    setPinned(!pinned);
  }, { signal });

  tabsElement.addEventListener('click', event => {
    const button = event.target.closest('[data-reader-tab]');
    if (!button || !tabsElement.contains(button)) return;
    activate(String(button.dataset.readerTab), { notify: true });
  }, { signal });

  tabsElement.addEventListener('keydown', event => {
    if (!order.length) return;
    const key = event.key;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
    const current = String(event.target.closest('[data-reader-tab]')?.dataset.readerTab ?? activeId);
    let index = order.findIndex(record => record.id === current);
    if (index < 0) index = 0;
    if (key === 'ArrowLeft') index = (index - 1 + order.length) % order.length;
    else if (key === 'ArrowRight') index = (index + 1) % order.length;
    else if (key === 'Home') index = 0;
    else index = order.length - 1;
    event.preventDefault();
    activate(order[index].id, { focus: true, notify: true });
  }, { signal });

  return {
    element,
    setTabs,
    setContent,
    setToolbar,
    setActiveTab,
    open,
    close,
    setPinned,
    onTabChange,
    onPinChange,
    setBadge,
    setContext,
    get activeTab() { return activeId; },
    get pinned() { return pinned; },
    get isOpen() { return !element.hidden && element.dataset.panelState !== 'closing'; },
  };
}