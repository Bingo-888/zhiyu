import { rowToCard } from './decks.js';
import { rowToProject } from './project.js';
import { LIVE_CARD_PROVENANCE_LINKS_SQL } from './provenance.js';
import { buildTodayReviewQueue, type TodayReviewQueue } from './today.js';
import type { SqlDatabase } from './types.js';

/**
 * 只读取今日队列所需的事实：项目顺序、牌组名称、卡片调度与存活出处联结证明。
 * 不读取章节、标注正文、测验或 AI 对话，也不执行任何写入。
 */
export async function readTodayReviewQueue(
  db: SqlDatabase,
  now: () => number,
): Promise<TodayReviewQueue> {
  const [projectRows, deckRows, cardRows, provenanceRows] = await Promise.all([
    db.all(
      'SELECT id, title, permission_mode, created_at, updated_at FROM projects ORDER BY updated_at DESC, created_at DESC, id ASC',
    ),
    db.all<Record<string, unknown>>('SELECT id, project_id, title FROM decks'),
    db.all<Record<string, unknown>>('SELECT * FROM cards'),
    db.all<Record<string, unknown>>(LIVE_CARD_PROVENANCE_LINKS_SQL),
  ]);
  return buildTodayReviewQueue(
    {
      projects: projectRows.map(rowToProject),
      decks: deckRows.map((row) => ({
        id: String(row.id),
        projectId: String(row.project_id),
        title: String(row.title ?? ''),
      })),
      cards: cardRows.map(rowToCard),
      provenance: provenanceRows.map((row) => ({
        id: String(row.card_id ?? ''),
        projectId: String(row.project_id ?? ''),
        sourceAnnotationId: String(row.annotation_id ?? ''),
      })),
    },
    now(),
  );
}
