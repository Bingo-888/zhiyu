import { action, empty, heading, html, icon, modal, notice, options, report } from './ui.js';
import { endpoint, presets } from './ai.js';
import {
  APPEARANCE_MODES, MOTION_MODES, currentAppearanceMode, currentMotionMode,
  onAppearanceChange, resolvedAppearance, resolvedMotion, setAppearanceMode, setMotionMode,
} from './appearance.js';
import { motionStatusText } from './motion-state.js';
import { commitChanges, put, readStorageUsage } from './store.js';
import { loadProjectWorkspace } from './project-store.js';
import { cleanupChanges, storageSummary } from './storage.js';
import {
  DEFAULT_PDF_SETTINGS, DEFAULT_READER_PREFERENCES, READER_COLUMN_GAP, READER_FONTS,
  READER_FONT_SIZE, READER_LETTER_SPACING, READER_LAYOUTS, READER_LINE_HEIGHT,
  READER_MARGIN, READER_PAGE_ANIMATIONS, READER_PAGE_WIDTH, READER_PARAGRAPH_SPACING,
  READER_TEXT_ALIGNS, READER_THEMES, READER_THEME_PALETTES, normalizeReaderStore,
  publishReaderSettings, readerFont, readerThemePalette, withGlobalReaderSettings,
  withPdfReaderSettings,
} from './reader-preferences.js';
import {
  APP_VERSION, SETTINGS_CATEGORIES, formatStorageBytes, getSettingsCategory,
  resolveSettingsRoute, settingsCategoryHref, settingsCategorySummaries, storageBreakdown,
} from './settings-model.js';

const WIDE_BREAKPOINT = '(min-width: 720px)';

const APPEARANCE_CARDS = [
  { id: 'auto', label: '跟随系统', detail: '随设备深浅模式自动切换' },
  { id: 'light', label: '浅色', detail: '明亮清透的日间阅读界面' },
  { id: 'dark', label: '深色', detail: '低眩光护眼的夜间界面' },
];

const PDF_MODES = [
  ['continuous', '连续滚动'],
  ['single', '单页'],
];

const PDF_FITS = [
  ['width', '适宽'],
  ['page', '适页（仅单页）'],
];

const STORAGE_ORPHAN_LABELS = [
  ['sources', '资料'],
  ['chapters', '章节'],
  ['taskPoints', '任务点'],
  ['decks', '牌组'],
  ['cards', '卡片'],
  ['quizzes', '测验'],
  ['conversations', '对话'],
  ['messages', '消息'],
  ['annotations', '标注'],
  ['files', '文件'],
];

const LAYOUT_LABELS = new Map(READER_LAYOUTS);

let cachedStorage = null;

function sectionIcon(glyph) {
  return '<span class="tile sm">' + icon(glyph) + '</span>';
}

function detailHeader(category) {
  return '<div class="section-title settings-detail-head"><div class="section-heading">'
    + sectionIcon(category.glyph)
    + '<div><h2>' + html(category.title) + '</h2><p>' + html(category.description) + '</p></div>'
    + '</div></div>';
}

function currentSummaries(state) {
  return settingsCategorySummaries({
    appearancePreference: currentAppearanceMode(),
    resolvedMode: resolvedAppearance().mode,
    motionPreference: currentMotionMode(),
    resolvedMotion: resolvedMotion().motion,
    reader: state.reader,
    profiles: state.profiles,
    storage: cachedStorage,
    version: APP_VERSION,
  });
}

function syncCategorySummaries(root, state) {
  const summaries = currentSummaries(state);
  for (const node of root.querySelectorAll('[data-settings-summary]')) {
    const id = node.dataset.settingsSummary;
    if (id && Object.hasOwn(summaries, id)) node.textContent = summaries[id];
  }
}

function renderCategoryNav(summaries, activeCategory, className) {
  return SETTINGS_CATEGORIES.map(category => {
    const active = category.id === activeCategory;
    return '<a class="row ' + className + '" href="' + html(settingsCategoryHref(category.id)) + '"'
      + ' data-settings-category="' + html(category.id) + '"'
      + (active ? ' aria-current="page"' : '') + '>'
      + sectionIcon(category.glyph)
      + '<span class="row-title"><strong>' + html(category.title) + '</strong>'
      + '<small data-settings-summary="' + html(category.id) + '">' + html(summaries[category.id]) + '</small>'
      + '</span>'
      + '<span class="setting-chevron" aria-hidden="true">' + icon('chevronRight') + '</span>'
      + '</a>';
  }).join('');
}

/* 外观 ------------------------------------------------------------------- */

function appearanceSection() {
  const activeMotion = currentMotionMode();
  return '<section class="surface padded settings-card">'
    + '<div class="appearance-grid" role="group" aria-label="外观模式">'
    + APPEARANCE_CARDS.map(item => '<button type="button" class="appearance-card" data-appearance="'
      + html(item.id) + '" aria-pressed="false">'
      + '<span class="appearance-preview" data-preview="' + html(item.id) + '" aria-hidden="true">'
      + '<span class="preview-rail"></span>'
      + '<span class="preview-canvas"><span class="preview-bar"></span>'
      + '<span class="preview-cards"><span class="preview-card"></span><span class="preview-card short"></span></span>'
      + '</span></span>'
      + '<span class="appearance-card-meta"><strong>' + html(item.label) + '</strong>'
      + '<small>' + html(item.detail) + '</small></span>'
      + '<span class="appearance-check" aria-hidden="true">' + icon('check') + '</span>'
      + '</button>').join('')
    + '</div>'
    + '<p class="muted smaller settings-hint" data-appearance-hint aria-live="polite"></p>'
    + '</section>'
    + '<section class="surface padded settings-card">'
    + '<div class="appearance-motion-row">'
    + '<div class="setting-row-main"><strong>界面动效</strong>'
    + '<small>控制页面转场、弹窗、涟漪与骨架闪光等动态效果</small></div>'
    + '<div class="segmented appearance-motion-control" role="group" aria-label="界面动效">'
    + MOTION_MODES.map(([id, label]) => '<button type="button" class="button small" data-motion-mode="'
      + html(id) + '" aria-pressed="' + String(id === activeMotion) + '">' + html(label) + '</button>').join('')
    + '</div>'
    + '</div>'
    + '<p class="muted smaller settings-hint" data-motion-hint aria-live="polite"></p>'
    + '</section>';
}

