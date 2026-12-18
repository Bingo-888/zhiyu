import { rowToCard } from './decks.js';
import { rowToProject } from './project.js';
import { buildTodayReviewQueue, type TodayReviewQueue } from './today.js';
import type { SqlDatabase } from './types.js';

/**
 * 只读取今日队列所需的四组事实：项目顺序、牌组名称与卡片调度。
 * 不读取章节、资料、测验或 AI 对话，也不执行任何写入。
 */
export async function readTodayReviewQueue(
  db: SqlDatabase,
  now: () => number,
): Promise<TodayReviewQueue> {
  const [projectRows, deckRows, cardRows] = await Promise.all([
    db.all(
      'SELECT id, title, permission_mode, created_at, updated_at FROM projects ORDER BY updated_at DESC, created_at DESC, id ASC',
    ),
    db.all<Record<string, unknown>>('SELECT id, project_id, title FROM decks'),
    db.all<Record<string, unknown>>('SELECT * FROM cards'),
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
    },
    now(),
  );
}
