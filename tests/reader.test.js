import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANNOTATION_TYPES, HIGHLIGHT_COLORS, annotationColor, createAnnotation, findBookmark,
  groupAnnotations, normalizeAnnotation, sortAnnotations,
} from '../src/reader/annotations.js';
import {
  READER_PAGE_ANIMATIONS, READER_THEME_PALETTES, hasResourceReaderSettings,
  normalizeReaderPreferences, normalizeReaderStore, readerSettingsFor,
  readerStyleText, readerThemePalette, resolveReaderPageAnimation,
  withGlobalReaderSettings, withPdfReaderSettings, withReaderUi,
  withResourceReaderSettings, withoutResourceReaderSettings,
} from '../src/reader-preferences.js';

test('标注归一化校验类型、位置、颜色、长度与未知字段', () => {
  assert.deepEqual(normalizeAnnotation({
    id: 'a', resourceId: 'r', type: 'bookmark', cfi: 'epubcfi(/6/4)', chapter: '第一章',
    percent: 12.345, createdAt: 1, updatedAt: 2, unknown: '丢弃',
  }), {
    id: 'a', resourceId: 'r', type: 'bookmark', cfi: 'epubcfi(/6/4)', page: null,
    chapter: '第一章', excerpt: '', note: '', color: '', percent: 12.35,
    createdAt: 1, updatedAt: 2,
  });
  const pdfBookmark = normalizeAnnotation({ id: 'p', resourceId: 'r', type: 'bookmark', page: '7', percent: 5 });
  assert.equal(pdfBookmark.page, 7);
  assert.equal(pdfBookmark.cfi, '');
  assert.equal(normalizeAnnotation({ id: 'x', resourceId: 'r', type: 'bookmark' }), null);
  assert.equal(normalizeAnnotation({ id: 'x', resourceId: 'r', type: 'highlight', cfi: 'cfi' }), null);

  const highlight = normalizeAnnotation({
    id: 'h', resourceId: 'r', type: 'highlight', cfi: 'cfi', color: 'blue',
    page: 9, note: '备注', percent: 150,
  });
  assert.equal(highlight.color, 'blue');
  assert.equal(highlight.page, null);
  assert.equal(highlight.percent, 100);
  assert.equal(highlight.note, '备注');
  assert.equal(normalizeAnnotation({ id: 'h2', resourceId: 'r', type: 'highlight', cfi: 'cfi', color: 'orange' }), null);
  assert.equal(normalizeAnnotation({ id: 'n', resourceId: 'r', type: 'note', cfi: 'cfi', note: '   ' }), null);

  const note = normalizeAnnotation({
    id: 'n2', resourceId: 'r', type: 'note', cfi: 'cfi', note: ' 笔记 ', color: 'pink', page: 3,
  });
  assert.equal(note.note, '笔记');
  assert.equal(note.color, '');
  assert.equal(note.page, null);
  assert.equal(normalizeAnnotation({ id: '', resourceId: 'r', type: 'bookmark', cfi: 'x' }), null);
  assert.equal(normalizeAnnotation({ id: 'i', resourceId: '', type: 'bookmark', cfi: 'x' }), null);
  assert.equal(normalizeAnnotation({ id: 'i', resourceId: 'r', type: 'unknown', cfi: 'x' }), null);
  assert.equal(normalizeAnnotation(null), null);
});

test('标注截断章节、摘录、笔记，并补齐时间戳', () => {
  const before = Date.now();
  const record = normalizeAnnotation({
    id: 't', resourceId: 'r', type: 'note', cfi: 'x',
    note: '笔'.repeat(4100), excerpt: '摘'.repeat(600), chapter: '章'.repeat(300),
  });
  assert.equal(record.note.length, 4000);
  assert.equal(record.excerpt.length, 500);
  assert.equal(record.chapter.length, 240);
  assert.equal(record.updatedAt, record.createdAt);
  assert.ok(record.createdAt >= before);

  const timed = normalizeAnnotation({
    id: 't2', resourceId: 'r', type: 'bookmark', cfi: 'x', createdAt: 100, updatedAt: 50,
  });
  assert.equal(timed.createdAt, 100);
  assert.equal(timed.updatedAt, 50);
});

test('标注按百分比、页码、创建时间排序并分组', () => {
  const records = [
    { id: 'c', type: 'bookmark', percent: 40, page: 5, createdAt: 3 },
    { id: 'a', type: 'highlight', percent: 10, page: null, createdAt: 2 },
    { id: 'b', type: 'note', percent: 40, page: null, createdAt: 1 },
    { id: 'd', type: 'bookmark', percent: 40, page: 2, createdAt: 1 },
    { id: 'e', type: 'bookmark', percent: 5, page: 9, createdAt: 9 },
  ];
  assert.deepEqual(sortAnnotations(records).map(record => record.id), ['e', 'a', 'b', 'd', 'c']);
  assert.equal(records[0].id, 'c');
  const groups = groupAnnotations(records);
  assert.deepEqual(groups.bookmarks.map(record => record.id), ['e', 'd', 'c']);
  assert.deepEqual(groups.highlights.map(record => record.id), ['a']);
  assert.deepEqual(groups.notes.map(record => record.id), ['b']);
  assert.deepEqual(groupAnnotations(undefined), { bookmarks: [], highlights: [], notes: [] });
});