function bindAppearance(root, state, signal) {
  const grid = root.querySelector('.appearance-grid');
  const hint = root.querySelector('[data-appearance-hint]');
  const motionGroup = root.querySelector('.appearance-motion-control');
  const motionHint = root.querySelector('[data-motion-hint]');
  if (!grid || !hint) return;
  function syncAppearance() {
    const preference = currentAppearanceMode();
    const { mode } = resolvedAppearance();
    const current = mode === 'dark' ? '深色' : '浅色';
    for (const button of grid.querySelectorAll('[data-appearance]')) {
      button.setAttribute('aria-pressed', String(button.dataset.appearance === preference));
    }
    hint.textContent = preference === 'auto'
      ? '跟随系统，当前为' + current + '。'
      : '始终使用' + current + '。';
    if (motionGroup && motionHint) {
      const { preference: motionPref, systemReduced } = resolvedMotion();
      for (const button of motionGroup.querySelectorAll('[data-motion-mode]')) {
        button.setAttribute('aria-pressed', String(button.dataset.motionMode === motionPref));
      }
      motionHint.textContent = motionStatusText(motionPref, { systemReduced });
    }
    syncCategorySummaries(root, state);
  }
  grid.addEventListener('click', event => {
    const mode = event.target.closest('[data-appearance]')?.dataset.appearance;
    if (!mode) return;
    Promise.resolve(setAppearanceMode(mode)).catch(report);
    syncAppearance();
  }, { signal });
  motionGroup?.addEventListener('click', event => {
    const mode = event.target.closest('[data-motion-mode]')?.dataset.motionMode;
    if (!mode) return;
    Promise.resolve(setMotionMode(mode)).catch(report);
    syncAppearance();
  }, { signal });
  syncAppearance();
  const stopAppearanceSync = onAppearanceChange(() => {
    if (!grid.isConnected) { stopAppearanceSync(); return; }
    syncAppearance();
  });
  signal?.addEventListener('abort', stopAppearanceSync, { once: true });
}

/* 阅读偏好 --------------------------------------------------------------- */

function formatNumberValue(value, unit, digits = 2) {
  const num = Number(value);
  const text = Number.isFinite(num) ? String(Number(num.toFixed(digits))) : '0';
  return text + unit;
}

function settingRow({ title, subtitle = '', control, stacked = false }) {
  return '<div class="setting-row' + (stacked ? ' is-stacked' : '') + '">'
    + '<div class="setting-row-main"><strong>' + html(title) + '</strong>'
    + (subtitle ? '<small>' + html(subtitle) + '</small>' : '') + '</div>'
    + '<div class="setting-row-control">' + control + '</div>'
    + '</div>';
}

function settingSliderField({ name, label, subtitle = '', range, value, step = range.step }) {
  const id = 'reading-field-' + name;
  return '<div class="setting-slider-item">'
    + '<div class="setting-slider-head">'
    + '<label for="' + html(id) + '"><span>' + html(label) + '</span>'
    + (subtitle ? '<small>' + html(subtitle) + '</small>' : '') + '</label>'
    + '<output class="setting-value" for="' + html(id) + '" data-value-for="' + html(name) + '">'
    + html(formatSliderDisplay(name, value)) + '</output>'
    + '</div>'
    + '<input id="' + html(id) + '" class="setting-slider" type="range" name="' + html(name) + '"'
    + ' min="' + range.min + '" max="' + range.max + '" step="' + step + '" value="' + html(String(value)) + '">'
    + '</div>';
}

function segmentedControl(name, ariaLabel, items, active, dataAttr) {
  return '<input type="hidden" name="' + html(name) + '" value="' + html(active) + '">'
    + '<div class="segmented" role="group" aria-label="' + html(ariaLabel) + '">'
    + items.map(([id, label]) => '<button type="button" class="button small" data-' + dataAttr + '="' + html(id)
      + '" aria-pressed="' + String(id === active) + '">' + html(label) + '</button>').join('')
    + '</div>';
}

function themeSwatchControl(activeTheme) {
  return '<input type="hidden" name="theme" value="' + html(activeTheme) + '">'
    + '<div class="reader-theme-swatches" role="group" aria-label="阅读主题">'
    + READER_THEMES.map(([id, label]) => {
      const palette = readerThemePalette(id);
      const swatchStyle = palette
        ? '--swatch-paper:' + palette.paper + ';--swatch-ink:' + palette.ink
        : '';
      return '<button type="button" class="theme-swatch-btn" data-reading-theme="' + html(id) + '"'
        + ' aria-pressed="' + String(id === activeTheme) + '">'
        + '<span class="theme-swatch-dot' + (id === 'auto' ? ' is-auto' : '') + '"'
        + (swatchStyle ? ' style="' + html(swatchStyle) + '"' : '') + ' aria-hidden="true"></span>'
        + '<span>' + html(label) + '</span>'
        + '</button>';
    }).join('')
    + '</div>';
}

