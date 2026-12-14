import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_READ_CHARS,
  MAX_READ_PAGES,
  normalizeReadRequest,
  parseClock,
  readSourceText,
} from '../dist/index.js';

test('PDF 读取范围校验：页码、页数上限与资料总页数', () => {
  const source = { id: 's1', title: '教材.pdf', kind: 'pdf' as const, pages: 20 };
  const ok = normalizeReadRequest(source, { locator: { kind: 'pages', start: 2, end: 4 } });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.deepEqual(ok.request, { sourceId: 's1', locator: { kind: 'pages', start: 2, end: 4 }, offset: 0 });

  const tooMany = normalizeReadRequest(source, {
    locator: { kind: 'pages', start: 1, end: MAX_READ_PAGES + 1 },
  });
  assert.equal(tooMany.ok ? '' : tooMany.code, 'RANGE_TOO_LARGE');

  const beyond = normalizeReadRequest(source, { locator: { kind: 'pages', start: 19, end: 21 } });
  assert.equal(beyond.ok ? '' : beyond.code, 'INVALID_RANGE');

  const wrongKind = normalizeReadRequest(source, { locator: { kind: 'time', start: 0, end: 4 } });
  assert.equal(wrongKind.ok ? '' : wrongKind.code, 'RANGE_KIND_MISMATCH');

  const badOffset = normalizeReadRequest(source, {
    locator: { kind: 'pages', start: 1, end: 1 },
    offset: -1,
  });
  assert.equal(badOffset.ok ? '' : badOffset.code, 'INVALID_OFFSET');
});

test('PDF 读取合并文字层、跳过缺页、拒绝扫描版并支持 6000 字分块续读', () => {
  const source = { id: 's1', title: '教材.pdf', kind: 'pdf' as const, pages: 3 };
  const content = {
    pages: [
      { page: 1, text: '第一页文字' },
      { page: 2, text: '' },
      { page: 3, text: '第三页文字' },
    ],
  };
  const request = { sourceId: 's1', locator: { kind: 'pages' as const, start: 1, end: 3 }, offset: 0 };
  const read = readSourceText(source, content, request);
  assert.equal(read.ok, true);
  if (read.ok) {
    assert.match(read.text, /\[第 1 页\]\n第一页文字/);
    assert.match(read.text, /\[第 2 页\]\n（本页没有文字层）/);
    assert.match(read.text, /\[第 3 页\]\n第三页文字/);
    assert.equal(read.chars, read.text.length);
  }

  const scanned = readSourceText(
    source,
    { pages: [{ page: 1, text: '' }] },
    { ...request, locator: { kind: 'pages', start: 1, end: 1 } },
  );
  assert.equal(scanned.ok ? '' : scanned.code, 'NO_TEXT_LAYER');
  assert.match(scanned.ok ? '' : scanned.error, /OCR/);

  const long = '行'.repeat(MAX_READ_CHARS + 100);
  const chunked = readSourceText(
    { id: 's1', title: '长文.pdf', kind: 'pdf', pages: 1 },
    { pages: [{ page: 1, text: long }] },
    { ...request, locator: { kind: 'pages', start: 1, end: 1 } },
  );
  assert.equal(chunked.ok, true);
  if (chunked.ok) {
    assert.equal(chunked.truncated, true);
    assert.ok(chunked.chars <= MAX_READ_CHARS);
    assert.equal(typeof chunked.nextOffset, 'number');
    const next = readSourceText(
      { id: 's1', title: '长文.pdf', kind: 'pdf', pages: 1 },
      { pages: [{ page: 1, text: long }] },
      { ...request, locator: { kind: 'pages', start: 1, end: 1 }, offset: chunked.nextOffset as number },
    );
    assert.equal(next.ok, true);
    if (next.ok) {
      assert.equal(next.text.length, chunked.totalChars - (chunked.nextOffset as number));
      assert.equal(next.truncated, false);
    }
  }

  const beyond = readSourceText(
    source,
    { pages: [{ page: 1, text: 'x' }] },
    { ...request, locator: { kind: 'pages', start: 1, end: 1 }, offset: 99 },
  );
  assert.equal(beyond.ok ? '' : beyond.code, 'INVALID_OFFSET');
});