test('书签查重按电子书 CFI 或 PDF 页码匹配', () => {
  const list = [
    { id: 'b1', type: 'bookmark', cfi: 'cfi-1', page: null },
    { id: 'b2', type: 'bookmark', cfi: '', page: 8 },
    { id: 'h1', type: 'highlight', cfi: 'cfi-2', page: null },
  ];
  assert.equal(findBookmark(list, { cfi: 'cfi-1' }).id, 'b1');
  assert.equal(findBookmark(list, { page: 8 }).id, 'b2');
  assert.equal(findBookmark(list, { cfi: 'cfi-2' }), null);
  assert.equal(findBookmark(list, { cfi: 'missing' }), null);
  assert.equal(findBookmark(list, {}), null);
  assert.equal(findBookmark(undefined, { cfi: 'cfi-1' }), null);
});

test('高亮颜色提供中文标签与明暗两套 CSS 色，并可由辅助函数创建标注', () => {
  assert.deepEqual(ANNOTATION_TYPES, ['bookmark', 'highlight', 'note']);
  assert.deepEqual(HIGHLIGHT_COLORS.map(color => color.id), ['yellow', 'green', 'blue', 'pink']);
  assert.deepEqual(HIGHLIGHT_COLORS.map(color => color.label), ['黄色', '绿色', '蓝色', '粉色']);
  const yellow = HIGHLIGHT_COLORS[0];
  assert.equal(annotationColor('yellow'), yellow.light);
  assert.equal(annotationColor('yellow', true), yellow.dark);
  assert.notEqual(yellow.light, yellow.dark);
  assert.equal(annotationColor('orange'), '');
  const record = createAnnotation({
    id: 'fixed', resourceId: 'r', type: 'bookmark', cfi: 'x', createdAt: 5, updatedAt: 6,
  });
  assert.equal(record.id, 'fixed');
  assert.equal(record.cfi, 'x');
  assert.ok(createAnnotation({ resourceId: 'r', type: 'bookmark', cfi: 'x' }).id);
});

test('阅读偏好默认值稳定，数值字段按范围夹取并步进取整', () => {
  const defaults = normalizeReaderPreferences();
  assert.equal(defaults.fontFamily, 'serif');
  assert.equal(defaults.fontSize, 18);
  assert.equal(defaults.layout, 'single');
  assert.equal(defaults.theme, 'auto');
  assert.equal(defaults.lineHeight, 1.75);
  assert.equal(defaults.paragraphSpacing, 0.6);
  assert.equal(defaults.letterSpacing, 0);
  assert.equal(defaults.margin, 48);
  assert.equal(defaults.pageWidth, 720);
  assert.equal(defaults.columnGap, 6);
  assert.equal(defaults.textAlign, 'justify');
  assert.equal(defaults.pageAnimation, 'slide');

  const clamped = normalizeReaderPreferences({
    fontFamily: 'unknown', theme: 'unknown', mode: 'flow',
    fontSize: 99, lineHeight: 9, paragraphSpacing: -1, letterSpacing: 0.2,
    margin: 3, pageWidth: 2000, columnGap: 99, textAlign: 'center', pageAnimation: 'flip3d',
  });
  assert.equal(clamped.fontFamily, 'serif');
  assert.equal(clamped.theme, 'auto');
  assert.equal(clamped.layout, 'single');
  assert.equal(clamped.fontSize, 32);
  assert.equal(clamped.lineHeight, 2.4);
  assert.equal(clamped.paragraphSpacing, 0);
  assert.equal(clamped.letterSpacing, 0.08);
  assert.equal(clamped.margin, 16);
  assert.equal(clamped.pageWidth, 1000);
  assert.equal(clamped.columnGap, 12);
  assert.equal(clamped.textAlign, 'justify');
  assert.equal(clamped.pageAnimation, 'slide');
  assert.equal(normalizeReaderPreferences({ pageAnimation: 'none' }).pageAnimation, 'none');
  assert.equal(normalizeReaderPreferences({ pageAnimation: 'invalid' }, { pageAnimation: 'none' }).pageAnimation, 'none');
  assert.equal(normalizeReaderPreferences({ fontSize: 3 }).fontSize, 14);
  assert.equal(normalizeReaderPreferences({ fontSize: 18.6 }).fontSize, 19);
  assert.equal(normalizeReaderPreferences({ lineHeight: 1.73 }).lineHeight, 1.7);
});

