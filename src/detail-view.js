import { html, icon, iconButton, heading, link, progressBar } from './ui.js';
import { listAnnotations } from './store.js';
import { annotationCounts, detailStatItems, grouping, kindLabel } from './library-state.js';
import { resourceProgress } from './resource-progress.js';
import { subtitleTranscript } from './subtitles.js';
import { coverMarkup, hydrateCovers } from './cover-view.js';
import { ensureCover } from './covers.js';
import { animateCoverToDetail } from './cover-transition.js';
import { detailBackTarget, setScrollRestore } from './navigation.js';
import { confirmRemoveResource, editResource, openResource } from './resource-actions.js';

export function detailView(content, state, id, signal, refresh) {
  const resource = state.resources.find(item => item.id === id);
  if (!resource) {
    content.innerHTML = '<div class="page">'
      + heading('找不到资料', '这份资料可能已从本地资料库移除。', link('返回资料库', 'library', 'primary'))
      + '</div>';
    return;
  }
  const notes = (Array.isArray(state.notes) ? state.notes : [])
    .filter(note => note.resourceId === resource.id)
    .sort((a, b) => (Number(b.created) || 0) - (Number(a.created) || 0))
    .slice(0, 3);
  content.innerHTML = renderDetail(resource, notes);
  bind(content, resource, notes, state, signal, refresh);
  hydrateCovers(content, state.resources, { priority: true });
  if (!resource.meta?.author && !resource.meta?.description) {
    ensureCover(resource, null, { priority: true }).then(() => {
      if (signal.aborted) return;
      if (resource.meta?.author || resource.meta?.description) refresh();
    }).catch(() => {});
  }
  if (resource.kind === 'book' || resource.kind === 'pdf') {
    listAnnotations(resource.id).then(records => {
      if (signal.aborted) return;
      const stats = content.querySelector('[data-detail-stats]');
      if (!stats) return;
      stats.innerHTML = statsMarkup(resource, annotationCounts(records));
      stats.removeAttribute('aria-busy');
    }).catch(error => {
      console.warn('读取标注统计失败', error);
      if (signal.aborted) return;
      content.querySelector('[data-detail-stats]')?.removeAttribute('aria-busy');
    });
  }
  requestAnimationFrame(() => {
    if (signal.aborted) return;
    animateCoverToDetail(content.querySelector('.detail-cover'), resource.id);
  });
}

function renderDetail(resource, notes) {
  const info = resourceProgress(resource);
  const video = resource.kind === 'video';
  const transcript = transcriptText(resource);
  const author = String(resource.meta?.author || '').trim();
  const description = String(resource.meta?.description || '').trim();
  const cta = (resource.lastOpened ? (video ? '继续播放' : '继续阅读') : (video ? '开始播放' : '开始阅读'))
    + (resource.lastOpened && info.label !== '尚未开始' ? ' · ' + info.label : '');
  return '<div class="page detail-page">'
    + '<div class="detail-top">'
    + '<button type="button" class="icon-button" data-command="back" aria-label="返回" title="返回">'
    + icon('chevronLeft') + '</button>'
    + '<div class="actions">'
    + iconButton('编辑信息', 'edit', 'data-command="edit"')
    + iconButton('移出资料库', 'trash', 'data-command="remove"')
    + '</div></div>'
    + '<div class="detail-grid" data-kind="' + html(resource.kind) + '">'
    + '<div class="detail-media" data-kind="' + html(resource.kind) + '">'
    + '<img class="detail-ambient" data-cover-ambient data-cover-id="' + html(resource.id) + '" alt="" aria-hidden="true">'
    + coverMarkup(resource, { className: 'detail-cover' })
    + '</div>'
    + '<div class="detail-info">'
    + '<span class="eyebrow">' + html(kindLabel(resource.kind) + ' · ' + grouping(resource)) + '</span>'
    + '<h1>' + html(resource.title) + '</h1>'
    + '<p class="detail-author">' + html(author || resource.filename) + '</p>'
    + (description ? '<p class="detail-desc">' + html(description) + '</p>' : '')
    + '<div class="detail-progress">' + progressBar(info.percent, resource.title + ' 学习进度')
    + '<span>' + html(resource.lastOpened ? info.label : '尚未开始') + '</span></div>'
    + '<div class="detail-actions">'
    + '<button type="button" class="button primary" data-command="open">' + html(cta) + '</button>'
    + (video && transcript ? '<button type="button" class="button" data-command="ai">用 AI 学习</button>' : '')
    + '</div>'
    + (resource.kind === 'book' || resource.kind === 'pdf'
      ? '<p class="detail-hint">在阅读器中选中文字即可使用 AI 学习。</p>' : '')
    + '<dl class="detail-stats" data-detail-stats'
    + (resource.kind === 'book' || resource.kind === 'pdf' ? ' aria-busy="true"' : '') + '>'
    + statsMarkup(resource, resource.kind === 'book' || resource.kind === 'pdf' ? null : undefined)
    + '</dl>'
    + (notes.length
      ? '<section class="section detail-notes"><div class="section-title"><h2>已保存的总结</h2></div>'
        + notes.map(note => '<button type="button" class="detail-note" data-note="' + html(note.id) + '">'
          + '<strong>' + html(note.title) + '</strong>'
          + '<small>' + html(new Date(note.created).toLocaleDateString('zh-CN')) + '</small></button>').join('')
        + '</section>'
      : '')
    + '</div></div></div>';
}

function statsMarkup(resource, counts) {
  return detailStatItems(resource, counts).map(item =>
    '<div class="detail-stat"><dt>' + html(item.label) + '</dt><dd>'
    + (item.pending
      ? '<span class="skeleton skeleton-value" aria-hidden="true"></span>'
      : html(item.value))
    + '</dd></div>').join('');
}

function bind(content, resource, notes, state, signal, refresh) {
  content.querySelector('[data-command=back]').onclick = () => {
    const target = detailBackTarget(resource.id);
    setScrollRestore(target.hash, target.y);
    location.hash = target.hash.slice(1);
  };
  content.querySelector('[data-command=open]').onclick = () => openResource(resource);
  const edit = content.querySelector('[data-command=edit]');
  if (edit) edit.onclick = () => editResource(resource, state, refresh);
  const remove = content.querySelector('[data-command=remove]');
  if (remove) remove.onclick = () => confirmRemoveResource(resource, state, refresh, { toLibrary: true });
  const ai = content.querySelector('[data-command=ai]');
  if (ai) {
    ai.onclick = () => {
      const text = transcriptText(resource);
      if (!text) return;
      state.source = { title: resource.title, text, id: resource.id };
      location.hash = 'studio';
    };
  }
  for (const control of content.querySelectorAll('[data-note]')) {
    control.onclick = () => {
      const note = notes.find(item => item.id === control.dataset.note);
      if (!note) return;
      state.source = { title: note.title, text: note.text, id: resource.id };
      location.hash = 'studio';
    };
  }
  signal.addEventListener('abort', () => {
    for (const node of content.querySelectorAll('[data-detail-stats]')) node.removeAttribute('aria-busy');
  }, { once: true });
}

function transcriptText(resource) {
  if (String(resource.transcript || '').trim()) return resource.transcript;
  return Array.isArray(resource.cues) && resource.cues.length ? subtitleTranscript(resource.cues) : '';
}
