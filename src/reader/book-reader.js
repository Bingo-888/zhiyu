/**
 * 知屿 0.3.0 — 电子书阅读器（EPUB / MOBI / AZW / AZW3）。
 *
 * mountBookReader(shell, { resource, file, update, study, reader, signal })
 *
 * 负责 Foliate 挂载、目录、进度、搜索、书签/高亮/笔记、排版设置与 AI 入口。
 * 外壳、面板 tabs、自动隐藏和全屏由 src/reader/shell.js 提供。
 */
import { listAnnotations, putAnnotation, removeAnnotation } from '../store.js';
import { isReducedMotion, onAppearanceChange } from '../appearance.js';
import { createMotionScope } from '../motion.js';
import { html, icon, modal, notice, report } from '../ui.js';
import {
  DEFAULT_READER_PREFERENCES, normalizeReaderPreferences, readerSettingsFor,
  readerStyleText, readerThemePalette, resolveReaderPageAnimation, watchReaderSettings,
  hasResourceReaderSettings, READER_COLUMN_GAP, READER_FONTS, READER_FONT_SIZE,
  READER_LAYOUTS, READER_LETTER_SPACING, READER_LINE_HEIGHT, READER_MARGIN,
  READER_PAGE_ANIMATIONS, READER_PAGE_WIDTH, READER_PARAGRAPH_SPACING,
  READER_TEXT_ALIGNS, READER_THEMES,
} from '../reader-preferences.js';
import {
  HIGHLIGHT_COLORS, annotationColor, createAnnotation, findBookmark,
  groupAnnotations, normalizeAnnotation, sortAnnotations,
} from './annotations.js';
import { flattenToc } from './toc.js';

const NAV_TABS = Object.freeze([
  { id: 'toc', label: '目录' },
  { id: 'bookmarks', label: '书签' },
  { id: 'highlights', label: '高亮' },
  { id: 'notes', label: '笔记' },
]);
const SEARCH_TAB = Object.freeze({ id: 'search', label: '搜索' });
const SETTINGS_TABS = Object.freeze([
  { id: 'theme', label: '主题' },
  { id: 'layout', label: '布局' },
  { id: 'font', label: '字体' },
  { id: 'more', label: '更多' },
]);
const SEARCH_LIMIT = 500;
const PROGRESS_DELAY = 500;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const clean = (value, max = 500) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, className = 'button small', glyph = '') {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  if (glyph) node.innerHTML = icon(glyph);
  if (label) node.append(document.createTextNode(label));
  return node;
}

function readRootPalette() {
  const root = document.documentElement;
  const dark = root.dataset.mode === 'dark';
  const fallback = dark
    ? { paper: '#1d1b20', ink: '#e6e0e9', link: '#d0bcff', selectionBg: 'rgba(208,188,255,.28)', selectionInk: '#e6e0e9' }
    : { paper: '#ffffff', ink: '#1a1a1a', link: '#005fb8', selectionBg: 'rgba(0,95,184,.22)', selectionInk: '#1a1a1a' };
  const style = getComputedStyle(root);
  const read = name => style.getPropertyValue(name).trim();
  return {
    paper: read('--reader-paper') || fallback.paper,
    ink: read('--reader-paper-ink') || fallback.ink,
    link: read('--reader-link') || fallback.link,
    selectionBg: read('--reader-selection-bg') || fallback.selectionBg,
    selectionInk: read('--reader-selection-ink') || fallback.selectionInk,
    colorScheme: dark ? 'dark' : 'light',
  };
}

function paintStagePalette(stage, palette) {
  if (!stage || !palette) return;
  stage.style.setProperty('--reader-paper', palette.paper);
  stage.style.setProperty('--reader-paper-ink', palette.ink);
  stage.style.setProperty('--reader-link', palette.link);
  stage.style.setProperty('--reader-selection-bg', palette.selectionBg);
  stage.style.setProperty('--reader-selection-ink', palette.selectionInk);
}

