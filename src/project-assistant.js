/**
 * 项目内 AI 学习助手面板。
 *
 * 桌面是右侧固定侧栏，窄屏是全屏面板。面板容器在项目内切换页签或对话时保持复用，
 * 对话、消息、项目操作和执行结果写入 IndexedDB；模型输出由 src/project-ai.js 校验和执行。
 */

import {
  action, html, icon, iconButton, link, modal, notice, options, report,
} from './ui.js';
import { createExitController, markTransientAnimation } from './motion.js';
import { messageRenderKey, planThreadPatch } from './motion-state.js';
import { requestProvider } from './provider.js';
import { commitChanges } from './store.js';
import {
  cancelPendingTurn,
  operationLabel,
  outlineGenerationPrompt,
  resumeAssistantTurn,
  runAssistantTurn,
} from './project-ai.js';
import {
  conversationsOf, lastUndoableMessage, messagesOf, newConversation, newMessage,
  nextMessageSeq, touchConversation,
} from './conversations.js';
import { PERMISSION_MODE_LABELS, projectPermissionMode } from './project-ops.js';
import { kindLabel } from './resource-state.js';
import { projectSources } from './project-sources.js';
import { executeProjectOperation } from './project-store.js';
import { readProjectSource } from './reader/source-text.js';

const BUSY_NOTICE = 'AI 正在处理这个项目，请稍候';
const PROFILE_NOTICE = '请先在设置中配置模型接口';

const openProjects = new Set();
const activeConversations = new Map();
const drafts = new Map();
const runningProjects = new Set();
let pendingSend = null;
let focusRequested = false;
let lastProfileId = '';
let activePanelSession = null;

export function assistantOpen(projectId) {
  return openProjects.has(projectId);
}

export function closeAssistant(projectId) {
  openProjects.delete(projectId);
}

export function toggleAssistant(projectId) {
  if (openProjects.has(projectId)) {
    openProjects.delete(projectId);
    return false;
  }
  openProjects.add(projectId);
  focusRequested = true;
  return true;
}

/**
 * 打开助手面板并把一段文字放进输入框草稿；用户仍可修改后再发送。
 * 阅读器的「AI 学习」把选中的摘录送到这里。
 */
export function prefillAssistant(projectId, text) {
  if (typeof projectId !== 'string' || !projectId) return;
  openProjects.add(projectId);
  drafts.set(projectId, String(text || ''));
  focusRequested = true;
}

/**
 * 离开项目外壳（切换项目、进入专注页或跳出项目路由）时取消任何进行中的退场收尾。
 */
export function cleanupAssistantPanel() {
  if (!activePanelSession) return;
  activePanelSession.controller.cancel();
  if (activePanelSession.panel.isConnected) {
    activePanelSession.panel.remove();
  }
  activePanelSession = null;
}

function currentConversationOf(state, projectId) {
  const list = conversationsOf(state, projectId);
  const activeId = activeConversations.get(projectId);
  return list.find(conversation => conversation.id === activeId) || list[0] || null;
}

function setActiveConversation(projectId, conversationId) {
  if (conversationId) activeConversations.set(projectId, conversationId);
  else activeConversations.delete(projectId);
}

function upsert(list, records) {
  for (const record of records) {
    const index = list.findIndex(item => item?.id === record.id);
    if (index === -1) list.push(record);
    else list[index] = record;
  }
}

async function saveRecords(state, { conversations = [], messages = [] }) {
  const put = {};
  if (conversations.length) put.conversations = conversations;
  if (messages.length) put.messages = messages;
  if (!Object.keys(put).length) return;
  await commitChanges({ put });
  upsert(state.conversations, conversations);
  upsert(state.messages, messages);
}

function profileHint(state) {
  const count = Array.isArray(state.profiles) ? state.profiles.length : 0;
  if (!count) return '还没有配置模型接口';
  return count > 1 ? count + ' 个模型接口可用' : state.profiles[0].name || '已配置模型接口';
}

function operationSummary(op) {
  const title = typeof op.title === 'string' ? op.title : '';
  return title ? operationLabel(op.type) + '「' + title + '」' : operationLabel(op.type);
}

