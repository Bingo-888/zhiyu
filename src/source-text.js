/**
 * 项目资料的文字提取（浏览器/Electron 专用）。
 *
 * AI 只能读取已经存在的文字：PDF 用 pdf.js 提取文字层，电子书用 Foliate
 * 解析章节，视频只读取已导入的字幕或逐字稿。这里不做 OCR，也不自动转写；
 * 有没有文字由 src/source-reading.js 统一判断并给出明确提示。
 */

import { get } from './store.js';
import { readSourceText } from './source-reading.js';

const MAX_CACHED_DOCUMENTS = 3;
const pdfDocuments = new Map();
const bookDocuments = new Map();

function cacheDocument(cache, key, load, dispose) {
  const hit = cache.get(key);
  if (hit) {
    // 命中后移到队尾，最近使用的资料留在缓存里。
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const promise = load().catch(error => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, promise);
  while (cache.size > MAX_CACHED_DOCUMENTS) {
    const [oldKey, old] = cache.entries().next().value;
    cache.delete(oldKey);
    Promise.resolve(old).then(dispose, () => {});
  }
  return promise;
}

async function readFile(source) {
  const file = await get('files', source.id);
  if (!file) throw new Error('找不到本地文件，请重新导入');
  return file;
}

function textFromPdfItems(items) {
  let output = '';
  for (const item of items) {
    const text = typeof item?.str === 'string' ? item.str : '';
    if (!text) continue;
    // 中文按字排列时不要插空格；西文单词之间保留空格。
    const cjk = /[\u3400-\u9fff\uf900-\ufaff]/;
    const last = output.at(-1) || '';
    const needSpace = output && !/\s$/.test(output) && !cjk.test(last) && !cjk.test(text[0]);
    output += (needSpace ? ' ' : '') + text;
  }
  return output.replace(/\s+/g, ' ').trim();
}

function pdfDocument(source) {
  return cacheDocument(pdfDocuments, source.id, async () => {
    const file = await readFile(source);
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const { default: worker } = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
    const base = new URL(import.meta.env.DEV ? './node_modules/pdfjs-dist/' : './pdf-assets/', location.href).href;
    const data = new Uint8Array(await file.arrayBuffer());
    const loadingTask = pdfjs.getDocument({
      data,
      cMapUrl: base + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/',
      wasmUrl: base + 'wasm/',
      isEvalSupported: false, useWorkerFetch: true, enableXfa: false,
    });
    return loadingTask.promise;
  }, doc => { doc?.destroy?.().catch?.(() => {}); });
}

async function loadPdfContent(source, locator) {
  const doc = await pdfDocument(source);
  const pages = [];
  const last = Math.min(locator.end, Number(doc.numPages) || locator.end);
  for (let page = locator.start; page <= last; page += 1) {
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

function flattenToc(items, depth = 0, output = []) {
  if (!Array.isArray(items)) return output;
  for (const item of items) {
    if (!item) continue;
    const label = String(item.label || item.title || '').replace(/\s+/g, ' ').trim();
    output.push({ href: item.href || item.url || '', label, depth });
    flattenToc(item.subitems || item.items, depth + 1, output);
  }
  return output;
}

function bookDocument(source) {
  return cacheDocument(bookDocuments, source.id, async () => {
    const file = await readFile(source);
    const { makeBook } = await import('../vendor/foliate/view.js');
    const book = await makeBook(file);
    if (!book) throw new Error('无法解析电子书格式');
    return book;
  });
}

function sectionCfi(section) {
  return typeof section?.cfi === 'string' ? section.cfi : '';
}

/** 把目录项解析成统一的行：label + 起始 spine 下标 + 层级。 */
async function bookOutline(book) {
  const entries = [];
  for (const item of flattenToc(book.toc)) {
    let index = Number.NaN;
    if (item.href) {
      try {
        const resolved = await book.resolveHref?.(item.href);
        const resolvedIndex = typeof resolved === 'number' ? resolved : resolved?.index;
        if (Number.isFinite(resolvedIndex)) index = resolvedIndex;
      } catch { /* 目录项无法解析时退回到顺序下标 */ }
    }
    entries.push({ label: item.label, depth: item.depth, index });
  }
  const sections = Array.isArray(book.sections) ? book.sections : [];
  // 目录解析失败的项按顺序补位，保证每个章节都能落到一个页面区间。
  let cursor = 0;
  for (const entry of entries) {
    if (!Number.isFinite(entry.index)) entry.index = Math.min(cursor, Math.max(0, sections.length - 1));
    cursor = Math.max(cursor, entry.index + 1);
  }
  entries.sort((a, b) => a.index - b.index || a.depth - b.depth);
  return entries;
}

function outlineRanges(entries, sectionCount) {
  if (!entries.length) {
    return Array.from({ length: sectionCount }, (_, index) => ({
      label: '第 ' + (index + 1) + ' 节', depth: 0, start: index, end: index + 1,
    }));
  }
  const ranges = [];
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

function sectionText(doc) {
  if (!doc) return '';
  for (const node of doc.querySelectorAll('script, style, nav, noscript')) node.remove();
  const blocks = [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,dd,dt,figcaption')];
  const text = (blocks.length
    ? blocks.map(node => node.textContent.trim()).filter(Boolean).join('\n\n')
    : (doc.body || doc.documentElement)?.textContent || '').trim();
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function loadBookContent(source, locator) {
  const book = await bookDocument(source);
  const sections = Array.isArray(book.sections) ? book.sections : [];
  if (!sections.length) return { sections: [] };
  const ranges = outlineRanges(await bookOutline(book), sections.length);

  let range;
  let start = 0;
  if (locator.kind === 'chapter') {
    const chapter = locator.chapter;
    range = ranges.find(item => item.label === chapter)
      || ranges.find(item => item.label.toLowerCase() === chapter.toLowerCase());
    if (!range) throw new Error('电子书里找不到章节「' + chapter + '」');
    start = range.start;
  } else {
    let index = Number.NaN;
    try {
      const resolved = book.resolveCFI?.(locator.cfi);
      const resolvedIndex = typeof resolved === 'number' ? resolved : resolved?.index;
      if (Number.isFinite(resolvedIndex)) index = resolvedIndex;
    } catch { /* 退回到匹配节 CFI 前缀 */ }
    if (!Number.isFinite(index)) {
      const cfiBase = value => (value.endsWith(')') ? value.slice(0, -1) : value);
      const base = cfiBase(locator.cfi);
      index = sections.findIndex(section => {
        const cfi = sectionCfi(section);
        if (!cfi) return false;
        return cfi === locator.cfi || locator.cfi.startsWith(cfiBase(cfi)) || cfi.startsWith(base);
      });
    }
    if (!Number.isFinite(index) || index < 0) {
      throw new Error('找不到 CFI「' + locator.cfi + '」所在的位置');
    }
    start = index;
    range = ranges.find(item => item.start <= index && index < item.end)
      || ranges.find(item => item.start >= index)
      || ranges.at(-1);
  }

  const end = range ? Math.max(start + 1, range.end) : Math.min(start + 1, sections.length);
  const rows = [];
  for (let index = start; index < Math.min(end, sections.length); index += 1) {
    let text = '';
    try {
      const section = sections[index];
      text = sectionText(await section?.createDocument?.());
    } catch {
      text = '';
    }
    rows.push({
      index,
      chapter: range?.label || '',
      cfi: sectionCfi(sections[index]),
      text,
    });
  }
  return { sections: rows };
}

async function loadSourceContent(source, request) {
  if (source.kind === 'video') {
    // 视频没有可解析的文字层：只读取导入时保存的字幕或逐字稿。
    return {
      cues: Array.isArray(source.cues) ? source.cues : [],
      transcript: typeof source.transcript === 'string' ? source.transcript : '',
    };
  }
  if (source.kind === 'pdf') return loadPdfContent(source, request.locator);
  if (source.kind === 'book') return loadBookContent(source, request.locator);
  throw new Error('不支持的资料类型');
}

/**
 * 供项目 AI 助手注入的读取器：提取资料文字并交给纯函数适配层，
 * 返回带页码/章节/时间定位的文字块。
 */
export async function readProjectSource(source, request) {
  if (!source || typeof source !== 'object' || !source.id) {
    return { ok: false, code: 'SOURCE_NOT_FOUND', error: '找不到要读取的资料' };
  }
  try {
    const content = await loadSourceContent(source, request);
    return readSourceText(source, content, request);
  } catch (error) {
    return {
      ok: false,
      code: 'READ_FAILED',
      error: '读取资料失败：' + (error?.message || '未知错误'),
    };
  }
}
