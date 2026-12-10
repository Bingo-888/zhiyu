/**
 * 阅读器返回位置。
 *
 * 从项目资料页打开资料时记录来源 hash 和资料 id；阅读器关闭后回到来源页，
 * 而不是回到项目首页。只依赖 sessionStorage，读写失败时静默降级。
 */

const READER_KEY = 'zhiyu:reader-return';

function read() {
  try {
    const value = sessionStorage.getItem(READER_KEY);
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

export function setReaderReturn(hash, id) {
  if (typeof hash !== 'string' || !hash.startsWith('#')) return;
  try {
    sessionStorage.setItem(READER_KEY, JSON.stringify({ hash, id: String(id || '') }));
  } catch { /* storage may be unavailable */ }
}

export function readerReturnHash(id) {
  const value = read();
  if (!value || typeof value !== 'object' || typeof value.hash !== 'string' || !value.hash.startsWith('#')) {
    return '';
  }
  return String(id || '') === String(value.id || '') ? value.hash : '';
}
