/**
 * 项目资料的 DOM-free 元数据助手。
 *
 * 0.5.0 起资料只作为项目内的独立拷贝存在于 `sources` store；旧的全局资料库
 * 及其视图/排序/筛选状态已移除，路由与界面都从项目进入。
 */

const KIND_LABELS = Object.freeze({ video: '视频', pdf: 'PDF', book: '电子书' });

export function kindLabel(kind) {
  return KIND_LABELS[kind] || '资料';
}

export const isReaderKind = kind => kind === 'book' || kind === 'pdf';

/**
 * 按 id 解析可阅读/播放的项目资料；找不到时返回 null。
 */
export function findReadingRecord(state, id) {
  const sources = Array.isArray(state?.sources) ? state.sources : [];
  return sources.find(item => item?.id === id) || null;
}

export function formatSize(bytes) {
  const value = Number(bytes) || 0;
  if (value <= 0) return '—';
  if (value < 1024) return value + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return (Math.round(size * 10) / 10).toFixed(1).replace('.0', '') + ' ' + units[index];
}
