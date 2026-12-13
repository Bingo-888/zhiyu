// 对话与消息的记录形状、排序与标题规则。

import type { AiUndoStep } from './ai-undo.js';

export const DEFAULT_CONVERSATION_TITLE = '新对话';
export const MAX_CONVERSATION_TITLE_LENGTH = 60;
export const MAX_AUTO_TITLE_LENGTH = 18;
export const MESSAGE_ROLES = ['user', 'assistant'] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];
export const MESSAGE_STATUSES = ['done', 'failed', 'pending'] as const;
export type AiMessageStatus = (typeof MESSAGE_STATUSES)[number];

export interface Conversation {
  id: string;
  projectId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface AiOperationResult {
  index: number;
  type: string;
  label: string;
  ok: boolean;
  code: string | null;
  message: string;
  recordId?: string | null;
  text?: string;
}

export interface AiBatchMetadata {
  pending?: { index: number; blockedSourceIds?: string[]; readRemaining?: number };
  review?: { approved: boolean; reason: string };
  undo?: AiUndoStep[];
  undoneAt?: number;
  undoRestored?: number;
}

export interface AiMessage extends AiBatchMetadata {
  id: string;
  projectId: string;
  conversationId: string;
  seq: number;
  role: MessageRole;
  text: string;
  status: AiMessageStatus;
  operations: Record<string, unknown>[];
  results: AiOperationResult[];
  sourceIds: string[];
  error: string | null;
  createdAt: number;
}

export interface AiMessageInput extends AiBatchMetadata {
  role: MessageRole;
  text?: string;
  status?: AiMessageStatus;
  operations?: Record<string, unknown>[];
  results?: AiOperationResult[];
  sourceIds?: string[];
  error?: string | null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function timestamp(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> =>
          item !== null && typeof item === 'object' && !Array.isArray(item),
      )
    : [];
}

function sourceIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value
        .filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
        .map((id) => id.trim()),
    ),
  ].slice(0, 50);
}

export function normalizeConversation(raw: unknown, now = Date.now()): Conversation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const id = text(row.id).trim();
  if (!id) return null;
  const title = text(row.title).trim();
  const createdAt = timestamp(row.createdAt, now);
  return {
    id,
    projectId: text(row.projectId).trim(),
    title: title ? title.slice(0, MAX_CONVERSATION_TITLE_LENGTH) : DEFAULT_CONVERSATION_TITLE,
    createdAt,
    updatedAt: Math.max(createdAt, timestamp(row.updatedAt, createdAt)),
  };
}

export function normalizeAiMessage(raw: unknown, now = Date.now()): AiMessage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const id = text(row.id).trim();
  const conversationId = text(row.conversationId).trim();
  if (!id || !conversationId) return null;
  const role = (MESSAGE_ROLES as readonly string[]).includes(text(row.role))
    ? (row.role as MessageRole)
    : null;
  if (!role) return null;
  const status = (MESSAGE_STATUSES as readonly string[]).includes(text(row.status))
    ? (row.status as AiMessageStatus)
    : 'done';
  const results: AiOperationResult[] = records(row.results).map((item, index) => ({
    index: Number.isFinite(Number(item.index)) ? Math.max(0, Math.round(Number(item.index))) : index,
    type: text(item.type),
    label: text(item.label),
    ok: item.ok === true,
    code: text(item.code) || null,
    message: text(item.message),
    recordId: text(item.recordId) || null,
    text: text(item.text) || undefined,
  }));
  const pending = row.pending as AiBatchMetadata['pending'];
  const review = row.review as AiBatchMetadata['review'];
  return {
    id,
    projectId: text(row.projectId).trim(),
    conversationId,
    seq: Math.max(0, Math.round(Number(row.seq) || 0)),
    role,
    text: text(row.text),
    status,
    operations: records(row.operations),
    results,
    sourceIds: sourceIdList(row.sourceIds),
    error: text(row.error).trim() || null,
    createdAt: timestamp(row.createdAt, now),
    ...(pending && Number.isInteger(pending.index) && pending.index >= 0 ? { pending } : {}),
    ...(review && typeof review.approved === 'boolean' && typeof review.reason === 'string' ? { review } : {}),
    ...(Array.isArray(row.undo) && row.undo.length ? { undo: row.undo as AiUndoStep[] } : {}),
    ...(typeof row.undoneAt === 'number' ? { undoneAt: row.undoneAt } : {}),
    ...(typeof row.undoRestored === 'number' ? { undoRestored: row.undoRestored } : {}),
  };
}

export function conversationTitleFromText(raw: string): string {
  const squashed = text(raw).replace(/\s+/g, ' ').trim();
  if (!squashed) return DEFAULT_CONVERSATION_TITLE;
  const characters = Array.from(squashed);
  return characters.length > MAX_AUTO_TITLE_LENGTH
    ? characters.slice(0, MAX_AUTO_TITLE_LENGTH).join('') + '…'
    : squashed;
}

export function validateConversationTitle(raw: unknown): string {
  const title = text(raw).replace(/\s+/g, ' ').trim();
  if (!title) throw new Error('请输入对话名称');
  if (title.length > MAX_CONVERSATION_TITLE_LENGTH) {
    throw new Error(`对话名称不能超过 ${MAX_CONVERSATION_TITLE_LENGTH} 个字`);
  }
  return title;
}

export function conversationsOf(rows: readonly Conversation[], projectId: string): Conversation[] {
  return rows
    .filter((conversation) => conversation.projectId === projectId)
    .sort(
      (a, b) =>
        b.updatedAt - a.updatedAt ||
        b.createdAt - a.createdAt ||
        a.id.localeCompare(b.id),
    );
}

export function messagesOf(rows: readonly AiMessage[], conversationId: string): AiMessage[] {
  return rows
    .filter((message) => message.conversationId === conversationId)
    .sort(
      (a, b) =>
        a.seq - b.seq ||
        a.createdAt - b.createdAt ||
        a.id.localeCompare(b.id),
    );
}

export function rowToConversation(row: Record<string, unknown>, now = Date.now()): Conversation | null {
  return normalizeConversation(
    {
      id: row.id,
      projectId: row.project_id,
      title: row.title,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
    now,
  );
}

export function rowToAiMessage(row: Record<string, unknown>, now = Date.now()): AiMessage | null {
  let meta: Record<string, unknown> = {};
  if (typeof row.meta_json === 'string' && row.meta_json) {
    try {
      const parsed = JSON.parse(row.meta_json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        meta = parsed;
      }
    } catch {
      meta = {};
    }
  }
  return normalizeAiMessage(
    {
      ...meta,
      id: row.id,
      projectId: row.project_id,
      conversationId: row.conversation_id,
      seq: row.seq,
      role: row.role,
      text: row.content,
      createdAt: row.created_at,
    },
    now,
  );
}

export function serializeAiMessageMeta(message: AiMessage): string {
  const { status, operations, results, sourceIds, error, pending, review, undo, undoneAt, undoRestored } = message;
  return JSON.stringify({ status, operations, results, sourceIds, error, pending, review, undo, undoneAt, undoRestored });
}
