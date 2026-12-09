import { action, html, modal, notice, options } from './ui.js';
import { put, removeResource } from './store.js';
import { canOpenReaderWindow, openReaderWindow } from './platform.js';
import { formatSize, grouping } from './library-state.js';
import { forgetCover, retryCover } from './covers.js';
import { setReaderReturn } from './navigation.js';

export async function openResource(resource) {
  if (!resource) return;
  const id = encodeURIComponent(resource.id);
  setReaderReturn('#detail/' + id, resource.id);
  if ((resource.kind === 'book' || resource.kind === 'pdf') && canOpenReaderWindow()) {
    try {
      if (await openReaderWindow(resource.id)) return;
    } catch (error) {
      console.warn('打开独立阅读窗口失败，改用页内阅读', error);
    }
  }
  location.hash = 'resource/' + id;
}

export function editResource(resource, state, refresh) {
  if (!resource) return;
  const groups = [...new Set(state.resources.map(grouping))].filter(name => name !== '未分组');
  modal('管理资料',
    '<label>标题<input required name="title" maxlength="240" value="' + html(resource.title) + '"></label>'
    + '<label>分组<input name="collection" list="collections" maxlength="100" value="' + html(resource.collection) + '"></label>'
    + '<datalist id="collections">' + options(groups.map(group => [group, group])) + '</datalist>'
    + '<p class="muted smaller">' + html(resource.filename + ' · ' + formatSize(resource.size)) + '</p>'
    + '<div class="actions">' + action('重新生成封面', 'refresh-cover', 'small', 'refresh')
    + action('从资料库移除', 'remove-resource', 'danger', 'trash') + '</div>',
    '保存', async values => {
      const modified = { ...resource, title: values.get('title').trim(), collection: values.get('collection').trim() };
      if (!modified.title) throw new Error('请输入标题');
      await put('resources', modified.id, modified);
      Object.assign(resource, modified);
      refresh?.();
    });
  document.querySelector('[data-command=refresh-cover]').onclick = async event => {
    const control = event.currentTarget;
    if (control.disabled) return;
    control.disabled = true;
    notice('正在重新生成封面…');
    try {
      const url = await retryCover(resource);
      if (url) {
        notice('封面已更新');
        refresh?.();
      } else {
        notice('无法为这份资料生成封面', true);
      }
    } finally {
      control.disabled = false;
    }
  };
  document.querySelector('[data-command=remove-resource]').onclick = () => {
    const toLibrary = location.hash.startsWith('#detail/') || location.hash.startsWith('#resource/');
    confirmRemoveResource(resource, state, refresh, { toLibrary });
  };
}

export function confirmRemoveResource(resource, state, refresh, { toLibrary = false } = {}) {
  modal('移除此资料',
    '<p>将移除本地资料库中的副本和学习进度。原始文件仍在原位置。</p>'
    + '<p><strong>' + html(resource.title) + '</strong></p>', '移除', async () => {
      await removeResource(resource.id);
      forgetCover(resource.id);
      state.resources = state.resources.filter(item => item.id !== resource.id);
      if (toLibrary) location.hash = 'library';
      else refresh?.();
      notice('已移除资料');
    });
}
