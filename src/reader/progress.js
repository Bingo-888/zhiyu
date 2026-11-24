/**
 * 阅读进度跨窗口同步。
 *
 * publishReaderProgress(entry)  // { id, position, percent, chapter, pageCount, lastOpened }
 * watchReaderProgress(listener) // 返回取消订阅函数
 *
 * 只传可序列化的进度字段；频道不可用（旧 WebView/Node）时静默 no-op。
 */

const CHANNEL_NAME = 'zhiyu-reader-progress';
const FIELDS = Object.freeze(['position', 'percent', 'chapter', 'pageCount', 'lastOpened']);

let channel;

function progressChannel() {
  if (channel !== undefined) return channel;
  channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null;
  // Node（单元测试）里频道默认会保持事件循环；浏览器没有 unref。
  if (channel && typeof channel.unref === 'function') channel.unref();
  return channel;
}

function cleanId(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

/**
 * 发布一条阅读进度。缺少 id 或频道不可用时不做任何事。
 */
export function publishReaderProgress(entry) {
  const active = progressChannel();
  if (!active || entry === null || typeof entry !== 'object') return;
  const id = cleanId(entry.id);
  if (!id) return;
  const message = { id };
  for (const field of FIELDS) {
    if (entry[field] !== undefined) message[field] = entry[field];
  }
  try {
    active.postMessage(message);
  } catch (error) {
    console.warn('广播阅读进度失败', error);
  }
}

/**
 * 监听其它窗口发布的阅读进度。监听器收到至少带 id 的对象。
 */
export function watchReaderProgress(listener) {
  const active = progressChannel();
  if (!active || typeof listener !== 'function') return () => {};
  const receive = event => {
    const data = event?.data;
    if (data === null || typeof data !== 'object') return;
    const id = cleanId(data.id);
    if (!id) return;
    const message = { id };
    for (const field of FIELDS) {
      if (data[field] !== undefined) message[field] = data[field];
    }
    try {
      listener(message);
    } catch (error) {
      console.error('处理阅读进度失败', error);
    }
  };
  active.addEventListener('message', receive);
  return () => active.removeEventListener('message', receive);
}