function readingSection(state) {
  const reader = normalizeReaderStore(state.reader);
  const global = reader.global;
  const pdf = reader.pdf;
  return '<section class="surface padded settings-card reader-preview-card">'
    + '<div class="reader-preview-head">'
    + '<div class="reader-preview-title"><strong>实时排版预览</strong>'
    + '<span class="muted smaller" data-preview-meta></span></div>'
    + '<span class="save-status muted smaller" data-reader-save-status aria-live="polite">修改后自动保存</span>'
    + '</div>'
    + '<div class="reader-preview-page" data-reader-preview>'
    + '<h3>第一章 静夜与思考</h3>'
    + '<p>知屿是一款以项目为边界的本地学习工具。合理的字号、行高与段间距能让长时间阅读保持轻松与专注，也方便你在纸面色板间找到舒适的对比度。</p>'
    + '<p>拖动下方滑块可实时观察版式变化；单本书在阅读器内保存的独立设置不会被这里的全局默认值覆盖。</p>'
    + '</div>'
    + '</section>'
    + '<form class="form reader-settings-form" novalidate>'
    + '<section class="surface setting-group">'
    + '<h3 class="setting-group-title">字体与主题</h3>'
    + settingRow({
      title: '阅读字体',
      subtitle: '用于电子书正文的默认字体族',
      control: '<select name="fontFamily" aria-label="阅读字体">'
        + options(READER_FONTS.map(font => [font.id, font.label]), global.fontFamily) + '</select>',
    })
    + '<div class="setting-row is-stacked">'
    + settingSliderField({
      name: 'fontSize',
      label: '字号',
      range: READER_FONT_SIZE,
      value: global.fontSize,
    })
    + '</div>'
    + settingRow({
      title: '阅读主题',
      subtitle: '选择默认纸面与文字配色',
      stacked: true,
      control: themeSwatchControl(global.theme),
    })
    + '</section>'
    + '<section class="surface setting-group">'
    + '<h3 class="setting-group-title">版面与间距</h3>'
    + '<div class="reading-sliders-grid">'
    + settingSliderField({
      name: 'lineHeight',
      label: '行高',
      range: READER_LINE_HEIGHT,
      value: global.lineHeight,
      step: 0.05,
    })
    + settingSliderField({
      name: 'paragraphSpacing',
      label: '段间距',
      range: READER_PARAGRAPH_SPACING,
      value: global.paragraphSpacing,
    })
    + settingSliderField({
      name: 'letterSpacing',
      label: '字间距',
      range: READER_LETTER_SPACING,
      value: global.letterSpacing,
    })
    + settingSliderField({
      name: 'margin',
      label: '页边距',
      range: READER_MARGIN,
      value: global.margin,
    })
    + '</div>'
    + '</section>'
    + '<section class="surface setting-group">'
    + '<h3 class="setting-group-title">页面与对齐</h3>'
    + '<div class="reading-sliders-grid">'
    + settingSliderField({
      name: 'pageWidth',
      label: '版心宽度',
      range: READER_PAGE_WIDTH,
      value: global.pageWidth,
    })
    + settingSliderField({
      name: 'columnGap',
      label: '栏间距',
      subtitle: '双栏阅读时两栏之间的间隔比例',
      range: READER_COLUMN_GAP,
      value: global.columnGap,
    })
    + '</div>'
    + settingRow({
      title: '阅读布局',
      subtitle: '控制电子书翻页与滚动方式',
      control: segmentedControl('layout', '阅读布局', READER_LAYOUTS, global.layout, 'reading-layout'),
    })
    + settingRow({
      title: '翻页动画',
      subtitle: '控制电子书与 PDF 单页翻页过渡；减弱动效时自动关闭',
      control: segmentedControl(
        'pageAnimation',
        '翻页动画',
        READER_PAGE_ANIMATIONS,
        global.pageAnimation,
        'reading-page-animation',
      ),
    })
    + settingRow({
      title: '对齐方式',
      subtitle: '两端对齐适合中文长文阅读',
      control: segmentedControl('textAlign', '对齐方式', READER_TEXT_ALIGNS, global.textAlign, 'reading-align'),
    })
    + '</section>'
    + '<section class="surface setting-group">'
    + '<h3 class="setting-group-title">PDF 默认设置</h3>'
    + settingRow({
      title: '阅读模式',
      subtitle: '新打开 PDF 时默认使用的滚动或分页方式',
      control: segmentedControl('pdfMode', 'PDF 阅读模式', PDF_MODES, pdf.mode || DEFAULT_PDF_SETTINGS.mode, 'pdf-mode'),
    })
    + settingRow({
      title: '默认缩放',
      subtitle: '「适页」仅在单页模式生效；连续滚动始终适宽',
      control: segmentedControl('pdfFit', 'PDF 默认缩放', PDF_FITS, pdf.fit || DEFAULT_PDF_SETTINGS.fit, 'pdf-fit'),
    })
    + '</section>'
    + '<p class="error-text" role="alert" hidden></p>'
    + '</form>';
}

function formatSliderDisplay(name, value) {
  const num = Number(value);
  if (name === 'fontSize' || name === 'margin' || name === 'pageWidth') return Math.round(num) + ' px';
  if (name === 'columnGap') return Math.round(num) + '%';
  if (name === 'lineHeight') return formatNumberValue(num, ' 倍', 2);
  if (name === 'paragraphSpacing') return formatNumberValue(num, ' em', 1);
  if (name === 'letterSpacing') return formatNumberValue(num, ' em', 3);
  return String(value);
}

