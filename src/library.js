import {
  action, empty, heading, html, icon, iconButton, link, modal, notice, options,
  progressBar, report, searchField,
} from './ui.js';
import { storeResource, removeResource, put } from './store.js';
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

const kinds = { video: '视频', pdf: 'PDF', book: '电子书' };
const grouping = resource => resource.collection || '未分组';
const dateLabel = () => new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date());
const recent = resources => [...resources].sort((a, b) => (b.lastOpened || b.created) - (a.lastOpened || a.created));

function formatSize(bytes) {
  if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toFixed(1) + ' GB';
  if (bytes >= 1024 ** 2) return (bytes / 1024 ** 2).toFixed(1) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

function metaLine(resource) {
  const info = resourceProgress(resource);
  return [kinds[resource.kind], grouping(resource), info.label].join(' · ');
}

function rowProgress(resource) {
  if (!resource.lastOpened) return '';
  const info = resourceProgress(resource);
  return '<span class="row-progress">'
    + progressBar(info.percent, resource.title + ' 学习进度')
    + '<small>' + html(info.percent + '%') + '</small></span>';
}

function rows(resources, edit = false) {
  return '<div class="surface list">' + resources.map(resource => {
    const glyph = resource.kind === 'book' ? 'book' : resource.kind;
    return '<div class="row resource-row"><span class="tile ' + glyph + '">' + icon(glyph) + '</span>'
      + '<a class="row-title" href="#resource/' + html(resource.id) + '"><strong>' + html(resource.title)
      + '</strong><small>' + html(metaLine(resource)) + '</small>'
      + rowProgress(resource) + '</a>'
      + (edit ? iconButton('管理 ' + resource.title, 'more',
        'data-resource="' + html(resource.id) + '"') : '')
      + '</div>';
  }).join('') + '</div>';
}

function mediaCard(resource) {
  const glyph = resource.kind === 'book' ? 'book' : resource.kind;
  const info = resourceProgress(resource);
  return '<a class="media-card" href="#resource/' + html(resource.id) + '">'
    + '<span class="media-cover" data-kind="' + html(resource.kind) + '" aria-hidden="true">'
    + icon(glyph) + '</span><span class="media-body"><strong>' + html(resource.title) + '</strong>'
    + '<small>' + html(kinds[resource.kind] + ' · ' + grouping(resource)) + '</small>'
    + (resource.lastOpened
      ? '<span class="media-progress">' + progressBar(info.percent, resource.title + ' 学习进度')
        + '<small>' + html(info.label) + '</small></span>'
      : '<small>未开始</small>')
    + '</span></a>';
}

export function homeView(content, state) {
  const latest = recent(state.resources);
  const resume = latest.find(resource => resource.lastOpened) ?? latest[0];
  const recentItems = latest.slice(0, 5);
  const due = dueCards(state.cards).length;
  const totalCards = state.cards.length;
  const duePercent = totalCards ? Math.round((due / totalCards) * 100) : 0;
  const resumeInfo = resume ? resourceProgress(resume) : null;
  const heroGlyph = resume ? (resume.kind === 'book' ? 'book' : resume.kind) : 'library';
  content.innerHTML = '<div class="page">'
    + heading('学习总览', '管理本地资料，继续阅读和复习。',
      action('导入资料', 'import', 'primary', 'plus'), '<p class="date">' + dateLabel() + '</p>')
    + '<div class="overview-grid">'
    + '<section class="hero"><span class="hero-art" aria-hidden="true">' + icon(heroGlyph) + '</span>'
    + (resume
      ? '<span class="eyebrow">继续学习</span><h2 class="hero-title">' + html(resume.title) + '</h2>'
        + '<p class="hero-meta">' + html(kinds[resume.kind] + ' · ' + grouping(resume)
          + (resumeInfo.label ? ' · ' + resumeInfo.label : '')) + '</p>'
        + (resume.lastOpened
          ? '<div class="hero-progress">' + progressBar(resumeInfo.percent, resume.title + ' 学习进度')
            + '<span>' + resumeInfo.percent + '%</span></div>'
          : '')
        + link(resume.lastOpened ? '继续学习' : '打开资料', 'resource/' + resume.id, 'primary', 'arrow')
      : '<span class="eyebrow">继续学习</span><h2 class="hero-title">从一份学习资料开始</h2>'
        + '<p class="hero-meta">导入本地视频、PDF 或电子书。</p>'
        + '<div class="actions">' + action('选择本地文件', 'import', 'primary', 'arrow') + '</div>')
    + '</section>'
    + '<section class="review-overview"><h2 class="eyebrow">到期复习</h2>'
    + '<p class="metric review-count">' + due + '</p><p class="review-caption">张抽认卡待复习</p>'
    + '<div class="review-progress">' + progressBar(duePercent, '到期卡片占比')
    + '<span>' + due + ' / ' + totalCards + '</span></div>'
    + link(due ? '开始复习' : '查看牌组', due ? 'study' : 'cards', 'small', 'arrow')
    + '</section></div>'
    + '<section class="section"><div class="section-title"><h2>最近资料</h2>'
    + link('查看资料库', 'library', 'ghost small', 'arrow') + '</div>'
    + (recentItems.length
      ? '<div class="recent-grid">' + recentItems.map(mediaCard).join('') + '</div>'
      : empty('资料库是空的', '导入文件后，可在这里继续学习。', 'library'))
    + '</section></div>';
}

export function libraryView(content, state, refresh) {
  const groups = [...new Set(state.resources.map(grouping))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  content.innerHTML = '<div class="page">'
    + heading('资料库', '共 ' + state.resources.length + ' 份资料',
      action('导入资料', 'import', 'primary', 'plus'))
    + (state.resources.length
      ? '<div class="library-toolbar"><div class="filterbar">'
        + searchField('搜索资料', '搜索标题或文件名', state.filters.query)
        + '<select aria-label="资料类型">' + options([['', '全部类型'], ...Object.entries(kinds)]) + '</select>'
        + '<select aria-label="资料分组">' + options([['', '全部分组'], ...groups.map(name => [name, name])])
        + '</select></div><p class="list-status" role="status" data-count></p></div><div id="resource-list"></div>'
      : empty('资料库是空的', '可一次选择多个视频、PDF 或电子书。', 'library', action('导入资料', 'import')))
    + '</div>';
  if (!state.resources.length) return;
  const query = content.querySelector('input[type=search]');
  const [type, group] = content.querySelectorAll('select');
  const output = content.querySelector('#resource-list');
  const count = content.querySelector('[data-count]');
  query.value = state.filters.query;
  type.value = state.filters.type;
  group.value = groups.includes(state.filters.group) ? state.filters.group : '';
  function update() {
    state.filters = { query: query.value, type: type.value, group: group.value };
    const search = query.value.toLocaleLowerCase().trim();
    const selected = recent(state.resources).filter(resource =>
      (!type.value || resource.kind === type.value) &&
      (!group.value || grouping(resource) === group.value) &&
      (resource.title + ' ' + resource.filename).toLocaleLowerCase().includes(search));
    count.textContent = selected.length === state.resources.length
      ? '共 ' + state.resources.length + ' 份资料'
      : '显示 ' + selected.length + ' / ' + state.resources.length + ' 份资料';
    output.innerHTML = selected.length ? rows(selected, true)
      : state.resources.length ? empty('没有匹配的资料', '试试其他关键词或筛选条件。', 'library')
        : empty('资料库是空的', '可一次选择多个视频、PDF 或电子书。', 'library', action('导入资料', 'import'));
    for (const button of output.querySelectorAll('[data-resource]')) {
      button.onclick = () => editResource(state.resources.find(item => item.id === button.dataset.resource), state, refresh);
    }
  }
  query.addEventListener('input', update);
  type.addEventListener('change', update);
  group.addEventListener('change', update);
  update();
}

function editResource(resource, state, refresh) {
  const groups = [...new Set(state.resources.map(grouping))].filter(name => name !== '未分组');
  modal('管理资料',
    '<label>标题<input required name="title" maxlength="240" value="' + html(resource.title) + '"></label>'
    + '<label>分组<input name="collection" list="collections" maxlength="100" value="' + html(resource.collection) + '"></label>'
    + '<datalist id="collections">' + options(groups.map(group => [group, group])) + '</datalist>'
    + '<p class="muted smaller">' + html(resource.filename + ' · ' + formatSize(resource.size)) + '</p>'
    + action('从资料库移除', 'remove-resource', 'danger'), '保存', async values => {
    const modified = { ...resource, title: values.get('title').trim(), collection: values.get('collection').trim() };
    if (!modified.title) throw new Error('请输入标题');
    await put('resources', modified.id, modified);
    Object.assign(resource, modified);
    refresh();
  });
  document.querySelector('[data-command=remove-resource]').onclick = () => modal('移除此资料',
    '<p>将移除本地资料库中的副本和学习进度。原始文件仍在原位置。</p>'
    + '<p><strong>' + html(resource.title) + '</strong></p>', '移除', async () => {
    await removeResource(resource.id);
    state.resources = state.resources.filter(item => item.id !== resource.id);
    if (location.hash.startsWith('#resource/')) location.hash = 'library';
    else refresh();
    notice('已移除资料');
  });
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
  const resource = state.resources.find(item => item.id === id);
  if (!resource) {
    content.innerHTML = heading('找不到资料', '', link('返回资料库', 'library'));
    return;
  }

  async function update(changes = {}) {
    Object.assign(resource, changes, { lastOpened: Date.now() });
    try {
      await put('resources', resource.id, resource);
      if (resource.kind === 'book' || resource.kind === 'pdf') {
        const entry = { id: resource.id, lastOpened: resource.lastOpened };
        for (const key of ['position', 'percent', 'chapter', 'pageCount']) {
          if (key in changes) entry[key] = resource[key];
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
      location.hash = 'library';
      return true;
    }

    try {
      await mountReader(content, resource, { update, study, reader, close }, signal);
    } catch (error) {
      if (!signal.aborted) report(error);
    }
    return;
  }

  content.innerHTML = '<div class="page">'
    + heading(resource.title, [kinds[resource.kind], grouping(resource)].join(' · '),
      link('资料库', 'library', 'small') + action('管理资料', 'edit-resource', 'small', 'more'))
    + '<div class="content-view"></div><p class="muted" role="status" id="loading-resource">正在打开…</p></div>';
  content.querySelector('[data-command=edit-resource]').onclick = () => editResource(resource, state, refresh);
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
