/**
 * 项目内 AI 学习助手面板。
 *
 * 桌面是右侧固定侧栏，窄屏是全屏面板。对话、消息、项目操作和执行结果都写入
 * IndexedDB；模型输出由 src/project-ai.js 校验和执行，面板只负责呈现与确认。
 */

import {
  action, html, icon, iconButton, link, modal, notice, options, report,
} from './ui.js';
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

export function assistantOpen(projectId) {
  return openProjects.has(projectId);
}

export function closeAssistant(projectId) {
  openProjects.delete(projectId);
}

export function toggleAssistant(projectId) {
  if (openProjects.has(projectId)) {
    openProjects.delete(projectId);
    return;
  }
  openProjects.add(projectId);
  focusRequested = true;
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

function messageMarkup(message) {
  const role = message.role === 'user' ? 'user' : 'assistant';
  const body = message.error
    ? '<p class="assistant-error">' + html(message.error) + '</p>'
    : message.text
      ? '<p class="assistant-text">' + html(message.text) + '</p>'
      : '';
  return '<div class="assistant-message is-' + role + (message.error ? ' is-error' : '')
    + '" data-message="' + html(message.id) + '">'
    + body
    + reviewMarkup(message)
    + operationsMarkup(message)
    + undoNoteMarkup(message)
    + (message.status === 'pending' ? confirmMarkup(message) : '')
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

function conversationsToolbar(conversations, conversation, sources, showOutline, undoable) {
  const hasConversation = Boolean(conversation);
  return '<div class="assistant-toolbar">'
    + '<select aria-label="当前对话" data-assistant-select>'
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
    + iconButton('删除对话', 'trash', 'data-assistant-delete' + (hasConversation ? '' : ' disabled'), 'danger-icon')
    + '</div>';
}

function composerMarkup(state, conversation) {
  const profiles = Array.isArray(state.profiles) ? state.profiles : [];
  if (!profiles.length) {
    return '<div class="assistant-composer assistant-composer-empty">'
      + '<p class="muted smaller">配置模型接口后即可在项目内对话。</p>'
      + link('前往设置', 'settings', 'soft small', 'settings')
      + '</div>';
  }
  const selected = profiles.find(profile => profile.id === lastProfileId) || profiles[0];
  return '<form class="assistant-composer" data-assistant-form novalidate>'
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
    + '</form>';
}

export function projectAssistantPanel(project, state) {
  const conversations = conversationsOf(state, project.id);
  const conversation = currentConversationOf(state, project.id);
  const messages = conversation ? messagesOf(state, conversation.id) : [];
  const sources = projectSources(state, project.id);
  const mode = projectPermissionMode(state, project.id);
  return '<aside class="assistant-panel" id="project-assistant" data-assistant-panel'
    + ' aria-label="AI 学习助手">'
    + '<header class="assistant-head">'
    + '<span class="tile sm">' + icon('ai') + '</span>'
    + '<div class="assistant-heading"><h2>AI 学习助手</h2><p>'
    + html(PERMISSION_MODE_LABELS[mode] + ' · ' + profileHint(state)) + '</p></div>'
    + iconButton('关闭 AI 学习助手', 'close', 'data-assistant-close')
    + '</header>'
    + conversationsToolbar(conversations, conversation, sources, messages.length > 0,
      Boolean(lastUndoableMessage(state, project.id)))
    + '<div class="assistant-thread" data-assistant-thread role="log" aria-live="polite"'
    + ' aria-label="对话消息">'
    + (messages.length ? messages.map(messageMarkup).join('') : threadEmptyMarkup(sources, project, conversation))
    + '</div>'
    + composerMarkup(state, conversation)
    + '</aside>';
}

function messageElement(thread, id) {
  return thread.querySelector('[data-message="' + CSS.escape(id) + '"]');
}

export function bindProjectAssistant(root, project, state, refresh) {
  const panel = root.querySelector('[data-assistant-panel]');
  if (!panel) return;
  const thread = panel.querySelector('[data-assistant-thread]');
  const form = panel.querySelector('[data-assistant-form]');
  const status = panel.querySelector('.assistant-status');
  const sources = projectSources(state, project.id);
  let busy = false;
  let busyControls = [];

  // 面板关闭或页面重渲染后，正在进行的请求仍会把结果写回存储，
  // 刷新/提示只针对当前项目路由，避免打断其他页面。
  const onProjectRoute = () => {
    const [route, id] = location.hash.slice(1).split('/');
    let decoded = '';
    try { decoded = decodeURIComponent(id || ''); } catch { decoded = ''; }
    return route === 'project' && decoded === project.id;
  };
  const refreshProject = () => {
    if (onProjectRoute()) refresh();
  };
  const setBusy = value => {
    if (value) {
      busyControls = [...panel.querySelectorAll('button, textarea, select')]
        .filter(control => !control.disabled && control.dataset.assistantClose === undefined);
      for (const control of busyControls) control.disabled = true;
      return;
    }
    for (const control of busyControls) control.disabled = false;
    busyControls = [];
  };
  const scrollToEnd = () => {
    if (thread.isConnected) thread.scrollTop = thread.scrollHeight;
  };
  const appendOrReplace = message => {
    if (!thread.isConnected) return;
    const existing = messageElement(thread, message.id);
    if (existing) existing.outerHTML = messageMarkup(message);
    else {
      const placeholder = thread.querySelector('.assistant-empty');
      if (placeholder) placeholder.remove();
      thread.insertAdjacentHTML('beforeend', messageMarkup(message));
    }
    scrollToEnd();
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
    busy = true;
    runningProjects.add(project.id);
    setBusy(true);
    if (status) status.textContent = pending ? '正在执行操作…' : '正在思考…';
    let failed = false;
    const record = async message => {
      await saveRecords(state, { messages: [message] });
      appendOrReplace(message);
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
      const errorText = form?.querySelector('.error-text');
      if (errorText && form.isConnected) {
        errorText.textContent = error.message;
        errorText.hidden = false;
      }
      if (onProjectRoute()) report(error);
    } finally {
      busy = false;
      runningProjects.delete(project.id);
      // 请求失败时保留输入区和错误提示，不重渲染；成功时刷新页面让目录/首页与存储同步。
      if (!failed) refreshProject();
      else {
        setBusy(false);
        if (status) status.textContent = '';
      }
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
    pendingSend = { projectId: project.id, conversationId: touched.id, sourceIds };
    refreshProject();
  }

  // 快捷入口：勾选全部或部分资料，生成一条带资料的目录请求；已有目录时按重新生成处理。
  function openOutlineModal() {
    if (busy) return;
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
        await sendMessage(outlineGenerationPrompt(chosen, {
          instruction: String(data.get('instruction') || ''),
          regenerate,
        }), { sourceIds: chosen.map(source => source.id) });
      },
    );
  }

  for (const button of panel.querySelectorAll('[data-command="assistant-outline"]')) {
    button.onclick = openOutlineModal;
  }

  panel.querySelector('[data-assistant-close]')?.addEventListener('click', () => {
    openProjects.delete(project.id);
    refreshProject();
  });

  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || document.getElementById('dialog')?.open) return;
    openProjects.delete(project.id);
    refreshProject();
  });

  const select = panel.querySelector('[data-assistant-select]');
  if (select) {
    select.onchange = () => {
      setActiveConversation(project.id, select.value);
      refreshProject();
    };
  }

  const newButton = panel.querySelector('[data-assistant-new]');
  if (newButton) {
    newButton.onclick = async () => {
      if (busy) return;
      newButton.disabled = true;
      try {
        const conversation = newConversation({ projectId: project.id });
        await saveRecords(state, { conversations: [conversation] });
        setActiveConversation(project.id, conversation.id);
        drafts.delete(project.id);
        refreshProject();
      } catch (error) { report(error); newButton.disabled = false; }
    };
  }

  const conversation = currentConversationOf(state, project.id);
  const renameButton = panel.querySelector('[data-assistant-rename]');
  if (renameButton && conversation) {
    renameButton.onclick = () => {
      if (busy) return;
      modal('重命名对话', '<label>对话名称<input name="title" type="text" maxlength="60" required'
        + ' value="' + html(conversation.title) + '"></label>',
      '保存', async data => {
        const title = String(data.get('title') || '').trim();
        if (!title) throw new Error('请输入对话名称');
        await saveRecords(state, {
          conversations: [{ ...conversation, title, updatedAt: Date.now() }],
        });
        refreshProject();
        notice('已重命名对话');
      });
    };
  }

  const deleteButton = panel.querySelector('[data-assistant-delete]');
  if (deleteButton && conversation) {
    deleteButton.onclick = () => {
      if (busy) return;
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
          setActiveConversation(project.id, '');
          refreshProject();
          notice('已删除对话');
        }, { danger: true });
    };
  }

  for (const button of panel.querySelectorAll('[data-assistant-confirm]')) {
    button.onclick = async () => {
      if (busy) return;
      const message = (state.messages || []).find(item => item.id === button.dataset.assistantConfirm);
      if (!message || message.status !== 'pending') return;
      await runTurn({ conversationId: message.conversationId, pending: message });
    };
  }

  for (const button of panel.querySelectorAll('[data-assistant-cancel]')) {
    button.onclick = async () => {
      if (busy) return;
      const message = (state.messages || []).find(item => item.id === button.dataset.assistantCancel);
      if (!message || message.status !== 'pending') return;
      busy = true;
      setBusy(true);
      try {
        await cancelPendingTurn({
          message,
          record: async updated => {
            await saveRecords(state, { messages: [updated] });
            appendOrReplace(updated);
          },
        });
        notice('已取消执行');
      } catch (error) {
        report(error);
      } finally {
        busy = false;
        refreshProject();
      }
    };
  }

  // 撤销最近一次成功执行的批次：逆变更走项目操作层，撤销后消息标记为已撤销。
  const undoButton = panel.querySelector('[data-assistant-undo]');
  if (undoButton) {
    undoButton.onclick = async () => {
      if (busy) return;
      const message = lastUndoableMessage(state, project.id);
      if (!message?.undo) return;
      busy = true;
      runningProjects.add(project.id);
      setBusy(true);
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
        busy = false;
        runningProjects.delete(project.id);
        refreshProject();
      }
    };
  }

  if (form) {
    const textarea = form.querySelector('textarea');
    if (textarea) {
      textarea.value = drafts.get(project.id) || '';
      textarea.addEventListener('input', () => drafts.set(project.id, textarea.value));
    }
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy) return;
      if (runningProjects.has(project.id)) {
        notice(BUSY_NOTICE);
        return;
      }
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
    };
  }

  if (pendingSend && pendingSend.projectId === project.id) {
    const { conversationId, sourceIds } = pendingSend;
    pendingSend = null;
    queueMicrotask(() => runTurn({ conversationId, sourceIds }));
  }

  if (focusRequested) {
    focusRequested = false;
    form?.querySelector('textarea')?.focus();
  }
  scrollToEnd();
}
