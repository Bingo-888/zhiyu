import { action, empty, heading, html, icon, link, modal, notice, options, report } from './ui.js';
import { endpoint, generate, presets } from './ai.js';
import {
  APPEARANCE_MODES, currentAppearanceMode, onAppearanceChange, resolvedAppearance, setAppearanceMode,
} from './appearance.js';
import { requestProvider } from './provider.js';
import { createCard } from './cards.js';
import { commitChanges, put, putCards, readStorageUsage } from './store.js';
import { loadProjectWorkspace } from './project-store.js';
import { formatSize } from './library-state.js';
import { cleanupChanges, storageSummary } from './storage.js';
import {
  DEFAULT_PDF_SETTINGS, READER_COLUMN_GAP, READER_FONTS, READER_FONT_SIZE,
  READER_LETTER_SPACING, READER_LAYOUTS, READER_LINE_HEIGHT, READER_MARGIN,
  READER_PAGE_WIDTH, READER_PARAGRAPH_SPACING, READER_TEXT_ALIGNS, READER_THEMES,
  normalizeReaderStore, publishReaderSettings, withGlobalReaderSettings, withPdfReaderSettings,
} from './reader-preferences.js';

function sectionIcon(glyph) {
  return '<span class="tile sm">' + icon(glyph) + '</span>';
}

const STORAGE_ORPHAN_LABELS = [
  ['sources', '资料'],
  ['chapters', '章节'],
  ['taskPoints', '任务点'],
  ['decks', '牌组'],
  ['cards', '卡片'],
  ['quizzes', '测验'],
  ['conversations', '对话'],
  ['messages', '消息'],
  ['annotations', '标注'],
  ['files', '文件'],
];

function sizeText(bytes) {
  return Number(bytes) > 0 ? formatSize(bytes) : '0 B';
}

function orphanBreakdown(orphans) {
  return STORAGE_ORPHAN_LABELS
    .filter(([key]) => Number(orphans?.counts?.[key]) > 0)
    .map(([key, label]) => '<li>' + label + ' ' + orphans.counts[key] + ' 项</li>')
    .join('');
}

function storageMarkup(summary) {
  const { counts, files, orphans } = summary;
  const stats = '<dl class="stat-grid storage-stats">'
    + '<div class="stat"><dt>项目资料</dt><dd>' + counts.sources + ' 份 · ' + sizeText(files.sources.bytes) + '</dd></div>'
    + '<div class="stat"><dt>封面缩略图</dt><dd>' + files.covers.count + ' 张 · '
    + sizeText(files.covers.bytes) + '</dd></div>'
    + (counts.resources
      ? '<div class="stat"><dt>独立资料库</dt><dd>' + counts.resources + ' 份 · '
        + sizeText(files.library.bytes) + '</dd></div>'
      : '')
    + '<div class="stat"><dt>学习记录</dt><dd>' + counts.projects + ' 个项目 · '
    + counts.chapters + ' 个章节 · ' + counts.taskPoints + ' 个任务点</dd></div>'
    + '<div class="stat"><dt>卡片与测验</dt><dd>' + counts.cards + ' 张卡片 · '
    + counts.questions + ' 道题 · ' + counts.attempts + ' 次作答</dd></div>'
    + '<div class="stat"><dt>AI 对话</dt><dd>' + counts.conversations + ' 条对话 · '
    + counts.messages + ' 条消息</dd></div>'
    + '<div class="stat"><dt>阅读标注</dt><dd>' + counts.annotations + ' 条</dd></div>'
    + '</dl>';
  const residue = orphans.total > 0
    ? '<div class="storage-residue">'
      + '<p class="error-text">发现 ' + orphans.total + ' 项残留数据'
      + (orphans.bytes > 0 ? '，清理后可释放约 ' + sizeText(orphans.bytes) : '')
      + '。</p>'
      + '<ul class="storage-orphan-list">' + orphanBreakdown(orphans) + '</ul>'
      + action('清理残留', 'cleanup-storage', 'danger small', 'trash')
      + '</div>'
    : '<p class="muted smaller">没有发现已删除项目遗留的数据。</p>';
  return '<p class="storage-total"><strong>' + sizeText(summary.usageBytes)
    + '</strong><span class="muted smaller">已用空间</span>'
    + (summary.quotaBytes > 0
      ? '<span class="muted smaller">估算总量 ' + formatSize(summary.quotaBytes) + '</span>'
      : '')
    + '</p>'
    + stats
    + residue;
}

