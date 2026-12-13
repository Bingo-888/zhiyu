// 资料读取：范围校验、文字拼装与 6000 字分块；不做 OCR 与自动转写。

import { timeLabel, type SubtitleCue } from './subtitles.js';

export const MAX_READ_CHARS = 6000;
export const MAX_READ_PAGES = 12;
export const MAX_READ_CFI_LENGTH = 500;
export const MAX_READ_CHAPTER_LENGTH = 200;
export const MAX_READ_OFFSET = 5_000_000;

export type ReadableKind = 'pdf' | 'book' | 'video';

export interface ReadableSource {
  id: string;
  title?: string;
  kind: ReadableKind;
  pages?: number;
  duration?: number;
}

export type ReadLocator =
  | { kind: 'pages'; start: number; end: number }
  | { kind: 'chapter'; chapter: string }
  | { kind: 'cfi'; cfi: string }
  | { kind: 'time'; start: number; end: number };

export interface ReadRequest {
  sourceId: string;
  locator: ReadLocator;
  offset: number;
}

export interface ReadPage {
  page: number;
  text: string;
}

export interface ReadSection {
  index?: number;
  chapter: string;
  cfi?: string;
  text: string;
}

export interface ReadSourceContent {
  pages?: readonly ReadPage[];
  sections?: readonly ReadSection[];
  cues?: readonly SubtitleCue[];
  transcript?: string;
}

export interface ReadSuccess {
  ok: true;
  text: string;
  locator: ReadLocator;
  label: string;
  chapter: string | null;
  chars: number;
  totalChars: number;
  truncated: boolean;
  nextOffset: number | null;
  notice: string;
}

export type ReadFailureCode =
  | 'SOURCE_NOT_FOUND'
  | 'UNSUPPORTED_SOURCE_KIND'
  | 'INVALID_RANGE'
  | 'RANGE_TOO_LARGE'
  | 'RANGE_KIND_MISMATCH'
  | 'INVALID_OFFSET'
  | 'READ_RANGE_NOT_FOUND'
  | 'READ_RANGE_EMPTY'
  | 'NO_TEXT_LAYER'
  | 'READ_FAILED';

export interface ReadFailure {
  ok: false;
  code: ReadFailureCode;
  error: string;
}

export type ReadResult = ReadSuccess | ReadFailure;

export type ReadRequestResult =
  | { ok: true; request: ReadRequest }
  | { ok: false; code: ReadFailureCode; error: string };