function bindReadingPreferences(root, state, refresh, signal) {
  const form = root.querySelector('.reader-settings-form');
  const preview = root.querySelector('[data-reader-preview]');
  const previewMeta = root.querySelector('[data-preview-meta]');
  const saveStatus = root.querySelector('[data-reader-save-status]');
  const errorBox = form?.querySelector('[role="alert"]');
  const resetButton = root.querySelector('[data-command="reset-reader-preferences"]');

  if (resetButton) {
    resetButton.onclick = () => modal(
      '恢复默认偏好',
      '<p>将把全局电子书排版与 PDF 默认设置恢复为初始值。</p>'
        + '<p class="muted smaller">单本书在阅读器中保存的独立排版设置不受影响。</p>',
      '恢复默认',
      async () => {
        const current = normalizeReaderStore(state.reader);
        const next = {
          ...current,
          global: { ...DEFAULT_READER_PREFERENCES },
          pdf: { ...DEFAULT_PDF_SETTINGS },
        };
        await put('settings', 'reader', next);
        state.reader = next;
        publishReaderSettings(next);
        notice('已恢复默认阅读偏好');
        refresh();
      },
    );
  }

  if (!form || !preview) return;

  function readFormStore() {
    const values = new FormData(form);
    const reader = normalizeReaderStore(state.reader);
    const numeric = (name, fallback) => {
      const raw = values.get(name);
      if (raw === null || raw === undefined || String(raw).trim() === '') return fallback;
      const parsed = Number(raw);
      return Number.isFinite(parsed) ? parsed : fallback;
    };
    const withGlobal = withGlobalReaderSettings(state.reader, {
      fontFamily: values.get('fontFamily'),
      fontSize: numeric('fontSize', reader.global.fontSize),
      layout: values.get('layout'),
      theme: values.get('theme'),
      lineHeight: numeric('lineHeight', reader.global.lineHeight),
      paragraphSpacing: numeric('paragraphSpacing', reader.global.paragraphSpacing),
      letterSpacing: numeric('letterSpacing', reader.global.letterSpacing),
      margin: numeric('margin', reader.global.margin),
      pageWidth: numeric('pageWidth', reader.global.pageWidth),
      columnGap: numeric('columnGap', reader.global.columnGap),
      textAlign: values.get('textAlign'),
      pageAnimation: values.get('pageAnimation'),
    });
    return withPdfReaderSettings(withGlobal, {
      mode: values.get('pdfMode'),
      fit: values.get('pdfFit'),
    });
  }

  function updatePreview({ syncSliders = false } = {}) {
    const next = readFormStore();
    const prefs = next.global;
    const palette = prefs.theme === 'auto'
      ? (resolvedAppearance().mode === 'dark' ? READER_THEME_PALETTES.dark : READER_THEME_PALETTES.light)
      : (readerThemePalette(prefs.theme) || READER_THEME_PALETTES.light);
    const font = readerFont(prefs);
    preview.style.setProperty('--preview-bg', palette.paper);
    preview.style.setProperty('--preview-fg', palette.ink);
    preview.style.setProperty('--preview-font', font.family);
    preview.style.setProperty('--preview-size', prefs.fontSize + 'px');
    preview.style.setProperty('--preview-lh', String(prefs.lineHeight));
    preview.style.setProperty('--preview-p-gap', prefs.paragraphSpacing + 'em');
    preview.style.setProperty('--preview-tracking', prefs.letterSpacing + 'em');
    preview.style.setProperty('--preview-align', prefs.textAlign);
    if (previewMeta) {
      const layoutLabel = LAYOUT_LABELS.get(prefs.layout) || '单栏';
      previewMeta.textContent = font.label + ' · ' + prefs.fontSize + ' px · ' + layoutLabel;
    }
    for (const input of form.querySelectorAll('input[type="range"]')) {
      const normalizedValue = prefs[input.name];
      if (syncSliders && normalizedValue !== undefined) input.value = String(normalizedValue);
      const output = form.querySelector('[data-value-for="' + input.name + '"]');
      if (output) output.textContent = formatSliderDisplay(input.name, normalizedValue ?? input.value);
    }
    return next;
  }

  let saveTimer = 0;
  let saveSeq = 0;

  async function persistPreferences({ silent = false } = {}) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = 0;
    }
    const seq = ++saveSeq;
    const previous = state.reader;
    const next = readFormStore();
    // 同步更新内存状态，避免窗口跨断点缩放或快速离开时重渲染读到旧值。
    state.reader = next;
    if (!silent && saveStatus && saveStatus.isConnected) {
      saveStatus.textContent = '正在保存…';
    }
    if (errorBox) errorBox.hidden = true;
    try {
      await put('settings', 'reader', next);
      publishReaderSettings(next);
      if (!signal?.aborted && root.isConnected) {
        syncCategorySummaries(root, state);
      }
      if (!silent && seq === saveSeq && !signal?.aborted && saveStatus?.isConnected) {
        saveStatus.textContent = '已自动保存';
      }
    } catch (failure) {
      state.reader = previous;
      if (!silent && !signal?.aborted && errorBox?.isConnected) {
        errorBox.textContent = failure.message;
        errorBox.hidden = false;
      }
      if (!silent && seq === saveSeq && !signal?.aborted && saveStatus?.isConnected) {
        saveStatus.textContent = '保存失败';
      }
    }
  }

  function scheduleDebouncedSave() {
    if (saveTimer) clearTimeout(saveTimer);
    if (saveStatus && saveStatus.isConnected) saveStatus.textContent = '待保存…';
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      persistPreferences();
    }, 200);
  }

  function bindSegmentedGroup(attr, inputName) {
    for (const button of form.querySelectorAll('[data-' + attr + ']')) {
      button.addEventListener('click', () => {
        const value = button.dataset[attr.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())];
        if (!value) return;
        const hidden = form.querySelector('input[name="' + inputName + '"]');
        if (hidden) hidden.value = value;
        for (const sibling of form.querySelectorAll('[data-' + attr + ']')) {
          sibling.setAttribute('aria-pressed', String(sibling === button));
        }
        updatePreview();
        persistPreferences();
      }, { signal });
    }
  }

  bindSegmentedGroup('reading-theme', 'theme');
  bindSegmentedGroup('reading-layout', 'layout');
  bindSegmentedGroup('reading-page-animation', 'pageAnimation');
  bindSegmentedGroup('reading-align', 'textAlign');
  bindSegmentedGroup('pdf-mode', 'pdfMode');
  bindSegmentedGroup('pdf-fit', 'pdfFit');

  const fontSelect = form.querySelector('select[name="fontFamily"]');
  fontSelect?.addEventListener('change', () => {
    updatePreview();
    persistPreferences();
  }, { signal });

  for (const slider of form.querySelectorAll('input[type="range"]')) {
    slider.addEventListener('input', () => {
      updatePreview();
      scheduleDebouncedSave();
    }, { signal });
    slider.addEventListener('change', () => {
      updatePreview({ syncSliders: true });
      if (saveTimer) persistPreferences();
    }, { signal });
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    persistPreferences();
  }, { signal });

  const stopAppearanceSync = onAppearanceChange(() => {
    if (!preview.isConnected) { stopAppearanceSync(); return; }
    updatePreview();
  });

  if (signal) {
    signal.addEventListener('abort', () => {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = 0;
        persistPreferences({ silent: true });
      }
      stopAppearanceSync();
    }, { once: true });
  }

  updatePreview();
}

