import {
  action, empty, heading, html, icon, iconButton, link, modal, notice, options,
  progressBar, report, searchField,
} from './ui.js';
import { storeResource, put } from './store.js';
import { kindOf, mountResource } from './media.js';
import { resourceProgress } from './resource-progress.js';
import { dueCards } from './cards.js';
import { transcribeVideo } from './video-transcribe.js';
import {
  hasResourceReaderSettings, publishReaderSettings, readerSettingsFor,
  withGlobalReaderSettings, withPdfReaderSettings, withReaderUi,
  withResourceReaderSettings, withoutResourceReaderSettings,
} from './reader-preferences.js';
import { closeReaderWindow } from './platform.js';
import { mountReader } from './reader/index.js';
import { publishReaderProgress } from './reader/progress.js';
import {
  LIBRARY_SORTS, continueItems, filterResources, grouping, kindLabel, readLibraryView,
  sortResources, writeLibraryView,
} from './library-state.js';
import { coverMarkup, hydrateCovers } from './cover-view.js';
import { ensureCover } from './covers.js';
import { editResource } from './resource-actions.js';
import { readerReturnHash } from './navigation.js';
import { executeProjectOperation } from './project-store.js';

const TYPES = [['all', '全部'], ['video', '视频'], ['pdf', 'PDF'], ['book', '电子书']];
const dateLabel = () => new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date());

function metaLine(resource) {
  const parts = [kindLabel(resource.kind), grouping(resource)];
  if (!resource.lastOpened) parts.push('未开始');
  return parts.join(' · ');
}

function coverCard(resource, { manage = true } = {}) {
  return '<article class="cover-card">'
    + '<a class="cover-link" href="#detail/' + html(resource.id) + '" data-detail="' + html(resource.id) + '">'
    + coverMarkup(resource, { progress: true })
    + '<span class="cover-title">' + html(resource.title) + '</span>'
    + '<span class="cover-meta">' + html(kindLabel(resource.kind) + ' · ' + grouping(resource)) + '</span>'
    + '</a>'
    + (manage ? iconButton('管理 ' + resource.title, 'more', 'data-resource="' + html(resource.id) + '"', 'cover-more') : '')
    + '</article>';
}

function listRow(resource) {
  const info = resourceProgress(resource);
  return '<div class="row resource-row">'
    + '<a class="row-main" href="#detail/' + html(resource.id) + '" data-detail="' + html(resource.id) + '">'
    + coverMarkup(resource, { thumb: true })
    + '<span class="row-title"><strong>' + html(resource.title) + '</strong>'
    + '<small>' + html(metaLine(resource)) + '</small>'
    + (resource.lastOpened
      ? '<span class="row-progress">' + progressBar(info.percent, resource.title + ' 学习进度')
        + '<small>' + html(info.label) + '</small></span>'
      : '')
    + '</span></a>'
    + iconButton('管理 ' + resource.title, 'more', 'data-resource="' + html(resource.id) + '"', 'cover-more')
    + '</div>';
}

