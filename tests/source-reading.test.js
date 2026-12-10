import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_READ_CHARS,
  MAX_READ_PAGES,
  normalizeReadRequest,
  readSourceText,
} from '../src/source-reading.js';

const pdf = {
  id: 'pdf-1', projectId: 'p1', title: '线性代数讲义', kind: 'pdf', pageCount: 20,
};
const book = {
  id: 'book-1', projectId: 'p1', title: '复习指南', kind: 'book',
};
const video = {
  id: 'video-1', projectId: 'p1', title: '复习录像', kind: 'video', duration: 600,
};

const pdfContent = {
  pages: [
    { page: 1, text: '行列式的定义是本章的重点。' },
    { page: 2, text: '行列式可以按行展开。' },
    { page: 3, text: '   ' },
    { page: 4, text: '' },
  ],
};

function rejection(source, raw, pattern) {
  const result = normalizeReadRequest(source, raw);
  assert.equal(result.ok, false, '应拒绝：' + JSON.stringify(raw));
  assert.match(result.error, pattern);
}

function read(source, content, raw) {
  const checked = normalizeReadRequest(source, raw);
  assert.equal(checked.ok, true, checked.error);
  return readSourceText(source, content, checked.request);
}

test('PDF：按页读取返回页码定位与文字', () => {
  const result = read(pdf, pdfContent, { locator: { kind: 'pages', start: 1, end: 2 } });
  assert.equal(result.ok, true);
  assert.equal(result.label, '第 1–2 页');
  assert.equal(result.locator.kind, 'pages');
  assert.match(result.text, /^\[第 1 页\]\n行列式的定义是本章的重点。/);
  assert.match(result.text, /\[第 2 页\]\n行列式可以按行展开。/);
  assert.equal(result.truncated, false);
  assert.equal(result.chars, result.text.length);
  assert.equal(result.totalChars, result.text.length);
  assert.equal(result.nextOffset, null);
});

test('PDF：没有文字层时明确拒绝，不自动 OCR', () => {
  const scanned = { pages: [{ page: 1, text: '' }, { page: 2, text: '  ' }] };
  const { request } = normalizeReadRequest(pdf, { locator: { kind: 'pages', start: 1, end: 2 } });
  const result = readSourceText(pdf, scanned, request);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'NO_TEXT_LAYER');
  assert.match(result.error, /文字层/);
  assert.match(result.error, /OCR/);
  assert.match(result.error, /线性代数讲义/);
});

test('PDF：页码范围校验，越界、过多页和类型不符都会在执行前被拒绝', () => {
  rejection(pdf, { locator: { kind: 'pages', start: 1, end: 21 } }, /页数/);
  rejection(pdf, { locator: { kind: 'pages', start: 0, end: 2 } }, /起始页/);
  rejection(pdf, { locator: { kind: 'pages', start: 2, end: 1 } }, /页码范围/);
  rejection(pdf, { locator: { kind: 'pages', start: 1, end: MAX_READ_PAGES + 1 } }, /分批|最多/);
  rejection(pdf, { locator: { kind: 'time', start: 0, end: 10 } }, /页码范围/);
  rejection(pdf, { locator: { kind: 'chapter', chapter: '第一章' } }, /页码范围/);
});

test('PDF：页数优先用资料记录，缺页范围返回可读错误', () => {
  const metaPdf = { id: 'pdf-meta', projectId: 'p1', title: '讲义', kind: 'pdf', meta: { pages: 3 } };
  rejection(metaPdf, { locator: { kind: 'pages', start: 1, end: 4 } }, /页数/);

  const content = { pages: [{ page: 1, text: '第一页文字' }] };
  const { request } = normalizeReadRequest(metaPdf, { locator: { kind: 'pages', start: 2, end: 3 } });
  const result = readSourceText(metaPdf, content, request);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'READ_RANGE_NOT_FOUND');
  assert.match(result.error, /第 2–3 页/);
});

test('电子书：按章节读取返回章节定位', () => {
  const content = {
    sections: [
      { index: 0, chapter: '第一章', cfi: 'epubcfi(/6/4)', text: '第一章正文。' },
      { index: 1, chapter: '第二章', cfi: 'epubcfi(/6/6)', text: '第二章正文。' },
    ],
  };
  const result = read(book, content, { locator: { kind: 'chapter', chapter: '第二章' } });
  assert.equal(result.ok, true);
  assert.equal(result.label, '「第二章」');
  assert.match(result.text, /^\[章节：第二章\]\n第二章正文。$/);
  assert.equal(result.chapter, '第二章');
});

test('电子书：按 CFI 读取定位到所属章节', () => {
  const content = {
    sections: [
      { index: 0, chapter: '第一章', cfi: 'epubcfi(/6/4)', text: '第一章正文。' },
      { index: 1, chapter: '第二章', cfi: 'epubcfi(/6/6)', text: '第二章正文。' },
    ],
  };
  const result = read(book, content, { locator: { kind: 'cfi', cfi: 'epubcfi(/6/6!/4/2)' } });
  assert.equal(result.ok, true);
  assert.equal(result.label, '「第二章」');
  assert.equal(result.chapter, '第二章');
  assert.match(result.text, /第二章正文/);
});

