import './style.css';
import { get, list } from './store.js';
import { heading, html, icon, notice, report } from './ui.js';
import { importResources, resourceView } from './library.js';
import { importProjectSources } from './project-sources.js';
import { settingsView } from './studio.js';
import { projectsView } from './projects-view.js';
import { projectView } from './project-view.js';
import { loadProjectWorkspace } from './project-store.js';
import { normalizeReaderStore, watchReaderSettings } from './reader-preferences.js';
import { watchReaderProgress } from './reader/progress.js';
import { canOpenReaderWindow, openReaderWindow } from './platform.js';
import { initAppearance } from './appearance.js';
import { detailView } from './detail-view.js';
import { consumeScrollRestore, rememberDetailOrigin, setReaderReturn } from './navigation.js';
import { rememberCoverFrame } from './cover-transition.js';
import { findReadingRecord, isReaderKind } from './library-state.js';

const content = document.getElementById('content');
const nav = document.getElementById('navigation');
const resourcesInput = document.getElementById('import-file');
const routes = [
  ['projects', '项目', 'folder'],
  ['settings', '设置', 'settings'],
];
// 阅读进度可能改变项目任务点完成状态，这些路由需要在别的窗口上报后重新载入。
const PROGRESS_REFRESH_ROUTES = new Set(['projects', 'project', 'detail']);

nav.innerHTML = routes.map(([id, name, glyph]) =>
  '<a class="nav-link" href="#' + id + '" title="' + html(name) + '">'
  + icon(glyph) + '<span>' + html(name) + '</span></a>').join('');

const state = {
  projects: [], chapters: [], taskPoints: [], sources: [], decks: [],
  cards: [], quizzes: [], conversations: [], messages: [],
  resources: [], profiles: [], notes: [],
  reader: normalizeReaderStore(), filters: { query: '', type: 'all', group: '' },
};
let pageScope = new AbortController();
let progressRenderTimer = 0;

function decodeSegment(segment) {
  try { return segment ? decodeURIComponent(segment) : ''; }
  catch { return ''; }
}

function currentRoute() {
  const [route, segment1, segment2, segment3] = location.hash.slice(1).split('/');
  return [route || 'projects', decodeSegment(segment1), decodeSegment(segment2), decodeSegment(segment3)];
}

// 复习页与作答页保存着本轮进度和当前题目；阅读器窗口的后台进度不应重新渲染它们。
function inProgressStudyPage() {
  const [route, , subroute, detailId] = currentRoute();
  return route === 'project'
    && (subroute === 'review' || (subroute === 'quizzes' && Boolean(detailId)));
}

