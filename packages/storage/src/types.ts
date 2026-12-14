export type SqlValue = string | number | bigint | Uint8Array | ArrayBuffer | null;
export type SqlRow = Record<string, unknown>;

export interface SqlRunResult {
  changes: number;
  lastInsertRowid?: number | bigint;
}

export interface SqlQueryExecutor {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlValue[]): Promise<SqlRunResult>;
  get<T extends SqlRow = SqlRow>(sql: string, params?: readonly SqlValue[]): Promise<T | undefined>;
  all<T extends SqlRow = SqlRow>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
}

export interface SqlDatabase extends SqlQueryExecutor {
  transaction<T>(fn: (tx: SqlQueryExecutor) => Promise<T>): Promise<T>;
  close?(): Promise<void> | void;
}

export interface Migration {
  version: number;
  name: string;
  statements: readonly string[];
}

export type PermissionMode = 'confirm' | 'review' | 'trust';

export interface Project {
  id: string;
  title: string;
  permissionMode: PermissionMode;
  createdAt: number;
  updatedAt: number;
}

export interface FileEntry {
  key: string;
  size: number;
}

export interface FileStoreAdapter {
  listFiles(): Promise<FileEntry[]>;
  deleteFiles(keys: string[]): Promise<void>;
  estimateStorage?(): Promise<{ usage: number; quota: number } | null>;
  databaseSizeBytes?(): Promise<number>;
}

export interface ProjectChildCounts {
  sources: number;
  chapters: number;
  taskPoints: number;
  decks: number;
  cards: number;
  quizzes: number;
  questions: number;
  attempts: number;
  conversations: number;
  messages: number;
  annotations: number;
}

export interface ProjectDeletionSummary {
  project: Project;
  counts: ProjectChildCounts;
  totalRelated: number;
}

/**
 * 项目总览读取模型：由现有项目、章节、资料、任务点与卡片数据派生，
 * 不新增数据表，也不改变项目数据。
 */
export interface ProjectOverview {
  project: Project;
  totalTasks: number;
  completedTasks: number;
  sourceCount: number;
  chapterCount: number;
  /** 未暂停且已到期的抽认卡数量。 */
  dueCardCount: number;
  /** 项目自身与全部学习内容最近一次更新的时间戳（毫秒）。 */
  recentActivityAt: number;
}

export interface StorageOrphans {
  chapters: string[];
  taskPoints: string[];
  sources: string[];
  decks: string[];
  cards: string[];
  quizzes: string[];
  quizQuestions: string[];
  quizSubmissions: string[];
  conversations: string[];
  messages: string[];
  annotations: string[];
  files: string[];
  counts: {
    sources: number;
    chapters: number;
    taskPoints: number;
    decks: number;
    cards: number;
    quizzes: number;
    quizQuestions: number;
    quizSubmissions: number;
    conversations: number;
    messages: number;
    annotations: number;
    files: number;
  };
  total: number;
  bytes: number;
}

export interface StorageBucket {
  count: number;
  bytes: number;
}

export interface StorageSummary {
  usageBytes: number;
  quotaBytes: number;
  measuredBytes: number;
  databaseBytes: number;
  counts: ProjectChildCounts & { projects: number };
  files: {
    sources: StorageBucket;
    covers: StorageBucket;
    orphans: StorageBucket;
  };
  orphans: StorageOrphans;
}

export interface CleanupResult {
  removedRecords: number;
  removedFiles: number;
  freedBytes: number;
  orphans: StorageOrphans;
}
