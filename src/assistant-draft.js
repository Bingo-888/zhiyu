/**
 * 把阅读器里的「AI 学习」摘录送进项目 AI 助手草稿。
 *
 * 阅读器可能是独立窗口，主窗口与阅读器用 BroadcastChannel 传递一条
 * { projectId, text } 草稿；同一文档里（Android 沉浸式阅读）也必须能收到，
 * 所以发送与监听使用彼此独立的频道实例。频道不可用（旧 WebView/Node）时
 * 静默 no-op。
 */

const CHANNEL_NAME = 'zhiyu-assistant-draft';
const MAX_TEXT = 6000;

let sender;

function senderChannel() {
  if (sender !== undefined) return sender;
  sender = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL_NAME) : null;
  // Node（单元测试）里频道默认会保持事件循环；浏览器没有 unref。
  if (sender && typeof sender.unref === 'function') sender.unref();
  return sender;
}

function cleanDraft(value) {
  if (value === null || typeof value !== 'object') return null;
  const projectId = typeof value.projectId === 'string' ? value.projectId.trim() : '';
  const text = typeof value.text === 'string' ? value.text.trim().slice(0, MAX_TEXT) : '';
  if (!projectId || !text) return null;
  return { projectId, text };
}

/**
 * 发布一条 AI 助手草稿，返回是否成功投递。草稿非法或频道不可用时返回 false。
 */
export function publishAssistantDraft(draft) {
  const message = cleanDraft(draft);
  const active = senderChannel();
  if (!message || !active) return false;
  try {
    active.postMessage(message);
    return true;
  } catch (error) {
    console.warn('广播 AI 助手草稿失败', error);
    return false;
  }
}

/**
 * 监听其它窗口（或同一文档）发布的草稿，返回取消订阅函数。
 */
export function watchAssistantDraft(listener) {
  if (typeof BroadcastChannel !== 'function' || typeof listener !== 'function') return () => {};
  const receiver = new BroadcastChannel(CHANNEL_NAME);
  if (typeof receiver.unref === 'function') receiver.unref();
  const receive = event => {
    const message = cleanDraft(event?.data);
    if (!message) return;
    try {
      listener(message);
    } catch (error) {
      console.error('处理 AI 助手草稿失败', error);
    }
  };
  receiver.addEventListener('message', receive);
  return () => {
    receiver.removeEventListener('message', receive);
    try { receiver.close(); } catch { /* already closed */ }
  };
}
