import type {
  FileEntry,
  FileStoreAdapter,
  ProjectChildCounts,
  SqlQueryExecutor,
  StorageBucket,
  StorageOrphans,
  StorageSummary,
} from './types.js';

export const THUMB_PREFIX = 'thumb:';

/**
 * 所有归属项目的子表（按安全清理顺序排列，先删子表再删父表）。
 */
export const PROJECT_CHILD_TABLE_SPECS = [
  { table: 'annotations', key: 'annotations', orphanByProjectOnly: false },
  { table: 'messages', key: 'messages', orphanByProjectOnly: true },
  { table: 'conversations', key: 'conversations', orphanByProjectOnly: true },
  { table: 'quiz_submissions', key: 'quizSubmissions', orphanByProjectOnly: true },
  { table: 'quiz_questions', key: 'quizQuestions', orphanByProjectOnly: true },
  { table: 'quizzes', key: 'quizzes', orphanByProjectOnly: true },
  { table: 'cards', key: 'cards', orphanByProjectOnly: true },
  { table: 'decks', key: 'decks', orphanByProjectOnly: true },
  { table: 'task_points', key: 'taskPoints', orphanByProjectOnly: true },
  { table: 'sources', key: 'sources', orphanByProjectOnly: true },
  { table: 'chapters', key: 'chapters', orphanByProjectOnly: true },
] as const;

type ProjectChildTableSpec = (typeof PROJECT_CHILD_TABLE_SPECS)[number];
type OrphanTableKey = Exclude<ProjectChildTableSpec['key'], 'annotations'>;

const ORPHAN_PROJECT_SPECS = PROJECT_CHILD_TABLE_SPECS.filter(
  (spec): spec is Extract<ProjectChildTableSpec, { orphanByProjectOnly: true }> => spec.orphanByProjectOnly,
);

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

async function countByScope(
  executor: SqlQueryExecutor,
  table: string,
  projectId?: string,
): Promise<number> {
  const row = projectId !== undefined
    ? await executor.get<{ count: number }>(
        `SELECT COUNT(*) AS count FROM ${table} WHERE project_id = ?`,
        [projectId],
      )
    : await executor.get<{ count: number }>(
        `SELECT COUNT(*) AS count FROM ${table} WHERE project_id IN (SELECT id FROM projects)`,
      );
  return Number(row?.count) || 0;
}

/**
 * 统计指定项目（传入 `projectId`）或全部现存项目下的子记录数量。
 */
export async function readScopedChildCounts(
  executor: SqlQueryExecutor,
  projectId?: string,
): Promise<ProjectChildCounts> {
  const attemptQuery = projectId !== undefined
    ? executor.get<{ total: number }>(
        'SELECT COALESCE(SUM(attempt_count), 0) AS total FROM quizzes WHERE project_id = ?',
        [projectId],
      )
    : executor.get<{ total: number }>(
        'SELECT COALESCE(SUM(attempt_count), 0) AS total FROM quizzes WHERE project_id IN (SELECT id FROM projects)',
      );

  const annotationQuery = projectId !== undefined
    ? countByScope(executor, 'annotations', projectId)
    : executor.get<{ count: number }>(
        `SELECT COUNT(*) AS count FROM annotations
         WHERE project_id IN (SELECT id FROM projects)
           AND source_id IN (SELECT id FROM sources WHERE project_id IN (SELECT id FROM projects))`,
      ).then((row) => Number(row?.count) || 0);

  const [
    sources,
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
    annotations,
  ] = await Promise.all([
    countByScope(executor, 'sources', projectId),
    countByScope(executor, 'chapters', projectId),
    countByScope(executor, 'task_points', projectId),
    countByScope(executor, 'decks', projectId),
    countByScope(executor, 'cards', projectId),
    countByScope(executor, 'quizzes', projectId),
    countByScope(executor, 'quiz_questions', projectId),
    countByScope(executor, 'quiz_submissions', projectId),
    attemptQuery,
    countByScope(executor, 'conversations', projectId),
    countByScope(executor, 'messages', projectId),
    annotationQuery,
  ]);

  return {
    sources,
    chapters,
    taskPoints,
    decks,
    cards,
    quizzes,
    questions,
    attempts: Math.max(Number(attemptRow?.total) || 0, submissionCount),
    conversations,
    messages,
    annotations,
  };
}

