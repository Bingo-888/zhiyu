import { mount } from './core.js';

const source = JSON.parse(decodeURIComponent(location.hash.slice(1)));
const bridge = window.ReactNativeWebView ?? window.chrome.webview;
const send = (data) => bridge.postMessage(JSON.stringify(data));
const size = source.size;
const chunk = 512 * 1024;
let cached;

async function read(offset, limit) {
  const windows = Boolean(window.chrome?.webview);
  const origin = windows ? 'https://sources.invalid' : '';
  // Android's WebView may seek a second time on an already sliced Range stream.
  const header = windows ? 'Range' : 'X-Zhiyu-Range';
  const response = await fetch(origin + '/sources/' + source.id, {
    headers: { [header]: 'bytes=' + offset + '-' + (limit - 1) },
  }).catch(() => {
    throw Error('无法请求资料片段 ' + offset);
  });
  if (response.status !== (windows ? 206 : 200)) throw Error('无法读取资料片段');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== limit - offset) throw Error('资料片段不完整');
  return bytes;
}

const file = {
  size,
  name: source.filename,
  type: '',
  slice(start = 0, end = size) {
    start = Math.max(0, start < 0 ? size + start : start);
    end = Math.min(size, end < 0 ? size + end : end);
    return {
      async arrayBuffer() {
        const result = new Uint8Array(Math.max(0, end - start));
        // Reuse adjacent PalmDOC records during the MOBI index scan.
        for (let offset = start; offset < end;) {
          const base = Math.floor(offset / chunk) * chunk;
          if (cached?.base !== base) cached = { base, bytes: read(base, Math.min(size, base + chunk)) };
          const bytes = await cached.bytes;
          const limit = Math.min(end, base + chunk);
          result.set(bytes.subarray(offset - base, limit - base), offset - start);
          offset = limit;
        }
        return result.buffer;
      },
    };
  },
  // zip.js uses this for small archives whose directory fits in the first chunk.
  arrayBuffer() {
    if (size > chunk) throw Error('资料需分段读取');
    return this.slice().arrayBuffer();
  },
};

let seq = 0;
const pending = new Map();
function invokeHost(type, payload) {
  const requestId = 'req-' + (++seq);
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject });
    send({ type, requestId, ...payload });
  });
}

const controller = mount(document.querySelector('#reader'), file, source, {
  annotations: source.annotations || [],
  preferences: source.preferences,
  customized: source.customized,
  pdfSettings: source.pdfSettings,
  ui: source.ui,
  appearance: source.appearance,
  playlist: source.playlist || [],
  videoSrc: window.chrome?.webview ? 'https://sources.invalid/sources/' + source.id : undefined,
  onOpenSource: (id) => send({ type: 'openSource', id }),
  onProgress: (page, percent, location) => send({ type: 'progress', page, percent, location }),
  onExit: () => send({ type: 'exit', exit: true }),
  onSaveAnnotation: (input) => invokeHost('saveAnnotation', { input }),
  onDeleteAnnotation: (id) => invokeHost('deleteAnnotation', { id }),
  onSavePreferences: (patch) => invokeHost('savePreferences', { patch }),
});

function handleHostMessage(raw) {
  let msg = raw;
  if (typeof raw === 'string') {
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
  }
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'response' && msg.requestId) {
    const waiter = pending.get(msg.requestId);
    if (!waiter) return;
    pending.delete(msg.requestId);
    if (msg.ok) waiter.resolve(msg.result);
    else waiter.reject(new Error(msg.error || '操作失败'));
    return;
  }
  if (msg.type === 'annotations' && Array.isArray(msg.annotations)) {
    controller.setAnnotations(msg.annotations);
  } else if (msg.type === 'appearance' && msg.appearance) {
    controller.setAppearance(msg.appearance);
  } else if (msg.type === 'preferences') {
    controller.setPreferences(msg);
  }
}

window.__zhiyuReceive = handleHostMessage;
window.chrome?.webview?.addEventListener('message', (event) => handleHostMessage(event.data));
window.addEventListener('message', (event) => handleHostMessage(event.data));
document.addEventListener('message', (event) => handleHostMessage(event.data));
window.addEventListener('hashchange', () => location.reload());

send({ type: 'ready' });
