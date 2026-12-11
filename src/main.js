import './style.css';
import { get } from './store.js';
import { closeModal, heading, html, icon, notice, report } from './ui.js';
import { initMotionInteractions } from './motion.js';
import { resourceView } from './resource-view.js';
import { importProjectSources } from './project-sources.js';
import { settingsView } from './studio.js';
import { getSettingsCategory } from './settings-model.js';
import { projectsView } from './projects-view.js';
import { projectView } from './project-view.js';
import { prefillAssistant } from './project-assistant.js';
import { loadProjectWorkspace } from './project-store.js';
import { normalizeReaderStore, watchReaderSettings } from './reader-preferences.js';
import { watchReaderProgress } from './reader/progress.js';
import { watchAssistantDraft } from './assistant-draft.js';
import { canOpenReaderWindow, openReaderWindow } from './platform.js';
import { initAppearance } from './appearance.js';
import { setReaderReturn } from './navigation.js';
import { findReadingRecord, isReaderKind } from './resource-state.js';

const content = document.getElementById('content');
const nav = document.getElementById('navigation');
const resourcesInput = document.getElementById('import-file');
const routes = [
  ['projects', '项目', 'folder'],
  ['settings', '设置', 'settings'],
];
// 阅读进度可能改变项目任务点完成状态，这些路由需要在别的窗口上报后重新载入。
const PROGRESS_REFRESH_ROUTES = new Set(['projects', 'project']);

nav.innerHTML = routes.map(([id, name, glyph]) =>
  '<a class="nav-link" href="#' + id + '" title="' + html(name) + '">'
  + icon(glyph) + '<span>' + html(name) + '</span></a>').join('');

const state = {
  projects: [], chapters: [], taskPoints: [], sources: [], decks: [],
  cards: [], quizzes: [], conversations: [], messages: [],
  profiles: [],
  reader: normalizeReaderStore(),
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
  const resource = findReadingRecord(state, id);
  const project = state.projects.find(item => item.id === id);
  const readingResource = isReaderKind(resource?.kind);
  const immersive = route === 'reader' || (route === 'resource' && readingResource);
  document.body.classList.toggle('reader-active', immersive);
  const settingsCategory = route === 'settings' ? getSettingsCategory(id) : null;
  document.title = route === 'reader'
    ? '阅读 · 知屿'
    : route === 'project'
      ? (project?.title ? project.title + ' · 知屿' : '项目 · 知屿')
      : route === 'settings'
        ? (settingsCategory ? settingsCategory.title + ' · 设置 · 知屿' : '设置 · 知屿')
        : '知屿';
  const parent = route === 'settings' ? 'settings' : 'projects';
  for (const link of nav.querySelectorAll('a')) {
    if (link.hash === '#' + parent) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  switch (route) {
    case 'projects':
      projectsView(content, state, render);
      break;
    case 'project':
      projectView(content, state, id, subroute, render, detailId, signal);
      break;
    case 'resource':
      resourceView(content, state, id, signal).catch(report);
      break;
    case 'reader':
      resourceView(content, state, id, signal, { readerWindow: true }).catch(report);
      break;
    case 'settings': settingsView(content, state, render, signal, id); break;
    default: projectsView(content, state, render);
  }
}

content.addEventListener('click', event => {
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
  if (!projectId) {
    notice('资料要导入项目：请先从项目进入「更多 → 资料」', true);
    return;
  }
  importing = true;
  notice('正在导入项目资料…');
  try {
    await importProjectSources(files, state, projectId);
    render();
  } catch (error) { report(error); }
  finally { importing = false; }
});

// 平台文件选择器（Android）直接给 input 赋文件，不会经过按钮点击；此时按当前
// 路由判断导入目标，只允许写进当前项目的资料页。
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
initMotionInteractions();

try {
  const [workspace, profiles, reader] = await Promise.all([
    loadProjectWorkspace(), get('settings', 'profiles'), get('settings', 'reader'),
  ]);
  Object.assign(state, workspace, {
    profiles: profiles || [],
    reader: normalizeReaderStore(reader),
  });
  watchReaderSettings(settings => {
    state.reader = settings;
    if (currentRoute()[0] === 'settings') render();
  });
  // 阅读器窗口的「AI 学习」把摘录作为草稿发给主窗口：切到对应项目并打开助手面板。
  watchAssistantDraft(draft => {
    if (currentRoute()[0] === 'reader') return;
    if (!state.projects.some(project => project.id === draft.projectId)) return;
    prefillAssistant(draft.projectId, draft.text);
    const target = '#project/' + encodeURIComponent(draft.projectId);
    if (location.hash === target) render();
    else location.hash = target;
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
    closeModal({ immediate: true });
    scrollTo(0, 0);
    render();
    if (!document.body.classList.contains('reader-active')) content.focus({ preventScroll: true });
  });
} catch (error) {
  content.innerHTML = heading('无法打开本地数据', error.message);
  report(error);
}
