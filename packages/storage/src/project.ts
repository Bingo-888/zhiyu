import type { PermissionMode, Project } from './types.js';

export const MAX_PROJECT_TITLE_LENGTH = 120;
export const PERMISSION_MODES = ['confirm', 'review', 'trust'] as const satisfies readonly PermissionMode[];
export const DEFAULT_PERMISSION_MODE: PermissionMode = 'confirm';

export type TitleValidationResult =
  | { ok: true; title: string }
  | { ok: false; code: 'INVALID_TITLE'; error: string };

export class StorageError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
  }
}

export function validateProjectTitle(rawTitle: unknown): TitleValidationResult {
  if (typeof rawTitle !== 'string') {
    return { ok: false, code: 'INVALID_TITLE', error: '请输入项目名称' };
  }
  const title = rawTitle.trim();
  if (!title) {
    return { ok: false, code: 'INVALID_TITLE', error: '请输入项目名称' };
  }
  if (title.length > MAX_PROJECT_TITLE_LENGTH) {
    return {
      ok: false,
      code: 'INVALID_TITLE',
      error: `项目名称不能超过 ${MAX_PROJECT_TITLE_LENGTH} 个字`,
    };
  }
  return { ok: true, title };
}

export function normalizePermissionMode(raw: unknown): PermissionMode {
  return typeof raw === 'string' && (PERMISSION_MODES as readonly string[]).includes(raw)
    ? (raw as PermissionMode)
    : DEFAULT_PERMISSION_MODE;
}

export function generateId(): string {
  const cryptoObj = (globalThis as unknown as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof cryptoObj?.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  return `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function rowToProject(row: Record<string, unknown>): Project {
  const createdAt = Number(row.created_at) || 0;
  const updatedAt = Number(row.updated_at) || createdAt;
  return {
    id: String(row.id),
    title: String(row.title),
    permissionMode: normalizePermissionMode(row.permission_mode),
    createdAt,
    updatedAt,
  };
}