/* 模型接口 --------------------------------------------------------------- */

function copyProfile(profile) {
  return profile.remember ? { ...profile } : { ...profile, key: '', speechKey: '' };
}

function profileStatusBadges(profile) {
  const protocolLabel = presets[profile.kind]?.label || 'OpenAI 兼容';
  const keySaved = Boolean(profile.remember && profile.key);
  const speechConfigured = Boolean(profile.speechModel || profile.speechEndpoint);
  return '<span class="api-badges">'
    + '<span class="setting-badge">' + html(protocolLabel) + '</span>'
    + '<span class="setting-badge' + (keySaved ? ' is-active' : '') + '">'
    + (keySaved ? '已保存本机密钥' : '未保存本机密钥') + '</span>'
    + '<span class="setting-badge' + (speechConfigured ? ' is-active' : '') + '">'
    + (speechConfigured
      ? ('已配置视频转写' + (profile.speechModel ? ' · ' + html(profile.speechModel) : ''))
      : '未配置视频转写')
    + '</span>'
    + '</span>';
}

function modelsSection(state) {
  if (!state.profiles.length) {
    return empty(
      '还没有配置模型接口',
      '点击「添加 API」配置大模型或视频转写接口，即可在项目中使用 AI 学习助手。',
      'ai',
    );
  }
  return '<section class="surface list settings-card api-list">'
    + state.profiles.map(profile => '<div class="row">'
      + '<span class="tile">' + icon('ai') + '</span>'
      + '<button class="row-title" type="button" data-edit="' + html(profile.id) + '">'
      + '<strong>' + html(profile.name) + '</strong>'
      + '<small>' + html(profile.model) + '</small>'
      + profileStatusBadges(profile)
      + '</button>'
      + '<button class="button danger small" type="button" data-remove="' + html(profile.id) + '">移除</button>'
      + '</div>').join('')
    + '</section>';
}

function profileEditor(state, refresh, profile) {
  const initial = profile || { kind: 'compatible', endpoint: presets.compatible.endpoint };
  modal(profile ? '编辑模型接口' : '添加模型接口',
    '<label>名称<input name="name" required maxlength="60" value="' + html(initial.name) + '" placeholder="例如我的模型"></label>'
    + '<label>协议<select name="kind">' + options(Object.entries(presets).map(([id, item]) => [id, item.label]), initial.kind)
    + '</select></label><label>API 基础地址<input type="url" name="endpoint" required value="' + html(initial.endpoint) + '"></label>'
    + '<label>模型名称<input name="model" required value="' + html(initial.model) + '" placeholder="填写厂商提供的模型 ID"></label>'
    + '<label>API 密钥<input type="password" autocomplete="off" name="key" value="' + html(initial.key) + '"></label>'
    + '<label class="check"><input type="checkbox" name="remember" ' + (initial.remember ? 'checked' : '')
    + '> 在本机保存密钥</label>'
    + '<details><summary>视频转写接口</summary><div class="form" style="margin-top:12px">'
    + '<label>转写 API 基础地址<input name="speechEndpoint" type="url" value="' + html(initial.speechEndpoint) + '"></label>'
    + '<label>转写模型名称<input name="speechModel" value="' + html(initial.speechModel) + '"></label>'
    + '<label>转写 API 密钥<input type="password" name="speechKey" autocomplete="off" value="' + html(initial.speechKey) + '"></label>'
    + '<p class="muted smaller">转写使用 OpenAI 兼容的音频接口。为其他厂商的模型配置转写时，请另填对应地址和密钥。</p>'
    + '</div></details>',
    '保存接口',
    async values => {
      const address = endpoint(values.get('endpoint').trim());
      const kind = values.get('kind');
      const speechAddress = values.get('speechEndpoint').trim();
      const speechModel = values.get('speechModel').trim();
      if (speechModel && !speechAddress && kind !== 'compatible') throw new Error('请为转写服务填写独立的 API 地址');
      const next = {
        id: profile?.id || crypto.randomUUID(),
        name: values.get('name').trim(),
        kind,
        endpoint: address,
        model: values.get('model').trim(),
        key: values.get('key').trim(),
        remember: values.has('remember'),
        speechEndpoint: speechAddress ? endpoint(speechAddress) : '',
        speechModel,
        speechKey: values.get('speechKey').trim(),
      };
      if (!next.name || !next.model) throw new Error('请填写接口名称和模型名称');
      const profiles = profile
        ? state.profiles.map(item => item.id === profile.id ? next : item)
        : [...state.profiles, next];
      await put('settings', 'profiles', profiles.map(copyProfile));
      state.profiles = profiles;
      refresh();
      notice('已保存模型接口');
    });
  const dialog = document.getElementById('dialog');
  dialog.querySelector('[name=kind]').onchange = event => {
    dialog.querySelector('[name=endpoint]').value = presets[event.target.value].endpoint;
    dialog.querySelector('[name=key]').value = '';
  };
}

