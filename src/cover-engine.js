const BOOK_SIZE = [480, 720];
const VIDEO_SIZE = [640, 360];
const IMAGE_TIMEOUT = 15000;
const VIDEO_TIMEOUT = 8000;

export async function createCover(resource, file, assets) {
  if (resource.kind === 'video') return videoCover(file);
  if (resource.kind === 'pdf') return pdfCover(file, assets);
  if (resource.kind === 'book') return bookCover(file);
  return null;
}

async function bookCover(file) {
  const { makeBook } = await import('../vendor/foliate/view.js');
  const book = await withTimeout(makeBook(file), IMAGE_TIMEOUT);
  const meta = { ...normalizeBookMeta(book.metadata), chapters: book.sections?.length };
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

async function pdfCover(file, assets) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const {worker, base} = await assets();
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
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
