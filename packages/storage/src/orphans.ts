import type {
  FileEntry,
  FileStoreAdapter,
  SqlQueryExecutor,
  StorageBucket,
  StorageOrphans,
  StorageSummary,
} from './types.js';

const THUMB_PREFIX = 'thumb:';

const ORPHAN_PROJECT_TABLES = [
  ['chapters', 'chapters'],
  ['task_points', 'taskPoints'],
  ['sources', 'sources'],
  ['decks', 'decks'],
  ['cards', 'cards'],
  ['quizzes', 'quizzes'],
  ['quiz_questions', 'quizQuestions'],
  ['quiz_submissions', 'quizSubmissions'],
  ['conversations', 'conversations'],
  ['messages', 'messages'],
] as const;

type OrphanTableKey = (typeof ORPHAN_PROJECT_TABLES)[number][1];

function fileOwner(key: string, liveSourceIds: Set<string>): string {
  if (key.startsWith(THUMB_PREFIX)) {
    const owner = key.slice(THUMB_PREFIX.length);
    return liveSourceIds.has(owner) ? owner : '';
  }
  return liveSourceIds.has(key) ? key : '';
}

function byteSize(size: number): number {
  return Number.isFinite(size) && size > 0 ? size : 0;
}

async function selectIds(executor: SqlQueryExecutor, sql: string): Promise<string[]> {
  const rows = await executor.all<{ id: string }>(sql);
  return rows.map((row) => String(row.id)).filter(Boolean);
}

async function countLive(executor: SqlQueryExecutor, table: string): Promise<number> {
  const row = await executor.get<{ count: number }>(
    `SELECT COUNT(*) AS count FROM ${table} WHERE project_id IN (SELECT id FROM projects)`,
  );
  return Number(row?.count) || 0;
}

export async function inspectOrphans(
  executor: SqlQueryExecutor,
  fileEntries: readonly FileEntry[],
): Promise<StorageOrphans> {
  const tableOrphans: Record<OrphanTableKey, string[]> = {
    chapters: [],
    taskPoints: [],
    sources: [],
    decks: [],
    cards: [],
    quizzes: [],
    quizQuestions: [],
    quizSubmissions: [],
    conversations: [],
    messages: [],
  };

  for (const [table, key] of ORPHAN_PROJECT_TABLES) {
    tableOrphans[key] = await selectIds(
      executor,
      `SELECT id FROM ${table} WHERE project_id NOT IN (SELECT id FROM projects)`,
    );
  }

  const liveSourceIds = new Set(
    await selectIds(
      executor,
      'SELECT id FROM sources WHERE project_id IN (SELECT id FROM projects)',
    ),
  );

  const annotations = await selectIds(
    executor,
    `SELECT id FROM annotations
     WHERE project_id NOT IN (SELECT id FROM projects)
        OR source_id NOT IN (SELECT id FROM sources WHERE project_id IN (SELECT id FROM projects))`,
  );

  const files: string[] = [];
  let bytes = 0;
  for (const entry of fileEntries) {
    if (!entry?.key) continue;
    const owner = fileOwner(entry.key, liveSourceIds);
    if (!owner) {
      files.push(entry.key);
      bytes += byteSize(entry.size);
    }
  }

  const counts = {
    sources: tableOrphans.sources.length,
    chapters: tableOrphans.chapters.length,
    taskPoints: tableOrphans.taskPoints.length,
    decks: tableOrphans.decks.length,
    cards: tableOrphans.cards.length,
    quizzes: tableOrphans.quizzes.length,
    quizQuestions: tableOrphans.quizQuestions.length,
    quizSubmissions: tableOrphans.quizSubmissions.length,
    conversations: tableOrphans.conversations.length,
    messages: tableOrphans.messages.length,
    annotations: annotations.length,
    files: files.length,
  };

  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);

  return {
    ...tableOrphans,
    annotations,
    files,
    counts,
    total,
    bytes,
  };
}