test('旧 mode 映射到新 layout，且 with* 保留 pdf/ui', () => {
  const old = normalizeReaderStore({
    global: { fontFamily: 'sans', fontSize: 20, mode: 'scroll' },
    perResource: { a: { fontFamily: 'kai', fontSize: 22, mode: 'paginated' } },
  });
  assert.equal(old.global.layout, 'scroll');
  assert.equal(old.perResource.a.layout, 'single');
  assert.equal(old.pdf.mode, 'continuous');
  assert.equal(old.ui.settingsTab, 'theme');

  let store = withGlobalReaderSettings(old, { layout: 'double', fontSize: 21 });
  store = withPdfReaderSettings(store, { mode: 'single', fit: 'page' });
  store = withReaderUi(store, { settingsPinned: true, settingsTab: 'layout' });
  assert.equal(store.global.layout, 'double');
  assert.equal(store.ui.settingsPinned, true);
  assert.equal(store.pdf.fit, 'page');
  assert.equal(readerSettingsFor(store, 'a').layout, 'single');
  assert.equal(hasResourceReaderSettings(store, 'a'), true);
  assert.equal(readerSettingsFor(store, 'b').layout, 'double');
  assert.equal(readerSettingsFor(store, 'b').pdf, undefined);

  store = withResourceReaderSettings(store, 'a', { layout: 'scroll' });
  assert.equal(readerSettingsFor(store, 'a').layout, 'scroll');
  assert.equal(store.pdf.mode, 'single');
  assert.equal(store.ui.settingsTab, 'layout');
  store = withoutResourceReaderSettings(store, 'a');
  assert.equal(hasResourceReaderSettings(store, 'a'), false);
  assert.equal(readerSettingsFor(store, 'a').layout, 'double');
  assert.equal(store.pdf.fit, 'page');
  assert.equal(store.ui.settingsPinned, true);
});

test('readerStyleText 输出新版排版字段与主题色板', () => {
  const plain = readerStyleText({ fontFamily: 'serif', fontSize: 18 });
  assert.doesNotMatch(plain, /background|::selection|color-scheme/);

  const css = readerStyleText({
    fontFamily: 'serif', fontSize: 20, lineHeight: 1.9,
    paragraphSpacing: 0.3, letterSpacing: 0.01, textAlign: 'justify',
  }, READER_THEME_PALETTES.sepia);
  assert.match(css, /font-size: 20px !important/);
  assert.match(css, /line-height: 1.9 !important/);
  assert.match(css, /margin-block-end: 0.3em !important/);
  assert.match(css, /letter-spacing: 0.01em !important/);
  assert.match(css, /text-align: justify !important/);
  assert.match(css, /background: #f4ecd8 !important/);
  assert.match(css, /color: #4a3b2a !important/);
  assert.match(css, /color-scheme: light !important/);
  assert.match(css, /font-family: "Songti SC"/);
  assert.match(css, /a \{ color: #8a5a2b !important; text-decoration: underline !important; \}/);
  assert.match(css, /::selection \{ background: rgba\(138, 90, 43, \.24\) !important; color: #4a3b2a !important; \}/);
  assert.equal(readerThemePalette('auto'), null);
  assert.equal(readerThemePalette('dark'), READER_THEME_PALETTES.dark);
});

test('翻页动画选项支持全局/单书合并并在减弱动效时降级为无动画', () => {
  assert.deepEqual(READER_PAGE_ANIMATIONS, [
    ['slide', '平滑滑动'],
    ['none', '无动画'],
  ]);

  let store = normalizeReaderStore({
    global: { pageAnimation: 'none' },
    perResource: { bookA: { fontSize: 20 } },
  });
  assert.equal(readerSettingsFor(store, 'bookA').pageAnimation, 'none');
  assert.equal(readerSettingsFor(store, 'bookB').pageAnimation, 'none');

  store = withResourceReaderSettings(store, 'bookA', { pageAnimation: 'slide' });
  assert.equal(readerSettingsFor(store, 'bookA').pageAnimation, 'slide');
  assert.equal(readerSettingsFor(store, 'bookB').pageAnimation, 'none');

  store = withGlobalReaderSettings(store, { pageAnimation: 'slide' });
  store = withResourceReaderSettings(store, 'bookA', { pageAnimation: 'none' });
  assert.equal(readerSettingsFor(store, 'bookA').pageAnimation, 'none');
  store = withoutResourceReaderSettings(store, 'bookA');
  assert.equal(readerSettingsFor(store, 'bookA').pageAnimation, 'slide');

  assert.equal(resolveReaderPageAnimation({ pageAnimation: 'slide' }, { reducedMotion: false }), 'slide');
  assert.equal(resolveReaderPageAnimation({ pageAnimation: 'slide' }, { reducedMotion: true }), 'none');
  assert.equal(resolveReaderPageAnimation({ pageAnimation: 'none' }, { reducedMotion: false }), 'none');
  assert.equal(resolveReaderPageAnimation({ pageAnimation: 'bogus' }, { reducedMotion: false }), 'slide');
});