function bindModels(root, state, refresh) {
  for (const button of root.querySelectorAll('[data-command="add-profile"]')) {
    button.onclick = () => profileEditor(state, refresh);
  }
  for (const button of root.querySelectorAll('[data-edit]')) {
    button.onclick = () => profileEditor(state, refresh, state.profiles.find(item => item.id === button.dataset.edit));
  }
  for (const button of root.querySelectorAll('[data-remove]')) {
    button.onclick = () => modal(
      '移除模型接口',
      '<p>此配置和保存的 API 密钥会从知屿中移除。</p>',
      '移除',
      async () => {
        const next = state.profiles.filter(item => item.id !== button.dataset.remove);
        await put('settings', 'profiles', next.filter(Boolean).map(copyProfile));
        state.profiles = next;
        refresh();
        notice('已移除接口');
      },
    );
  }
}

/* 本地存储 --------------------------------------------------------------- */

function orphanBreakdown(orphans) {
  return STORAGE_ORPHAN_LABELS
    .filter(([key]) => Number(orphans?.counts?.[key]) > 0)
    .map(([key, label]) => '<li>' + label + ' ' + orphans.counts[key] + ' 项</li>')
    .join('');
}

function storageProportionMarkup(summary) {
  const breakdown = storageBreakdown(summary);
  const quotaNote = breakdown.quotaBytes > 0
    ? '<span class="muted smaller">估算总量 ' + html(formatStorageBytes(breakdown.quotaBytes))
      + ' · 已占 ' + breakdown.quotaPercent + '%'
      + (breakdown.overQuota ? '（超出配额）' : '') + '</span>'
    : '';
  const barSegments = breakdown.empty
    ? '<span class="storage-bar-empty"></span>'
    : breakdown.segments
      .filter(segment => segment.bytes > 0)
      .map(segment => '<span class="storage-bar-seg is-' + html(segment.id)
        + '" style="width:' + segment.percent + '%" title="'
        + html(segment.label + ' ' + formatStorageBytes(segment.bytes) + ' (' + segment.percent + '%)')
        + '"></span>')
      .join('');
  const legend = '<ul class="storage-legend">'
    + breakdown.segments.map(segment => '<li class="storage-legend-item">'
      + '<span class="storage-dot is-' + html(segment.id) + '" aria-hidden="true"></span>'
      + '<span class="storage-legend-label">' + html(segment.label) + '</span>'
      + '<span class="storage-legend-value">' + html(formatStorageBytes(segment.bytes))
      + ' · ' + segment.percent + '%</span>'
      + '</li>').join('')
    + '</ul>';
  return '<p class="storage-total"><strong>' + html(formatStorageBytes(summary.usageBytes))
    + '</strong><span class="muted smaller">已用空间</span>' + quotaNote + '</p>'
    + '<div class="storage-bar" role="img" aria-label="存储空间分布">' + barSegments + '</div>'
    + legend;
}

function storageMarkup(summary) {
  const { counts, files, orphans } = summary;
  const stats = '<dl class="stat-grid storage-stats">'
    + '<div class="stat"><dt>项目资料</dt><dd>' + counts.sources + ' 份 · ' + formatStorageBytes(files.sources.bytes) + '</dd></div>'
    + '<div class="stat"><dt>封面缩略图</dt><dd>' + files.covers.count + ' 张 · '
    + formatStorageBytes(files.covers.bytes) + '</dd></div>'
    + '<div class="stat"><dt>学习记录</dt><dd>' + counts.projects + ' 个项目 · '
    + counts.chapters + ' 个章节 · ' + counts.taskPoints + ' 个任务点</dd></div>'
    + '<div class="stat"><dt>卡片与测验</dt><dd>' + counts.cards + ' 张卡片 · '
    + counts.questions + ' 道题 · ' + counts.attempts + ' 次作答</dd></div>'
    + '<div class="stat"><dt>AI 对话</dt><dd>' + counts.conversations + ' 条对话 · '
    + counts.messages + ' 条消息</dd></div>'
    + '<div class="stat"><dt>阅读标注</dt><dd>' + counts.annotations + ' 条</dd></div>'
    + '</dl>';
  const residue = orphans.total > 0
    ? '<div class="storage-residue">'
      + '<p class="error-text">发现 ' + orphans.total + ' 项残留数据'
      + (orphans.bytes > 0 ? '，清理后可释放约 ' + formatStorageBytes(orphans.bytes) : '')
      + '。</p>'
      + '<ul class="storage-orphan-list">' + orphanBreakdown(orphans) + '</ul>'
      + action('清理残留', 'cleanup-storage', 'danger small', 'trash')
      + '</div>'
    : '<p class="muted smaller">没有发现已删除项目遗留的数据。</p>';
  return storageProportionMarkup(summary) + stats + residue;
}

