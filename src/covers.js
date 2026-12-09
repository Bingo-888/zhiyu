import { get, patchRecord, storeCover } from './store.js';

const BOOK_SIZE = [480, 720];
const VIDEO_SIZE = [640, 360];
const IMAGE_TIMEOUT = 15000;
const VIDEO_TIMEOUT = 8000;

const urls = new Map();
const pending = new Map();
const cancelled = new Set();
const queue = [];
let running = false;

export function coverUrl(id) {
  return urls.get(id) || '';
}

export function forgetCover(id) {
  const url = urls.get(id);
  if (url) URL.revokeObjectURL(url);
  urls.delete(id);
  pending.delete(id);
  cancelled.add(id);
}

export function ensureCover(resource, file, { priority = false, store = 'resources' } = {}) {
  if (!resource || typeof resource.id !== 'string' || !resource.id) return Promise.resolve('');
  if (cancelled.has(resource.id)) return Promise.resolve('');
  if (urls.has(resource.id)) return Promise.resolve(urls.get(resource.id));
  if (pending.has(resource.id)) return pending.get(resource.id);
  if (resource.thumbState === 'failed') return Promise.resolve('');
  const promise = new Promise(resolve => {
    const job = { resource, file, store, resolve };
    if (priority) queue.unshift(job);
    else queue.push(job);
    pump();
  });
  pending.set(resource.id, promise);
  return promise;
}

export function retryCover(resource, store = 'resources') {
  if (!resource) return Promise.resolve('');
  if (pending.has(resource.id)) return pending.get(resource.id);
  cancelled.delete(resource.id);
  forgetCover(resource.id);
  cancelled.delete(resource.id);
  resource.thumb = false;
  resource.thumbState = '';
  return patchRecord(resource, { thumb: false, thumbState: '' }, store)
    .catch(() => {})
    .then(() => ensureCover(resource, null, { priority: true, store }));
}

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      await nextIdle();
      const job = queue.shift();
      let url = '';
      try {
        url = await runJob(job);
      } catch (error) {
        console.warn('封面生成失败', job.resource?.title, error);
        if (!cancelled.has(job.resource.id)) await markFailed(job.resource, job.store);
      }
      pending.delete(job.resource.id);
      job.resolve(url);
    }
  } finally {
    running = false;
  }
}

function nextIdle() {
  return new Promise(resolve => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 800 });
    else setTimeout(resolve, 16);
  });
}

async function runJob({ resource, file, store }) {
  if (cancelled.has(resource.id)) return '';
  if (resource.thumb) {
    const existing = await get('files', 'thumb:' + resource.id).catch(() => null);
    if (existing) {
      const url = URL.createObjectURL(existing);
      urls.set(resource.id, url);
      return url;
    }
  }
  const source = file || await get('files', resource.id).catch(() => null);
  if (!source) {
    if (!cancelled.has(resource.id)) await markFailed(resource, store);
    return '';
  }
  const result = await createCover(resource, source);
  if (cancelled.has(resource.id)) return '';
  if (result?.meta) resource.meta = { ...(resource.meta || {}), ...result.meta };
  if (!result?.blob) {
    await markFailed(resource, store);
    return '';
  }
  resource.thumb = true;
  resource.thumbState = 'ready';
  await storeCover(resource, result.blob, store);
  const url = URL.createObjectURL(result.blob);
  urls.set(resource.id, url);
  return url;
}

async function markFailed(resource, store) {
  if (!resource?.id) return;
  resource.thumb = false;
  resource.thumbState = 'failed';
  await patchRecord(resource, { thumb: false, thumbState: 'failed' }, store).catch(() => {});
}

async function createCover(resource, file) {
  if (resource.kind === 'video') return videoCover(file);
  if (resource.kind === 'pdf') return pdfCover(file);
  if (resource.kind === 'book') return bookCover(file);
  return null;
}

async function bookCover(file) {
  const { makeBook } = await import('../vendor/foliate/view.js');
  const book = await withTimeout(makeBook(file), IMAGE_TIMEOUT);
  const meta = normalizeBookMeta(book.metadata);
  let bitmap = null;
  try {
    const cover = await book.getCover?.();
    if (cover) bitmap = await decodeImage(cover);
  } catch (error) {
    console.warn('读取电子书封面失败', error);
  }
  if (!bitmap) return { blob: null, meta };
  try {
    const blob = await drawContained(bitmap, BOOK_SIZE[0], BOOK_SIZE[1]);
    return { blob, meta };
  } finally {
    bitmap.close?.();
  }
}