function bindStorageActions(root, summary, state, refresh) {
  const button = root.querySelector('[data-command="cleanup-storage"]');
  if (!button) return;
  button.onclick = () => modal(
    '清理存储残留',
    '<p>将删除以下不属于任何现存项目的数据：</p>'
      + '<ul class="storage-orphan-list">' + orphanBreakdown(summary.orphans) + '</ul>'
      + '<p class="muted smaller">只清理残留记录、旧文件与失去归属的标注，现有项目的资料、卡片与对话不受影响。</p>',
    '清理',
    async () => {
      const changes = cleanupChanges(summary.orphans);
      await commitChanges(changes);
      // 清理可能删掉别的页面还在引用的悬空记录，重新载入工作区让内存状态与存储一致。
      Object.assign(state, await loadProjectWorkspace());
      notice('已清理 ' + summary.orphans.total + ' 项残留数据');
      refresh();
    },
    { danger: true },
  );
}

export function settingsView(content, state, refresh, signal) {
  const reader = normalizeReaderStore(state.reader);
  const global = reader.global;
  const pdf = reader.pdf;
  const sizes = Array.from(
    { length: Math.floor((READER_FONT_SIZE.max - READER_FONT_SIZE.min) / READER_FONT_SIZE.step) + 1 },
    (_, index) => READER_FONT_SIZE.min + index * READER_FONT_SIZE.step);
  const numberField = (name, label, range, value, step = range.step) => '<label>' + html(label)
    + '<input type="number" name="' + name + '" min="' + range.min + '" max="' + range.max
    + '" step="' + step + '" value="' + html(String(value)) + '" inputmode="decimal"></label>';
  content.innerHTML = '<div class="page">'
    + heading('设置', '设置全局阅读体验，并连接你选择的大模型和语音转写服务。',
      action('添加 API', 'add-profile', 'primary', 'plus'))
    + '<section class="surface padded settings-card">'
    + '<div class="section-title"><div class="section-heading">' + sectionIcon('settings')
    + '<div><h2>外观</h2><p>选择浅色、深色，或跟随系统设置；切换后立即生效。</p></div></div></div>'
    + '<div class="segmented appearance-modes" role="group" aria-label="外观模式">'
    + APPEARANCE_MODES.map(([id, label]) => '<button type="button" class="button small" data-appearance="'
      + html(id) + '" aria-pressed="false">' + html(label) + '</button>').join('')
    + '</div><p class="muted smaller" data-appearance-hint aria-live="polite"></p></section>'
    + '<section class="surface padded settings-card">'
    + '<div class="section-title"><div class="section-heading">' + sectionIcon('book')
    + '<div><h2>电子书阅读偏好</h2><p>这里是所有电子书的全局默认排版，PDF 的阅读模式与缩放也在这里设置。'
    + '打开具体书籍后可在阅读器中单独调整；单本书的独立设置不会被这里的更改覆盖。</p></div></div></div>'
    + '<form class="form reader-settings-form" novalidate>'
    + '<fieldset class="form-group"><legend>字体与字号</legend><div class="form-two">'
    + '<label>字体<select name="fontFamily">'
    + options(READER_FONTS.map(font => [font.id, font.label]), global.fontFamily) + '</select></label>'
    + '<label>字号<select name="fontSize">'
    + options(sizes.map(size => [size, size + ' 像素']), global.fontSize) + '</select></label></div></fieldset>'
    + '<fieldset class="form-group"><legend>版面与间距</legend><div class="form-three">'
    + '<label>布局<select name="layout">' + options(READER_LAYOUTS, global.layout) + '</select></label>'
    + '<label>主题<select name="theme">' + options(READER_THEMES, global.theme) + '</select></label>'
    + numberField('lineHeight', '行高（倍）', READER_LINE_HEIGHT, global.lineHeight, 'any')
    + numberField('paragraphSpacing', '段间距（em）', READER_PARAGRAPH_SPACING, global.paragraphSpacing)
    + numberField('letterSpacing', '字间距（em）', READER_LETTER_SPACING, global.letterSpacing)
    + numberField('margin', '页边距（px）', READER_MARGIN, global.margin)
    + '</div></fieldset>'
    + '<fieldset class="form-group"><legend>页面与对齐</legend><div class="form-three">'
    + numberField('pageWidth', '版心宽度（px）', READER_PAGE_WIDTH, global.pageWidth)
    + numberField('columnGap', '栏间距（%）', READER_COLUMN_GAP, global.columnGap)
    + '<label>对齐<select name="textAlign">' + options(READER_TEXT_ALIGNS, global.textAlign) + '</select></label>'
    + '</div></fieldset>'
    + '<fieldset class="form-group"><legend>PDF 阅读</legend><div class="form-two">'
    + '<label>阅读模式<select name="pdfMode">'
    + options([['continuous', '连续滚动'], ['single', '单页']], pdf.mode || DEFAULT_PDF_SETTINGS.mode)
    + '</select></label><label>缩放<select name="pdfFit">'
    + options([['width', '适宽'], ['page', '适页（仅单页）']], pdf.fit || DEFAULT_PDF_SETTINGS.fit)
    + '</select></label></div><p class="muted smaller">PDF 连续滚动时始终适宽；「适页」仅在单页模式生效。</p>'
    + '</fieldset>'
    + '<div class="form-actions"><button class="button primary small" type="submit">保存阅读偏好</button>'
    + '<span class="muted smaller">单本书的独立设置不会被这里的更改覆盖。</span></div>'
    + '<p class="error-text" role="alert" hidden></p></form></section>'
    + '<section class="surface padded settings-card api-list">'
    + '<div class="section-title"><div class="section-heading">' + sectionIcon('ai')
    + '<div><h2>模型接口</h2><p>模型和转写接口由你选择。保存密钥时，密钥会写入本机应用数据。</p></div></div></div>'
    + (state.profiles.length ? state.profiles.map(profile => '<div class="row"><span class="tile">' + icon('ai')
      + '</span><button class="row-title" type="button" data-edit="' + html(profile.id) + '"><strong>'
      + html(profile.name) + '</strong><small>' + html(presets[profile.kind].label + ' · ' + profile.model)
      + '</small></button><button class="button danger small" type="button" data-remove="' + html(profile.id)
      + '">移除</button></div>').join('')
      : '<p class="muted">还没有配置 API。添加接口后，即可用 AI 总结资料或生成卡片。</p>') + '</section>'
    + '<section class="surface padded settings-card storage-card">'
    + '<div class="section-title"><div class="section-heading">' + sectionIcon('library')
    + '<div><h2>本地存储</h2><p>资料、卡片、测验与对话都保存在本机的 IndexedDB。'
    + '这里显示存储用量，并可清理已删除项目留下的残留数据。</p></div></div></div>'
    + '<div data-storage-body aria-live="polite"><p class="muted smaller">正在统计存储用量…</p></div>'
    + '</section>'
    + '<p class="settings-footer smaller"><a href="./OPEN-SOURCE-LICENSES.txt" download>开源许可证</a></p>'
    + '</div>';
  const appearanceModes = content.querySelector('.appearance-modes');
  const appearanceHint = content.querySelector('[data-appearance-hint]');
  function syncAppearance() {
    const preference = currentAppearanceMode();
    const { mode } = resolvedAppearance();
    const current = mode === 'dark' ? '深色' : '浅色';
    for (const button of appearanceModes.querySelectorAll('[data-appearance]')) {
      button.setAttribute('aria-pressed', String(button.dataset.appearance === preference));
    }
    appearanceHint.textContent = preference === 'auto'
      ? '跟随系统，当前为' + current + '。'
      : '始终使用' + current + '。';
  }
  appearanceModes.addEventListener('click', event => {
    const mode = event.target.closest('[data-appearance]')?.dataset.appearance;
    if (!mode) return;
    Promise.resolve(setAppearanceMode(mode)).catch(report);
    syncAppearance();
  });
  syncAppearance();
  const stopAppearanceSync = onAppearanceChange(() => {
    if (!appearanceModes.isConnected) { stopAppearanceSync(); return; }
    syncAppearance();
  });
  const readingForm = content.querySelector('.reader-settings-form');
  readingForm.onsubmit = async event => {
    event.preventDefault();
    const values = new FormData(readingForm);
    const submit = readingForm.querySelector('[type=submit]');
    const error = readingForm.querySelector('[role=alert]');
    submit.disabled = true;
    error.hidden = true;
    try {
      const numeric = (name, fallback) => {
        const raw = values.get(name);
        if (raw === null || raw === undefined || String(raw).trim() === '') return fallback;
        const parsed = Number(raw);
        return Number.isFinite(parsed) ? parsed : fallback;
      };
      const global = withGlobalReaderSettings(state.reader, {
        fontFamily: values.get('fontFamily'),
        fontSize: numeric('fontSize', reader.global.fontSize),
        layout: values.get('layout'),
        theme: values.get('theme'),
        lineHeight: numeric('lineHeight', reader.global.lineHeight),
        paragraphSpacing: numeric('paragraphSpacing', reader.global.paragraphSpacing),
        letterSpacing: numeric('letterSpacing', reader.global.letterSpacing),
        margin: numeric('margin', reader.global.margin),
        pageWidth: numeric('pageWidth', reader.global.pageWidth),
        columnGap: numeric('columnGap', reader.global.columnGap),
        textAlign: values.get('textAlign'),
      });
      const next = withPdfReaderSettings(global, {
        mode: values.get('pdfMode'),
        fit: values.get('pdfFit'),
      });
      await put('settings', 'reader', next);
      state.reader = next;
      publishReaderSettings(next);
      notice('已保存全局阅读偏好');
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally { submit.disabled = false; }
  };
  content.querySelector('[data-command=add-profile]').onclick = () => profileEditor(state, refresh);
  for (const button of content.querySelectorAll('[data-edit]')) {
    button.onclick = () => profileEditor(state, refresh, state.profiles.find(item => item.id === button.dataset.edit));
  }
  for (const button of content.querySelectorAll('[data-remove]')) {
    button.onclick = () => modal('移除模型接口', '<p>此配置和保存的 API 密钥会从知屿中移除。</p>',
      '移除', async () => {
        const next = state.profiles.filter(item => item.id !== button.dataset.remove);
        await put('settings', 'profiles', next.filter(Boolean).map(copyProfile));
        state.profiles = next;
        refresh();
        notice('已移除接口');
      });
  }

  const storageBody = content.querySelector('[data-storage-body]');
  if (storageBody) {
    readStorageUsage().then(usage => {
      if (signal?.aborted || !storageBody.isConnected) return;
      const summary = storageSummary(usage);
      storageBody.innerHTML = storageMarkup(summary);
      bindStorageActions(storageBody, summary, state, refresh);
    }).catch(error => {
      if (signal?.aborted || !storageBody.isConnected) return;
      storageBody.innerHTML = '<p class="error-text" role="alert">'
        + html(error.message || '无法读取存储用量') + '</p>';
    });
  }
}

function copyProfile(profile) {
  return profile.remember ? { ...profile } : { ...profile, key: '', speechKey: '' };
}

function profileEditor(state, refresh, profile) {
  const initial = profile || { kind: 'compatible', endpoint: presets.compatible.endpoint };
  modal(profile ? '编辑模型接口' : '添加模型接口',
    '<label>名称<input name="name" required maxlength="60" value="' + html(initial.name) + '" placeholder="例如我的模型"></label>'
    + '<label>协议<select name="kind">' + options(Object.entries(presets).map(([id, item]) => [id, item.label]), initial.kind)
    + '</select></label><label>API 基础地址<input type="url" name="endpoint" required value="' + html(initial.endpoint) + '"></label>'
    + '<label>模型名称<input name="model" required value="' + html(initial.model) + '" placeholder="填写厂商提供的模型 ID"></label>'
    + '<label>API 密钥<input type="password" autocomplete="off" name="key" value="' + html(initial.key) + '"></label>'
    + '<label class="check"><input type="checkbox" name="remember" ' + (initial.remember ? 'checked' : '')
    + '> 在本机保存密钥</label>'
    + '<details><summary>视频转写接口</summary><div class="form" style="margin-top:12px">'
    + '<label>转写 API 基础地址<input name="speechEndpoint" type="url" value="' + html(initial.speechEndpoint) + '"></label>'
    + '<label>转写模型名称<input name="speechModel" value="' + html(initial.speechModel) + '"></label>'
    + '<label>转写 API 密钥<input type="password" name="speechKey" autocomplete="off" value="' + html(initial.speechKey) + '"></label>'
    + '<p class="muted smaller">转写使用 OpenAI 兼容的音频接口。为其他厂商的模型配置转写时，请另填对应地址和密钥。</p>'
    + '</div></details>',
  '保存接口', async values => {
    const address = endpoint(values.get('endpoint').trim());
    const kind = values.get('kind');
    const speechAddress = values.get('speechEndpoint').trim();
    const speechModel = values.get('speechModel').trim();
    if (speechModel && !speechAddress && kind !== 'compatible') throw new Error('请为转写服务填写独立的 API 地址');
    const next = {
      id: profile?.id || crypto.randomUUID(),
      name: values.get('name').trim(), kind,
      endpoint: address, model: values.get('model').trim(), key: values.get('key').trim(),
      remember: values.has('remember'), speechEndpoint: speechAddress ? endpoint(speechAddress) : '',
      speechModel, speechKey: values.get('speechKey').trim(),
    };
    if (!next.name || !next.model) throw new Error('请填写接口名称和模型名称');
    const profiles = profile ? state.profiles.map(item => item.id === profile.id ? next : item) : [...state.profiles, next];
    await put('settings', 'profiles', profiles.map(copyProfile));
    state.profiles = profiles;
    refresh();
    notice('已保存模型接口');
  });
  const dialog = document.getElementById('dialog');
  dialog.querySelector('[name=kind]').onchange = event => {
    dialog.querySelector('[name=endpoint]').value = presets[event.target.value].endpoint;
    dialog.querySelector('[name=key]').value = '';
  };
}

export function studioView(content, state, signal) {
  const source = state.source;
  const configured = state.profiles.length > 0;
  content.innerHTML = '<div class="page">'
    + heading('AI 工作台', '总结章节和视频逐字稿，或生成待审核的抽认卡。',
      link('API 设置', 'settings', 'small', 'settings'))
    + '<div class="studio-grid">'
    + '<section class="surface padded studio-panel"><div class="section-title"><div class="section-heading">'
    + sectionIcon('book') + '<div><h2>学习资料</h2><p>选择模型，或从资料库送入正文。</p></div></div></div>'
    + '<form class="form">'
    + '<label>模型<select name="profile" ' + (configured ? '' : 'disabled') + '>'
    + options(configured ? state.profiles.map(item => [item.id, item.name + ' · ' + item.model])
      : [['', '请先添加 API']], state.lastProfile) + '</select></label>'
    + '<label>资料名称<input name="title" maxlength="240" value="' + html(source?.title || '') + '"></label>'
    + '<label>章节、逐字稿或笔记<textarea name="source" rows="9" placeholder="从资料库送入，或在这里粘贴文本" required>'
    + html(source?.text || '') + '</textarea></label>'
    + '<p class="muted smaller">生成时会把上方文字发送给所选模型。</p>'
    + '<div class="actions"><button class="button primary" name="mode" value="summary" ' + (configured ? '' : 'disabled')
    + '>生成总结</button><button class="button" name="mode" value="cards" ' + (configured ? '' : 'disabled')
    + '>生成卡片</button></div><p class="error-text" role="alert" hidden></p></form></section>'
    + '<section class="surface padded studio-panel studio-output"><div class="section-title"><div class="section-heading">'
    + sectionIcon('ai') + '<div><h2>生成结果</h2><p class="muted smaller" role="status"></p></div></div></div>'
    + '<div class="ai-result"><div class="output-empty"><span class="tile">' + icon('note')
    + '</span><p>生成结果会显示在这里。选择左侧模型后，可以生成总结或可编辑的抽认卡。</p></div></div></section></div>'
    + '<section class="section"><div class="section-title"><h2>已保存的总结</h2></div><div data-notes></div></section>'
    + '</div>';
  const form = content.querySelector('form');
  const status = content.querySelector('[role=status]');
  const output = content.querySelector('.ai-result');
  const notes = content.querySelector('[data-notes]');
  function renderNotes() {
    notes.innerHTML = state.notes.length ? '<div class="surface list">' + [...state.notes].reverse().map(note =>
      '<div class="row"><button class="row-title" type="button" data-note="' + html(note.id)
      + '"><strong>' + html(note.title) + '</strong><small>' + new Date(note.created).toLocaleDateString('zh-CN')
      + '</small></button><button type="button" class="button danger small" data-delete-note="' + html(note.id)
      + '">删除</button></div>').join('') + '</div>'
      : empty('还没有保存的总结', '生成总结后可以保存到这里。', 'book');
  }
  renderNotes();
  notes.onclick = event => {
    const id = event.target.closest('[data-note]')?.dataset.note;
    const deletion = event.target.closest('[data-delete-note]')?.dataset.deleteNote;
    if (id) {
      const note = state.notes.find(item => item.id === id);
      output.textContent = note.text;
      status.textContent = note.title;
      output.scrollIntoView({ block: 'nearest' });
    }
    if (deletion) modal('删除总结', '<p>将从已保存的总结中删除此条记录。</p>', '删除', async () => {
      const next = state.notes.filter(item => item.id !== deletion);
      await put('settings', 'notes', next);
      state.notes = next;
      renderNotes();
    });
  };
  function renderSummary(text, title) {
    output.innerHTML = '<p>' + html(text) + '</p>' + action('保存总结', 'save-summary', 'soft');
    output.querySelector('button').onclick = async event => {
      const control = event.currentTarget;
      control.disabled = true;
      try {
        const note = { id: crypto.randomUUID(), title, text, created: Date.now(), resourceId: source?.id };
        const all = [...state.notes, note];
        await put('settings', 'notes', all);
        state.notes = all;
        renderNotes();
        control.textContent = '已保存';
      } catch (error) { control.disabled = false; report(error); }
    };
  }
  function renderCards(cards, title) {
    output.innerHTML = '<form class="form"><label>保存到牌组<input name="deck" required value="' + html(title)
      + '"></label>' + cards.map((card, index) => '<div class="card-draft"><label class="check">'
      + '<input type="checkbox" name="include' + index + '" checked> 保留此卡</label><label>正面<textarea name="front'
      + index + '">' + html(card.front) + '</textarea></label><label>背面<textarea name="back'
      + index + '">' + html(card.back) + '</textarea></label></div>').join('')
      + '<button class="button primary" type="submit">保存选中的卡片</button></form>';
    output.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      const draft = event.currentTarget;
      const submit = draft.querySelector('button');
      const values = new FormData(draft);
      const cardsToSave = cards.flatMap((_, index) => {
        const front = values.get('front' + index).trim();
        const back = values.get('back' + index).trim();
        return values.has('include' + index) && front && back
          ? [createCard(front, back, values.get('deck'), { resourceId: source?.id })] : [];
      });
      if (!cardsToSave.length) { report(new Error('请选择至少一张填写完整的卡片')); return; }
      submit.disabled = true;
      try {
        await putCards(cardsToSave);
        state.cards.push(...cardsToSave);
        submit.textContent = '已保存 ' + cardsToSave.length + ' 张卡片';
        notice(submit.textContent);
      } catch (error) { submit.disabled = false; report(error); }
    };
  }
  let busy = false;
  form.addEventListener('input', () => {
    state.source = { ...source, title: form.elements.title.value, text: form.elements.source.value };
  });
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(form);
    const profile = state.profiles.find(item => item.id === values.get('profile'));
    const errorText = form.querySelector('[role=alert]');
    errorText.hidden = true;
    if (!profile) return;
    state.lastProfile = profile.id;
    const { value: type } = event.submitter || { value: 'summary' };
    const title = values.get('title').trim() || (type === 'cards' ? 'AI 生成卡片' : '学习总结');
    const text = values.get('source');
    busy = true;
    for (const button of form.querySelectorAll('button')) button.disabled = true;
    try {
      const result = await generate(profile, text, type, request => {
        signal.throwIfAborted();
        return requestProvider(request);
      }, label => { status.textContent = label; });
      if (signal.aborted) return;
      status.textContent = type === 'cards' ? '已生成 ' + result.length + ' 张卡片，可以编辑后保存。' : '总结已生成。';
      if (type === 'cards') renderCards(result, title);
      else renderSummary(result, title);
    } catch (error) {
      if (signal.aborted) return;
      status.textContent = '';
      errorText.textContent = error.message;
      errorText.hidden = false;
    } finally {
      busy = false;
      for (const button of form.querySelectorAll('button')) button.disabled = false;
    }
  };
}