function classifyFiles(
  fileEntries: readonly FileEntry[],
  liveSourceIds: Set<string>,
): {
  orphanFiles: string[];
  orphanBytes: number;
  buckets: StorageSummary['files'];
  totalFileBytes: number;
} {
  const sources: StorageBucket = { count: 0, bytes: 0 };
  const covers: StorageBucket = { count: 0, bytes: 0 };
  const orphans: StorageBucket = { count: 0, bytes: 0 };
  const orphanFiles: string[] = [];
  let totalFileBytes = 0;

  for (const entry of fileEntries) {
    if (!entry?.key) continue;
    const size = byteSize(entry.size);
    totalFileBytes += size;
    const owner = fileOwner(entry.key, liveSourceIds);
    if (!owner) {
      orphanFiles.push(entry.key);
      orphans.count += 1;
      orphans.bytes += size;
    } else if (entry.key.startsWith(THUMB_PREFIX)) {
      covers.count += 1;
      covers.bytes += size;
    } else {
      sources.count += 1;
      sources.bytes += size;
    }
  }

  return {
    orphanFiles,
    orphanBytes: orphans.bytes,
    buckets: { sources, covers, orphans },
    totalFileBytes,
  };
}

async function detectOrphansWithClassification(
  executor: SqlQueryExecutor,
  fileEntries: readonly FileEntry[],
) {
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

  for (const { table, key } of ORPHAN_PROJECT_SPECS) {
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

  const classified = classifyFiles(fileEntries, liveSourceIds);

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
    files: classified.orphanFiles.length,
  };

  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);

  return {
    orphans: {
      ...tableOrphans,
      annotations,
      files: classified.orphanFiles,
      counts,
      total,
      bytes: classified.orphanBytes,
    } satisfies StorageOrphans,
    buckets: classified.buckets,
    totalFileBytes: classified.totalFileBytes,
  };
}

export async function inspectOrphans(
  executor: SqlQueryExecutor,
  fileEntries: readonly FileEntry[],
): Promise<StorageOrphans> {
  const { orphans } = await detectOrphansWithClassification(executor, fileEntries);
  return orphans;
}

export async function deleteOrphanRecords(executor: SqlQueryExecutor): Promise<void> {
  await executor.run(
    `UPDATE cards SET source_annotation_id = NULL
      WHERE source_annotation_id IN (
        SELECT id FROM annotations
         WHERE project_id NOT IN (SELECT id FROM projects)
            OR source_id NOT IN (SELECT id FROM sources WHERE project_id IN (SELECT id FROM projects))
      )`,
  );
  await executor.run(
    `DELETE FROM annotations
     WHERE project_id NOT IN (SELECT id FROM projects)
        OR source_id NOT IN (SELECT id FROM sources WHERE project_id IN (SELECT id FROM projects))`,
  );
  for (const { table } of ORPHAN_PROJECT_SPECS) {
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
  const [detected, projectCountRow, liveCounts, estimate, rawDbBytes] = await Promise.all([
    detectOrphansWithClassification(executor, fileEntries),
    executor.get<{ count: number }>('SELECT COUNT(*) AS count FROM projects'),
    readScopedChildCounts(executor),
    fileStore?.estimateStorage ? fileStore.estimateStorage().catch(() => null) : Promise.resolve(null),
    fileStore?.databaseSizeBytes ? fileStore.databaseSizeBytes().catch(() => 0) : Promise.resolve(0),
  ]);

  const databaseBytes = byteSize(rawDbBytes);
  const measuredBytes = databaseBytes + detected.totalFileBytes;
  const estUsage = Number(estimate?.usage);
  const estQuota = Number(estimate?.quota);

  return {
    usageBytes: Number.isFinite(estUsage) && estUsage > 0 ? estUsage : measuredBytes,
    quotaBytes: Number.isFinite(estQuota) && estQuota > 0 ? estQuota : 0,
    measuredBytes,
    databaseBytes,
    counts: {
      projects: Number(projectCountRow?.count) || 0,
      ...liveCounts,
    },
    files: detected.buckets,
    orphans: detected.orphans,
  };
}
