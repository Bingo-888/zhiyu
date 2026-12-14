import { dueCards } from './cards.js';
import { rowToCard } from './decks.js';
import { rowToProject } from './project.js';
import type { Project, ProjectOverview, SqlDatabase } from './types.js';

type ProjectScoped = { project_id: string };
type CountRow = ProjectScoped & { total: number };
type TaskRow = CountRow & { done: number };
type LatestRow = ProjectScoped & { latest: number };

type Aggregates = {
  sources: Map<string, number>;
  chapters: Map<string, number>;
  tasks: Map<string, { total: number; done: number }>;
  dueCards: Map<string, number>;
  latest: Map<string, number>;
};

function bumpLatest(map: Map<string, number>, projectId: string, value: unknown) {
  const timestamp = Number(value) || 0;
  if (timestamp > (map.get(projectId) ?? 0)) map.set(projectId, timestamp);
}

async function collectAggregates(db: SqlDatabase, nowMs: number, projectId?: string): Promise<Aggregates> {
  const filter = projectId === undefined ? '' : ' WHERE project_id = ?';
  const params = projectId === undefined ? [] : [projectId];

  const [sourceRows, chapterRows, taskRows, cardRows, latestRows] = await Promise.all([
    db.all<CountRow>(`SELECT project_id, COUNT(*) AS total FROM sources${filter} GROUP BY project_id`, params),
    db.all<CountRow>(`SELECT project_id, COUNT(*) AS total FROM chapters${filter} GROUP BY project_id`, params),
    db.all<TaskRow>(
      `SELECT project_id, COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN completed <> 0 THEN 1 ELSE 0 END), 0) AS done
         FROM task_points${filter} GROUP BY project_id`,
      params,
    ),
    db.all<Record<string, unknown>>(`SELECT * FROM cards${filter}`, params),
    Promise.all([
      db.all<LatestRow>(`SELECT project_id, COALESCE(MAX(updated_at), 0) AS latest FROM chapters${filter} GROUP BY project_id`, params),
      db.all<LatestRow>(`SELECT project_id, COALESCE(MAX(updated_at), 0) AS latest FROM sources${filter} GROUP BY project_id`, params),
      db.all<LatestRow>(`SELECT project_id, COALESCE(MAX(updated_at), 0) AS latest FROM task_points${filter} GROUP BY project_id`, params),
      db.all<LatestRow>(`SELECT project_id, COALESCE(MAX(updated_at), 0) AS latest FROM decks${filter} GROUP BY project_id`, params),
      db.all<LatestRow>(`SELECT project_id, COALESCE(MAX(updated_at), 0) AS latest FROM cards${filter} GROUP BY project_id`, params),
      db.all<LatestRow>(`SELECT project_id, COALESCE(MAX(updated_at), 0) AS latest FROM quizzes${filter} GROUP BY project_id`, params),
      db.all<LatestRow>(`SELECT project_id, COALESCE(MAX(submitted_at), 0) AS latest FROM quiz_submissions${filter} GROUP BY project_id`, params),
      db.all<LatestRow>(`SELECT project_id, COALESCE(MAX(updated_at), 0) AS latest FROM conversations${filter} GROUP BY project_id`, params),
      db.all<LatestRow>(`SELECT project_id, COALESCE(MAX(created_at), 0) AS latest FROM messages${filter} GROUP BY project_id`, params),
      db.all<LatestRow>(`SELECT project_id, COALESCE(MAX(updated_at), 0) AS latest FROM annotations${filter} GROUP BY project_id`, params),
    ]),
  ]);

  const sources = new Map(sourceRows.map((row) => [String(row.project_id), Number(row.total) || 0]));
  const chapters = new Map(chapterRows.map((row) => [String(row.project_id), Number(row.total) || 0]));
  const tasks = new Map(
    taskRows.map((row) => [
      String(row.project_id),
      { total: Number(row.total) || 0, done: Number(row.done) || 0 },
    ]),
  );
  const latest = new Map<string, number>();
  for (const rows of latestRows) {
    for (const row of rows) bumpLatest(latest, String(row.project_id), row.latest);
  }

  const cardsByProject = new Map<string, ReturnType<typeof rowToCard>[]>();
  for (const row of cardRows) {
    const card = rowToCard(row);
    const list = cardsByProject.get(card.projectId);
    if (list) list.push(card);
    else cardsByProject.set(card.projectId, [card]);
  }
  const nowDate = new Date(nowMs);
  const due = new Map<string, number>();
  for (const [id, cards] of cardsByProject) due.set(id, dueCards(cards, nowDate).length);

  return { sources, chapters, tasks, dueCards: due, latest };
}

function overviewFrom(project: Project, aggregates: Aggregates): ProjectOverview {
  const tasks = aggregates.tasks.get(project.id);
  return {
    project,
    totalTasks: tasks?.total ?? 0,
    completedTasks: tasks?.done ?? 0,
    sourceCount: aggregates.sources.get(project.id) ?? 0,
    chapterCount: aggregates.chapters.get(project.id) ?? 0,
    dueCardCount: aggregates.dueCards.get(project.id) ?? 0,
    recentActivityAt: Math.max(
      project.updatedAt,
      aggregates.latest.get(project.id) ?? 0,
    ),
  };
}

export async function readProjectOverviews(db: SqlDatabase, now: () => number): Promise<ProjectOverview[]> {
  const rows = await db.all(
    'SELECT id, title, permission_mode, created_at, updated_at FROM projects ORDER BY updated_at DESC, created_at DESC, id ASC',
  );
  const projects = rows.map(rowToProject);
  if (projects.length === 0) return [];
  const aggregates = await collectAggregates(db, now());
  return projects.map((project) => overviewFrom(project, aggregates));
}

export async function readProjectOverview(
  db: SqlDatabase,
  rawId: string,
  now: () => number,
): Promise<ProjectOverview | null> {
  const id = typeof rawId === 'string' ? rawId.trim() : '';
  if (!id) return null;
  const row = await db.get(
    'SELECT id, title, permission_mode, created_at, updated_at FROM projects WHERE id = ?',
    [id],
  );
  if (!row) return null;
  const project = rowToProject(row);
  const aggregates = await collectAggregates(db, now(), project.id);
  return overviewFrom(project, aggregates);
}
