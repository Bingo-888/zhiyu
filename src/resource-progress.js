import { timeLabel } from './subtitles.js';

const clampPercent = value => Math.min(100, Math.max(0, Math.round(Number(value) || 0)));

/**
 * Derive the rendered progress of a library resource from the fields the app
 * already persists. Returns a clamped percentage and a short Chinese label.
 * Pure and DOM-free so it can be unit tested in Node.
 */
export function resourceProgress(resource = {}) {
  if (!resource || !resource.lastOpened) return { percent: 0, label: '未开始' };
  if (resource.kind === 'video') {
    const position = Math.max(0, Number(resource.position) || 0);
    const duration = Math.max(0, Number(resource.duration) || 0);
    const percent = duration > 0 ? clampPercent((position / duration) * 100) : 0;
    return {
      percent,
      label: duration > 0 ? timeLabel(position) + ' / ' + timeLabel(duration) : timeLabel(position),
    };
  }
  if (resource.kind === 'pdf') {
    const page = Math.max(1, Math.round(Number(resource.position) || 1));
    const pageCount = Math.max(0, Math.round(Number(resource.pageCount) || 0));
    const stored = Number(resource.percent);
    const percent = Number.isFinite(stored) && resource.percent !== null && resource.percent !== undefined
      ? clampPercent(stored)
      : pageCount > 0 ? clampPercent((page / pageCount) * 100) : 0;
    return {
      percent,
      label: '第 ' + page + ' 页' + (pageCount > 0 ? ' / ' + pageCount + ' 页' : ''),
    };
  }
  const percent = clampPercent(resource.percent);
  return { percent, label: percent + '%' };
}