export function homeView(content, state) {
  const latest = sortResources(state.resources, 'recent');
  const resume = latest.find(resource => resource.lastOpened) ?? latest[0];
  const recentItems = latest.slice(0, 5);
  const continuing = continueItems(state.resources, resume?.id);
  const due = dueCards(state.cards).length;
  const totalCards = state.cards.length;
  const duePercent = totalCards ? Math.round((due / totalCards) * 100) : 0;
  const resumeInfo = resume ? resourceProgress(resume) : null;
  content.innerHTML = '<div class="page">'
    + heading('学习总览', '管理本地资料，继续阅读和复习。',
      action('导入资料', 'import', 'primary', 'plus'), '<p class="date">' + dateLabel() + '</p>')
    + '<div class="overview-grid">'
    + '<section class="hero">'
    + (resume ? '<span class="hero-cover">' + coverMarkup(resume) + '</span>' : '')
    + (resume
      ? '<span class="eyebrow">继续学习</span><h2 class="hero-title">' + html(resume.title) + '</h2>'
        + '<p class="hero-meta">' + html(kindLabel(resume.kind) + ' · ' + grouping(resume)
          + (resumeInfo.label ? ' · ' + resumeInfo.label : '')) + '</p>'
        + (resume.lastOpened
          ? '<div class="hero-progress">' + progressBar(resumeInfo.percent, resume.title + ' 学习进度')
            + '<span>' + resumeInfo.percent + '%</span></div>'
          : '')
        + link(resume.lastOpened ? '继续学习' : '查看资料', 'detail/' + resume.id, 'primary', 'arrow',
          'data-detail="' + html(resume.id) + '"')
      : '<span class="hero-art" aria-hidden="true">' + icon('library') + '</span>'
        + '<span class="eyebrow">继续学习</span><h2 class="hero-title">从一份学习资料开始</h2>'
        + '<p class="hero-meta">导入本地视频、PDF 或电子书。</p>'
        + '<div class="actions">' + action('选择本地文件', 'import', 'primary', 'arrow') + '</div>')
    + '</section>'
    + '<section class="review-overview"><h2 class="eyebrow">到期复习</h2>'
    + '<p class="metric review-count">' + due + '</p><p class="review-caption">张抽认卡待复习</p>'
    + '<div class="review-progress">' + progressBar(duePercent, '到期卡片占比')
    + '<span>' + due + ' / ' + totalCards + '</span></div>'
    + link(due ? '开始复习' : '查看牌组', due ? 'study' : 'cards', 'small', 'arrow')
    + '</section></div>'
    + (continuing.length
      ? '<section class="section"><div class="section-title"><h2>继续阅读</h2>'
        + '<span class="eyebrow">最近打开</span></div><div class="continue-row">'
        + continuing.map(resource => coverCard(resource, { manage: false })).join('') + '</div></section>'
      : '')
    + '<section class="section"><div class="section-title"><h2>最近资料</h2>'
    + link('查看资料库', 'library', 'ghost small', 'arrow') + '</div>'
    + (recentItems.length
      ? '<div class="recent-grid">' + recentItems.map(resource => coverCard(resource, { manage: false })).join('') + '</div>'
      : empty('资料库是空的', '导入文件后，可在这里继续学习。', 'library'))
    + '</section></div>';
  hydrateCovers(content, state.resources);
}