function fail(code: ReadFailureCode, error: string): ReadFailure {
  return { ok: false, code, error };
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asArray<T>(value: readonly T[] | undefined): readonly T[] {
  return Array.isArray(value) ? value : [];
}

function normalizeText(raw: unknown): string {
  return String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseClock(value: string): number {
  const parts = String(value || '').trim().split(':');
  if (!parts.length || parts.some((part) => !/^\d{1,3}$/.test(part))) return Number.NaN;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

export function formatClock(seconds: number): string {
  return timeLabel(seconds);
}

interface PageLocator {
  kind: 'pages';
  start: number;
  end: number;
}

interface ChapterLocator {
  kind: 'chapter';
  chapter: string;
}

interface CfiLocator {
  kind: 'cfi';
  cfi: string;
}

interface TimeLocator {
  kind: 'time';
  start: number;
  end: number;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeOffset(raw: unknown): { ok: true; offset: number } | ReadFailure {
  if (raw === undefined || raw === null || raw === '') return { ok: true, offset: 0 };
  const offset = Number(raw);
  if (!Number.isInteger(offset) || offset < 0 || offset > MAX_READ_OFFSET) {
    return fail('INVALID_OFFSET', '读取偏移无效，需为不小于 0 的整数');
  }
  return { ok: true, offset };
}

function pdfLocator(source: ReadableSource, locator: Record<string, unknown>): { ok: true; locator: PageLocator } | ReadFailure {
  if (locator.kind !== 'pages') {
    return fail('RANGE_KIND_MISMATCH', 'PDF 资料需按页码范围读取');
  }
  const start = Number(locator.start);
  const end = Number(locator.end ?? locator.start);
  const pages = Number(source.pages) || 0;
  if (
    !Number.isSafeInteger(start)
    || !Number.isSafeInteger(end)
    || start < 1
    || end < start
    || (pages > 0 && end > pages)
  ) {
    return fail('INVALID_RANGE', pages > 0
      ? `页码范围无效，需在 1 到 ${pages} 页之间`
      : '页码范围无效');
  }
  if (end - start + 1 > MAX_READ_PAGES) {
    return fail('RANGE_TOO_LARGE', `一次最多读取 ${MAX_READ_PAGES} 页，请分批读取`);
  }
  return { ok: true, locator: { kind: 'pages', start, end } };
}

function bookLocator(locator: Record<string, unknown>): { ok: true; locator: ChapterLocator | CfiLocator } | ReadFailure {
  if (locator.kind === 'cfi') {
    const cfi = textOf(locator.cfi).trim();
    if (!cfi) return fail('INVALID_RANGE', '请填写电子书 CFI 定位');
    if (cfi.length > MAX_READ_CFI_LENGTH) return fail('INVALID_RANGE', 'CFI 定位过长');
    return { ok: true, locator: { kind: 'cfi', cfi } };
  }
  if (locator.kind !== 'chapter') {
    return fail('RANGE_KIND_MISMATCH', '电子书资料需按章节或 CFI 读取');
  }
  const chapter = textOf(locator.chapter).trim();
  if (!chapter) return fail('INVALID_RANGE', '请填写电子书章节');
  if (chapter.length > MAX_READ_CHAPTER_LENGTH) return fail('INVALID_RANGE', '章节名称过长');
  return { ok: true, locator: { kind: 'chapter', chapter } };
}

function videoLocator(source: ReadableSource, locator: Record<string, unknown>): { ok: true; locator: TimeLocator } | ReadFailure {
  if (locator.kind !== 'time') {
    return fail('RANGE_KIND_MISMATCH', '视频资料需按时间范围读取');
  }
  const start = Number(locator.start);
  const end = Number(locator.end);
  const duration = Number(source.duration) || 0;
  if (
    !Number.isFinite(start)
    || !Number.isFinite(end)
    || start < 0
    || end <= start
    || (duration > 0 && end > duration)
  ) {
    return fail('INVALID_RANGE', duration > 0
      ? `时间范围无效，需在 0 到 ${Math.round(duration)} 秒之间`
      : '时间范围无效');
  }
  return { ok: true, locator: { kind: 'time', start, end } };
}

export function normalizeReadRequest(source: ReadableSource | null | undefined, raw: unknown): ReadRequestResult {
  if (!source || typeof source !== 'object' || typeof source.id !== 'string' || !source.id) {
    return fail('SOURCE_NOT_FOUND', '请选择要读取的资料');
  }
  if (source.kind !== 'video' && source.kind !== 'pdf' && source.kind !== 'book') {
    return fail('UNSUPPORTED_SOURCE_KIND', '不支持的资料类型');
  }
  if (!isObject(raw)) return fail('INVALID_RANGE', '请设置要读取的资料范围');
  const locator = raw.locator;
  if (!isObject(locator)) return fail('INVALID_RANGE', '请设置要读取的资料范围');
  const offset = normalizeOffset(raw.offset);
  if (!offset.ok) return offset;

  const checked = source.kind === 'pdf'
    ? pdfLocator(source, locator)
    : source.kind === 'book'
      ? bookLocator(locator)
      : videoLocator(source, locator);
  if (!checked.ok) return checked;
  return {
    ok: true,
    request: { sourceId: source.id, locator: checked.locator, offset: offset.offset },
  };
}

function pageLabel(start: number, end: number): string {
  return start === end ? `第 ${start} 页` : `第 ${start}–${end} 页`;
}

function pdfContent(source: ReadableSource, content: ReadSourceContent, locator: PageLocator): { ok: true; text: string; label: string; chapter: null } | ReadFailure {
  const pages = new Map<number, string>();
  for (const row of asArray(content.pages)) {
    const page = Math.round(Number(row?.page));
    if (Number.isFinite(page)) pages.set(page, normalizeText(row?.text));
  }
  const available: number[] = [];
  for (let page = locator.start; page <= locator.end; page += 1) {
    if (pages.has(page)) available.push(page);
  }
  const title = textOf(source.title);
  if (!available.length) {
    return fail(
      'READ_RANGE_NOT_FOUND',
      `「${title}」没有${pageLabel(locator.start, locator.end)}，可能页数信息不完整或尚未打开过这份资料。`,
    );
  }
  const blocks: string[] = [];
  let hasText = false;
  for (const page of available) {
    const text = pages.get(page) || '';
    if (text) hasText = true;
    blocks.push(`[第 ${page} 页]\n${text || '（本页没有文字层）'}`);
  }
  if (!hasText) {
    return fail(
      'NO_TEXT_LAYER',
      `「${title}」${pageLabel(locator.start, locator.end)}没有文字层，AI 无法读取；扫描版 PDF 需要先做文字识别（不做 OCR）。`,
    );
  }
  return { ok: true, text: blocks.join('\n\n'), label: pageLabel(locator.start, locator.end), chapter: null };
}

function bookSections(content: ReadSourceContent): ReadSection[] {
  return asArray(content.sections)
    .filter((row): row is ReadSection => Boolean(row) && typeof row === 'object')
    .map((row, position) => ({
      index: Number.isFinite(Number(row.index)) ? Number(row.index) : position,
      chapter: textOf(row.chapter).trim(),
      cfi: textOf(row.cfi).trim(),
      text: normalizeText(row.text),
    }));
}

function findBookSections(
  sections: ReadSection[],
  locator: ChapterLocator | CfiLocator,
): { ok: true; chapter: string; sections: ReadSection[] } | ReadFailure {
  if (!sections.length) return fail('NO_TEXT_LAYER', '电子书没有可读取的章节');
  if (locator.kind === 'chapter') {
    const chapter = locator.chapter;
    let selected = sections.filter((row) => row.chapter === chapter);
    if (!selected.length) {
      const lower = chapter.toLowerCase();
      selected = sections.filter((row) => row.chapter.toLowerCase() === lower);
    }
    if (!selected.length) return fail('READ_RANGE_NOT_FOUND', `电子书里找不到章节「${chapter}」`);
    return { ok: true, chapter, sections: selected };
  }
  // CFI 只做定位：取前缀匹配最深的一节。
  const baseOf = (cfi: string) => (cfi.endsWith(')') ? cfi.slice(0, -1) : cfi);
  let best: ReadSection | null = null;
  for (const row of sections) {
    const cfi = row.cfi;
    if (!cfi) continue;
    const base = baseOf(cfi);
    if (locator.cfi === cfi || locator.cfi.startsWith(base)) {
      if (!best || cfi.length > (best.cfi || '').length) best = row;
    } else if (cfi.startsWith(locator.cfi)) {
      if (!best || cfi.length < (best.cfi || '').length) best = row;
    }
  }
  if (!best) return fail('READ_RANGE_NOT_FOUND', `找不到 CFI「${locator.cfi}」所在的位置`);
  const chapter = best.chapter;
  const selected = chapter ? sections.filter((row) => row.chapter === chapter) : [best];
  return { ok: true, chapter, sections: selected.length ? selected : [best] };
}

function bookContent(source: ReadableSource, content: ReadSourceContent, locator: ChapterLocator | CfiLocator): { ok: true; text: string; label: string; chapter: string | null } | ReadFailure {
  const sections = bookSections(content);
  const title = textOf(source.title);
  if (!sections.some((row) => row.text)) {
    return fail('NO_TEXT_LAYER', `「${title}」没有可读取的文字（图片版电子书不做 OCR）。`);
  }
  const found = findBookSections(sections, locator);
  if (!found.ok) return found;
  const groups: { chapter: string; texts: string[] }[] = [];
  for (const row of found.sections) {
    if (!row.text) continue;
    const last = groups.at(-1);
    if (!last || last.chapter !== row.chapter) groups.push({ chapter: row.chapter, texts: [row.text] });
    else last.texts.push(row.text);
  }
  const text = groups
    .map((group) => (group.chapter ? `[章节：${group.chapter}]\n` : '') + group.texts.join('\n\n'))
    .join('\n\n');
  if (!text) {
    return fail('NO_TEXT_LAYER', `「${title}」的章节「${found.chapter}」没有可读取的文字。`);
  }
  return {
    ok: true,
    text,
    label: found.chapter ? `「${found.chapter}」` : '选中位置',
    chapter: found.chapter || null,
  };
}

function videoContent(source: ReadableSource, content: ReadSourceContent, locator: TimeLocator): { ok: true; text: string; label: string; chapter: null; notice?: string } | ReadFailure {
  const start = locator.start;
  const end = locator.end;
  const label = `${formatClock(start)}–${formatClock(end)}`;
  const cues = asArray(content.cues)
    .map((cue) => ({
      start: Number(cue?.start),
      end: Number(cue?.end),
      text: textOf(cue?.text).trim(),
    }))
    .filter((cue) => cue.text && Number.isFinite(cue.start))
    .sort((a, b) => a.start - b.start);
  if (cues.length) {
    const selected = cues.filter(
      (cue) => (Number.isFinite(cue.end) ? cue.end : cue.start) >= start && cue.start <= end,
    );
    if (!selected.length) return fail('READ_RANGE_EMPTY', `该时间段内没有字幕或逐字稿（${label}）`);
    return {
      ok: true,
      text: selected.map((cue) => `[${formatClock(cue.start)}] ${cue.text}`).join('\n'),
      label,
      chapter: null,
    };
  }

  const transcript = normalizeText(content.transcript);
  if (!transcript) {
    return fail(
      'NO_TEXT_LAYER',
      `「${textOf(source.title)}」没有已导入的字幕或逐字稿，AI 无法读取；不会自动转写，请先导入 SRT/VTT 字幕或逐字稿。`,
    );
  }
  const blocks: { at: number; lines: string[] }[] = [];
  let current: { at: number; lines: string[] } | null = null;
  for (const line of transcript.split('\n').map((item) => item.trim()).filter(Boolean)) {
    const match = /^\[([\d:]+)\]\s*(.*)$/.exec(line);
    const at = match ? parseClock(match[1]) : Number.NaN;
    if (Number.isFinite(at)) {
      current = { at, lines: [match?.[2] || line] };
      blocks.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (blocks.length) {
    const selected = blocks.filter((block) => block.at >= start && block.at <= end);
    if (!selected.length) return fail('READ_RANGE_EMPTY', `该时间段内没有字幕或逐字稿（${label}）`);
    return {
      ok: true,
      text: selected.map((block) => `[${formatClock(block.at)}] ${block.lines.join(' ')}`).join('\n'),
      label,
      chapter: null,
    };
  }
  return {
    ok: true,
    text: transcript,
    label: '逐字稿',
    chapter: null,
    notice: '逐字稿没有时间轴，无法按时间段截取，已返回全部文字。',
  };
}

export function readSourceText(source: ReadableSource, content: ReadSourceContent, request: ReadRequest): ReadResult {
  if (!source || typeof source !== 'object' || !source.kind) {
    return fail('SOURCE_NOT_FOUND', '请选择要读取的资料');
  }
  if (!request || typeof request !== 'object' || !request.locator) {
    return fail('INVALID_RANGE', '请设置要读取的资料范围');
  }
  let assembled: { ok: true; text: string; label: string; chapter: string | null; notice?: string } | ReadFailure;
  if (source.kind === 'pdf') assembled = pdfContent(source, content, request.locator as PageLocator);
  else if (source.kind === 'book') assembled = bookContent(source, content, request.locator as ChapterLocator | CfiLocator);
  else if (source.kind === 'video') assembled = videoContent(source, content, request.locator as TimeLocator);
  else return fail('UNSUPPORTED_SOURCE_KIND', '不支持的资料类型');
  if (!assembled.ok) return assembled;

  const full = assembled.text;
  const totalChars = full.length;
  const offset = Math.max(0, Number(request.offset) || 0);
  if (offset > totalChars) {
    return fail('INVALID_OFFSET', `读取偏移超出资料范围（共 ${totalChars} 字）`);
  }
  let end = Math.min(totalChars, offset + MAX_READ_CHARS);
  const truncated = end < totalChars;
  if (truncated) {
    // 避免把一句话截成两半。
    const floor = offset + Math.floor(MAX_READ_CHARS * 0.6);
    const newline = full.lastIndexOf('\n', end - 1);
    if (newline >= floor) end = newline + 1;
  }
  const slice = full.slice(offset, end);
  return {
    ok: true,
    text: slice,
    locator: request.locator,
    label: assembled.label,
    chapter: assembled.chapter ?? null,
    chars: slice.length,
    totalChars,
    truncated,
    nextOffset: truncated ? end : null,
    notice: truncated
      ? `内容较长，本次只返回 ${slice.length} 字；继续读取请传 offset: ${end}。`
      : textOf(assembled.notice),
  };
}