/** 操作结果在消息里的状态与图标；自动审核拒绝算失败，不算待确认。 */
function operationState(result) {
  if (!result) return { className: 'is-pending', glyph: 'clock' };
  if (result.ok) return { className: 'is-ok', glyph: 'check' };
  if (result.skipped && result.code !== 'REVIEW_REJECTED') {
    return { className: 'is-skipped', glyph: 'clock' };
  }
  return { className: 'is-failed', glyph: 'close' };
}

function operationsMarkup(message) {
  const results = Array.isArray(message.results) ? message.results : [];
  const operations = Array.isArray(message.operations) ? message.operations : [];
  if (!operations.length) return '';
  return '<ul class="assistant-operations" aria-label="项目操作">'
    + operations.map((op, index) => {
      const result = results[index];
      const state = operationState(result);
      const text = result?.message || operationSummary(op);
      return '<li class="assistant-operation ' + state.className + '">'
        + '<span class="assistant-operation-icon">' + icon(state.glyph) + '</span>'
        + '<span>' + html(text) + '</span></li>';
    }).join('')
    + '</ul>';
}

function confirmMarkup(message) {
  return '<div class="assistant-confirm" role="group" aria-label="确认 AI 操作">'
    + '<p class="assistant-confirm-title">以下操作需要你确认后才会执行：</p>'
    + '<div class="actions">'
    + '<button type="button" class="button primary small" data-assistant-confirm="' + html(message.id) + '">确认执行</button>'
    + '<button type="button" class="button small" data-assistant-cancel="' + html(message.id) + '">取消</button>'
    + '</div></div>';
}

function reviewMarkup(message) {
  const review = message.review;
  if (!review) return '';
  const approved = review.approved === true;
  return '<p class="assistant-review ' + (approved ? 'is-approved' : 'is-rejected') + '">'
    + icon(approved ? 'check' : 'close')
    + '<span>' + html(approved ? '已通过自动审核' : '自动审核未通过')
    + (review.reason ? '：' + html(review.reason) : '') + '</span></p>';
}

function undoNoteMarkup(message) {
  if (!message.undone) return '';
  const restored = Number(message.undoRestored) || 0;
  return '<p class="assistant-undo-note">已撤销这次操作'
    + (restored > 0 ? '（' + restored + ' 项改动）' : '') + '</p>';
}

function messageClassName(message) {
  const role = message.role === 'user' ? 'user' : 'assistant';
  return 'assistant-message is-' + role + (message.error ? ' is-error' : '');
}

function messageInnerMarkup(message) {
  const body = message.error
    ? '<p class="assistant-error">' + html(message.error) + '</p>'
    : message.text
      ? '<p class="assistant-text">' + html(message.text) + '</p>'
      : '';
  return body
    + reviewMarkup(message)
    + operationsMarkup(message)
    + undoNoteMarkup(message)
    + (message.status === 'pending' ? confirmMarkup(message) : '');
}

function messageMarkup(message) {
  return '<div class="' + messageClassName(message) + '" data-message="' + html(message.id) + '">'
    + messageInnerMarkup(message)
    + '</div>';
}

function threadEmptyMarkup(sources, project, conversation) {
  return '<div class="assistant-empty">'
    + '<h3>' + (conversation ? '对话还没有消息' : '用对话搭起学习目录') + '</h3>'
    + '<p>' + (conversation
      ? '描述你想调整的章节或任务点，例如「把第一章拆成两节」。'
      : sources.length
        ? '先按资料生成目录，AI 会读取选中的资料再创建章节和任务点；也可以直接在下方描述需求。'
        : '项目内还没有可读取的资料。先导入资料，再让 AI 按资料生成目录。')
    + '</p>'
    + '<div class="assistant-empty-actions">'
    + (sources.length
      ? action('按资料生成目录', 'assistant-outline', 'soft small', 'toc')
      : link('先导入资料', 'project/' + encodeURIComponent(project.id) + '/sources', 'soft small', 'library'))
    + '</div></div>';
}

