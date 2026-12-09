import { coverUrl, ensureCover } from './covers.js';
import { kindLabel } from './library-state.js';
import { resourceProgress } from './resource-progress.js';
import { html, icon, progressBar } from './ui.js';

const KIND_GLYPH = { video: 'video', pdf: 'pdf', book: 'book' };

export function coverMarkup(resource, { progress = false, thumb = false, className = '' } = {}) {
  const kind = resource?.kind || 'book';
  const failed = resource?.thumbState === 'failed';
  const classes = 'cover-frame' + (thumb ? ' thumb' : '') + (className ? ' ' + className : '')
    + (failed ? ' is-fallback' : ' is-loading');
  const video = kind === 'video';
  return '<span class="' + classes + '" data-kind="' + html(kind) + '" data-cover-id="' + html(resource.id) + '">'
    + (video ? '<img class="cover-backdrop" data-cover-src alt="" decoding="async">' : '')
    + '<img class="cover-img" data-cover-src alt="" decoding="async" loading="lazy">'
    + '<span class="cover-fallback" aria-hidden="true">'
    + '<span class="cover-fallback-mark">' + html(fallbackMark(resource.title)) + '</span>'
    + '<span class="cover-fallback-kind">' + icon(KIND_GLYPH[kind] || 'library') + kindLabel(kind) + '</span>'
    + '</span>'
    + (thumb ? '' : '<span class="cover-badge" aria-hidden="true">' + icon(KIND_GLYPH[kind] || 'library') + '</span>')
    + (video ? '<span class="cover-play" aria-hidden="true">' + icon('video') + '</span>' : '')
    + (progress ? progressMarkup(resource) : '')
    + '</span>';
}

export function hydrateCovers(root, records, { priority = false, store = 'resources' } = {}) {
  if (!root) return;
  const byId = new Map((Array.isArray(records) ? records : []).map(record => [record.id, record]));
  const frames = [...root.querySelectorAll('[data-cover-id]:not([data-cover-ambient])')];
  const ambients = [...root.querySelectorAll('[data-cover-ambient][data-cover-id]')];
  const ids = new Set([...frames, ...ambients].map(node => node.dataset.coverId));
  for (const id of ids) {
    const matchingFrames = frames.filter(frame => frame.dataset.coverId === id);
    const matchingAmbients = ambients.filter(node => node.dataset.coverId === id);
    const resource = byId.get(id);
    if (!resource) {
      for (const frame of matchingFrames) markFallback(frame);
      continue;
    }
    const apply = url => {
      for (const frame of matchingFrames) if (frame.isConnected) applyCover(frame, url);
      for (const ambient of matchingAmbients) if (ambient.isConnected) ambient.src = url;
    };
    const failed = () => {
      for (const frame of matchingFrames) if (frame.isConnected) markFallback(frame);
    };
    const url = coverUrl(id);
    if (url) {
      apply(url);
      continue;
    }
    ensureCover(resource, null, { priority, store }).then(ready => {
      if (!ready) { failed(); return; }
      apply(ready);
    }).catch(failed);
  }
}

export function applyCover(frame, url) {
  if (!frame || !url) return;
  if (frame.dataset.coverApplied === url && frame.classList.contains('is-ready')) return;
  frame.dataset.coverApplied = url;
  const images = [...frame.querySelectorAll('img[data-cover-src]')];
  if (!images.length) return;
  const primary = frame.querySelector('.cover-img[data-cover-src]') || images[0];
  const ready = () => {
    frame.classList.remove('is-loading');
    frame.classList.remove('is-fallback');
    frame.classList.add('is-ready');
  };
  const failed = () => markFallback(frame);
  if (primary.complete && primary.naturalWidth > 0) ready();
  else {
    primary.addEventListener('load', ready, { once: true });
    primary.addEventListener('error', failed, { once: true });
  }
  for (const image of images) {
    if (image.getAttribute('src') !== url) image.src = url;
  }
}

function markFallback(frame) {
  frame.classList.remove('is-loading');
  frame.classList.add('is-fallback');
}

function progressMarkup(resource) {
  if (!resource.lastOpened) return '';
  const info = resourceProgress(resource);
  return '<span class="cover-progress">' + progressBar(info.percent, '学习进度')
    + '<small>' + html(info.label) + '</small></span>';
}

function fallbackMark(title) {
  const text = String(title || '').replace(/\s+/g, '');
  return text.slice(0, 2) || '知';
}