function bindStorageActions(root, summary, state, refresh) {
  const button = root.querySelector('[data-command="cleanup-storage"]');
  if (!button) return;
  button.onclick = () => modal(
    '清理存储残留',
    '<p>将删除以下不属于任何现存项目的数据：</p>'
      + '<ul class="storage-orphan-list">' + orphanBreakdown(summary.orphans) + '</ul>'
      + '<p class="muted smaller">只清理残留记录、旧文件与失去归属的标注，现有项目的资料、卡片与对话不受影响。</p>',
    '清理',
    async () => {
      const changes = cleanupChanges(summary.orphans);
      await commitChanges(changes);
      // 清理可能删掉别的页面还在引用的悬空记录，重新载入工作区让内存状态与存储一致。
      Object.assign(state, await loadProjectWorkspace());
      cachedStorage = null;
      notice('已清理 ' + summary.orphans.total + ' 项残留数据');
      refresh();
    },
    { danger: true },
  );
}

function storageSection() {
  const body = cachedStorage && !cachedStorage.error
    ? storageMarkup(cachedStorage)
    : '<p class="muted smaller">正在统计存储用量…</p>';
  return '<section class="surface padded settings-card storage-card">'
    + '<div data-storage-body aria-live="polite">' + body + '</div>'
    + '</section>';
}

function bindStorageRefresh(root, state, refresh, signal) {
  const storageBody = root.querySelector('[data-storage-body]');
  if (storageBody && cachedStorage && !cachedStorage.error) {
    bindStorageActions(storageBody, cachedStorage, state, refresh);
  }
  readStorageUsage().then(usage => {
    if (signal?.aborted || !root.isConnected) return;
    const summary = storageSummary(usage);
    cachedStorage = summary;
    syncCategorySummaries(root, state);
    if (storageBody?.isConnected) {
      storageBody.innerHTML = storageMarkup(summary);
      bindStorageActions(storageBody, summary, state, refresh);
    }
  }).catch(error => {
    if (signal?.aborted || !root.isConnected) return;
    cachedStorage = { error: true };
    syncCategorySummaries(root, state);
    if (storageBody?.isConnected) {
      storageBody.innerHTML = '<p class="error-text" role="alert">'
        + html(error.message || '无法读取存储用量') + '</p>';
    }
  });
}

/* 关于与许可 ------------------------------------------------------------- */

function aboutSection() {
  return '<section class="surface padded settings-card about-card">'
    + '<div class="about-brand">'
    + '<span class="brand-mark" aria-hidden="true"></span>'
    + '<div><h2>知屿</h2><p class="muted smaller">ZHIYU · 离线本地学习应用</p></div>'
    + '</div>'
    + '<dl class="stat-grid">'
    + '<div class="stat"><dt>当前版本</dt><dd>v' + html(APP_VERSION) + '</dd></div>'
    + '<div class="stat"><dt>定位说明</dt><dd>离线优先、本地存储的项目制学习平台</dd></div>'
    + '</dl>'
    + '<p class="muted smaller about-note">所有学习资料、抽认卡、测验与对话都保存在本机 IndexedDB，不联网检查更新；仅在你主动使用 AI 功能时向你配置的接口发送请求。</p>'
    + '</section>'
    + '<section class="surface padded settings-card license-card">'
    + '<div class="section-title"><div class="section-heading">' + sectionIcon('info')
    + '<div><h2>开源许可证</h2><p>知屿基于 MIT 协议发布，并包含第三方开源组件许可声明。</p></div>'
    + '</div></div>'
    + '<div class="actions">'
    + action('查看许可证', 'view-licenses', 'soft small', 'book')
    + '<a class="button small has-icon" href="./OPEN-SOURCE-LICENSES.txt" download>'
    + icon('download') + '<span class="action-label">下载许可证</span></a>'
    + '</div>'
    + '</section>';
}

function bindAbout(root, signal) {
  const button = root.querySelector('[data-command="view-licenses"]');
  if (!button) return;
  button.onclick = async () => {
    modal(
      '开源许可证',
      '<div class="license-viewer-wrap" data-license-viewer><p class="muted smaller">正在加载许可证文本…</p></div>',
      '',
      null,
      { closeOnly: true },
    );
    const dialog = document.getElementById('dialog');
    const viewer = dialog?.querySelector('[data-license-viewer]');
    if (!viewer) return;
    try {
      const response = await fetch('./OPEN-SOURCE-LICENSES.txt', { signal });
      if (signal?.aborted || !dialog.open || !viewer.isConnected) return;
      const contentType = response.headers.get('content-type') || '';
      const text = await response.text();
      if (signal?.aborted || !dialog.open || !viewer.isConnected) return;
      if (!response.ok || contentType.includes('text/html') || text.trimStart().startsWith('<!doctype html')) {
        viewer.innerHTML = '<p class="muted smaller">当前运行环境未生成打包许可证文件，请构建后查看或点击「下载许可证」。</p>';
        return;
      }
      const pre = document.createElement('pre');
      pre.className = 'license-viewer';
      pre.textContent = text;
      viewer.replaceChildren(pre);
    } catch (error) {
      if (error?.name === 'AbortError' || !dialog.open || !viewer.isConnected) return;
      viewer.innerHTML = '<p class="error-text" role="alert">'
        + html(error?.message || '无法加载许可证文本') + '</p>';
    }
  };
}

