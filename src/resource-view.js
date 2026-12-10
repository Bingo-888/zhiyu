/**
 * 项目资料的阅读/播放视图（`#resource/<id>` 与独立的 `#reader/<id>`）。
 *
 * 资料只存在于项目内；电子书/PDF 进入共享阅读器外壳，视频继续在页面内播放。
 * 阅读器窗口的「AI 学习」把摘录作为草稿发给项目 AI 助手（见 assistant-draft.js），
 * 关闭后回到项目资料页。
 */
import { heading, link, modal, notice, options, report } from './ui.js';
import { put } from './store.js';
import { mountResource } from './media.js';
import { transcribeVideo } from './video-transcribe.js';
import {
  hasResourceReaderSettings, publishReaderSettings, readerSettingsFor,
  withGlobalReaderSettings, withPdfReaderSettings, withReaderUi,
  withResourceReaderSettings, withoutResourceReaderSettings,
} from './reader-preferences.js';
import { closeReaderWindow } from './platform.js';
import { mountReader } from './reader/index.js';
import { publishReaderProgress } from './reader/progress.js';
import { findReadingRecord, formatSize, isReaderKind, kindLabel } from './resource-state.js';
import { readerReturnHash } from './navigation.js';
import { updateSourceProgress } from './project-store.js';
import { publishAssistantDraft } from './assistant-draft.js';

function draftText(title, text) {
  return '请基于下面的摘录（来自「' + String(title || '').trim() + '」）讲解，并把要点整理进当前项目：\n\n'
    + String(text || '').trim();
}

export async function resourceView(content, state, id, signal, readerOptions = {}) {
  const resource = findReadingRecord(state, id);
  if (!resource) {
    content.innerHTML = '<div class="page">'
      + heading('找不到资料', '这份资料可能已从项目中移除。', link('返回项目列表', 'projects', 'primary', 'arrow'))
      + '</div>';
    return;
  }
  const sourcesHash = resource.projectId
    ? '#project/' + encodeURIComponent(resource.projectId) + '/sources'
    : '#projects';

  async function update(changes = {}) {
    try {
      const patch = Object.keys(changes).length ? changes : { lastOpened: Date.now() };
      await updateSourceProgress(state, resource, patch);
      if (isReaderKind(resource.kind)) {
        const entry = { id: resource.id, lastOpened: resource.lastOpened };
        for (const key of ['position', 'percent', 'chapter', 'pageCount']) {
          if (key in resource) entry[key] = resource[key];
        }
        publishReaderProgress(entry);
      }
    } catch (error) { report(error); }
  }

  // 阅读器的「AI 学习」：摘录进入项目 AI 助手草稿；独立阅读窗口直接关闭，
  // 主窗口收到草稿后打开对应项目的助手面板。
  function study(text, title) {
    if (!resource.projectId) {
      notice('AI 助手在项目内使用，请先把资料导入项目', true);
      return;
    }
    const sent = publishAssistantDraft({ projectId: resource.projectId, text: draftText(title, text) });
    if (readerOptions.readerWindow || window.opener) {
      // 先让频道把草稿投递到主窗口，再关闭阅读器窗口。
      setTimeout(() => { Promise.resolve(closeReaderWindow()).catch(report); }, 50);
      return;
    }
    if (!sent) location.hash = sourcesHash.slice(1);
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

  if (isReaderKind(resource.kind)) {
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
      const target = readerReturnHash(resource.id) || sourcesHash;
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
    + heading(resource.title, kindLabel(resource.kind) + ' · ' + formatSize(resource.size),
      link('返回项目资料', back.slice(1), 'small', 'chevronLeft'))
    + '<div class="content-view"></div><p class="muted" role="status" id="loading-resource">正在打开…</p></div>';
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
