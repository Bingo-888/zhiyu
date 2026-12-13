// 无界面提取页：只读已有文字，不做 OCR 与转写。
import { makeBook } from '../vendor/foliate/view.js';
import { readSourceText } from '../packages/storage/dist/source-reading.js';
import { createRangeFile } from './range-file.js';
import { bookSectionRows, textFromPdfItems } from './text-extract.js';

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

async function bookContent(request) {
  const locator = request.locator;
  if (locator.kind !== 'chapter' && locator.kind !== 'cfi') throw Error('电子书资料需按章节或 CFI 读取');
  const book = await bookDocument();
  return { sections: await bookSectionRows(book, locator) };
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