function toolbarInnerMarkup(conversations, conversation, sources, showOutline, undoable) {
  const hasConversation = Boolean(conversation);
  return '<select aria-label="当前对话" data-assistant-select>'
    + (conversations.length
      ? options(conversations.map(item => [item.id, item.title]), conversation?.id)
      : '<option value="">还没有对话</option>')
    + '</select>'
    + (showOutline
      ? iconButton('按资料生成目录', 'toc',
        'data-command="assistant-outline"' + (sources.length ? '' : ' disabled'))
      : '')
    + (undoable ? iconButton('撤销上一次操作', 'undo', 'data-assistant-undo') : '')
    + iconButton('新建对话', 'plus', 'data-assistant-new')
    + iconButton('重命名对话', 'edit', 'data-assistant-rename' + (hasConversation ? '' : ' disabled'))
    + iconButton('删除对话', 'trash', 'data-assistant-delete' + (hasConversation ? '' : ' disabled'), 'danger-icon');
}

function composerInnerMarkup(state) {
  const profiles = Array.isArray(state.profiles) ? state.profiles : [];
  if (!profiles.length) {
    return {
      empty: true,
      key: 'empty',
      html: '<p class="muted smaller">配置模型接口后即可在项目内对话。</p>'
        + link('前往设置', 'settings', 'soft small', 'settings'),
    };
  }
  const selected = profiles.find(profile => profile.id === lastProfileId) || profiles[0];
  return {
    empty: false,
    key: profiles.map(profile => profile.id + ':' + profile.name).join('|'),
    html: '<form class="assistant-composer-form" data-assistant-form novalidate>'
      + '<textarea name="message" rows="2" aria-label="向 AI 学习助手发送消息"'
      + ' placeholder="例如：按讲义把目录草拟成三章，每章加一个阅读任务"></textarea>'
      + '<div class="assistant-composer-actions">'
      + (profiles.length > 1
        ? '<select name="profile" aria-label="模型">'
          + options(profiles.map(profile => [profile.id, profile.name]), selected.id) + '</select>'
        : '<input type="hidden" name="profile" value="' + html(selected.id) + '">')
      + '<span class="assistant-status" role="status" aria-live="polite"></span>'
      + '<button type="submit" class="button primary small">发送</button>'
      + '</div>'
      + '<p class="error-text" role="alert" hidden></p>'
      + '</form>',
  };
}

function messageElement(thread, id) {
  return thread.querySelector('[data-message="' + CSS.escape(id) + '"]');
}

function createPanelElement(project) {
  const panel = document.createElement('aside');
  panel.className = 'assistant-panel';
  panel.id = 'project-assistant';
  panel.dataset.assistantPanel = '';
  panel.dataset.projectId = project.id;
  panel.setAttribute('aria-label', 'AI 学习助手');
  panel.innerHTML = '<header class="assistant-head">'
    + '<span class="tile sm">' + icon('ai') + '</span>'
    + '<div class="assistant-heading"><h2>AI 学习助手</h2><p data-assistant-subtitle></p></div>'
    + iconButton('关闭 AI 学习助手', 'close', 'data-assistant-close')
    + '</header>'
    + '<div class="assistant-toolbar" data-assistant-toolbar></div>'
    + '<div class="assistant-thread" data-assistant-thread role="log" aria-live="polite"'
    + ' aria-label="对话消息"></div>'
    + '<div class="assistant-composer" data-assistant-composer></div>';
  return panel;
}