export async function deleteOrphanRecords(executor: SqlQueryExecutor): Promise<void> {
  await executor.run(
    `DELETE FROM annotations
     WHERE project_id NOT IN (SELECT id FROM projects)
        OR source_id NOT IN (SELECT id FROM sources WHERE project_id IN (SELECT id FROM projects))`,
  );
  for (const [table] of ORPHAN_PROJECT_TABLES) {
    await executor.run(
      `DELETE FROM ${table} WHERE project_id NOT IN (SELECT id FROM projects)`,
    );
  }
}

export async function readStorageSummary(
  executor: SqlQueryExecutor,
  fileStore?: FileStoreAdapter,
): Promise<StorageSummary> {
  const fileEntries = fileStore ? await fileStore.listFiles() : [];
  const [
    orphans,
    liveSources,
    projectCountRow,
    chapters,
    taskPoints,
    decks,
    cards,
    quizzes,
    questions,
    submissionCount,
    attemptRow,
    conversations,
    messages,
    liveAnnotationRow,
    estimate,
    rawDbBytes,
  ] = await Promise.all([
    inspectOrphans(executor, fileEntries),
    selectIds(executor, 'SELECT id FROM sources WHERE project_id IN (SELECT id FROM projects)'),
    executor.get<{ count: number }>('SELECT COUNT(*) AS count FROM projects'),
    countLive(executor, 'chapters'),
    countLive(executor, 'task_points'),
    countLive(executor, 'decks'),
    countLive(executor, 'cards'),
    countLive(executor, 'quizzes'),
    countLive(executor, 'quiz_questions'),
    countLive(executor, 'quiz_submissions'),
    executor.get<{ total: number }>(
      'SELECT COALESCE(SUM(attempt_count), 0) AS total FROM quizzes WHERE project_id IN (SELECT id FROM projects)',
    ),
    countLive(executor, 'conversations'),
    countLive(executor, 'messages'),
    executor.get<{ count: number }>(
      `SELECT COUNT(*) AS count FROM annotations
       WHERE project_id IN (SELECT id FROM projects)
         AND source_id IN (SELECT id FROM sources WHERE project_id IN (SELECT id FROM projects))`,
    ),
    fileStore?.estimateStorage ? fileStore.estimateStorage().catch(() => null) : Promise.resolve(null),
    fileStore?.databaseSizeBytes ? fileStore.databaseSizeBytes().catch(() => 0) : Promise.resolve(0),
  ]);

  const liveSourceIds = new Set(liveSources);
  const sourcesBucket: StorageBucket = { count: 0, bytes: 0 };
  const coversBucket: StorageBucket = { count: 0, bytes: 0 };
  const orphansBucket: StorageBucket = { count: 0, bytes: 0 };
  let totalFileBytes = 0;

  for (const entry of fileEntries) {
    if (!entry?.key) continue;
    const size = byteSize(entry.size);
    totalFileBytes += size;
    const owner = fileOwner(entry.key, liveSourceIds);
    const target = !owner
      ? orphansBucket
      : entry.key.startsWith(THUMB_PREFIX)
        ? coversBucket
        : sourcesBucket;
    target.count += 1;
    target.bytes += size;
  }

  const databaseBytes = byteSize(rawDbBytes);
  const measuredBytes = databaseBytes + totalFileBytes;
  const estUsage = Number(estimate?.usage);
  const estQuota = Number(estimate?.quota);

  return {
    usageBytes: Number.isFinite(estUsage) && estUsage > 0 ? estUsage : measuredBytes,
    quotaBytes: Number.isFinite(estQuota) && estQuota > 0 ? estQuota : 0,
    measuredBytes,
    databaseBytes,
    counts: {
      projects: Number(projectCountRow?.count) || 0,
      chapters,
      taskPoints,
      sources: liveSources.length,
      decks,
      cards,
      quizzes,
      questions,
      attempts: Math.max(Number(attemptRow?.total) || 0, submissionCount),
      conversations,
      messages,
      annotations: Number(liveAnnotationRow?.count) || 0,
    },
    files: {
      sources: sourcesBucket,
      covers: coversBucket,
      orphans: orphansBucket,
    },
    orphans,
  };
}
