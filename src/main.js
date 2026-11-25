import './style.css';
import { get, list } from './store.js';
import { heading, html, icon, notice, report } from './ui.js';
import { homeView, importResources, libraryView, resourceView } from './library.js';
import { cardsView, importCards, studyView } from './flashcards-view.js';
import { settingsView, studioView } from './studio.js';
import { normalizeReaderStore, watchReaderSettings } from './reader-preferences.js';
import { watchReaderProgress } from './reader/progress.js';
import { canOpenReaderWindow, openReaderWindow } from './platform.js';
import { initAppearance } from './appearance.js';
import { detailView } from './detail-view.js';
import { consumeScrollRestore, rememberDetailOrigin } from './navigation.js';
import { rememberCoverFrame } from './cover-transition.js';

const content = document.getElementById('content');
const nav = document.getElementById('navigation');
const resourcesInput = document.getElementById('import-file');
const ankiInput = document.getElementById('anki-file');
const routes = [
  ['home', '首页', 'home'], ['library', '资料库', 'library'], ['cards', '抽认卡', 'cards'],
  ['studio', 'AI 工作台', 'ai'], ['settings', '设置', 'settings'],
];

nav.innerHTML = routes.map(([id, name, glyph]) =>
  '<a class="nav-link" href="#' + id + '" title="' + html(name) + '">'
  + icon(glyph) + '<span>' + html(name) + '</span></a>').join('');

const state = {
  resources: [], cards: [], profiles: [], notes: [],
  reader: normalizeReaderStore(), filters: { query: '', type: 'all', group: 'all' },
};
let pageScope = new AbortController();
let progressRenderTimer = 0;

function currentRoute() {
  const [route, segment] = location.hash.slice(1).split('/');
  try { return [route || 'home', segment ? decodeURIComponent(segment) : '']; }
  catch { return ['home', '']; }
}

function render() {
  pageScope.abort();
  pageScope = new AbortController();
  const { signal } = pageScope;
  const [route, id] = currentRoute();
  const resource = state.resources.find(item => item.id === id);
  const readingResource = resource?.kind === 'book' || resource?.kind === 'pdf';
  const immersive = route === 'reader' || (route === 'resource' && readingResource);
  document.body.classList.toggle('reader-active', immersive);
  document.title = route === 'reader'
    ? '阅读 · 知屿'
    : route === 'detail' ? (resource?.title ? resource.title + ' · 知屿' : '资料 · 知屿') : '知屿';
  const parent = route === 'resource' || route === 'detail'
    ? 'library' : (route === 'deck' || route === 'study') ? 'cards' : route;
  for (const link of nav.querySelectorAll('a')) {
    if (link.hash === '#' + parent) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  switch (route) {
    case 'home': homeView(content, state); break;
    case 'library': libraryView(content, state, render); break;
    case 'detail': detailView(content, state, id, signal, render); break;
    case 'resource':
      resourceView(content, state, id, signal, render, { immersive: readingResource }).catch(report);
      break;
    case 'reader':
      resourceView(content, state, id, signal, render, { immersive: true, readerWindow: true }).catch(report);
      break;
    case 'cards': cardsView(content, state, render); break;
    case 'deck': cardsView(content, state, render, id); break;
    case 'study': studyView(content, state, id, signal); break;
    case 'studio': studioView(content, state, signal); break;
    case 'settings': settingsView(content, state, render); break;
    default: homeView(content, state);
  }
}

content.addEventListener('click', event => {
  const detailLink = event.target.closest('a[data-detail]');
  if (detailLink && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
    rememberDetailOrigin(location.hash || '#home', scrollY, detailLink.dataset.detail);
    rememberCoverFrame(detailLink.dataset.detail, detailLink.querySelector('.cover-frame'));
  }
  const resourceLink = event.target.closest('a[href^="#resource/"]');
  if (resourceLink && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey
      && canOpenReaderWindow()) {
    const id = decodeURIComponent(resourceLink.hash.slice('#resource/'.length));
    const resource = state.resources.find(item => item.id === id);
    if (resource?.kind === 'book' || resource?.kind === 'pdf') {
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
  if (control?.dataset.command === 'import') resourcesInput.click();
  else if (control?.dataset.command === 'anki-import') ankiInput.click();
});

let importing = false;
resourcesInput.addEventListener('change', async () => {
  const files = [...resourcesInput.files];
  resourcesInput.value = '';
  if (!files.length || importing) return;
  importing = true;
  notice('正在导入本地资料…');
  try {
    await importResources(files, state);
    if (['home', 'library'].includes(currentRoute()[0])) render();
  } catch (error) { report(error); }
  finally { importing = false; }
});

let loadingAnki = false;
ankiInput.addEventListener('change', async () => {
  const file = ankiInput.files[0];
  ankiInput.value = '';
  if (!file || loadingAnki) return;
  loadingAnki = true;
  notice('正在读取 Anki 文件…');
  try {
    await importCards(file, state);
    if (['cards', 'deck'].includes(currentRoute()[0])) render();
  } catch (error) { report(error); }
  finally { loadingAnki = false; }
});

const skipLink = document.querySelector('.skip');
skipLink.addEventListener('click', event => {
  event.preventDefault();
  content.focus();
});

try { await initAppearance(); } catch { /* appearance must never block the app */ }

try {
  const [resources, cards, profiles, notes, reader] = await Promise.all([
    list('resources'), list('cards'), get('settings', 'profiles'), get('settings', 'notes'),
    get('settings', 'reader'),
  ]);
  Object.assign(state, {
    resources, cards, profiles: profiles || [], notes: notes || [],
    reader: normalizeReaderStore(reader),
  });
  watchReaderSettings(settings => {
    state.reader = settings;
    if (currentRoute()[0] === 'settings') render();
  });
  watchReaderProgress(entry => {
    const resource = state.resources.find(item => item.id === entry.id);
    if (!resource) return;
    for (const key of ['position', 'percent', 'chapter', 'pageCount', 'lastOpened']) {
      if (entry[key] !== undefined) resource[key] = entry[key];
    }
    if (document.body.classList.contains('reader-active')) return;
    if (progressRenderTimer) clearTimeout(progressRenderTimer);
    progressRenderTimer = setTimeout(() => {
      progressRenderTimer = 0;
      if (document.body.classList.contains('reader-active')) return;
      const [route] = currentRoute();
      if (route === 'home' || route === 'library' || route === 'detail') render();
    }, 300);
  });
  render();
  addEventListener('hashchange', () => {
    const dialog = document.getElementById('dialog');
    if (dialog.open) dialog.close();
    const target = location.hash || '#home';
    const restore = consumeScrollRestore(target);
    if (restore === null) scrollTo(0, 0);
    render();
    if (restore !== null) requestAnimationFrame(() => scrollTo(0, restore));
    if (!document.body.classList.contains('reader-active')) content.focus({ preventScroll: true });
  });
} catch (error) {
  content.innerHTML = heading('无法打开本地资料库', error.message);
  report(error);
}
