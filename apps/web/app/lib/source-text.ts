'use client';

import {
  normalizeReadRequest,
  readSourceText,
  type ProjectRepository,
  type ReadLocator,
  type ReadRequest,
  type ReadResult,
  type ReadSourceContent,
  type ReadableKind,
  type ReadableSource,
  type SubtitleCue,
  type Workspace,
} from '@zhiyu/storage';
import { flattenToc } from '../../../../src/reader/toc.js';
import { original } from './materials';

type SourceRow = Workspace['sources'][number];

export interface SourceReadRequest {
  locator: ReadLocator;
  offset: number;
}

interface BookSection {
  cfi?: string;
  createDocument?: () => Promise<Document>;
}

interface Book {
  toc: unknown;
  sections?: BookSection[];
  resolveHref?: (href: string) => unknown;
  resolveCFI?: (cfi: string) => unknown;
}

interface OutlineEntry {
  label: string;
  depth: number;
  index: number;
}

interface OutlineRange {
  label: string;
  depth: number;
  start: number;
  end: number;
}

const ASSET_BASE = '/pdf-assets/';
const CACHE_LIMIT = 2;
const documents = new Map<string, Promise<unknown>>();

function parseObject(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function readableSourceOf(row: SourceRow): ReadableSource | null {
  const kind = row.kind as ReadableKind;
  if (kind !== 'pdf' && kind !== 'book' && kind !== 'video') return null;
  const meta = parseObject(row.meta_json);
  return {
    id: row.id,
    title: row.title,
    kind,
    pages: Number(meta.pages) > 0 ? Number(meta.pages) : undefined,
    duration: Number(meta.duration) > 0 ? Number(meta.duration) : undefined,
  };
}

function dispose(value: unknown) {
  try {
    void (value as { destroy?: () => Promise<unknown> }).destroy?.()?.catch(() => {});
  } catch {}
}

async function cachedDocument(key: string, load: () => Promise<unknown>): Promise<unknown> {
  const hit = documents.get(key);
  if (hit) {
    documents.delete(key);
    documents.set(key, hit);
    return hit;
  }
  const pending = load().catch((error: unknown) => {
    documents.delete(key);
    throw error;
  });
  documents.set(key, pending);
  while (documents.size > CACHE_LIMIT) {
    const oldest = documents.entries().next();
    if (oldest.done) break;
    documents.delete(oldest.value[0]);
    void oldest.value[1].then(dispose, () => {});
  }
  return pending;
}

type PdfDocument = import('pdfjs-dist').PDFDocumentProxy;

async function pdfDocument(row: SourceRow): Promise<PdfDocument> {
  return (await cachedDocument('pdf:' + row.id, async () => {
    const [file, pdfjs] = await Promise.all([original(row), import('pdfjs-dist/legacy/build/pdf.mjs')]);
    pdfjs.GlobalWorkerOptions.workerSrc = ASSET_BASE + 'legacy/build/pdf.worker.min.mjs';
    const data = new Uint8Array(await file.arrayBuffer());
    return pdfjs.getDocument({
      data,
      cMapUrl: ASSET_BASE + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: ASSET_BASE + 'standard_fonts/',
      wasmUrl: ASSET_BASE + 'wasm/',
      useWorkerFetch: true,
      enableXfa: false,
    }).promise;
  })) as PdfDocument;
}

function textFromPdfItems(items: readonly unknown[]): string {
  const cjk = /[\u3400-\u9fff\uf900-\ufaff]/;
  let output = '';
  for (const item of items) {
    const text = typeof (item as { str?: unknown })?.str === 'string' ? (item as { str: string }).str : '';
    if (!text) continue;
    // 中文逐字排版不加空格，西文单词之间保留空格。
    const last = output.at(-1) || '';
    const needSpace = Boolean(output) && !/\s$/.test(output) && !cjk.test(last) && !cjk.test(text[0] ?? '');
    output += (needSpace ? ' ' : '') + text;
  }
  return output.replace(/\s+/g, ' ').trim();
}

async function pdfContent(row: SourceRow, start: number, end: number): Promise<ReadSourceContent> {
  const doc = await pdfDocument(row);
  const pages: { page: number; text: string }[] = [];
  for (let page = start; page <= Math.min(end, doc.numPages); page += 1) {
    try {
      const pdfPage = await doc.getPage(page);
      const content = await pdfPage.getTextContent();
      pages.push({ page, text: textFromPdfItems(content.items) });
    } catch {
      pages.push({ page, text: '' });
    }
  }
  return { pages };
}

async function bookDocument(row: SourceRow): Promise<Book> {
  return (await cachedDocument('book:' + row.id, async () => {
    const file = await original(row);
    const { makeBook } = await import('../../../../vendor/foliate/view.js');
    const book: unknown = await makeBook(file);
    if (!book) throw new Error('无法解析电子书格式');
    return book;
  })) as Book;
}

async function bookOutline(book: Book): Promise<OutlineEntry[]> {
  const entries: OutlineEntry[] = [];
  for (const item of flattenToc(book.toc) as { href?: unknown; label?: unknown; depth?: unknown }[]) {
    let index = Number.NaN;
    const href = typeof item.href === 'string' ? item.href : '';
    if (href) {
      try {
        const resolved: unknown = book.resolveHref?.(href);
        const resolvedIndex = typeof resolved === 'number'
          ? resolved
          : (resolved as { index?: unknown } | null)?.index;
        if (Number.isFinite(resolvedIndex)) index = Number(resolvedIndex);
      } catch {}
    }
    entries.push({
      label: typeof item.label === 'string' ? item.label : '',
      depth: Number(item.depth) || 0,
      index,
    });
  }
  const sections = book.sections ?? [];
  // 目录项解析失败时按顺序补位，让每个章节都落到一个页区间。
  let cursor = 0;
  for (const entry of entries) {
    if (!Number.isFinite(entry.index)) entry.index = Math.min(cursor, Math.max(0, sections.length - 1));
    cursor = Math.max(cursor, entry.index + 1);
  }
  entries.sort((a, b) => a.index - b.index || a.depth - b.depth);
  return entries;
}

function outlineRanges(entries: readonly OutlineEntry[], sectionCount: number): OutlineRange[] {
  if (!entries.length) {
    return Array.from({ length: sectionCount }, (_, position) => ({
      label: '第 ' + (position + 1) + ' 节',
      depth: 0,
      start: position,
      end: position + 1,
    }));
  }
  const ranges: OutlineRange[] = [];
  for (const [position, entry] of entries.entries()) {
    let end = sectionCount;
    for (const next of entries.slice(position + 1)) {
      // 下一个同级或更高级目录项开始的位置就是本章节结束。
      if (next.index > entry.index && next.depth <= entry.depth) {
        end = next.index;
        break;
      }
    }
    const start = Math.max(0, Math.min(entry.index, sectionCount - 1));
    ranges.push({
      label: entry.label || '第 ' + (start + 1) + ' 节',
      depth: entry.depth,
      start,
      end: Math.max(start + 1, Math.min(end, sectionCount)),
    });
  }
  return ranges;
}

function sectionText(doc: Document): string {
  for (const node of doc.querySelectorAll('script, style, nav, noscript')) node.remove();
  const blocks = [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,dd,dt,figcaption')];
  const text = (blocks.length
    ? blocks.map((node) => node.textContent?.trim() ?? '').filter(Boolean).join('\n\n')
    : doc.body?.textContent ?? '').trim();
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function bookContent(row: SourceRow, locator: ReadLocator): Promise<ReadSourceContent> {
  if (locator.kind !== 'chapter' && locator.kind !== 'cfi') throw new Error('电子书资料需按章节或 CFI 读取');
  const book = await bookDocument(row);
  const sections = book.sections ?? [];
  if (!sections.length) return { sections: [] };
  const ranges = outlineRanges(await bookOutline(book), sections.length);

  let range: OutlineRange | undefined;
  let start = 0;
  if (locator.kind === 'chapter') {
    const chapter = locator.chapter;
    range = ranges.find((item) => item.label === chapter)
      ?? ranges.find((item) => item.label.toLowerCase() === chapter.toLowerCase());
    if (!range) throw new Error('电子书里找不到章节「' + chapter + '」');
    start = range.start;
  } else {
    let index = Number.NaN;
    try {
      const resolved: unknown = book.resolveCFI?.(locator.cfi);
      const resolvedIndex = typeof resolved === 'number'
        ? resolved
        : (resolved as { index?: unknown } | null)?.index;
      if (Number.isFinite(resolvedIndex)) index = Number(resolvedIndex);
    } catch {}
    if (!Number.isFinite(index)) {
      const baseOf = (value: string) => (value.endsWith(')') ? value.slice(0, -1) : value);
      const base = baseOf(locator.cfi);
      index = sections.findIndex((section) => {
        const cfi = typeof section?.cfi === 'string' ? section.cfi : '';
        if (!cfi) return false;
        return cfi === locator.cfi || locator.cfi.startsWith(baseOf(cfi)) || cfi.startsWith(base);
      });
    }
    if (!Number.isFinite(index) || index < 0) throw new Error('找不到 CFI「' + locator.cfi + '」所在的位置');
    start = index;
    range = ranges.find((item) => item.start <= index && index < item.end)
      ?? ranges.find((item) => item.start >= index)
      ?? ranges.at(-1);
  }

  const end = range ? Math.max(start + 1, range.end) : Math.min(start + 1, sections.length);
  const rows: { index: number; chapter: string; cfi: string; text: string }[] = [];
  for (let index = start; index < Math.min(end, sections.length); index += 1) {
    let text = '';
    try {
      const doc = await sections[index]?.createDocument?.();
      text = doc ? sectionText(doc) : '';
    } catch {}
    rows.push({ index, chapter: range?.label ?? '', cfi: sections[index]?.cfi ?? '', text });
  }
  return { sections: rows };
}

function videoContent(row: SourceRow): ReadSourceContent {
  const meta = parseObject(row.meta_json);
  let cues: SubtitleCue[] = [];
  if (row.subtitles_json) {
    try {
      const parsed: unknown = JSON.parse(row.subtitles_json);
      if (Array.isArray(parsed)) cues = parsed as SubtitleCue[];
    } catch {}
  }
  return { cues, transcript: typeof meta.transcript === 'string' ? meta.transcript : '' };
}

async function loadSourceContent(row: SourceRow, kind: ReadableKind, request: ReadRequest): Promise<ReadSourceContent> {
  if (kind === 'video') return videoContent(row);
  if (kind === 'pdf') {
    const locator = request.locator;
    if (locator.kind !== 'pages') throw new Error('PDF 资料需按页码范围读取');
    return pdfContent(row, locator.start, locator.end);
  }
  return bookContent(row, request.locator);
}

export async function readProjectSource(
  repo: ProjectRepository,
  projectId: string,
  source: SourceRow | null | undefined,
  request: SourceReadRequest,
): Promise<ReadResult> {
  if (!source) return { ok: false, code: 'SOURCE_NOT_FOUND', error: '找不到要读取的资料' };
  // 重新读取资料行，拿到刚保存的字幕或解析结果。
  const fresh = await repo.workspace(projectId)
    .then((view) => view.sources.find((item) => item.id === source.id) ?? null)
    .catch(() => null);
  const row = fresh ?? source;
  const readable = readableSourceOf(row);
  if (!readable) return { ok: false, code: 'UNSUPPORTED_SOURCE_KIND', error: '不支持的资料类型' };
  const normalized = normalizeReadRequest(readable, { locator: request.locator, offset: request.offset });
  if (!normalized.ok) return normalized;
  try {
    const content = await loadSourceContent(row, readable.kind, normalized.request);
    return readSourceText(readable, content, normalized.request);
  } catch (error) {
    return {
      ok: false,
      code: 'READ_FAILED',
      error: '读取资料失败：' + (error instanceof Error ? error.message : '未知错误'),
    };
  }
}
