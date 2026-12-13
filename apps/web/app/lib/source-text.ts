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
import { bookSectionRows, textFromPdfItems } from '../../../../reader/text-extract.js';
import { original } from './materials';

type SourceRow = Workspace['sources'][number];

export interface SourceReadRequest {
  locator: ReadLocator;
  offset: number;
}

interface Book {
  toc: unknown;
  sections?: unknown[];
  resolveHref?: (href: string) => unknown;
  resolveCFI?: (cfi: string) => unknown;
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

async function pdfContent(row: SourceRow, start: number, end: number): Promise<ReadSourceContent> {
  const doc = await pdfDocument(row);
  const pages: { page: number; text: string }[] = [];
  for (let page = start; page <= Math.min(end, doc.numPages); page += 1) {
    try {
      const pdfPage = await doc.getPage(page);
      const content = await pdfPage.getTextContent();
      pages.push({ page, text: textFromPdfItems(content.items) as string });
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

async function bookContent(row: SourceRow, locator: ReadLocator): Promise<ReadSourceContent> {
  if (locator.kind !== 'chapter' && locator.kind !== 'cfi') throw new Error('电子书资料需按章节或 CFI 读取');
  const book = await bookDocument(row);
  return { sections: await bookSectionRows(book, locator) };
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
