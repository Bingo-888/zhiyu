/**
 * 项目内 AI 对话的消息模型（DOM-free，可在 Node 中单测）。
 *
 * 对话属于项目；消息按 seq 排序，同一毫秒内创建的多条消息也能保持顺序。
 * 这里只处理记录形状、排序和标题，不碰 IndexedDB。
 */

import { MAX_UNDO_STEPS } from './project-ops.js';

export const DEFAULT_CONVERSATION_TITLE = '新对话';
export const MAX_CONVERSATION_TITLE_LENGTH = 60;
export const MAX_AUTO_TITLE_LENGTH = 18;
export const MAX_REVIEW_REASON_LENGTH = 500;
export const MESSAGE_ROLES = Object.freeze(['user', 'assistant']);
export const MESSAGE_STATUSES = Object.freeze(['done', 'pending', 'cancelled', 'failed', 'rejected']);

function randomId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return 'msg-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function timestamp(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function text(value) {
  return typeof value === 'string' ? value : '';
}

function records(value) {
  return Array.isArray(value) ? value.filter(item => item && typeof item === 'object' && !Array.isArray(item)) : [];
}

function sourceIdList(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(id => typeof id === 'string' && id.trim()).map(id => id.trim()))]
    .slice(0, 50);
}

/** 自动审核结果：必须明确给出布尔 approved；理由只保留可读文本。 */
function normalizeReview(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (typeof raw.approved !== 'boolean') return null;
  return { approved: raw.approved, reason: text(raw.reason).trim().slice(0, MAX_REVIEW_REASON_LENGTH) };
}

/** 一步撤销的逆操作步骤；形状在执行时由项目操作层再次校验。 */
function normalizeUndo(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const steps = Array.isArray(raw.steps)
    ? raw.steps
      .filter(step => step && typeof step === 'object' && !Array.isArray(step))
      .slice(0, MAX_UNDO_STEPS)
    : [];
  return steps.length ? { steps } : null;
}

export function normalizeConversation(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id.trim()) return null;
  const title = text(raw.title).trim();
  const createdAt = timestamp(raw.createdAt, now);
  return {
    id: raw.id.trim(),
    projectId: text(raw.projectId).trim(),
    title: title ? title.slice(0, MAX_CONVERSATION_TITLE_LENGTH) : DEFAULT_CONVERSATION_TITLE,
    createdAt,
    updatedAt: Math.max(createdAt, timestamp(raw.updatedAt, createdAt)),
  };
}

export function normalizeMessage(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  const id = text(raw.id).trim();
  const conversationId = text(raw.conversationId).trim();
  if (!id || !conversationId) return null;
  const role = MESSAGE_ROLES.includes(raw.role) ? raw.role : '';
  if (!role) return null;
  const status = MESSAGE_STATUSES.includes(raw.status) ? raw.status : 'done';
  return {
    id,
    projectId: text(raw.projectId).trim(),
    conversationId,
    role,
    text: text(raw.text),
    operations: records(raw.operations),
    results: records(raw.results),
    sourceIds: sourceIdList(raw.sourceIds),
    review: normalizeReview(raw.review),
    undo: normalizeUndo(raw.undo),
    undone: raw.undone === true,
    undoneAt: timestamp(raw.undoneAt, null),
    undoRestored: Math.max(0, Math.round(Number(raw.undoRestored) || 0)),
    error: text(raw.error).trim() || null,
    status,
    seq: Math.max(0, Math.round(Number(raw.seq) || 0)),
    pendingFrom: Math.max(0, Math.round(Number(raw.pendingFrom) || 0)),
    createdAt: timestamp(raw.createdAt, now),
  };
}

/** 用第一条用户消息生成对话标题；超出长度时截断并加省略号。 */
export function conversationTitleFromText(raw) {
  const squashed = text(raw).replace(/\s+/g, ' ').trim();
  if (!squashed) return DEFAULT_CONVERSATION_TITLE;
  const characters = Array.from(squashed);
  return characters.length > MAX_AUTO_TITLE_LENGTH
    ? characters.slice(0, MAX_AUTO_TITLE_LENGTH).join('') + '…'
    : squashed;
}

export function newConversation({ projectId, title = DEFAULT_CONVERSATION_TITLE, now = Date.now(), id } = {}) {
  return normalizeConversation({
    id: id || randomId(),
    projectId,
    title,
    createdAt: now,
    updatedAt: now,
  }, now);
}

export function newMessage({
  projectId,
  conversationId,
  role,
  text: body = '',
  operations = [],
  results = [],
  sourceIds = [],
  review = null,
  undo = null,
  undone = false,
  undoneAt = null,
  undoRestored = 0,
  error = null,
  status = 'done',
  seq = 0,
  pendingFrom = 0,
  createdAt = Date.now(),
  id,
} = {}) {
  return normalizeMessage({
    id: id || randomId(),
    projectId,
    conversationId,
    role,
    text: body,
    operations,
    results,
    sourceIds,
    review,
    undo,
    undone,
    undoneAt,
    undoRestored,
    error,
    status,
    seq,
    pendingFrom,
    createdAt,
  }, createdAt);
}

/** 项目内对话按最近更新时间倒序。 */
export function conversationsOf(state, projectId) {
  return (Array.isArray(state?.conversations) ? state.conversations : [])
    .filter(conversation => conversation?.projectId === projectId)
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0)
      || (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)
      || String(a.id).localeCompare(String(b.id)));
}

/** 对话内消息按 seq 升序；seq 相同再按创建时间。 */
export function messagesOf(state, conversationId) {
  return (Array.isArray(state?.messages) ? state.messages : [])
    .filter(message => message?.conversationId === conversationId)
    .sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0)
      || (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0)
      || String(a.id).localeCompare(String(b.id)));
}

export function nextMessageSeq(messages) {
  return (Array.isArray(messages) ? messages : [])
    .reduce((max, message) => Math.max(max, Number(message?.seq) || 0), 0) + 1;
}

/** 首条用户消息写入后，把默认标题换成消息摘要并刷新更新时间。 */
export function touchConversation(conversation, messageText, now = Date.now()) {
  if (!conversation) return null;
  const title = conversation.title && conversation.title !== DEFAULT_CONVERSATION_TITLE
    ? conversation.title
    : conversationTitleFromText(messageText);
  return { ...conversation, title, updatedAt: Math.max(Number(conversation.updatedAt) || 0, now) };
}

/**
 * 项目范围内最近一次成功执行的批次：只有它支持一步撤销。
 * 有待确认的消息时先不提供撤销（危险操作还没执行完）；
 * 最近一批已经撤销后，不再显示更早批次的撤销入口——这里只做一步，不做版本历史。
 */
export function lastUndoableMessage(state, projectId) {
  const messages = (Array.isArray(state?.messages) ? state.messages : [])
    .filter(message => message?.projectId === projectId);
  if (messages.some(message => message.status === 'pending')) return null;
  const candidates = messages.filter(message => message.undo);
  candidates.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0)
    || (Number(b.seq) || 0) - (Number(a.seq) || 0)
    || String(b.id).localeCompare(String(a.id)));
  const latest = candidates[0] || null;
  return latest && !latest.undone ? latest : null;
}