export async function mountBookReader(shell, options = {}) {
  if (!shell || !shell.stage || typeof shell.setStatus !== 'function') {
    throw new TypeError('mountBookReader 需要阅读器外壳');
  }
  const resource = isRecord(options.resource) ? options.resource : {};
  const file = options.file ?? null;
  const update = typeof options.update === 'function' ? options.update : null;
  const study = typeof options.study === 'function' ? options.study : null;
  const settingsApi = isRecord(options.reader) ? options.reader : {};
  const signal = options.signal || new AbortController().signal;
  const resourceId = typeof resource.id === 'string' ? resource.id : '';
  const title = String(resource.title || '未命名资料');
  const initialPosition = typeof resource.position === 'string' ? resource.position.trim() : '';

  let preferences = normalizeReaderPreferences(settingsApi.preferences);
  let customized = Boolean(settingsApi.customized);
  let persisted = preferences;
  let stage = null;
  let view = null;
  let overlayer = null;
  let opened = false;
  let ready = false;
  let closed = false;
  let fixedLayout = false;
  let annotations = [];
  let annotationsBySection = new Map();
  let tocEntries = [];
  let tocLabels = new Map();
  let lastCfi = initialPosition;
  let lastPercent = clamp(Number(resource.percent) || 0, 0, 100);
  let lastChapter = typeof resource.chapter === 'string' ? resource.chapter : '';
  let lastRelocate = null;
  let currentPalette = null;
  let stopAppearance = null;
  let stopReaderSettings = null;
  let navToolbar = null;
  let searchInput = null;
  let searchNode = null;
  let searchToken = 0;
  let searchMode = false;
  let searchResults = [];
  let searchQuery = '';
  let progressTimer = 0;
  let saveTimer = 0;
  let saveQueue = Promise.resolve();
  let saveVersion = 0;
  let settingsUI = null;
  let selectionTimer = 0;
  let selectionSnapshot = null;
  let selectionDoc = null;
  let suppressSelection = false;
  const selectionDocs = new WeakSet();
  const fadingCfis = new Set();
  const scope = createMotionScope(signal);

  const dark = () => currentPalette?.colorScheme === 'dark';

  function fail(message, error) {
    if (signal.aborted) return;
    if (error) console.warn(message, error);
    shell.setStatus(message, { error: true });
  }

  function applyTheme() {
    if (closed || signal.aborted) return;
    const palette = readerThemePalette(preferences.theme) || readRootPalette();
    currentPalette = palette;
    paintStagePalette(stage, palette);
    if (!fixedLayout) applyStyles();
  }

  function applyStyles() {
    if (!view?.renderer || typeof view.renderer.setStyles !== 'function' || fixedLayout) return;
    try {
      view.renderer.setStyles(readerStyleText(preferences, currentPalette || readRootPalette()));
    } catch (error) {
      console.warn('应用阅读样式失败', error);
    }
  }

  function applyPageAnimation() {
    if (!view?.renderer || typeof view.renderer.toggleAttribute !== 'function' || fixedLayout) return;
    const effective = resolveReaderPageAnimation(preferences, { reducedMotion: isReducedMotion() });
    try {
      view.renderer.toggleAttribute('animated', effective === 'slide');
    } catch (error) {
      console.warn('应用翻页动画设置失败', error);
    }
  }

  function applyLayout({ preserve = true } = {}) {
    if (!view?.renderer || typeof view.renderer.setAttribute !== 'function' || fixedLayout) return;
    const renderer = view.renderer;
    const set = (name, value) => {
      try { if (renderer.getAttribute(name) !== value) renderer.setAttribute(name, value); }
      catch (error) { console.warn('应用阅读布局失败', name, error); }
    };
    set('flow', preferences.layout === 'scroll' ? 'scrolled' : 'paginated');
    set('max-column-count', preferences.layout === 'double' ? '2' : '1');
    set('margin', preferences.margin + 'px');
    set('max-inline-size', preferences.pageWidth + 'px');
    set('gap', preferences.columnGap + '%');
    if (preserve && lastCfi && ready) {
      requestAnimationFrame(() => {
        if (!closed && !signal.aborted && lastCfi) {
          Promise.resolve(view.goTo(lastCfi)).catch(error => console.warn('恢复阅读位置失败', error));
        }
      });
    }
  }

  function flushProgress() {
    if (progressTimer) {
      clearTimeout(progressTimer);
      progressTimer = 0;
    }
    if (!opened || closed || !lastCfi || !update) return;
    const percent = Math.round(clamp(lastPercent, 0, 100));
    try {
      const result = update({ position: lastCfi, percent, chapter: lastChapter });
      if (result && typeof result.catch === 'function') result.catch(report);
    } catch (error) { report(error); }
  }

  function scheduleProgress() {
    if (!opened || closed) return;
    clearTimeout(progressTimer);
    progressTimer = setTimeout(flushProgress, PROGRESS_DELAY);
  }

  function currentChapter() {
    const fromToc = lastRelocate?.tocItem?.label;
    if (fromToc) return clean(fromToc, 240);
    const href = lastRelocate?.tocItem?.href;
    if (href && tocLabels.has(href)) return tocLabels.get(href);
    return lastChapter;
  }

  function updateProgress(detail = {}) {
    const fraction = Number(detail.fraction);
    if (Number.isFinite(fraction)) lastPercent = clamp(fraction * 100, 0, 100);
    if (typeof detail.cfi === 'string' && detail.cfi) lastCfi = detail.cfi;
    const tocLabel = detail.tocItem?.label || (detail.tocItem?.href ? tocLabels.get(detail.tocItem.href) : '');
    if (tocLabel) lastChapter = clean(tocLabel, 240);
    else if (lastRelocate?.tocItem?.href && tocLabels.has(lastRelocate.tocItem.href)) {
      lastChapter = tocLabels.get(lastRelocate.tocItem.href);
    }
    lastRelocate = detail;
    const page = Number.isFinite(Number(view?.renderer?.page)) ? Math.max(1, Math.round(view.renderer.page)) : null;
    const total = Number.isFinite(Number(view?.renderer?.pages)) && view.renderer.pages > 0
      ? Math.round(view.renderer.pages) : null;
    try {
      shell.setProgress({ percent: lastPercent, chapter: lastChapter, page, total });
      shell.setBookmarked(Boolean(findBookmark(annotations, { cfi: lastCfi })));
    } catch (error) { console.warn('更新阅读进度失败', error); }
    scheduleProgress();
    hideSelectionMenu();
  }

  function hideSelectionMenu() {
    try { shell.hideSelectionMenu(); } catch { /* ignore */ }
  }

  function applySettings(patch, { persist = true } = {}) {
    preferences = normalizeReaderPreferences({ ...preferences, ...patch });
    customized = true;
    applyTheme();
    if (!fixedLayout) applyLayout({ preserve: true });
    applyPageAnimation();
    syncSettingsUI();
    if (persist) scheduleSettingsSave();
  }

  function syncSettingsUI() {
    if (!settingsUI) return;
    try {
      if (settingsUI.theme) {
        for (const [id, buttonNode] of settingsUI.theme)
          buttonNode.setAttribute('aria-pressed', String(preferences.theme === id));
      }
      if (settingsUI.layout) {
        for (const [id, buttonNode] of settingsUI.layout.buttons)
          buttonNode.setAttribute('aria-pressed', String(preferences.layout === id));
        for (const [id, buttonNode] of settingsUI.layout.pageAnimation || [])
          buttonNode.setAttribute('aria-pressed', String(preferences.pageAnimation === id));
        settingsUI.layout.margin.value = preferences.margin;
        settingsUI.layout.width.value = preferences.pageWidth;
        settingsUI.layout.gap.value = preferences.columnGap;
        settingsUI.layout.marginOutput.textContent = preferences.margin + ' px';
        settingsUI.layout.widthOutput.textContent = preferences.pageWidth + ' px';
        settingsUI.layout.gapOutput.textContent = preferences.columnGap + '%';
      }
      if (settingsUI.font) {
        settingsUI.font.select.value = preferences.fontFamily;
        settingsUI.font.sizeOutput.textContent = preferences.fontSize + ' px';
        settingsUI.font.lineHeight.value = preferences.lineHeight;
        settingsUI.font.paragraphSpacing.value = preferences.paragraphSpacing;
        settingsUI.font.letterSpacing.value = preferences.letterSpacing;
        settingsUI.font.lineHeightOutput.textContent = preferences.lineHeight;
        settingsUI.font.paragraphSpacingOutput.textContent = preferences.paragraphSpacing + ' em';
        settingsUI.font.letterSpacingOutput.textContent = preferences.letterSpacing + ' em';
        for (const [id, buttonNode] of settingsUI.font.align)
          buttonNode.setAttribute('aria-pressed', String(preferences.textAlign === id));
        settingsUI.font.decrease.disabled = preferences.fontSize <= READER_FONT_SIZE.min;
        settingsUI.font.increase.disabled = preferences.fontSize >= READER_FONT_SIZE.max;
      }
      if (settingsUI.more?.scope) {
        settingsUI.more.scope.textContent = customized
          ? '本书使用独立设置。' : '本书跟随全局阅读设置。';
      }
    } catch (error) { console.warn('同步阅读设置失败', error); }
  }

  function scheduleSettingsSave() {
    if (!settingsApi.save) return;
    const version = ++saveVersion;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      const next = preferences;
      saveQueue = saveQueue.then(async () => {
        if (closed || signal.aborted) return;
        const saved = await settingsApi.save(next);
        if (closed || signal.aborted || !saved) return;
        persisted = normalizeReaderPreferences(saved);
        if (version === saveVersion) {
          preferences = persisted;
          syncSettingsUI();
        }
      }).catch(error => { report(error); });
    }, 300);
  }

  function flushSettingsSave() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = 0;
      saveVersion++;
      const next = preferences;
      saveQueue = saveQueue.then(async () => {
        if (closed || signal.aborted || !settingsApi.save) return;
        const saved = await settingsApi.save(next);
        if (saved) persisted = normalizeReaderPreferences(saved);
      }).catch(error => report(error));
    }
  }

  function makeButton(label, className = 'button small', glyph = '') {
    return button(label, className, glyph);
  }

  function buildSearchForm() {
    const form = document.createElement('form');
    form.className = 'reader-search';
    form.setAttribute('role', 'search');
    form.setAttribute('aria-label', '书内搜索');
    const input = document.createElement('input');
    input.type = 'search';
    input.placeholder = '搜索书内文字';
    input.setAttribute('aria-label', '在书中搜索');
    input.autocomplete = 'off';
    const submit = button('', 'button small reader-search-submit', 'search');
    submit.setAttribute('aria-label', '搜索');
    submit.title = '搜索';
    form.append(input, submit);
    form.addEventListener('submit', event => {
      event.preventDefault();
      startSearch(input.value);
    }, { signal });
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!(shell.navPanel.pinned && shell.element?.dataset.panelLayout === 'docked')) shell.closePanels();
      }
    }, { signal });
    searchInput = input;
    navToolbar = form;
    return form;
  }

  function ensureSearchTab() {
    try { shell.navPanel.setTabs([...NAV_TABS, SEARCH_TAB]); } catch (error) { console.warn(error); }
  }

  function resetSearch() {
    searchToken++;
    searchMode = false;
    searchResults = [];
    searchNode = null;
    try { view?.clearSearch?.(); } catch { /* ignore */ }
    try {
      if (shell.navPanel.activeTab === 'search') shell.navPanel.setActiveTab('toc');
      shell.navPanel.setTabs(NAV_TABS);
      shell.navPanel.setBadge('search', '');
      renderNavContent();
    } catch { /* ignore */ }
  }

  async function startSearch(raw) {
    const query = clean(raw, 240);
    if (!query) {
      searchInput?.focus();
      return;
    }
    if (!ready) return;
    resetSearch();
    const token = ++searchToken;
    searchMode = true;
    searchQuery = query;
    searchResults = [];
    ensureSearchTab();
    shell.navPanel.setActiveTab('search');
    shell.navPanel.setContent('search', (searchNode = el('div', 'reader-search-state')));
    searchNode.append(el('p', 'reader-empty', '正在搜索…'));
    shell.openPanel('nav', 'search');
    try { view.clearSearch(); } catch { /* ignore */ }
    let total = 0;
    try {
      for await (const group of view.search({ query })) {
        if (token !== searchToken || signal.aborted || closed) break;
        if (group?.subitems) {
          const items = group.subitems.slice(0, SEARCH_LIMIT - total).map(item => ({
            cfi: item.cfi, excerpt: clean(item.excerpt, 500),
          }));
          if (items.length) {
            total += items.length;
            searchResults.push({ label: clean(group.label, 240) || '其他位置', items });
          }
        }
        if (searchNode?.isConnected) {
          searchNode.replaceChildren(el('p', 'reader-empty', '正在搜索… ' + total + ' 处'));
        }
        if (total >= SEARCH_LIMIT) break;
      }
      if (token !== searchToken || signal.aborted || closed) return;
      shell.navPanel.setBadge('search', total ? String(total) : '');
      renderSearchResults(total);
    } catch (error) {
      if (token !== searchToken || signal.aborted || closed) return;
      console.warn('书内搜索失败', error);
      if (searchNode) searchNode.replaceChildren(el('p', 'reader-empty', '搜索失败。' + (error.message || '')));
    }
  }

  function renderSearchResults(total) {
    const root = el('div', 'reader-search-results reader-search-pane');
    root.append(el('p', 'reader-search-total reader-search-status', '共 ' + total + ' 处'));
    if (!total) {
      root.append(el('p', 'reader-empty', '没有找到「' + searchQuery + '」。'));
      shell.navPanel.setContent('search', root);
      return;
    }
    for (const group of searchResults) {
      const details = document.createElement('details');
      details.open = true;
      const summary = document.createElement('summary');
      summary.textContent = group.label + ' (' + group.items.length + ')';
      details.append(summary);
      for (const item of group.items) {
        const node = button(item.excerpt || '（无摘要）', 'reader-search-result reader-search-item');
        node.setAttribute('aria-label', '跳转到搜索结果：' + (item.excerpt || '无摘要'));
        node.addEventListener('click', () => {
          Promise.resolve(view.goTo(item.cfi)).catch(report);
          if (shell.element?.dataset.panelLayout !== 'docked') shell.closePanels();
        });
        details.append(node);
      }
      root.append(details);
    }
    shell.navPanel.setContent('search', root);
  }

  function focusSearch() {
    if (!navToolbar) return;
    if (shell.navPanel.activeTab !== 'search') shell.navPanel.setActiveTab('toc');
    shell.openPanel('nav', shell.navPanel.activeTab || 'toc');
    requestAnimationFrame(() => {
      try { searchInput?.focus({ preventScroll: true }); searchInput?.select(); } catch { /* ignore */ }
    });
  }

  function renderToc() {
    const root = el('div', 'reader-tree');
    root.setAttribute('aria-label', '章节目录');
    if (!tocEntries.length) {
      root.append(el('p', 'reader-empty', '这本书没有可用的目录。'));
      return root;
    }
    const list = document.createElement('ul');
    for (const entry of tocEntries) {
      const item = document.createElement('li');
      item.style.paddingInlineStart = Math.min(entry.depth, 6) * 14 + 'px';
      const node = button(entry.label, 'reader-toc-item');
      node.setAttribute('aria-label', entry.label);
      if (entry.href && entry.href === lastRelocate?.tocItem?.href) node.setAttribute('aria-current', 'location');
      node.addEventListener('click', () => {
        Promise.resolve(entry.href ? view.goTo(entry.href) : view.goTo(entry.index)).catch(report);
        if (shell.element?.dataset.panelLayout !== 'docked') shell.closePanels();
      });
      item.append(node);
      list.append(item);
    }
    root.append(list);
    return root;
  }

  function annotationRow(record) {
    const row = el('div', 'reader-annotation-row');
    const text = el('button', 'reader-annotation-text', record.excerpt || record.chapter || '（无摘录）');
    text.type = 'button';
    text.setAttribute('aria-label', '跳转到标注：' + (record.excerpt || record.chapter || ''));
    text.addEventListener('click', () => {
      if (record.cfi) Promise.resolve(view.goTo(record.cfi)).catch(report);
      if (shell.element?.dataset.panelLayout !== 'docked') shell.closePanels();
    });
    const meta = el('p', 'reader-annotation-meta',
      [record.chapter, Math.round(record.percent || 0) + '%'].filter(Boolean).join(' · '));
    const actions = el('div', 'reader-annotation-actions');
    if (record.type === 'highlight') {
      const select = document.createElement('select');
      select.className = 'reader-color-select';
      select.setAttribute('aria-label', '修改高亮颜色');
      for (const color of HIGHLIGHT_COLORS) {
        const option = document.createElement('option');
        option.value = color.id;
        option.textContent = color.label;
        option.selected = record.color === color.id;
        select.append(option);
      }
      select.addEventListener('change', () => {
        record.color = select.value;
        record.updatedAt = Date.now();
        putAnnotation(record).then(() => {
          refreshAnnotationIndex();
          view.addAnnotation({ value: record.cfi, annotation: record });
          renderNavContent();
        }).catch(report);
      });
      actions.append(select);
    }
    const remove = button('', 'reader-icon-button', 'trash');
    remove.setAttribute('aria-label', '删除标注');
    remove.title = '删除标注';
    remove.addEventListener('click', () => {
      removeAnnotation(record.id).then(() => {
        annotations = annotations.filter(item => item.id !== record.id);
        try { view.deleteAnnotation({ value: record.cfi }); } catch { /* ignore */ }
        refreshAnnotationIndex();
        renderNavContent();
      }).catch(report);
    });
    actions.append(remove);
    row.append(text, meta, actions);
    return row;
  }

  function annotationList(type) {
    const groups = groupAnnotations(annotations);
    const list = groups[type] || [];
    if (!list.length) {
      const text = type === 'bookmarks' ? '还没有书签。' : type === 'highlights' ? '还没有高亮。' : '还没有笔记。';
      return el('p', 'reader-empty', text);
    }
    const root = el('div', 'reader-annotation-list');
    for (const record of list) root.append(annotationRow(record));
    return root;
  }

  function renderNavContent() {
    if (!view || closed) return;
    try {
      shell.navPanel.setContent('toc', renderToc());
      shell.navPanel.setContent('bookmarks', annotationList('bookmarks'));
      shell.navPanel.setContent('highlights', annotationList('highlights'));
      shell.navPanel.setContent('notes', annotationList('notes'));
      const groups = groupAnnotations(annotations);
      shell.navPanel.setBadge('bookmarks', groups.bookmarks.length ? String(groups.bookmarks.length) : '');
      shell.navPanel.setBadge('highlights', groups.highlights.length ? String(groups.highlights.length) : '');
      shell.navPanel.setBadge('notes', groups.notes.length ? String(groups.notes.length) : '');
    } catch (error) { console.warn('渲染阅读面板失败', error); }
  }

  function buildThemeTab() {
    const root = el('div', 'reader-settings-group');
    const grid = el('div', 'reader-theme-grid');
    const buttons = new Map();
    for (const [id, label] of READER_THEMES) {
      const node = button(label, 'reader-theme-option');
      node.dataset.readerTheme = id;
      node.setAttribute('aria-label', label);
      node.addEventListener('click', () => applySettings({ theme: id }));
      buttons.set(id, node);
      grid.append(node);
    }
    root.append(el('p', 'reader-setting-label', '纸张主题'), grid);
    return { node: root, buttons };
  }

  function segmented(label, items, current, onChange, dataName) {
    const root = el('div', 'reader-setting-block');
    root.append(el('span', 'reader-setting-label', label));
    const group = el('div', 'segmented reader-segmented');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    const buttons = new Map();
    for (const [id, text] of items) {
      const node = button(text, 'button small');
      node.setAttribute('aria-pressed', String(current === id));
      if (dataName) node.dataset[dataName] = id;
      node.addEventListener('click', () => onChange(id));
      buttons.set(id, node);
      group.append(node);
    }
    root.append(group);
    return { root, buttons };
  }

  function rangeControl(label, range, value, onChange, format = value => String(value)) {
    const root = el('label', 'reader-setting-block');
    const head = el('span', 'reader-setting-label');
    const output = el('output', 'reader-setting-value', format(value));
    head.append(document.createTextNode(label), output);
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(range.min);
    input.max = String(range.max);
    input.step = String(range.step);
    input.value = String(value);
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => { output.textContent = format(Number(input.value)); });
    input.addEventListener('change', () => onChange(Number(input.value)));
    root.append(head, input);
    return { root, input, output };
  }

  function buildLayoutTab() {
    const root = el('div', 'reader-settings-group');
    const layout = segmented('阅读布局', READER_LAYOUTS, preferences.layout,
      value => applySettings({ layout: value }), 'readerLayout');
    const pageAnimation = segmented('翻页动画', READER_PAGE_ANIMATIONS, preferences.pageAnimation,
      value => applySettings({ pageAnimation: value }), 'readerPageAnimation');
    root.append(layout.root, pageAnimation.root);
    const margin = rangeControl('页边距（px）', READER_MARGIN, preferences.margin,
      value => applySettings({ margin: value }), value => value + ' px');
    const width = rangeControl('版心宽度（px）', READER_PAGE_WIDTH, preferences.pageWidth,
      value => applySettings({ pageWidth: value }), value => value + ' px');
    const gap = rangeControl('栏间距（%）', READER_COLUMN_GAP, preferences.columnGap,
      value => applySettings({ columnGap: value }), value => value + '%');
    root.append(margin.root, width.root, gap.root);
    return {
      node: root,
      buttons: layout.buttons,
      pageAnimation: pageAnimation.buttons,
      margin: margin.input, marginOutput: margin.output,
      width: width.input, widthOutput: width.output,
      gap: gap.input, gapOutput: gap.output,
    };
  }

  function buildFontTab() {
    const root = el('div', 'reader-settings-group');
    const family = el('label', 'reader-setting-block');
    family.append(el('span', 'reader-setting-label', '字体'));
    const select = document.createElement('select');
    select.setAttribute('aria-label', '阅读字体');
    select.name = 'fontFamily';
    for (const font of READER_FONTS) {
      const option = document.createElement('option');
      option.value = font.id;
      option.textContent = font.label;
      option.selected = font.id === preferences.fontFamily;
      select.append(option);
    }
    select.addEventListener('change', () => applySettings({ fontFamily: select.value }));
    family.append(select);
    root.append(family);

    const size = el('div', 'reader-setting-block');
    size.append(el('span', 'reader-setting-label', '字号'));
    const stepper = el('div', 'reader-font-stepper');
    const decrease = button('−', 'button small');
    decrease.setAttribute('aria-label', '缩小字号');
    const output = el('output', 'reader-font-size', preferences.fontSize + ' px');
    output.setAttribute('aria-label', '当前字号');
    const increase = button('＋', 'button small');
    increase.setAttribute('aria-label', '增大字号');
    decrease.addEventListener('click', () => applySettings({ fontSize: preferences.fontSize - 1 }));
    increase.addEventListener('click', () => applySettings({ fontSize: preferences.fontSize + 1 }));
    stepper.append(decrease, output, increase);
    size.append(stepper);
    root.append(size);

    const lineHeight = rangeControl('行高', READER_LINE_HEIGHT, preferences.lineHeight,
      value => applySettings({ lineHeight: value }));
    const paragraphSpacing = rangeControl('段间距（em）', READER_PARAGRAPH_SPACING, preferences.paragraphSpacing,
      value => applySettings({ paragraphSpacing: value }), value => value + ' em');
    const letterSpacing = rangeControl('字间距（em）', READER_LETTER_SPACING, preferences.letterSpacing,
      value => applySettings({ letterSpacing: value }), value => value + ' em');
    const align = segmented('对齐', READER_TEXT_ALIGNS, preferences.textAlign,
      value => applySettings({ textAlign: value }), 'readerAlign');
    root.append(lineHeight.root, paragraphSpacing.root, letterSpacing.root, align.root);
    return {
      node: root, select, decrease, increase, sizeOutput: output,
      lineHeight: lineHeight.input, lineHeightOutput: lineHeight.output,
      paragraphSpacing: paragraphSpacing.input, paragraphSpacingOutput: paragraphSpacing.output,
      letterSpacing: letterSpacing.input, letterSpacingOutput: letterSpacing.output,
      align: align.buttons,
    };
  }

  function buildMoreTab() {
    const root = el('div', 'reader-settings-group');
    if (fixedLayout) {
      root.append(el('p', 'reader-empty', '这是固定版式书籍，保留原页面布局与配色；目录、搜索、书签、进度仍可使用。'));
    }
    const scope = el('p', 'reader-setting-value reader-scope');
    scope.setAttribute('aria-live', 'polite');
    root.append(scope);
    const actions = el('div', 'reader-more-actions');
    const reset = button('跟随全局');
    reset.setAttribute('aria-label', '跟随全局');
    reset.addEventListener('click', () => {
      if (!settingsApi.reset) return;
      flushSettingsSave();
      saveQueue = saveQueue.then(async () => {
        const saved = await settingsApi.reset();
        if (saved) {
          preferences = normalizeReaderPreferences(saved);
          persisted = preferences;
          customized = false;
          applyTheme();
          if (!fixedLayout) applyLayout({ preserve: true });
          applyPageAnimation();
          syncSettingsUI();
        }
      }).catch(report);
    });
    const global = button('设为全局默认');
    global.setAttribute('aria-label', '设为全局默认');
    global.addEventListener('click', () => {
      if (!settingsApi.makeGlobal) return;
      flushSettingsSave();
      saveQueue = saveQueue.then(async () => {
        const saved = await settingsApi.makeGlobal(preferences);
        if (saved) {
          preferences = normalizeReaderPreferences(saved);
          persisted = preferences;
          customized = false;
          applyTheme();
          if (!fixedLayout) applyLayout({ preserve: true });
          applyPageAnimation();
          syncSettingsUI();
        }
      }).catch(report);
    });
    const resetBook = button('重置本书设置');
    resetBook.setAttribute('aria-label', '重置本书设置');
    resetBook.addEventListener('click', () => applySettings(DEFAULT_READER_PREFERENCES));
    actions.append(reset, global, resetBook);
    root.append(actions);

    const ai = el('div', 'reader-more-actions');
    const excerpt = button('总结摘录');
    excerpt.setAttribute('aria-label', '总结摘录');
    excerpt.disabled = !study;
    excerpt.addEventListener('click', () => {
      if (!study) return;
      if (!selectionSnapshot?.text) { report(new Error('请先在书页中选中文字')); return; }
      study(selectionSnapshot.text, title + ' · 摘录');
    });
    const chapter = button('用 AI 学习本章', 'button primary small');
    chapter.setAttribute('aria-label', '用 AI 学习本章');
    chapter.disabled = !study;
    chapter.addEventListener('click', () => studyChapter().catch(report));
    ai.append(excerpt, chapter);
    root.append(ai);
    return { node: root, scope, reset, global, excerpt, chapter };
  }

  function setupSettings() {
    if (fixedLayout) {
      try { shell.settingsPanel.setTabs([{ id: 'more', label: '更多' }]); } catch { /* ignore */ }
      const more = buildMoreTab();
      settingsUI = { more };
      shell.settingsPanel.setContent('more', more.node);
      syncSettingsUI();
      return;
    }
    try { shell.settingsPanel.setTabs(SETTINGS_TABS); } catch { /* ignore */ }
    const theme = buildThemeTab();
    const layout = buildLayoutTab();
    const font = buildFontTab();
    const more = buildMoreTab();
    settingsUI = {
      theme: theme.buttons, layout: { ...layout, buttons: layout.buttons },
      font, more,
    };
    // layout fields are used directly by syncSettingsUI
    settingsUI.layout = {
      buttons: layout.buttons,
      pageAnimation: layout.pageAnimation,
      margin: layout.margin, marginOutput: layout.marginOutput,
      width: layout.width, widthOutput: layout.widthOutput,
      gap: layout.gap, gapOutput: layout.gapOutput,
    };
    shell.settingsPanel.setContent('theme', theme.node);
    shell.settingsPanel.setContent('layout', layout.node);
    shell.settingsPanel.setContent('font', font.node);
    shell.settingsPanel.setContent('more', more.node);
    syncSettingsUI();
  }

  function studyChapter() {
    if (!study) return Promise.reject(new Error('未配置 AI 工作台'));
    const index = view.renderer?.getContents?.()[0]?.index ?? 0;
    return view.book.sections[index]?.createDocument?.().then(doc => {
      if (!doc) throw new Error('该章节没有可提取的文字');
      for (const node of doc.querySelectorAll('script, style, nav')) node.remove();
      const blocks = [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,blockquote,pre')];
      const text = (blocks.length
        ? blocks.map(node => node.textContent.trim()).filter(Boolean).join('\n\n')
        : (doc.body || doc.documentElement).textContent).trim();
      if (!text) throw new Error('该章节没有可提取的文字');
      study(text, title + ' · ' + (currentChapter() || '当前章节'));
    });
  }

  function selectionSnapshotFor(doc) {
    const selection = doc.getSelection?.();
    if (!selection || selection.isCollapsed) return null;
    const text = selection.toString().trim();
    if (!text) return null;
    const range = selection.getRangeAt(0);
    const content = view.renderer.getContents().find(item => item.doc === doc);
    if (!content) return null;
    let cfi = '';
    try { cfi = view.getCFI(content.index, range); } catch { cfi = ''; }
    const rect = range.getBoundingClientRect();
    const frame = doc.defaultView?.frameElement?.getBoundingClientRect();
    return {
      text,
      cfi,
      rect: {
        left: rect.left + (frame?.left || 0),
        top: rect.top + (frame?.top || 0),
        right: rect.right + (frame?.left || 0),
        bottom: rect.bottom + (frame?.top || 0),
      },
    };
  }

  function showSelectionMenu(doc) {
    if (suppressSelection || closed || signal.aborted || !view) return;
    const snapshot = selectionSnapshotFor(doc);
    if (!snapshot?.cfi) {
      hideSelectionMenu();
      return;
    }
    selectionSnapshot = snapshot;
    selectionDoc = doc;
    const actions = HIGHLIGHT_COLORS.map(color => ({
      id: 'highlight-' + color.id,
      label: color.label,
      color: color.light,
      onSelect: () => addHighlight(color.id).catch(report),
    }));
    actions.push(
      { id: 'note', label: '笔记', icon: 'note', onSelect: () => addNote().catch(report) },
      { id: 'copy', label: '复制', icon: 'copy', onSelect: () => copySelection().catch(report) },
      { id: 'search', label: '搜书中', icon: 'search', onSelect: () => searchSelection().catch(report) },
      { id: 'study', label: 'AI 学习', icon: 'ai', onSelect: () => studySelection().catch(report) },
    );
    shell.showSelectionMenu({ rect: snapshot.rect, actions });
  }

  function bindSelection(doc) {
    if (!doc || selectionDocs.has(doc)) return;
    selectionDocs.add(doc);
    doc.addEventListener('selectionchange', () => {
      if (suppressSelection || closed || signal.aborted) return;
      clearTimeout(selectionTimer);
      selectionTimer = setTimeout(() => showSelectionMenu(doc), 80);
    });
  }

  function rebuildAnnotationIndex() {
    annotationsBySection = new Map();
    for (const record of annotations) {
      if (!record.cfi) continue;
      try {
        const resolved = view.resolveNavigation(record.cfi);
        if (!Number.isFinite(resolved?.index)) continue;
        const list = annotationsBySection.get(resolved.index) || [];
        list.push(record);
        annotationsBySection.set(resolved.index, list);
      } catch { /* invalid cfi after book reimport */ }
    }
  }

  function siblingsFor(cfi) {
    return annotations.filter(record => record.cfi === cfi && record.type !== 'bookmark');
  }

  function seedOverlay(index) {
    const list = annotationsBySection.get(index) || [];
    const seen = new Set();
    for (const record of list) {
      if (!record.cfi || seen.has(record.cfi)) continue;
      seen.add(record.cfi);
      const siblings = siblingsFor(record.cfi);
      const primary = siblings.find(item => item.type === 'note') || siblings[0] || record;
      try {
        view.addAnnotation({ value: record.cfi, annotation: primary });
      } catch (error) { console.warn('恢复标注失败', error); }
    }
  }

  function drawAnnotation(detail) {
    if (!detail || typeof detail.draw !== 'function' || !overlayer) return;
    const record = detail.annotation?.annotation ?? detail.annotation;
    const cfi = typeof record?.cfi === 'string' ? record.cfi : '';
    const siblings = siblingsFor(cfi);
    const highlight = siblings.find(item => item.type === 'highlight');
    const note = siblings.find(item => item.type === 'note');
    const highlightColor = highlight ? annotationColor(highlight.color, dark()) : '';
    const shouldFade = fadingCfis.delete(cfi) && !scope.reduced();
    const drawWithFade = (func, opts) => {
      let created = null;
      detail.draw((rects, drawOpts) => {
        created = func(rects, drawOpts);
        return created;
      }, opts);
      if (shouldFade && created) {
        const computedOpacity = typeof getComputedStyle === 'function'
          ? Number.parseFloat(getComputedStyle(created).opacity)
          : NaN;
        const targetOpacity = Number.isFinite(computedOpacity) && computedOpacity > 0
          ? computedOpacity
          : (highlight && !note ? 0.3 : 1);
        const tokens = scope.tokens();
        scope.animate(
          created,
          [{ opacity: 0 }, { opacity: targetOpacity }],
          { duration: tokens.durEnter, easing: tokens.easeDecel },
        );
      }
    };
    try {
      if (highlight && note) {
        drawWithFade((rects, options) => {
          const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          group.append(overlayer.highlight(rects, { ...options, color: highlightColor }));
          group.append(overlayer.underline(rects, { ...options, color: currentPalette?.link || '#005fb8', width: 2 }));
          return group;
        }, {});
        return;
      }
      if (highlight) drawWithFade(overlayer.highlight, { color: highlightColor });
      else if (note) drawWithFade(overlayer.underline, { color: currentPalette?.link || '#005fb8', width: 2 });
    } catch (error) { console.warn('绘制标注失败', error); }
  }

  function refreshAnnotationIndex() {
    annotations = sortAnnotations(annotations);
    rebuildAnnotationIndex();
    renderNavContent();
  }

  async function addAnnotation(record) {
    if (!record) return;
    await putAnnotation(record);
    annotations = [...annotations.filter(item => item.id !== record.id), record];
    refreshAnnotationIndex();
    const siblings = siblingsFor(record.cfi);
    const primary = siblings.find(item => item.type === 'note') || siblings[0] || record;
    try { view.addAnnotation({ value: record.cfi, annotation: primary }); } catch (error) { console.warn(error); }
    shell.setBookmarked(Boolean(findBookmark(annotations, { cfi: lastCfi })));
  }

  async function addHighlight(colorId) {
    if (!selectionSnapshot?.cfi) return;
    const text = clean(selectionSnapshot.text, 500);
    const existing = annotations.find(item => item.type === 'highlight' && item.cfi === selectionSnapshot.cfi);
    const record = createAnnotation({
      ...(existing || {}),
      id: existing?.id,
      resourceId,
      type: 'highlight',
      cfi: selectionSnapshot.cfi,
      chapter: currentChapter(),
      excerpt: text,
      color: colorId,
      percent: lastPercent,
      createdAt: existing?.createdAt,
    });
    if (!record) return;
    fadingCfis.add(record.cfi);
    try {
      await addAnnotation(record);
    } catch (error) {
      fadingCfis.delete(record.cfi);
      throw error;
    }
    notice('已添加高亮');
  }

  function addNote() {
    if (!selectionSnapshot?.cfi || signal.aborted) return Promise.resolve(null);
    const snapshot = selectionSnapshot;
    const existing = annotations.find(item => item.type === 'note' && item.cfi === snapshot.cfi);
    return new Promise(resolve => {
      const dialog = document.getElementById('dialog');
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true;
        dialog?.removeEventListener('close', onClose);
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      };
      const onClose = () => { if (!dialog?.open) finish(null); };
      const onAbort = () => finish(null);
      signal.addEventListener('abort', onAbort, { once: true });
      modal('记笔记',
        '<p class="muted smaller">' + html(clean(snapshot.text, 300)) + '</p>'
        + '<label>笔记<textarea name="note" required maxlength="4000">'
        + html(existing?.note || '') + '</textarea></label>', '保存', async values => {
          const note = String(values.get('note') || '').trim();
          if (!note) throw new Error('请输入笔记内容');
          const record = createAnnotation({
            ...(existing || {}),
            id: existing?.id,
            resourceId,
            type: 'note',
            cfi: snapshot.cfi,
            chapter: currentChapter(),
            excerpt: clean(snapshot.text, 500),
            note,
            percent: lastPercent,
            createdAt: existing?.createdAt,
          });
          if (!record) throw new Error('无法保存这条笔记');
          await addAnnotation(record);
          finish(record);
        });
      dialog?.addEventListener('close', onClose);
    });
  }

  async function copySelection() {
    const text = selectionSnapshot?.text || '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      notice('已复制');
      return;
    } catch { /* fall through */ }
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand?.('copy');
    area.remove();
    if (!ok) throw new Error('当前环境无法复制');
    notice('已复制');
  }

  function searchSelection() {
    const text = selectionSnapshot?.text || '';
    if (!text) return;
    if (searchInput) searchInput.value = clean(text, 120);
    shell.openPanel('nav', 'toc');
    focusSearch();
    return startSearch(text);
  }

  function studySelection() {
    if (!study || !selectionSnapshot?.text) return;
    study(selectionSnapshot.text, title + ' · 摘录');
  }

  async function toggleBookmark() {
    if (!ready || !lastCfi) return;
    const existing = findBookmark(annotations, { cfi: lastCfi });
    if (existing) {
      await removeAnnotation(existing.id);
      annotations = annotations.filter(item => item.id !== existing.id);
      refreshAnnotationIndex();
      shell.setBookmarked(false, { animate: true });
      notice('已移除书签');
      return;
    }
    const excerpt = clean(lastRelocate?.range?.toString?.() || lastRelocate?.range?.textContent || '', 200)
      || currentChapter() || '当前位置';
    const record = createAnnotation({
      resourceId, type: 'bookmark', cfi: lastCfi, page: null,
      chapter: currentChapter(), excerpt, percent: lastPercent,
    });
    if (!record) return;
    await addAnnotation(record);
    shell.setBookmarked(true, { animate: true });
    notice('已添加书签');
  }

  function turnPage(direction) {
    if (!ready || closed || signal.aborted) return;
    const result = direction < 0 ? view.prev() : view.next();
    if (result?.catch) result.catch(report);
  }

  function goChapter(direction) {
    if (!ready) return;
    const renderer = view.renderer;
    const method = direction > 0 ? renderer?.nextSection : renderer?.prevSection;
    if (typeof method === 'function') Promise.resolve(method.call(renderer)).catch(report);
  }

  function jumpPercent(percent) {
    if (!ready) return;
    Promise.resolve(view.goToFraction(clamp(Number(percent) / 100, 0, 1))).catch(report);
  }

  function shortcut(action) {
    if (closed || signal.aborted) return;
    if (action === 'next') turnPage(1);
    else if (action === 'prev') turnPage(-1);
    else if (action === 'next-chapter') goChapter(1);
    else if (action === 'prev-chapter') goChapter(-1);
    else if (action === 'search') focusSearch();
    else if (action === 'toc') {
      if (shell.navPanel.isOpen) shell.closePanels(); else shell.openPanel('nav', 'toc');
    } else if (action === 'bookmark') toggleBookmark().catch(report);
  }

  shell.setMeta({ title, subtitle: '电子书' });
  shell.setProgress({ percent: lastPercent, chapter: lastChapter });
  shell.setBookmarked(false);
  shell.setStatus('正在打开…', { busy: true });
  shell.setActionHandler(action => {
    if (action === 'bookmark') toggleBookmark().catch(report);
  });
  shell.setShortcutHandler(shortcut);
  shell.setTurnHandler(turnPage);
  shell.onProgressChange(jumpPercent);
  shell.onPanelChange(name => {
    suppressSelection = Boolean(name);
    if (name) hideSelectionMenu();
    else resetSearch();
  });

  if (!file) {
    fail('找不到本地文件，请重新导入。');
    return;
  }

  const annotationsPromise = resourceId
    ? listAnnotations(resourceId).catch(error => { console.warn('读取标注失败', error); return []; })
    : Promise.resolve([]);

  try {
    const modules = await Promise.all([
      import('../../vendor/foliate/view.js'),
      import('../../vendor/foliate/overlayer.js'),
    ]);
    overlayer = modules[1]?.Overlayer || null;
  } catch (error) {
    fail('打开失败。无法载入电子书排版组件。', error);
    return;
  }
  if (signal.aborted) return;

  stage = el('div', 'reader-book-stage');
  view = document.createElement('foliate-view');
  view.className = 'book-reader';
  view.setAttribute('aria-label', '书页');
  stage.append(view);
  shell.stage.replaceChildren(stage);

  view.addEventListener('external-link', event => event.preventDefault());
  view.addEventListener('load', event => {
    const doc = event.detail?.doc;
    if (!doc || signal.aborted) return;
    bindSelection(doc);
    shell.bindDocument(doc);
  });
  view.addEventListener('relocate', event => updateProgress(event.detail || {}));
  view.addEventListener('create-overlay', event => {
    if (!signal.aborted) seedOverlay(event.detail?.index);
  });
  view.addEventListener('draw-annotation', event => drawAnnotation(event.detail));
  view.addEventListener('show-annotation', () => {
    if (shell.navPanel.isOpen) renderNavContent();
  });

  try {
    await view.open(file);
    opened = true;
  } catch (error) {
    fail('打开失败。' + (error?.message || '无法读取电子书'), error);
    return;
  }
  if (signal.aborted) return;
  fixedLayout = Boolean(view.isFixedLayout);

  annotations = sortAnnotations((await annotationsPromise).map(normalizeAnnotation).filter(Boolean));
  rebuildAnnotationIndex();
  tocEntries = flattenToc(view.book?.toc);
  tocLabels = new Map(tocEntries.filter(item => item.href).map(item => [item.href, item.label]));
  if (!tocEntries.length) {
    tocEntries = (view.book?.sections || []).map((_, index) => ({
      index, href: '', label: '第 ' + (index + 1) + ' 节', depth: 0,
    }));
  }

  // 把目录章节的起始百分比写回资料，项目操作层据此判断“读到章节末尾”。
  async function chapterOutline() {
    const fractions = typeof view.getSectionFractions === 'function' ? view.getSectionFractions() : [];
    const rows = [];
    for (const entry of tocEntries) {
      let index = Number(entry.index);
      if (entry.href) {
        try {
          // MOBI 的 resolveHref 是异步的，统一 await 才能拿到章节索引。
          const resolved = await view.book?.resolveHref?.(entry.href);
          const resolvedIndex = typeof resolved === 'number' ? resolved : resolved?.index;
          if (Number.isFinite(resolvedIndex)) index = resolvedIndex;
        } catch { /* 目录项无法解析时保留原有索引 */ }
      }
      const fraction = fractions[index];
      rows.push({
        chapter: entry.label,
        depth: Number.isFinite(Number(entry.depth)) ? Number(entry.depth) : 0,
        start: Number.isFinite(Number(fraction)) ? Math.round(clamp(Number(fraction) * 100, 0, 100) * 10) / 10 : null,
      });
    }
    return rows;
  }

  if (update) {
    try {
      const outline = await chapterOutline();
      // 等目录写回完成再进入 view.init，避免紧随其后的进度上报覆盖掉 outline。
      if (outline.length) await update({ outline });
    } catch (error) { console.warn('上报电子书目录失败', error); }
  }

  try { shell.navPanel.setToolbar(buildSearchForm()); } catch (error) { console.warn(error); }
  shell.navPanel.setTabs(NAV_TABS);
  setupSettings();
  renderNavContent();
  applyTheme();
  applyLayout({ preserve: false });
  applyPageAnimation();

  stopAppearance = onAppearanceChange(() => {
    if (closed || signal.aborted) return;
    if (preferences.theme === 'auto') applyTheme();
    applyPageAnimation();
  });
  stopReaderSettings = watchReaderSettings(store => {
    if (closed || signal.aborted) return;
    const nextPrefs = resourceId ? readerSettingsFor(store, resourceId) : store.global;
    const nextCustomized = resourceId ? hasResourceReaderSettings(store, resourceId) : false;
    const layoutChanged = nextPrefs.layout !== preferences.layout
      || nextPrefs.margin !== preferences.margin
      || nextPrefs.pageWidth !== preferences.pageWidth
      || nextPrefs.columnGap !== preferences.columnGap;
    preferences = normalizeReaderPreferences(nextPrefs);
    persisted = preferences;
    customized = nextCustomized;
    applyTheme();
    if (!fixedLayout && layoutChanged) applyLayout({ preserve: true });
    applyPageAnimation();
    syncSettingsUI();
  });
  signal.addEventListener('abort', () => {
    try { stopAppearance?.(); } catch { /* ignore */ }
    try { stopReaderSettings?.(); } catch { /* ignore */ }
  }, { once: true });

  try {
    await view.init({ lastLocation: initialPosition || null, showTextStart: true });
  } catch (error) {
    console.warn('恢复阅读位置失败', error);
    if (!signal.aborted) {
      try { await view.init({ showTextStart: true }); }
      catch (second) { fail('打开失败。' + (second?.message || '无法显示书页'), second); return; }
    }
  }
  if (signal.aborted) { cleanup(); return; }
  ready = true;
  shell.setStatus('');
  if (view.lastLocation) updateProgress({ ...view.lastLocation, reason: 'init' });
  syncSettingsUI();

  function flushAndClose() {
    flushProgress();
    flushSettingsSave();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAndClose();
  }, { signal });
  window.addEventListener('pagehide', flushAndClose, { signal });

  function cleanup() {
    if (closed) return;
    closed = true;
    clearTimeout(progressTimer);
    clearTimeout(saveTimer);
    clearTimeout(selectionTimer);
    searchToken++;
    flushProgress();
    flushSettingsSave();
    hideSelectionMenu();
    try { stopAppearance?.(); } catch { /* ignore */ }
    try { stopReaderSettings?.(); } catch { /* ignore */ }
    try {
      shell.setActionHandler(null);
      shell.setShortcutHandler(null);
      shell.setTurnHandler(null);
      shell.onProgressChange(null);
      shell.onPanelChange(null);
    } catch { /* ignore */ }
    if (opened) {
      try { view?.close?.(); } catch (error) { console.warn(error); }
      try { view?.book?.destroy?.(); } catch (error) { console.warn(error); }
    }
  }
  signal.addEventListener('abort', cleanup, { once: true });
}

export default mountBookReader;
