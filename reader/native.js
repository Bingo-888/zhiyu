import { mount } from './core.js';
import { createRangeFile } from './range-file.js';

const source = JSON.parse(decodeURIComponent(location.hash.slice(1)));
const session = new URLSearchParams(location.search).get('open');
const bridge = window.ReactNativeWebView ?? window.chrome.webview;
const send = (data) => bridge.postMessage(JSON.stringify(data));
const file = createRangeFile(source);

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
  initialAnnotationId: source.openAnnotationId,
  preferences: source.preferences,
  customized: source.customized,
  pdfSettings: source.pdfSettings,
  ui: source.ui,
  appearance: source.appearance,
  playlist: source.playlist || [],
  videoSrc: window.chrome?.webview ? 'https://sources.invalid/sources/' + source.id : undefined,
  onOpenSource: (id) => send({ type: 'openSource', id }),
  onProgress: (page, percent, location) => send({ type: 'progress', page, percent, location }),
  onLoadError: (message) => send({ type: 'loadError', message }),
  onExit: () => send({ type: 'exit', exit: true }),
  onAssistantExcerpt: ({ text, locator }) => send({ type: 'assistantExcerpt', session, text, locator }),
  onSaveAnnotation: (input) => invokeHost('saveAnnotation', { input }),
  onDeleteAnnotation: (id) => invokeHost('deleteAnnotation', { id }),
  onSavePreferences: (patch) => invokeHost('savePreferences', { patch }),
  onSubtitles: (cues) => invokeHost('saveSubtitles', { cues }),
});
window.__zhiyuHandleBack = () => controller.handleBack?.();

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