test('电子书按章节或 CFI 定位并返回章节文字', () => {
  const source = { id: 'b1', title: '读本', kind: 'book' as const };
  const content = {
    sections: [
      { index: 0, chapter: '第一章', cfi: 'epubcfi(/6/2)', text: '第一章文字' },
      { index: 1, chapter: '第一章', cfi: 'epubcfi(/6/4)', text: '第一章续' },
      { index: 2, chapter: '第二章', cfi: 'epubcfi(/6/6)', text: '第二章文字' },
    ],
  };
  const checked = normalizeReadRequest(source, { locator: { kind: 'chapter', chapter: '第二章' } });
  assert.equal(checked.ok, true);
  if (!checked.ok) return;
  const read = readSourceText(source, content, checked.request);
  assert.equal(read.ok, true);
  if (read.ok) {
    assert.match(read.text, /\[章节：第二章\]\n第二章文字/);
    assert.equal(read.chapter, '第二章');
  }

  const cfiRequest = normalizeReadRequest(source, {
    locator: { kind: 'cfi', cfi: 'epubcfi(/6/4!' + '2/2:0'.repeat(3) + ')' },
  });
  assert.equal(cfiRequest.ok, true);
  if (cfiRequest.ok) {
    const cfiRead = readSourceText(source, content, cfiRequest.request);
    assert.equal(cfiRead.ok, true);
    if (cfiRead.ok) assert.match(cfiRead.text, /第一章文字/);
  }

  const missing = normalizeReadRequest(source, { locator: { kind: 'chapter', chapter: '第三章' } });
  assert.equal(missing.ok, true);
  if (missing.ok) {
    const result = readSourceText(source, content, missing.request);
    assert.equal(result.ok ? '' : result.code, 'READ_RANGE_NOT_FOUND');
  }
});

test('视频按字幕时间范围读取，无字幕明确拒绝，无时间轴逐字稿返回全文提示', () => {
  const source = { id: 'v1', title: '视频教程', kind: 'video' as const, duration: 60 };
  const cues = [
    { start: 0, end: 4, text: '开场' },
    { start: 8, end: 12, text: '主题' },
  ];
  const checked = normalizeReadRequest(source, { locator: { kind: 'time', start: 6, end: 20 } });
  assert.equal(checked.ok, true);
  if (!checked.ok) return;
  const read = readSourceText(source, { cues }, checked.request);
  assert.equal(read.ok, true);
  if (read.ok) {
    assert.match(read.text, /\[00:08\] 主题/);
    assert.doesNotMatch(read.text, /开场/);
    assert.equal(read.label, '00:06–00:20');
  }

  const empty = readSourceText(
    source,
    { cues },
    { ...checked.request, locator: { kind: 'time', start: 20, end: 30 } },
  );
  assert.equal(empty.ok ? '' : empty.code, 'READ_RANGE_EMPTY');

  const missing = readSourceText(
    source,
    {},
    { ...checked.request, locator: { kind: 'time', start: 1, end: 2 } },
  );
  assert.equal(missing.ok ? '' : missing.code, 'NO_TEXT_LAYER');
  assert.match(missing.ok ? '' : missing.error, /不会自动转写/);

  const transcript = readSourceText(
    source,
    { transcript: '没有时间轴的逐字稿内容' },
    { ...checked.request, locator: { kind: 'time', start: 1, end: 2 } },
  );
  assert.equal(transcript.ok, true);
  if (transcript.ok) {
    assert.equal(transcript.text, '没有时间轴的逐字稿内容');
    assert.match(transcript.notice, /没有时间轴/);
  }

  const outside = normalizeReadRequest(source, { locator: { kind: 'time', start: 10, end: 70 } });
  assert.equal(outside.ok ? '' : outside.code, 'INVALID_RANGE');
});

test('时间定位解析支持分与秒', () => {
  assert.equal(parseClock('00:08'), 8);
  assert.equal(parseClock('1:02:03'), 3723);
  assert.ok(Number.isNaN(parseClock('abc')));
});