function openOutlinePromptModal(project, state, onSend) {
  const sources = projectSources(state, project.id);
  if (!(state.profiles || []).length) {
    notice(PROFILE_NOTICE, true);
    return;
  }
  if (!sources.length) {
    notice('请先在项目里导入资料', true);
    return;
  }
  const regenerate = (Array.isArray(state.chapters) ? state.chapters : [])
    .some(chapter => chapter?.projectId === project.id);
  modal(
    regenerate ? '按资料重新生成目录' : '按资料生成学习目录',
    '<p class="muted smaller">AI 会先读取选中的资料，再创建最多三级的章节和带资料范围、完成标准的任务点。'
      + '没有可读文本的资料会被跳过，并在对话里说明。</p>'
    + '<fieldset class="assistant-source-picker"><legend>选择资料</legend>'
    + sources.map(source => '<label class="check"><input type="checkbox" name="source" value="'
      + html(source.id) + '" checked><span>' + html(source.title)
      + '<small class="muted"> · ' + html(kindLabel(source.kind)) + '</small></span></label>').join('')
    + '</fieldset>'
    + '<label>补充要求（可选）<textarea name="instruction" rows="2" maxlength="500"'
    + ' placeholder="例如：按周划分，每章一个任务点"></textarea></label>',
    regenerate ? '重新生成' : '生成目录',
    async data => {
      const ids = data.getAll('source').map(String);
      const chosen = sources.filter(source => ids.includes(source.id));
      if (!chosen.length) throw new Error('请至少选择一份资料');
      await onSend(outlineGenerationPrompt(chosen, {
        instruction: String(data.get('instruction') || ''),
        regenerate,
      }), { sourceIds: chosen.map(source => source.id) });
    },
  );
}

function openRenameConversationModal(conversation, state, onRenamed) {
  modal('重命名对话', '<label>对话名称<input name="title" type="text" maxlength="60" required'
    + ' value="' + html(conversation.title) + '"></label>',
  '保存', async data => {
    const title = String(data.get('title') || '').trim();
    if (!title) throw new Error('请输入对话名称');
    await saveRecords(state, {
      conversations: [{ ...conversation, title, updatedAt: Date.now() }],
    });
    onRenamed();
    notice('已重命名对话');
  });
}

function openDeleteConversationModal(conversation, projectId, state, onDeleted) {
  const count = messagesOf(state, conversation.id).length;
  modal('删除对话',
    '<p>确定删除对话 <strong>' + html(conversation.title) + '</strong> 吗？</p>'
    + '<p class="muted">' + (count
      ? '对话里的 ' + count + ' 条消息会一起删除，项目结构不会改变。'
      : '删除后无法恢复。') + '</p>',
    '删除', async () => {
      const messages = messagesOf(state, conversation.id);
      await commitChanges({
        remove: {
          conversations: [conversation.id],
          messages: messages.map(message => message.id),
        },
      });
      state.conversations = state.conversations.filter(item => item.id !== conversation.id);
      state.messages = state.messages.filter(item => item.conversationId !== conversation.id);
      setActiveConversation(projectId, '');
      onDeleted();
      notice('已删除对话');
    }, { danger: true });
}