export function libraryView(content, state, refresh) {
  const groups = [...new Set(state.resources.map(grouping))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const filters = state.filters || {};
  state.filters = {
    query: String(filters.query ?? ''),
    type: ['video', 'pdf', 'book'].includes(filters.type) ? filters.type : 'all',
    group: typeof filters.group === 'string' ? filters.group : '',
  };
  if (state.filters.group && !groups.includes(state.filters.group)) state.filters.group = '';
  const view = state.libraryView = readLibraryView();
  const viewButton = mode => '<button type="button" class="icon-button" data-view="' + mode
    + '" aria-pressed="' + (view.mode === mode) + '" aria-label="'
    + (mode === 'grid' ? '网格视图' : '列表视图') + '" title="'
    + (mode === 'grid' ? '网格视图' : '列表视图') + '">' + icon(mode === 'grid' ? 'grid' : 'listView') + '</button>';
  content.innerHTML = '<div class="page">'
    + heading('资料库', '共 ' + state.resources.length + ' 份资料',
      action('导入资料', 'import', 'primary', 'plus'))
    + (state.resources.length
      ? '<div class="library-toolbar">'
        + '<div class="toolbar-line">' + searchField('搜索资料', '搜索标题或文件名', state.filters.query)
        + '<label class="sort-field"><select aria-label="排序方式">'
        + options(LIBRARY_SORTS, view.sort) + '</select></label></div>'
        + '<div class="toolbar-line" role="group" aria-label="资料类型"><div class="chip-row">'
        + TYPES.map(([value, label]) => '<button type="button" class="chip" data-type="' + value
          + '" aria-pressed="' + (state.filters.type === value) + '">' + label + '</button>').join('')
        + '</div></div>'
        + (groups.length > 1
          ? '<div class="toolbar-line" role="group" aria-label="资料分组"><div class="chip-row">'
            + '<button type="button" class="chip" data-group="" aria-pressed="'
            + (state.filters.group === '') + '">全部分组</button>'
            + groups.map(name => '<button type="button" class="chip" data-group="' + html(name)
              + '" aria-pressed="' + (state.filters.group === name) + '">' + html(name) + '</button>').join('')
            + '</div></div>'
          : '')
        + '<div class="toolbar-meta"><p class="list-status" role="status" data-count></p>'
        + '<div class="view-toggle" role="group" aria-label="视图">' + viewButton('grid') + viewButton('list') + '</div>'
        + '</div></div><div id="resource-list"></div>'
      : empty('资料库是空的', '可一次选择多个视频、PDF 或电子书。', 'library', action('导入资料', 'import')))
    + '</div>';
  if (!state.resources.length) return;

  const query = content.querySelector('input[type=search]');
  const sort = content.querySelector('[aria-label="排序方式"]');
  const output = content.querySelector('#resource-list');
  const count = content.querySelector('[data-count]');

  function syncChips() {
    for (const chip of content.querySelectorAll('[data-type]')) {
      chip.setAttribute('aria-pressed', String(state.filters.type === chip.dataset.type));
    }
    for (const chip of content.querySelectorAll('[data-group]')) {
      chip.setAttribute('aria-pressed', String(state.filters.group === chip.dataset.group));
    }
  }

  function bindManage(root) {
    for (const button of root.querySelectorAll('[data-resource]')) {
      button.onclick = () => editResource(state.resources.find(item => item.id === button.dataset.resource), state, refresh);
    }
  }

  function paint() {
    const items = sortResources(filterResources(state.resources, state.filters), view.sort);
    const filtered = Boolean(state.filters.query || state.filters.type !== 'all' || state.filters.group);
    count.textContent = filtered
      ? '显示 ' + items.length + ' / ' + state.resources.length + ' 份资料'
      : '共 ' + state.resources.length + ' 份资料';
    output.className = items.length ? 'cover-grid' + (view.mode === 'list' ? ' is-list' : '') : '';
    if (items.length) {
      output.innerHTML = items.map(resource => view.mode === 'list' ? listRow(resource) : coverCard(resource)).join('');
      bindManage(output);
      hydrateCovers(output, items);
      return;
    }
    output.innerHTML = empty('没有匹配的资料', '试试其他关键词或筛选条件。', 'library',
      '<button type="button" class="button small" data-command="clear-filters">清除筛选</button>');
    output.querySelector('[data-command=clear-filters]').onclick = () => {
      state.filters = { query: '', type: 'all', group: '' };
      query.value = '';
      syncChips();
      paint();
      query.focus();
    };
  }

  function choose(attribute, value) {
    state.filters[attribute] = value;
    syncChips();
    paint();
  }

  query.addEventListener('input', () => {
    state.filters.query = query.value;
    paint();
  });
  sort.addEventListener('change', () => {
    view.sort = sort.value;
    state.libraryView = writeLibraryView(view);
    paint();
  });
  for (const chip of content.querySelectorAll('[data-type]')) {
    chip.onclick = () => choose('type', chip.dataset.type);
  }
  for (const chip of content.querySelectorAll('[data-group]')) {
    chip.onclick = () => choose('group', chip.dataset.group);
  }
  for (const button of content.querySelectorAll('[data-view]')) {
    button.onclick = () => {
      view.mode = button.dataset.view;
      state.libraryView = writeLibraryView(view);
      for (const other of content.querySelectorAll('[data-view]')) {
        other.setAttribute('aria-pressed', String(other.dataset.view === view.mode));
      }
      paint();
    };
  }
  paint();
}

export async function importResources(files, state) {
  let added = 0;
  let skipped = 0;
  let failed = 0;
  let lastError;
  for (const file of files) {
    const kind = kindOf(file);
    const exists = state.resources.some(item => item.filename === file.name &&
      item.size === file.size && item.modified === file.lastModified);
    if (!kind || !file.size || exists) { skipped++; continue; }
    const title = file.name.replace(/\.[^.]+$/, '');
    const resource = {
      id: crypto.randomUUID(), title, filename: file.name, size: file.size,
      modified: file.lastModified, kind, created: Date.now(), collection: '',
    };
    try {
      await storeResource(resource, file);
      state.resources.push(resource);
      added++;
      ensureCover(resource, file).catch(() => {});
    } catch (error) { failed++; lastError = error; }
  }
  const message = '已导入 ' + added + ' 份资料' + (skipped ? '，跳过 ' + skipped + ' 份重复、空白或不支持的文件' : '')
    + (failed ? '，' + failed + ' 份保存失败。' + lastError.message : '');
  notice(message, Boolean(failed || !added));
  if (added) {
    try { await navigator.storage?.persist?.(); } catch { /* Persistence availability varies by platform. */ }
  }
}

export async function resourceView(content, state, id, signal, refresh, readerOptions = {}) {
  const resource = state.sources.find(item => item.id === id)
    || state.resources.find(item => item.id === id);
  if (!resource) {
    content.innerHTML = heading('找不到资料', '', link('返回项目', 'projects'));
    return;
  }
  const isSource = Boolean(resource?.projectId);
  const sourcesHash = isSource
    ? '#project/' + encodeURIComponent(resource.projectId) + '/sources'
    : '';

  async function update(changes = {}) {
    try {
      if (isSource) {
        const patch = Object.keys(changes).length ? changes : { lastOpened: Date.now() };
        const outcome = await executeProjectOperation(state, {
          type: 'source.progress',
          projectId: resource.projectId,
          sourceId: resource.id,
          changes: patch,
        });
        Object.assign(resource, outcome.source);
      } else {
        Object.assign(resource, changes, { lastOpened: Date.now() });
        await put('resources', resource.id, resource);
      }
      if (resource.kind === 'book' || resource.kind === 'pdf') {
        const entry = { id: resource.id, lastOpened: resource.lastOpened };
        for (const key of ['position', 'percent', 'chapter', 'pageCount']) {
          if (key in resource) entry[key] = resource[key];
        }
        publishReaderProgress(entry);
      }
    } catch (error) { report(error); }
  }

  function study(text, title) {
    state.source = { title, text, id: resource.id };
    location.hash = 'studio';
  }

  const reader = {
    preferences: readerSettingsFor(state.reader, resource.id),
    customized: hasResourceReaderSettings(state.reader, resource.id),
    pdf: state.reader.pdf,
    ui: state.reader.ui,
    async save(preferences) {
      state.reader = withResourceReaderSettings(state.reader, resource.id, preferences);
      await put('settings', 'reader', state.reader);
      publishReaderSettings(state.reader);
      return readerSettingsFor(state.reader, resource.id);
    },
    async reset() {
      state.reader = withoutResourceReaderSettings(state.reader, resource.id);
      await put('settings', 'reader', state.reader);
      publishReaderSettings(state.reader);
      return readerSettingsFor(state.reader, resource.id);
    },
    async makeGlobal(preferences) {
      state.reader = withoutResourceReaderSettings(
        withGlobalReaderSettings(state.reader, preferences), resource.id);
      await put('settings', 'reader', state.reader);
      publishReaderSettings(state.reader);
      return readerSettingsFor(state.reader, resource.id);
    },
    async savePdf(settings) {
      state.reader = withPdfReaderSettings(state.reader, settings);
      await put('settings', 'reader', state.reader);
      publishReaderSettings(state.reader);
      return state.reader.pdf;
    },
    async saveUi(ui) {
      state.reader = withReaderUi(state.reader, ui);
      await put('settings', 'reader', state.reader);
      publishReaderSettings(state.reader);
      return state.reader.ui;
    },
  };

  if (resource.kind === 'book' || resource.kind === 'pdf') {
    content.replaceChildren();
    document.body.classList.add('reader-active');
    document.title = resource.title + ' · 知屿';
    signal.addEventListener('abort', () => {
      document.body.classList.remove('reader-active');
      document.title = '知屿';
    }, { once: true });

    async function close() {
      try {
        if (readerOptions.readerWindow || window.opener) {
          const closed = await closeReaderWindow();
          if (closed) return true;
        }
      } catch (error) { report(error); }
      const target = readerReturnHash(resource.id) || sourcesHash
        || '#detail/' + encodeURIComponent(resource.id);
      location.hash = target.slice(1);
      return true;
    }

    try {
      await mountReader(content, resource, { update, study, reader, close }, signal);
    } catch (error) {
      if (!signal.aborted) report(error);
    }
    return;
  }

  const back = readerReturnHash(resource.id) || sourcesHash;
  content.innerHTML = '<div class="page">'
    + heading(resource.title, [kindLabel(resource.kind), grouping(resource)].join(' · '),
      link(back ? (isSource ? '返回项目资料' : '返回详情') : '资料库', back ? back.slice(1) : 'library', 'small')
      + (isSource ? '' : action('管理资料', 'edit-resource', 'small', 'more')))
    + '<div class="content-view"></div><p class="muted" role="status" id="loading-resource">正在打开…</p></div>';
  const editButton = content.querySelector('[data-command=edit-resource]');
  if (editButton) editButton.onclick = () => editResource(resource, state, refresh);
  const view = content.querySelector('.content-view');
  const status = content.querySelector('#loading-resource');
  function transcriptPicker(video) {
    const configured = state.profiles.filter(profile => profile.speechModel);
    const recording = new AbortController();
    modal('准备视频总结',
      '<label>转写服务<select name="profile" ' + (configured.length ? '' : 'disabled') + '>'
      + options(configured.length ? configured.map(item => [item.id, item.name]) : [['', '请先在设置中配置转写服务']])
      + '</select></label>'
      + '<p class="muted smaller">开始转写后，会把视频或分段音轨发送到所选接口。也可以直接导入逐字稿。</p>'
      + '<label>导入逐字稿（可选）<input type="file" name="transcript" accept=".txt,.md,text/plain"></label>'
      + (configured.length ? '' : link('打开 API 设置', 'settings', 'small')), '准备学习材料', async values => {
      const imported = values.get('transcript');
      const profile = configured.find(item => item.id === values.get('profile'));
      status.hidden = false;
      let text;
      try {
        if (imported?.size) text = (await imported.text()).trim();
        else if (profile) text = await transcribeVideo(profile, { ...video, signal: recording.signal }, label => {
          status.textContent = label;
          const dialogMessage = document.querySelector('#dialog .muted');
          if (dialogMessage) dialogMessage.textContent = label;
        });
        else throw new Error('请选择逐字稿，或先设置转写服务');
        if (!text) throw new Error('逐字稿没有文字');
        recording.signal.throwIfAborted();
        signal.throwIfAborted();
        await update({ transcript: text });
        study(text, resource.title);
      } finally { status.hidden = true; }
    });
    const dialog = document.querySelector('#dialog');
    const abort = () => recording.abort();
    signal.addEventListener('abort', abort, { once: true, signal: recording.signal });
    dialog.addEventListener('close', abort, { once: true, signal: recording.signal });
    dialog.querySelector('a')?.addEventListener('click', () => dialog.close());
  }
  try {
    await mountResource(view, resource, {
      update, study, transcribe: transcriptPicker, reader,
    }, signal);
    if (!signal.aborted) {
      status.hidden = true;
      await update();
    }
  } catch (error) {
    if (signal.aborted) return;
    status.textContent = '打开失败。' + error.message;
    status.classList.add('error-text');
    status.hidden = false;
  }
}