/* 主视图与响应式布局 ----------------------------------------------------- */

const CATEGORY_SECTIONS = {
  appearance: {
    action: () => '',
    render: () => appearanceSection(),
    bind: (root, state, _refresh, signal) => bindAppearance(root, state, signal),
  },
  reading: {
    action: () => action('恢复默认偏好', 'reset-reader-preferences', '', 'refresh'),
    render: state => readingSection(state),
    bind: (root, state, refresh, signal) => bindReadingPreferences(root, state, refresh, signal),
  },
  models: {
    action: () => action('添加 API', 'add-profile', 'primary', 'plus'),
    render: state => modelsSection(state),
    bind: (root, state, refresh) => bindModels(root, state, refresh),
  },
  storage: {
    action: () => '',
    render: () => storageSection(),
    bind: null,
  },
  about: {
    action: () => '',
    render: () => aboutSection(),
    bind: (root, _state, _refresh, signal) => bindAbout(root, signal),
  },
};

function renderCategorySection(categoryId, state) {
  return (CATEGORY_SECTIONS[categoryId] || CATEGORY_SECTIONS.appearance).render(state);
}

function bindCategorySection(root, categoryId, state, refresh, signal) {
  (CATEGORY_SECTIONS[categoryId] || CATEGORY_SECTIONS.appearance).bind?.(root, state, refresh, signal);
  bindStorageRefresh(root, state, refresh, signal);
}

export function settingsView(content, state, refresh, signal, rawCategory = '') {
  const wideMedia = typeof matchMedia === 'function' ? matchMedia(WIDE_BREAKPOINT) : null;
  const wide = Boolean(wideMedia?.matches);
  const resolved = resolveSettingsRoute(rawCategory, { wide });
  const summaries = currentSummaries(state);

  if (wideMedia) {
    wideMedia.addEventListener('change', () => {
      if (signal?.aborted || !content.isConnected) return;
      refresh();
    }, { signal });
  }

  if (resolved.mode === 'hub') {
    content.innerHTML = '<div class="page settings-page">'
      + heading('设置', '管理外观、阅读排版、模型接口与本地存储。')
      + '<nav class="surface list settings-hub" aria-label="设置分类">'
      + renderCategoryNav(summaries, '', 'settings-hub-item')
      + '</nav>'
      + '</div>';
    bindStorageRefresh(content, state, refresh, signal);
    return;
  }

  if (resolved.mode === 'detail') {
    const category = getSettingsCategory(resolved.category);
    const handler = CATEGORY_SECTIONS[category.id] || CATEGORY_SECTIONS.appearance;
    const backLink = '<div class="project-back"><a class="button ghost small" href="#settings">'
      + icon('chevronLeft') + '<span>设置</span></a></div>';
    content.innerHTML = '<div class="page settings-page settings-subpage" data-settings-panel="'
      + html(category.id) + '">'
      + heading(category.title, category.description, handler.action(), backLink)
      + renderCategorySection(category.id, state)
      + '</div>';
    bindCategorySection(content, category.id, state, refresh, signal);
    return;
  }

  const category = getSettingsCategory(resolved.category);
  const handler = CATEGORY_SECTIONS[category.id] || CATEGORY_SECTIONS.appearance;
  const existingPage = content.querySelector('.settings-page:not(.settings-subpage)');
  const existingLayout = existingPage?.querySelector('.settings-layout');
  const existingDetail = existingLayout?.querySelector('.settings-detail');
  if (existingLayout && existingDetail) {
    const head = existingPage.querySelector('.page-heading');
    if (head) {
      const existingActions = head.querySelector('.actions');
      const nextActions = handler.action();
      if (nextActions) {
        if (existingActions) existingActions.innerHTML = nextActions;
        else head.insertAdjacentHTML('beforeend', '<div class="actions">' + nextActions + '</div>');
      } else {
        existingActions?.remove();
      }
    }
    for (const item of existingLayout.querySelectorAll('.settings-nav-item')) {
      if (item.dataset.settingsCategory === category.id) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    syncCategorySummaries(content, state);
    const categoryChanged = existingDetail.dataset.settingsPanel !== category.id;
    existingDetail.dataset.settingsPanel = category.id;
    existingDetail.innerHTML = detailHeader(category) + renderCategorySection(category.id, state);
    bindCategorySection(content, category.id, state, refresh, signal);
    return { reused: true, categoryChanged, detailElement: existingDetail };
  }

  content.innerHTML = '<div class="page settings-page">'
    + heading('设置', '管理外观、阅读排版、模型接口与本地存储。', handler.action())
    + '<div class="settings-layout">'
    + '<nav class="surface list settings-nav" aria-label="设置分类">'
    + renderCategoryNav(summaries, category.id, 'settings-nav-item')
    + '</nav>'
    + '<div class="settings-detail" data-settings-panel="' + html(category.id) + '">'
    + detailHeader(category)
    + renderCategorySection(category.id, state)
    + '</div>'
    + '</div>'
    + '</div>';
  bindCategorySection(content, category.id, state, refresh, signal);
  return { reused: false, categoryChanged: false, detailElement: content.querySelector('.settings-detail') };
}
