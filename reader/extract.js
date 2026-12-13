// 无界面提取页：只读已有文字，不做 OCR 与转写。
import { makeBook } from '../vendor/foliate/view.js';
import { readSourceText } from '../packages/storage/dist/source-reading.js';
import { flattenToc } from '../src/reader/toc.js';
import { createRangeFile } from './range-file.js';

const source = JSON.parse(decodeURIComponent(location.hash.slice(1)));
const bridge = window.ReactNativeWebView ?? window.chrome.webview;
const send = (data) => bridge?.postMessage(JSON.stringify(data));
const file = createRangeFile(source);

const readable = {
  id: source.id,
  title: source.title,
  kind: source.kind,
  pages: Number(source.pages) > 0 ? Number(source.pages) : undefined,
};

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;

function textFromPdfItems(items) {
  let output = '';
  for (const item of items) {
    const text = typeof item?.str === 'string' ? item.str : '';
    if (!text) continue;
    // 中文按字排列时不要插空格；西文单词之间保留空格。
    const last = output.at(-1) || '';
    const needSpace = output && !/\s$/.test(output) && !CJK.test(last) && !CJK.test(text[0]);
    output += (needSpace ? ' ' : '') + text;
  }
  return output.replace(/\s+/g, ' ').trim();
}

let pdfTask = null;

async function openPdf() {
  if (!(file.size > 0)) throw Error('资料文件大小未知');
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const base = new URL('/pdf-assets/', location.href).href;
  const worker = base + 'legacy/build/pdf.worker.min.mjs';
  let workerURL;
  if (location.hostname === 'reader.invalid' && /Android/.test(navigator.userAgent)) {
    const response = await fetch(worker).catch(() => { throw Error('无法请求 PDF 阅读组件'); });
    if (!response.ok) throw Error('无法加载 PDF 阅读组件');
    workerURL = URL.createObjectURL(await response.blob());
  }
  pdfjs.GlobalWorkerOptions.workerSrc = workerURL ?? worker;
  const range = new pdfjs.PDFDataRangeTransport(file.size, new Uint8Array());
  range.requestDataRange = (start, end) => {
    file.slice(start, end).arrayBuffer()
      .then((bytes) => range.onDataRange(start, new Uint8Array(bytes)))
      .catch(() => {});
  };
  const loading = pdfjs.getDocument({
    range,
    disableStream: true,
    disableAutoFetch: true,
    rangeChunkSize: 262144,
    cMapUrl: base + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/',
  });
  return loading.promise;
}

function pdfDocument() {
  if (!pdfTask) {
    pdfTask = openPdf().catch((error) => {
      pdfTask = null;
      throw error;
    });
  }
  return pdfTask;
}

async function pdfContent(request) {
  const locator = request.locator;
  const doc = await pdfDocument();
  const pages = [];
  const last = Math.min(locator.end, Number(doc.numPages) || locator.end);
  for (let page = locator.start; page <= last; page += 1) {
    try {
      const sheet = await doc.getPage(page);
      const content = await sheet.getTextContent();
      pages.push({ page, text: textFromPdfItems(content.items) });
    } catch {
      pages.push({ page, text: '' });
    }
  }
  return { pages };
}

let bookTask = null;

function bookDocument() {
  if (!bookTask) {
    bookTask = makeBook(file).then((book) => {
      if (!book) throw Error('无法解析电子书格式');
      return book;
    }).catch((error) => {
      bookTask = null;
      throw error;
    });
  }
  return bookTask;
}

function sectionCfi(section) {
  return typeof section?.cfi === 'string' ? section.cfi : '';
}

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
    ? blocks.map((node) => node.textContent.trim()).filter(Boolean).join('\n\n')
    : (doc.body || doc.documentElement)?.textContent || '').trim();
  return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function bookContent(request) {
  const locator = request.locator;
  if (locator.kind !== 'chapter' && locator.kind !== 'cfi') throw Error('电子书资料需按章节或 CFI 读取');
  const book = await bookDocument();
  const sections = Array.isArray(book.sections) ? book.sections : [];
  if (!sections.length) return { sections: [] };
  const ranges = outlineRanges(await bookOutline(book), sections.length);

  let range;
  let start = 0;
  if (locator.kind === 'chapter') {
    const chapter = locator.chapter;
    range = ranges.find((item) => item.label === chapter)
      || ranges.find((item) => item.label.toLowerCase() === chapter.toLowerCase());
    if (!range) throw Error('电子书里找不到章节「' + chapter + '」');
    start = range.start;
  } else {
    let index = Number.NaN;
    try {
      const resolved = book.resolveCFI?.(locator.cfi);
      const resolvedIndex = typeof resolved === 'number' ? resolved : resolved?.index;
      if (Number.isFinite(resolvedIndex)) index = resolvedIndex;
    } catch { /* 退回到匹配节 CFI 前缀 */ }
    if (!Number.isFinite(index)) {
      const cfiBase = (value) => (value.endsWith(')') ? value.slice(0, -1) : value);
      const base = cfiBase(locator.cfi);
      index = sections.findIndex((section) => {
        const cfi = sectionCfi(section);
        if (!cfi) return false;
        return cfi === locator.cfi || locator.cfi.startsWith(cfiBase(cfi)) || cfi.startsWith(base);
      });
    }
    if (!Number.isFinite(index) || index < 0) throw Error('找不到 CFI「' + locator.cfi + '」所在的位置');
    start = index;
    range = ranges.find((item) => item.start <= index && index < item.end)
      || ranges.find((item) => item.start >= index)
      || ranges.at(-1);
  }

  const end = range ? Math.max(start + 1, range.end) : Math.min(start + 1, sections.length);
  const rows = [];
  for (let index = start; index < Math.min(end, sections.length); index += 1) {
    let text = '';
    try {
      text = sectionText(await sections[index]?.createDocument?.());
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

async function contentFor(request) {
  if (source.kind === 'pdf') {
    if (request.locator.kind !== 'pages') throw Error('PDF 资料需按页码范围读取');
    return pdfContent(request);
  }
  if (source.kind === 'book') return bookContent(request);
  throw Error('不支持的资料类型');
}

async function handleRead(message) {
  const requestId = message?.requestId;
  const request = message?.request;
  if (!request || !request.locator) return;
  let result;
  try {
    result = readSourceText(readable, await contentFor(request), request);
  } catch (error) {
    result = { ok: false, code: 'READ_FAILED', error: '读取资料失败：' + (error?.message || '未知错误') };
  }
  send({ type: 'result', requestId, result });
}

window.__zhiyuExtract = (raw) => {
  let message = raw;
  if (typeof raw === 'string') {
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
  }
  if (message?.type === 'read') void handleRead(message);
};

if (bridge) send({ type: 'ready' });
