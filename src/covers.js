import { get, patchRecord, storeCover } from './store.js';

import { createCover } from './cover-engine.js';
async function assets() {
  const { default: worker } = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');

  const base = new URL(import.meta.env.DEV ? './node_modules/pdfjs-dist/' : './pdf-assets/', location.href).href;
  return {worker, base};
}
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

export function ensureCover(resource, file, { priority = false } = {}) {
  if (!resource || typeof resource.id !== 'string' || !resource.id) return Promise.resolve('');
  if (cancelled.has(resource.id)) return Promise.resolve('');
  if (urls.has(resource.id)) return Promise.resolve(urls.get(resource.id));
  if (pending.has(resource.id)) return pending.get(resource.id);
  if (resource.thumbState === 'failed') return Promise.resolve('');
  const promise = new Promise(resolve => {
    const job = { resource, file, resolve };
    if (priority) queue.unshift(job);
    else queue.push(job);
    pump();
  });
  pending.set(resource.id, promise);
  return promise;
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
        if (!cancelled.has(job.resource.id)) await markFailed(job.resource);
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

async function runJob({ resource, file }) {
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
    if (!cancelled.has(resource.id)) await markFailed(resource);
    return '';
  }
  const result = await createCover(resource, source, assets);
  if (cancelled.has(resource.id)) return '';
  if (result?.meta) resource.meta = { ...(resource.meta || {}), ...result.meta };
  if (!result?.blob) {
    await markFailed(resource);
    return '';
  }
  resource.thumb = true;
  resource.thumbState = 'ready';
  await storeCover(resource, result.blob);
  const url = URL.createObjectURL(result.blob);
  urls.set(resource.id, url);
  return url;
}

async function markFailed(resource) {
  if (!resource?.id) return;
  resource.thumb = false;
  resource.thumbState = 'failed';
  await patchRecord(resource, { thumb: false, thumbState: 'failed' }).catch(() => {});
}
