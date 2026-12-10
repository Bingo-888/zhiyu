/**
 * 阅读器模块 dispatcher。
 *
 * export async function mountReader(container, resource, handlers, signal)
 *
 * handlers 与 src/resource-view.js 的 reader 契约一致：
 * { update, study, reader, close }。
 *
 * - 从 IndexedDB 的 files store 读取本地文件；缺失时直接进入错误态。
 * - 创建共享外壳后按 resource.kind 分发到 book-reader.js / pdf-reader.js。
 * - 返回 shell 实例；生命周期由传入的 signal 控制。
 */
import { get } from '../store.js';
import { createReaderShell } from './shell.js';
import { mountBookReader } from './book-reader.js';
import { mountPdfReader } from './pdf-reader.js';

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function errorMessage(error) {
  if (error && typeof error.message === 'string' && error.message.trim()) return error.message.trim();
  return '未知错误';
}

export async function mountReader(container, resource, handlers = {}, signal) {
  const safe = isRecord(handlers) ? handlers : {};
  const reader = isRecord(safe.reader) ? safe.reader : {};
  const activeSignal = signal || new AbortController().signal;
  const kind = resource?.kind === 'pdf' ? 'pdf' : 'book';
  const close = typeof safe.close === 'function' ? safe.close : null;
  const shell = createReaderShell(container, {
    resource,
    kind,
    signal: activeSignal,
    initialUi: reader.ui,
    onUiChange(ui) {
      try {
        const result = reader.saveUi?.(ui);
        if (result && typeof result.catch === 'function') {
          result.catch(error => console.error('保存阅读器界面状态失败', error));
        }
      } catch (error) {
        console.error('保存阅读器界面状态失败', error);
      }
    },
    onExit() {
      let result;
      try {
        result = close ? close() : null;
      } catch (error) {
        console.error('关闭阅读器失败', error);
        location.hash = 'projects';
        return;
      }
      Promise.resolve(result).then(closed => {
        if (!closed) location.hash = 'projects';
      }).catch(error => {
        console.error('关闭阅读器失败', error);
        location.hash = 'projects';
      });
    },
  });

  shell.setMeta({
    title: resource?.title || '未命名资料',
    subtitle: kind === 'pdf' ? 'PDF 文档' : '电子书',
  });

  let file = null;
  try {
    file = await get('files', resource?.id);
  } catch (error) {
    if (!activeSignal.aborted) {
      console.error('读取本地文件失败', error);
      shell.setStatus('打开失败。' + errorMessage(error), { error: true });
    }
    return shell;
  }
  if (activeSignal.aborted) return shell;
  if (!file) {
    shell.setStatus('找不到本地文件，请重新导入。', { error: true });
    return shell;
  }

  try {
    const options = {
      resource,
      file,
      update: safe.update,
      study: safe.study,
      reader,
      signal: activeSignal,
    };
    if (kind === 'pdf') await mountPdfReader(shell, options);
    else await mountBookReader(shell, options);
  } catch (error) {
    if (activeSignal.aborted) return shell;
    console.error('打开阅读器失败', error);
    shell.setStatus('打开失败。' + errorMessage(error), { error: true });
  }
  return shell;
}

export default mountReader;