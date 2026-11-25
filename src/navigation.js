const ORIGIN_KEY = 'zhiyu:detail-origin';
const SCROLL_KEY = 'zhiyu:scroll-restore';
const READER_KEY = 'zhiyu:reader-return';

function read(key) {
  try {
    const value = sessionStorage.getItem(key);
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

function write(key, value) {
  try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* storage may be unavailable */ }
}

function clear(key) {
  try { sessionStorage.removeItem(key); } catch { /* storage may be unavailable */ }
}

export function rememberDetailOrigin(hash, y, id) {
  const target = typeof hash === 'string' && hash.startsWith('#') ? hash : '#home';
  if (target !== '#library' && target !== '#home') return;
  write(ORIGIN_KEY, { hash: target, y: Math.max(0, Number(y) || 0), id: String(id || '') });
}

export function detailBackTarget(id) {
  const origin = read(ORIGIN_KEY);
  if (origin && origin.id === id && (origin.hash === '#library' || origin.hash === '#home')) {
    return { hash: origin.hash, y: Math.max(0, Number(origin.y) || 0) };
  }
  return { hash: '#library', y: 0 };
}

export function setScrollRestore(hash, y) {
  if (typeof hash !== 'string' || !hash.startsWith('#')) return;
  write(SCROLL_KEY, { hash, y: Math.max(0, Number(y) || 0) });
}

export function consumeScrollRestore(hash) {
  const value = read(SCROLL_KEY);
  if (!value || value.hash !== hash) return null;
  clear(SCROLL_KEY);
  return Math.max(0, Number(value.y) || 0);
}

export function setReaderReturn(hash) {
  if (typeof hash !== 'string' || !hash.startsWith('#detail/')) return;
  write(READER_KEY, hash);
}

export function readerReturnHash(id) {
  const value = read(READER_KEY);
  if (typeof value !== 'string' || !value.startsWith('#detail/')) return '';
  let target = '';
  try { target = decodeURIComponent(value.slice('#detail/'.length)); } catch { return ''; }
  return target === id ? value : '';
}