async function pdfCover(file) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { default: worker } = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const base = new URL(import.meta.env.DEV ? './node_modules/pdfjs-dist/' : './pdf-assets/', location.href).href;
  const data = new Uint8Array(await file.arrayBuffer());
  const loading = pdfjs.getDocument({
    data,
    cMapUrl: base + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/',
  });
  let pdf = null;
  try {
    pdf = await withTimeout(loading.promise, IMAGE_TIMEOUT);
    const info = await pdf.getMetadata().catch(() => null);
    const meta = {
      pages: pdf.numPages,
      author: plainText(info?.info?.Author, 120),
      description: '',
    };
    const page = await pdf.getPage(1);
    const natural = page.getViewport({ scale: 1 });
    const scale = Math.min(BOOK_SIZE[0] / natural.width, BOOK_SIZE[1] / natural.height);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = BOOK_SIZE[0];
    canvas.height = BOOK_SIZE[1];
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({
      canvasContext: context,
      viewport,
      transform: [1, 0, 0, 1, (canvas.width - viewport.width) / 2, (canvas.height - viewport.height) / 2],
    }).promise;
    const blob = await canvasBlob(canvas);
    return { blob, meta };
  } finally {
    try { await (pdf || loading).destroy?.(); } catch { /* ignore */ }
  }
}

async function videoCover(file) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await withTimeout(new Promise((resolve, reject) => {
      video.addEventListener('loadeddata', resolve, { once: true });
      video.addEventListener('error', () => reject(new Error('无法解码视频')), { once: true });
    }), VIDEO_TIMEOUT);
    if (!video.videoWidth || !video.videoHeight) throw new Error('视频没有可用的画面');
    const target = Math.min(Math.max(0.1, (video.duration || 0) * 0.05), 1);
    await withTimeout(new Promise(resolve => {
      video.addEventListener('seeked', resolve, { once: true });
      try { video.currentTime = target; } catch { resolve(); }
    }), 4000).catch(() => {});
    const canvas = document.createElement('canvas');
    canvas.width = VIDEO_SIZE[0];
    canvas.height = VIDEO_SIZE[1];
    const context = canvas.getContext('2d');
    context.fillStyle = '#000000';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const scale = Math.min(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
    const width = video.videoWidth * scale;
    const height = video.videoHeight * scale;
    context.drawImage(video, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    const blob = await canvasBlob(canvas);
    return { blob, meta: { duration: Math.round(video.duration || 0) } };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function drawContained(bitmap, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  const scale = Math.min(width / bitmap.width, height / bitmap.height);
  const drawWidth = bitmap.width * scale;
  const drawHeight = bitmap.height * scale;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
  return canvasBlob(canvas);
}

function canvasBlob(canvas) {
  return new Promise(resolve => {
    try {
      canvas.toBlob(blob => resolve(blob), 'image/jpeg', 0.82);
    } catch {
      resolve(null);
    }
  });
}

async function decodeImage(blob) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(blob); } catch { /* fall through */ }
  }
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(blob);
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('无法读取封面图片')); };
    image.src = url;
  });
}

function normalizeBookMeta(metadata = {}) {
  const source = metadata && typeof metadata === 'object' ? metadata : {};
  return {
    author: authorText(source.author || source.creator || source.contributor),
    description: plainText(source.description, 600),
  };
}

function authorText(value) {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list.map(item => {
    if (typeof item === 'string') return item;
    if (!item || typeof item !== 'object') return '';
    const name = item.name;
    if (typeof name === 'string') return name;
    if (name && typeof name === 'object') {
      return name.zh || name['zh-CN'] || name['zh-Hans'] || name.und
        || Object.values(name).find(Boolean) || '';
    }
    return '';
  }).filter(Boolean).join('、').slice(0, 120);
}

function plainText(value, max) {
  if (typeof value !== 'string' || !value.trim()) return '';
  let text = value;
  try {
    text = new DOMParser().parseFromString(value, 'text/html').body.textContent || '';
  } catch {
    text = value.replace(/<[^>]*>/g, ' ');
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, max);
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('封面生成超时')), ms);
    Promise.resolve(promise).then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); },
    );
  });
}
