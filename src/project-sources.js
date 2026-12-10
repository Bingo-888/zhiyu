import {
  action, empty, html, icon, iconButton, modal, notice, progressBar,
} from './ui.js';
import { kindOf } from './media.js';
import { formatSize, kindLabel } from './library-state.js';
import { resourceProgress } from './resource-progress.js';
import { coverMarkup, hydrateCovers } from './cover-view.js';
import { ensureCover, forgetCover } from './covers.js';
import { sourceReferences } from './project-ops.js';
import { executeProjectOperation } from './project-store.js';

function sourcesOf(state, projectId) {
  return (Array.isArray(state?.sources) ? state.sources : [])
    .filter(source => source?.projectId === projectId);
}

export function projectSources(state, projectId) {
  return sourcesOf(state, projectId).sort((a, b) =>
    (Number(a?.created) || 0) - (Number(b?.created) || 0)
    || String(a?.title || '').localeCompare(String(b?.title || ''), 'zh-CN'));
}

function uploadAction(project, variant = 'soft') {
  return action('上传资料', 'import', variant, 'upload', 'data-project="' + html(project.id) + '"');
}

function sourceRow(source) {
  const info = resourceProgress(source);
  return '<div class="row resource-row source-row" data-source-row="' + html(source.id) + '">'
    + '<a class="row-main" href="#resource/' + encodeURIComponent(source.id) + '"'
    + ' data-reader-return="#project/' + encodeURIComponent(source.projectId) + '/sources"'
    + ' aria-label="打开 ' + html(source.title) + '">'
    + coverMarkup(source, { thumb: true })
    + '<span class="row-title"><strong>' + html(source.title) + '</strong>'
    + '<small>' + html(kindLabel(source.kind) + ' · ' + formatSize(source.size)) + '</small>'
    + '<span class="row-progress">' + progressBar(info.percent, source.title + ' 学习进度')
    + '<small>' + html(info.label) + '</small></span>'
    + '</span></a>'
    + iconButton('移除 ' + source.title, 'trash', 'data-remove-source="' + html(source.id) + '"', 'danger-icon')
    + '</div>';
}

export function projectSourcesSection(project, state) {
  const sources = projectSources(state, project.id);
  return '<section class="section project-sources">'
    + '<div class="section-title"><div class="section-heading">'
    + '<span class="tile sm">' + icon('library') + '</span>'
    + '<div><h2>项目资料</h2><p>' + html(sources.length
      ? '共 ' + sources.length + ' 份资料，均独立保存在当前项目内。'
      : '导入视频、PDF 或电子书，作为当前项目的独立拷贝。') + '</p></div>'
    + '</div></div>'
    + (sources.length
      ? '<div class="source-list">' + sources.map(sourceRow).join('') + '</div>'
      : empty(
        '项目内还没有资料',
        '可一次选择多个视频、PDF 或电子书；同一文件导入不同项目会各自保存独立拷贝。',
        'library',
        uploadAction(project),
      ))
    + '</section>';
}

export function bindProjectSources(root, project, state, refresh) {
  if (!root) return;
  const sources = projectSources(state, project.id);
  hydrateCovers(root, sources, { store: 'sources' });
  for (const button of root.querySelectorAll('[data-remove-source]')) {
    button.onclick = () => {
      const source = sources.find(item => item.id === button.dataset.removeSource);
      if (source) openRemoveSourceModal(source, state, refresh);
    };
  }
}

export async function importProjectSources(files, state, projectId) {
  const project = (Array.isArray(state?.projects) ? state.projects : [])
    .find(item => item?.id === projectId);
  if (!project) throw new Error('找不到项目，无法导入资料');
  const existing = sourcesOf(state, projectId);
  let added = 0;
  let skipped = 0;
  let failed = 0;
  let lastError;
  for (const file of files) {
    const kind = kindOf(file);
    const duplicate = existing.some(source => source.filename === file.name
      && source.size === file.size && source.modified === file.lastModified);
    if (!kind || !file.size || duplicate) { skipped += 1; continue; }
    try {
      const outcome = await executeProjectOperation(state, {
        type: 'source.create',
        projectId,
        filename: file.name,
        size: file.size,
        modified: file.lastModified,
        kind,
      }, { file });
      existing.push(outcome.source);
      added += 1;
      ensureCover(outcome.source, file, { store: 'sources' }).catch(() => {});
    } catch (error) {
      failed += 1;
      lastError = error;
    }
  }
  const message = '已导入 ' + added + ' 份资料'
    + (skipped ? '，跳过 ' + skipped + ' 份重复、空白或不支持的文件' : '')
    + (failed ? '，' + failed + ' 份保存失败。' + lastError.message : '');
  notice(message, Boolean(failed || !added));
  if (added) {
    try { await navigator.storage?.persist?.(); } catch { /* Persistence availability varies by platform. */ }
  }
  return { added, skipped, failed };
}

export function openRemoveSourceModal(source, state, refresh) {
  if (!source) return;
  const references = sourceReferences(state, source.id);
  const names = references.map(item => String(item?.title || '').trim()).filter(Boolean);
  modal(
    '移除资料',
    '<p>确定从当前项目移除 <strong>' + html(source.title) + '</strong> 吗？</p>'
    + (names.length
      ? '<p class="error-text">该资料被 ' + names.length + ' 个任务点引用，移除后这些任务点会失去资料：</p>'
        + '<ul class="reference-list">' + names.map(name => '<li>' + html(name) + '</li>').join('') + '</ul>'
        + '<p class="muted smaller">取消会保留资料；继续移除后，这些任务点仍保留在目录中，但不再有可打开的资料。</p>'
      : '')
    + '<p class="muted smaller">将删除项目内的文件副本、封面、标注和阅读进度，原始文件仍在原位置。</p>',
    '移除',
    async () => {
      await executeProjectOperation(state, {
        type: 'source.remove',
        projectId: source.projectId,
        sourceId: source.id,
      });
      forgetCover(source.id);
      notice('已移除资料');
      refresh?.();
    },
    { danger: true },
  );
}