function createPanelSession(root, project, initialState, initialRefresh, onClose) {
  const panel = createPanelElement(project);
  root.appendChild(panel);

  const subtitleEl = panel.querySelector('[data-assistant-subtitle]');
  const toolbarEl = panel.querySelector('[data-assistant-toolbar]');
  const threadEl = panel.querySelector('[data-assistant-thread]');
  const composerEl = panel.querySelector('[data-assistant-composer]');
  const controller = createExitController(panel, {
    attr: 'data-assistant-state',
    openValue: 'open',
    closingValue: 'closing',
    fallbackMs: 220,
  });

  let state = initialState;
  let refresh = initialRefresh;
  let closeCallback = onClose;
  let busy = false;
  let busyControls = [];
  let toolbarKey = '';
  let composerKey = '';
  let emptyThreadKey = '';
  let renderedThread = { conversationId: '', items: [] };

  const onProjectRoute = () => {
    const [route, id] = location.hash.slice(1).split('/');
    let decoded = '';
    try { decoded = decodeURIComponent(id || ''); } catch { decoded = ''; }
    return route === 'project' && decoded === project.id;
  };

  const refreshProject = () => {
    if (onProjectRoute()) refresh();
  };

  const scrollToEnd = () => {
    if (threadEl.isConnected) threadEl.scrollTop = threadEl.scrollHeight;
  };

  const setBusy = value => {
    busy = value;
    if (value) {
      busyControls = [...panel.querySelectorAll('button, textarea, select')]
        .filter(control => !control.disabled && control.dataset.assistantClose === undefined);
      for (const control of busyControls) control.disabled = true;
      return;
    }
    for (const control of busyControls) {
      if (control.isConnected) control.disabled = false;
    }
    busyControls = [];
  };

  const syncHeader = () => {
    const mode = projectPermissionMode(state, project.id);
    const nextSubtitle = PERMISSION_MODE_LABELS[mode] + ' · ' + profileHint(state);
    if (subtitleEl && subtitleEl.textContent !== nextSubtitle) {
      subtitleEl.textContent = nextSubtitle;
    }
  };

  const syncToolbar = () => {
    const conversations = conversationsOf(state, project.id);
    const conversation = currentConversationOf(state, project.id);
    const messages = conversation ? messagesOf(state, conversation.id) : [];
    const sources = projectSources(state, project.id);
    const showOutline = messages.length > 0;
    const undoable = Boolean(lastUndoableMessage(state, project.id));
    const nextKey = JSON.stringify([
      conversations.map(item => item.id + ':' + item.title),
      conversation?.id || '',
      sources.length,
      showOutline,
      undoable,
    ]);
    if (nextKey === toolbarKey) return;
    toolbarKey = nextKey;
    if (busy) {
      for (const control of busyControls) control.disabled = false;
      busyControls = [];
    }
    toolbarEl.innerHTML = toolbarInnerMarkup(conversations, conversation, sources, showOutline, undoable);
    if (busy) setBusy(true);
  };

  const syncComposer = ({ forceDraft = false } = {}) => {
    const next = composerInnerMarkup(state);
    if (next.key !== composerKey) {
      composerKey = next.key;
      composerEl.classList.toggle('assistant-composer-empty', next.empty);
      composerEl.innerHTML = next.html;
      const textarea = composerEl.querySelector('textarea');
      if (textarea) {
        textarea.value = drafts.get(project.id) || '';
      }
      if (busy) setBusy(true);
    } else if (forceDraft) {
      const textarea = composerEl.querySelector('textarea');
      if (textarea) textarea.value = drafts.get(project.id) || '';
    }
  };

  const animateInsertedMessage = node => {
    if (!node) return;
    markTransientAnimation(node, 'data-assistant-enter');
    const confirmCard = node.querySelector('.assistant-confirm');
    if (confirmCard) markTransientAnimation(confirmCard, 'data-assistant-enter');
  };

  const updateMessageInPlace = (existing, message) => {
    existing.className = messageClassName(message);
    existing.innerHTML = messageInnerMarkup(message);
    for (const target of existing.querySelectorAll('.assistant-operations, .assistant-undo-note, .assistant-review, .assistant-error')) {
      markTransientAnimation(target, 'data-assistant-replace');
    }
    const confirmCard = existing.querySelector('.assistant-confirm');
    if (confirmCard) markTransientAnimation(confirmCard, 'data-assistant-enter');
  };

  const insertThreadMessage = (message, animate) => {
    const placeholder = threadEl.querySelector('.assistant-empty');
    if (placeholder) placeholder.remove();
    emptyThreadKey = '';
    threadEl.insertAdjacentHTML('beforeend', messageMarkup(message));
    if (animate) {
      animateInsertedMessage(messageElement(threadEl, message.id));
    }
    const key = messageRenderKey(message);
    if (renderedThread.conversationId === (message.conversationId || '')) {
      renderedThread.items.push({ id: message.id, key });
    } else {
      renderedThread = { conversationId: message.conversationId || '', items: [{ id: message.id, key }] };
    }
  };

  const syncThread = ({ animateNew = false } = {}) => {
    const conversation = currentConversationOf(state, project.id);
    const conversationId = conversation?.id || '';
    const messages = conversation ? messagesOf(state, conversationId) : [];
    const sources = projectSources(state, project.id);

    if (!messages.length) {
      const nextEmptyKey = JSON.stringify([
        conversationId,
        sources.length,
        project.id,
      ]);
      if (renderedThread.items.length > 0 || emptyThreadKey !== nextEmptyKey) {
        threadEl.innerHTML = threadEmptyMarkup(sources, project, conversation);
        emptyThreadKey = nextEmptyKey;
      }
      renderedThread = { conversationId, items: [] };
      return;
    }

    emptyThreadKey = '';
    const patch = planThreadPatch(renderedThread, messages, conversationId);
    if (patch.mode === 'replace') {
      threadEl.innerHTML = patch.items.map(item => messageMarkup(item.message)).join('');
      renderedThread = {
        conversationId,
        items: patch.items.map(item => ({ id: item.message.id, key: item.key })),
      };
      scrollToEnd();
      return;
    }

    for (const update of patch.updates) {
      const existing = messageElement(threadEl, update.message.id);
      if (existing) updateMessageInPlace(existing, update.message);
      renderedThread.items[update.index] = { id: update.message.id, key: update.key };
    }

    if (patch.appends.length) {
      for (const append of patch.appends) {
        insertThreadMessage(append.message, animateNew);
      }
      scrollToEnd();
    } else if (patch.updates.length) {
      scrollToEnd();
    }
  };

  const appendOrReplace = (message, { animate = true } = {}) => {
    if (!threadEl.isConnected) return;
    const existing = messageElement(threadEl, message.id);
    if (existing) {
      updateMessageInPlace(existing, message);
      const idx = renderedThread.items.findIndex(item => item.id === message.id);
      if (idx !== -1) renderedThread.items[idx] = { id: message.id, key: messageRenderKey(message) };
    } else {
      insertThreadMessage(message, animate);
    }
    scrollToEnd();
  };

  const requestPanelClose = () => {
    if (panel.contains(document.activeElement)) {
      document.querySelector('[data-command="toggle-assistant"]')?.focus({ preventScroll: true });
    }
    openProjects.delete(project.id);
    if (typeof closeCallback === 'function') closeCallback();
    else refreshProject();
  };

  async function runTurn({ conversationId, pending = null, sourceIds = null }) {
    if (busy) return;
    if (runningProjects.has(project.id)) {
      notice(BUSY_NOTICE);
      return;
    }
    const profile = (state.profiles || []).find(item => item.id === lastProfileId)
      || (state.profiles || [])[0];
    if (!profile) {
      notice(PROFILE_NOTICE, true);
      return;
    }
    lastProfileId = profile.id;
    setBusy(true);
    runningProjects.add(project.id);
    const status = composerEl.querySelector('.assistant-status');
    if (status) status.textContent = pending ? '正在执行操作…' : '正在思考…';
    let failed = false;
    const record = async message => {
      await saveRecords(state, { messages: [message] });
      appendOrReplace(message, { animate: true });
    };
    try {
      const permissionMode = projectPermissionMode(state, project.id);
      const turn = {
        profile,
        transport: request => requestProvider(request),
        state,
        projectId: project.id,
        conversationId,
        history: messagesOf(state, conversationId),
        execute: executeProjectOperation,
        read: op => readProjectSource(
          (Array.isArray(state.sources) ? state.sources : [])
            .find(source => source?.id === op.sourceId) || null,
          { locator: op.locator, offset: op.offset },
        ),
        record,
        sourceIds,
        permissionMode,
      };
      const result = pending
        ? await resumeAssistantTurn({ ...turn, message: pending })
        : await runAssistantTurn(turn);
      if (!onProjectRoute()) return;
      if (result.status === 'limit') notice('本轮操作轮次已达上限，可以继续发送消息让 AI 接着处理');
      if (result.status === 'rejected') {
        notice('自动审核未通过：' + (result.message?.review?.reason || '操作未执行'), true);
      }
      if (result.status === 'failed') notice(result.error?.message || 'AI 回复无法执行', true);
    } catch (error) {
      failed = true;
      const errorText = composerEl.querySelector('.error-text');
      if (errorText && composerEl.isConnected) {
        errorText.textContent = error.message;
        errorText.hidden = false;
      }
      if (onProjectRoute()) report(error);
    } finally {
      setBusy(false);
      const activeStatus = composerEl.querySelector('.assistant-status');
      if (activeStatus) activeStatus.textContent = '';
      runningProjects.delete(project.id);
      // 请求失败时保留输入区和错误提示；成功时刷新项目外壳同步目录/首页进度并保持面板稳定。
      if (!failed) refreshProject();
    }
  }

  async function sendMessage(text, { sourceIds = null } = {}) {
    if (runningProjects.has(project.id)) throw new Error(BUSY_NOTICE);
    let target = currentConversationOf(state, project.id);
    if (!target) target = newConversation({ projectId: project.id });
    const touched = touchConversation(target, text);
    await saveRecords(state, { conversations: [touched] });
    setActiveConversation(project.id, touched.id);
    const message = newMessage({
      projectId: project.id,
      conversationId: touched.id,
      role: 'user',
      text,
      seq: nextMessageSeq(messagesOf(state, touched.id)),
    });
    await saveRecords(state, { messages: [message] });
    drafts.delete(project.id);
    const textarea = composerEl.querySelector('textarea');
    if (textarea) textarea.value = '';
    if (renderedThread.conversationId !== touched.id) {
      threadEl.innerHTML = '';
      renderedThread = { conversationId: touched.id, items: [] };
    }
    syncToolbar();
    appendOrReplace(message, { animate: true });
    if (panel.isConnected && assistantOpen(project.id)) {
      queueMicrotask(() => runTurn({ conversationId: touched.id, sourceIds }));
    } else {
      pendingSend = { projectId: project.id, conversationId: touched.id, sourceIds };
      refreshProject();
    }
  }

  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || document.getElementById('dialog')?.open) return;
    requestPanelClose();
  });

  panel.addEventListener('input', event => {
    const textarea = event.target?.closest?.('.assistant-composer textarea');
    if (textarea) drafts.set(project.id, textarea.value);
  });

  panel.addEventListener('change', event => {
    const select = event.target?.closest?.('[data-assistant-select]');
    if (!select) return;
    setActiveConversation(project.id, select.value);
    syncToolbar();
    syncThread({ animateNew: false });
  });

  panel.addEventListener('submit', async event => {
    const form = event.target?.closest?.('[data-assistant-form]');
    if (!form) return;
    event.preventDefault();
    if (busy) return;
    if (runningProjects.has(project.id)) {
      notice(BUSY_NOTICE);
      return;
    }
    const textarea = form.querySelector('textarea');
    const values = new FormData(form);
    const text = String(values.get('message') || '').trim();
    if (!text) {
      textarea?.focus();
      return;
    }
    const profileId = String(values.get('profile') || '');
    if (profileId) lastProfileId = profileId;
    const errorText = form.querySelector('.error-text');
    if (errorText) errorText.hidden = true;
    try {
      await sendMessage(text);
    } catch (error) {
      report(error);
      if (errorText && form.isConnected) {
        errorText.textContent = error.message;
        errorText.hidden = false;
      }
    }
  });

  panel.addEventListener('click', async event => {
    if (event.target?.closest?.('[data-assistant-close]')) {
      requestPanelClose();
      return;
    }

    if (event.target?.closest?.('[data-command="assistant-outline"]')) {
      if (!busy) openOutlinePromptModal(project, state, sendMessage);
      return;
    }

    const newButton = event.target?.closest?.('[data-assistant-new]');
    if (newButton) {
      if (busy) return;
      newButton.disabled = true;
      try {
        const conversation = newConversation({ projectId: project.id });
        await saveRecords(state, { conversations: [conversation] });
        setActiveConversation(project.id, conversation.id);
        drafts.delete(project.id);
        const textarea = composerEl.querySelector('textarea');
        if (textarea) textarea.value = '';
        syncToolbar();
        syncThread({ animateNew: false });
      } catch (error) {
        report(error);
        if (newButton.isConnected) newButton.disabled = false;
      }
      return;
    }

    const renameButton = event.target?.closest?.('[data-assistant-rename]');
    if (renameButton) {
      if (busy) return;
      const conversation = currentConversationOf(state, project.id);
      if (conversation) openRenameConversationModal(conversation, state, syncToolbar);
      return;
    }

    const deleteButton = event.target?.closest?.('[data-assistant-delete]');
    if (deleteButton) {
      if (busy) return;
      const conversation = currentConversationOf(state, project.id);
      if (!conversation) return;
      openDeleteConversationModal(conversation, project.id, state, () => {
        syncToolbar();
        syncThread({ animateNew: false });
      });
      return;
    }

    const confirmButton = event.target?.closest?.('[data-assistant-confirm]');
    if (confirmButton) {
      if (busy) return;
      const message = (state.messages || []).find(item => item.id === confirmButton.dataset.assistantConfirm);
      if (!message || message.status !== 'pending') return;
      await runTurn({ conversationId: message.conversationId, pending: message });
      return;
    }

    const cancelButton = event.target?.closest?.('[data-assistant-cancel]');
    if (cancelButton) {
      if (busy) return;
      const message = (state.messages || []).find(item => item.id === cancelButton.dataset.assistantCancel);
      if (!message || message.status !== 'pending') return;
      setBusy(true);
      try {
        await cancelPendingTurn({
          message,
          record: async updated => {
            await saveRecords(state, { messages: [updated] });
            appendOrReplace(updated, { animate: true });
          },
        });
        notice('已取消执行');
      } catch (error) {
        report(error);
      } finally {
        setBusy(false);
        refreshProject();
      }
      return;
    }

    const undoButton = event.target?.closest?.('[data-assistant-undo]');
    if (undoButton) {
      if (busy) return;
      const message = lastUndoableMessage(state, project.id);
      if (!message?.undo) return;
      setBusy(true);
      runningProjects.add(project.id);
      const status = composerEl.querySelector('.assistant-status');
      if (status) status.textContent = '正在撤销…';
      try {
        const outcome = await executeProjectOperation(state, {
          type: 'project.undo', projectId: project.id, steps: message.undo.steps,
        });
        await saveRecords(state, {
          messages: [{
            ...message,
            undone: true,
            undoneAt: Date.now(),
            undoRestored: Number(outcome.restored) || 0,
          }],
        });
        if (onProjectRoute()) {
          notice('已撤销上一次操作'
            + (Number(outcome.restored) > 0 ? '（' + Number(outcome.restored) + ' 项改动）' : ''));
        }
      } catch (error) {
        report(error);
      } finally {
        setBusy(false);
        if (status) status.textContent = '';
        runningProjects.delete(project.id);
        refreshProject();
      }
    }
  });

  const sync = (nextProject, nextState, nextRefresh, nextOnClose) => {
    project = nextProject;
    state = nextState;
    refresh = nextRefresh;
    if (nextOnClose) closeCallback = nextOnClose;
    const open = assistantOpen(project.id);
    if (open) {
      const needsEnter = panel.hidden || controller.state() !== 'open';
      panel.hidden = false;
      panel.removeAttribute('aria-hidden');
      syncHeader();
      syncToolbar();
      syncComposer({ forceDraft: focusRequested });
      syncThread({ animateNew: false });
      if (needsEnter) controller.enter();
      if (pendingSend && pendingSend.projectId === project.id) {
        const { conversationId, sourceIds } = pendingSend;
        pendingSend = null;
        queueMicrotask(() => runTurn({ conversationId, sourceIds }));
      }
      if (focusRequested) {
        focusRequested = false;
        (composerEl.querySelector('textarea') || panel.querySelector('[data-assistant-close]'))
          ?.focus({ preventScroll: true });
      }
      if (needsEnter) scrollToEnd();
    } else if (!panel.hidden && controller.state() !== 'idle') {
      controller.exit({
        onComplete: () => {
          if (!assistantOpen(project.id) && panel.isConnected) {
            panel.hidden = true;
            panel.setAttribute('aria-hidden', 'true');
          }
        },
      });
    }
  };

  return {
    root,
    panel,
    projectId: project.id,
    controller,
    sync,
  };
}

/**
 * 在项目壳层之外同步持久 AI 助手面板的展开、退场与局部内容更新。
 */
export function syncAssistantPanel(root, project, state, refresh, { onClose } = {}) {
  if (!root || !project) return null;
  const open = assistantOpen(project.id);
  const reusable = activePanelSession
    && activePanelSession.panel.isConnected
    && activePanelSession.panel.parentNode === root
    && activePanelSession.projectId === project.id;

  if (!reusable) {
    cleanupAssistantPanel();
    for (const stale of root.querySelectorAll('[data-assistant-panel]')) stale.remove();
    if (!open) return null;
    activePanelSession = createPanelSession(root, project, state, refresh, onClose);
  }

  activePanelSession.sync(project, state, refresh, onClose);
  return activePanelSession.panel;
}