test('电子书：找不到章节或没有文字时明确拒绝', () => {
  const content = {
    sections: [{ index: 0, chapter: '第一章', cfi: 'epubcfi(/6/4)', text: '第一章正文。' }],
  };
  const missing = normalizeReadRequest(book, { locator: { kind: 'chapter', chapter: '第九章' } });
  const missingResult = readSourceText(book, content, missing.request);
  assert.equal(missingResult.ok, false);
  assert.equal(missingResult.code, 'READ_RANGE_NOT_FOUND');
  assert.match(missingResult.error, /第九章/);

  const empty = normalizeReadRequest(book, { locator: { kind: 'chapter', chapter: '第一章' } });
  const emptyResult = readSourceText(book, { sections: [] }, empty.request);
  assert.equal(emptyResult.ok, false);
  assert.equal(emptyResult.code, 'NO_TEXT_LAYER');
  assert.match(emptyResult.error, /没有可读取的文字/);

  rejection(book, { locator: { kind: 'pages', start: 1, end: 2 } }, /章节/);
  rejection(book, { locator: { kind: 'chapter', chapter: '  ' } }, /章节/);
  rejection(book, { locator: { kind: 'cfi', cfi: '' } }, /CFI/);
});

test('视频：按时间段读取字幕并返回时间定位', () => {
  const content = {
    cues: [
      { start: 4, end: 7, text: '视频复习样本' },
      { start: 12, end: 15, text: '间隔重复' },
      { start: 90, end: 93, text: '范围之外' },
    ],
    transcript: '',
  };
  const result = read(video, content, { locator: { kind: 'time', start: 0, end: 20 } });
  assert.equal(result.ok, true);
  assert.equal(result.label, '00:00–00:20');
  assert.equal(result.text, '[00:04] 视频复习样本\n[00:12] 间隔重复');
  assert.equal(result.chapter, null);
});

test('视频：没有字幕或逐字稿时明确拒绝，不自动转写', () => {
  const { request } = normalizeReadRequest(video, { locator: { kind: 'time', start: 0, end: 60 } });
  const result = readSourceText(video, { cues: [], transcript: '' }, request);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'NO_TEXT_LAYER');
  assert.match(result.error, /没有已导入的字幕或逐字稿/);
  assert.match(result.error, /不会自动转写/);

  rejection(video, { locator: { kind: 'time', start: 0, end: 601 } }, /时长/);
  rejection(video, { locator: { kind: 'percent', start: 0, end: 10 } }, /时间/);
  rejection(video, { locator: { kind: 'pages', start: 1, end: 2 } }, /时间/);
});

test('视频：没有字幕时回退到逐字稿，按时间前缀筛选并合并续行', () => {
  const transcribed = {
    cues: [],
    transcript: ['[00:05] 第一段', '第一段的续行', '[00:45] 第二段', '[02:00] 第三段'].join('\n'),
  };
  const result = read(video, transcribed, { locator: { kind: 'time', start: 0, end: 60 } });
  assert.equal(result.ok, true);
  assert.equal(result.text, '[00:05] 第一段 第一段的续行\n[00:45] 第二段');
  assert.equal(result.label, '00:00–01:00');

  // 没有时间轴的逐字稿无法定位，返回全文并说明，不能冒充成请求的时间范围。
  const plain = read(video, { cues: [], transcript: '整段逐字稿。' },
    { locator: { kind: 'time', start: 0, end: 60 } });
  assert.equal(plain.ok, true);
  assert.equal(plain.text, '整段逐字稿。');
  assert.equal(plain.label, '逐字稿');
  assert.match(plain.notice, /没有时间轴/);
});

test('视频：范围内没有字幕时返回可读的错误', () => {
  const content = { cues: [{ start: 4, end: 7, text: '开头' }], transcript: '' };
  const { request } = normalizeReadRequest(video, { locator: { kind: 'time', start: 300, end: 360 } });
  const result = readSourceText(video, content, request);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'READ_RANGE_EMPTY');
  assert.match(result.error, /时间段/);
});

test('长资料分块读取：截断返回 nextOffset，续读能拼回完整文字', () => {
  const longText = Array.from({ length: 90 }, (_, index) =>
    '第 ' + (index + 1) + ' 行：' + '内容'.repeat(40)).join('\n');
  const content = { sections: [{ index: 0, chapter: '长章节', cfi: 'epubcfi(/6/4)', text: longText }] };
  const { request } = normalizeReadRequest(book, { locator: { kind: 'chapter', chapter: '长章节' } });
  const first = readSourceText(book, content, request);
  assert.equal(first.ok, true);
  assert.equal(first.truncated, true);
  assert.ok(first.chars <= MAX_READ_CHARS);
  assert.ok(Number.isInteger(first.nextOffset) && first.nextOffset === first.chars);
  assert.ok(first.totalChars > MAX_READ_CHARS);
  assert.match(first.notice, /offset/);

  const next = normalizeReadRequest(book, {
    locator: { kind: 'chapter', chapter: '长章节' }, offset: first.nextOffset,
  });
  const second = readSourceText(book, content, next.request);
  assert.equal(second.ok, true);
  assert.equal(second.truncated, false);
  assert.equal(first.chars + second.chars, first.totalChars);
  assert.equal(first.text + second.text, '[章节：长章节]\n' + longText);
});

test('读取请求校验：缺少资料、偏移无效和未知类型都被拒绝', () => {
  rejection(null, { locator: { kind: 'pages', start: 1, end: 2 } }, /资料/);
  rejection({ ...pdf, kind: 'audio' }, { locator: { kind: 'pages', start: 1, end: 2 } }, /不支持/);
  rejection(pdf, { locator: { kind: 'pages', start: 1, end: 2 }, offset: -1 }, /偏移/);
  rejection(pdf, { locator: { kind: 'pages', start: 1, end: 2 }, offset: 1.5 }, /偏移/);
  rejection(pdf, {}, /范围/);
});