function render() {
  pageScope.abort();
  pageScope = new AbortController();
  const { signal } = pageScope;
  const [route, id, subroute, detailId] = currentRoute();
  const resource = route === 'detail'
    ? state.resources.find(item => item.id === id)
    : findReadingRecord(state, id);
  const project = state.projects.find(item => item.id === id);
  const readingResource = isReaderKind(resource?.kind);
  const immersive = route === 'reader' || (route === 'resource' && readingResource);
  document.body.classList.toggle('reader-active', immersive);
  document.title = route === 'reader'
    ? '阅读 · 知屿'
    : route === 'project'
      ? (project?.title ? project.title + ' · 知屿' : '项目 · 知屿')
      : route === 'detail'
        ? (resource?.title ? resource.title + ' · 知屿' : '资料 · 知屿')
        : route === 'settings' ? '设置 · 知屿' : '知屿';
  const parent = route === 'settings' ? 'settings' : 'projects';
  for (const link of nav.querySelectorAll('a')) {
    if (link.hash === '#' + parent) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  switch (route) {
    case 'projects':
    case 'home':
      projectsView(content, state, render);
      break;
    case 'project':
      projectView(content, state, id, subroute, render, detailId, signal);
      break;
    case 'detail': detailView(content, state, id, signal, render); break;
    case 'resource':
      resourceView(content, state, id, signal, render, { immersive: readingResource }).catch(report);
      break;
    case 'reader':
      resourceView(content, state, id, signal, render, { immersive: true, readerWindow: true }).catch(report);
      break;
    case 'settings': settingsView(content, state, render, signal); break;
    default: projectsView(content, state, render);
  }
}

content.addEventListener('click', event => {
  const detailLink = event.target.closest('a[data-detail]');
  if (detailLink && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
    rememberDetailOrigin(location.hash || '#projects', scrollY, detailLink.dataset.detail);
    rememberCoverFrame(detailLink.dataset.detail, detailLink.querySelector('.cover-frame'));
  }
  const resourceLink = event.target.closest('a[href^="#resource/"]');
  if (resourceLink && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
    const id = decodeURIComponent(resourceLink.hash.slice('#resource/'.length));
    if (resourceLink.dataset.readerReturn) setReaderReturn(resourceLink.dataset.readerReturn, id);
    const resource = findReadingRecord(state, id);
    if (isReaderKind(resource?.kind) && canOpenReaderWindow()) {
      event.preventDefault();
      Promise.resolve().then(() => openReaderWindow(id))
        .then(opened => { if (!opened) location.hash = 'reader/' + encodeURIComponent(id); })
        .catch(error => {
          report(error);
          location.hash = 'reader/' + encodeURIComponent(id);
        });
      return;
    }
  }
  const control = event.target.closest('button[data-command]');
  if (control?.dataset.command === 'import') {
    if (control.dataset.project) resourcesInput.dataset.project = control.dataset.project;
    else delete resourcesInput.dataset.project;
    resourcesInput.click();
  }
});

let importing = false;
resourcesInput.addEventListener('change', async () => {
  const files = [...resourcesInput.files];
  const projectId = resourcesInput.dataset.project || projectImportTarget();
  delete resourcesInput.dataset.project;
  resourcesInput.value = '';
  if (!files.length || importing) return;
  importing = true;
  notice(projectId ? '正在导入项目资料…' : '正在导入本地资料…');
  try {
    if (projectId) await importProjectSources(files, state, projectId);
    else await importResources(files, state);
    render();
  } catch (error) { report(error); }
  finally { importing = false; }
});

// 平台文件选择器（Android）直接给 input 赋文件，不会经过按钮点击；此时按当前
// 路由判断导入目标，避免把项目资料写进旧全局资料库。
function projectImportTarget() {
  const [route, id, subroute] = currentRoute();
  if (route !== 'project' || subroute !== 'sources') return '';
  return state.projects.some(project => project.id === id) ? id : '';
}

const skipLink = document.querySelector('.skip');
skipLink.addEventListener('click', event => {
  event.preventDefault();
  content.focus();
});

try { await initAppearance(); } catch { /* appearance must never block the app */ }

try {
  const [workspace, resources, profiles, notes, reader] = await Promise.all([
    loadProjectWorkspace(), list('resources'), get('settings', 'profiles'), get('settings', 'notes'),
    get('settings', 'reader'),
  ]);
  Object.assign(state, workspace, {
    resources, profiles: profiles || [], notes: notes || [],
    reader: normalizeReaderStore(reader),
  });
  watchReaderSettings(settings => {
    state.reader = settings;
    if (currentRoute()[0] === 'settings') render();
  });
  watchReaderProgress(entry => {
    const resource = findReadingRecord(state, entry.id);
    if (!resource) return;
    for (const key of ['position', 'percent', 'chapter', 'pageCount', 'lastOpened']) {
      if (entry[key] !== undefined) resource[key] = entry[key];
    }
    if (document.body.classList.contains('reader-active')) return;
    if (progressRenderTimer) clearTimeout(progressRenderTimer);
    progressRenderTimer = setTimeout(async () => {
      progressRenderTimer = 0;
      if (document.body.classList.contains('reader-active') || inProgressStudyPage()) return;
      if (!PROGRESS_REFRESH_ROUTES.has(currentRoute()[0])) return;
      // 阅读器窗口写入进度时也可能自动完成任务点；重新载入项目数据，
      // 让首页进度、下一个任务和最近活动反映另一个窗口的写入。
      try { Object.assign(state, await loadProjectWorkspace()); } catch (error) { report(error); }
      if (document.body.classList.contains('reader-active') || inProgressStudyPage()) return;
      if (!PROGRESS_REFRESH_ROUTES.has(currentRoute()[0])) return;
      render();
    }, 300);
  });
  render();
  addEventListener('hashchange', () => {
    const dialog = document.getElementById('dialog');
    if (dialog.open) dialog.close();
    const target = location.hash || '#projects';
    const restore = consumeScrollRestore(target);
    if (restore === null) scrollTo(0, 0);
    render();
    if (restore !== null) requestAnimationFrame(() => scrollTo(0, restore));
    if (!document.body.classList.contains('reader-active')) content.focus({ preventScroll: true });
  });
} catch (error) {
  content.innerHTML = heading('无法打开本地数据', error.message);
  report(error);
}
