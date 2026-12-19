import { dueCards } from './cards.js';
import { deckCards, deckProgress, rowToCard, rowToDeck } from './decks.js';
import { deckOperations } from './decks-repo.js';
import { formatRelativeTime } from './format.js';
import { generateId } from './project.js';
import { deleteQuizzesForTasks, quizOperations, readQuizzes } from './quizzes-repo.js';
import { pruneSourcePreferences } from './reader-preferences.js';
import type { FileStoreAdapter, SqlDatabase, SqlQueryExecutor } from './types.js';

export type BookLocation = { cfi: string; starts: number[]; titles?: string[] };

function reachedChapter(location: BookLocation, current: number, percent: number, target: number) {
  const start = location.starts[target - 1];
  if (start === undefined || current < target) return false;
  const end = location.starts[target] ?? 100;
  // Anchors in the same spine item share its percentage. Wait for the next anchor.
  return current > target || percent === 100 || (end > start && percent >= end);
}

type Entry = { id: string; title: string; updated_at: number };
type Chapter = Entry & { sort_order: number; parent_id: string | null; depth: number };
type Task = Entry & {
  sort_order: number;
  task_type: string;
  completed_at: number | null;
  chapter_id: string;
  source_id: string;
  completed: number;
  material_json: string;
};
export type Source = Entry & {
  project_id: string;
  position: string | null;
  percent: number;
  size_bytes: number;
  filename: string;
  kind: string;
  thumb_state: string;
  thumb_bytes: number;
  meta_json: string | null;
  subtitles_json: string | null;
  created_at: number;
};

/**
 * sources 表到 Workspace 资料 DTO 的唯一映射。阅读器依赖位置、进度、封面状态、
 * 元信息与字幕等全部列，不能只挑当前列表用到的字段。
 */
export function rowToSource(row: Record<string, unknown>): Source {
  return {
    id: String(row.id ?? ''),
    project_id: String(row.project_id ?? ''),
    title: String(row.title ?? ''),
    updated_at: Number(row.updated_at) || 0,
    created_at: Number(row.created_at) || 0,
    position: row.position === null || row.position === undefined ? null : String(row.position),
    percent: Number(row.percent) || 0,
    size_bytes: Number(row.size_bytes) || 0,
    filename: String(row.filename ?? ''),
    kind: String(row.kind ?? ''),
    thumb_state: typeof row.thumb_state === 'string' ? row.thumb_state : '',
    thumb_bytes: Number(row.thumb_bytes) || 0,
    meta_json: typeof row.meta_json === 'string' ? row.meta_json : null,
    subtitles_json: typeof row.subtitles_json === 'string' ? row.subtitles_json : null,
  };
}

function titleOf(value: string) {
  if (!value.trim()) throw new Error('名称不能为空');
  return value.trim();
}

async function read(tx: SqlQueryExecutor, project: string) {
  if (!(await tx.get('SELECT id FROM projects WHERE id=?', [project]))) throw new Error('项目不存在');
  const rows = await tx.all<Chapter>('SELECT * FROM chapters WHERE project_id=? ORDER BY sort_order, rowid', [
    project,
  ]);
  const sources = (
    await tx.all<Record<string, unknown>>(
      'SELECT * FROM sources WHERE project_id=? ORDER BY created_at DESC',
      [project],
    )
  ).map(rowToSource);
  const points = await tx.all<Task>(
    'SELECT * FROM task_points WHERE project_id=? ORDER BY sort_order, rowid',
    [project],
  );
  const deckRows = await tx.all(
    'SELECT * FROM decks WHERE project_id=? ORDER BY created_at, id',
    [project],
  );
  const cardRows = await tx.all(
    'SELECT * FROM cards WHERE project_id=? ORDER BY created_at, id',
    [project],
  );
  const decks = deckRows.map(rowToDeck);
  const cards = cardRows.map(rowToCard);
  const chapters: Chapter[] = [];
  const tasks: Task[] = [];
  function visit(parent: string | null, depth: number) {
    for (const chapter of rows.filter((row) => row.parent_id === parent)) {
      chapters.push({ ...chapter, depth });
      tasks.push(...points.filter((t) => t.chapter_id === chapter.id));
      visit(chapter.id, depth + 1);
    }
  }
  visit(null, 1);
  const recent = [...sources, ...chapters, ...tasks]
    .sort((a, b) => Number(b.updated_at) - Number(a.updated_at))
    .slice(0, 5);
  const excerptRow = await tx.get<{ total: number }>(
    `SELECT COUNT(*) AS total
       FROM annotations a
       JOIN sources s ON s.id = a.source_id AND s.project_id = a.project_id
      WHERE a.project_id = ? AND a.kind IN ('highlight', 'note')`,
    [project],
  );
  return {
    chapters: chapters.map(c => {
      const ids = new Set(branch(chapters, c.id).map(row => row.id));
      const children = tasks.filter(t => ids.has(t.chapter_id));
      return { ...c, total: children.length, done: children.filter(t => Number(t.completed)).length };
    }),
    tasks,
    sources,
    decks,
    cards,
    quizzes: await readQuizzes(tx, project),
    excerptCount: Number(excerptRow?.total) || 0,
    recent,
    done: tasks.filter((t) => Number(t.completed)).length,
    next: tasks.find((t) => !Number(t.completed)),
  };
}

export type Workspace = Awaited<ReturnType<typeof read>>;

export type ProjectHomeTask = {
  id: string;
  title: string;
  chapterPath: string[];
  kindLabel: '资料' | '牌组' | '测验';
  detail: string;
  action: {
    label: string;
    destination: 'reader' | 'review' | 'cards' | 'quiz' | 'quizzes';
    targetId?: string;
  };
};

export type ProjectHome = {
  state: 'empty' | 'complete' | 'active';
  progress: { done: number; total: number; percent: number };
  dueCardCount: number;
  next: ProjectHomeTask | null;
};

export type ProjectActivity = {
  id: string;
  title: string;
  kind: 'source' | 'chapter' | 'material' | 'deck' | 'quiz';
  typeLabel: string;
  timestamp: number;
  timeLabel: string;
};

export type ProjectMoreSummary = {
  sourceCount: number;
  excerptCount: number;
  cardCount: number;
  dueCardCount: number;
  quizCount: number;
  questionCount: number;
  pendingQuizCount: number;
};

export type ProjectOutlineTaskKind = 'material' | 'deck' | 'quiz';

export type ProjectOutlineStatus =
  | 'completed'
  | 'pending'
  | 'due'
  | 'reviewed'
  | 'suspended'
  | 'error';

export type ProjectOutlineAction = {
  label: string;
  destination: 'reader' | 'review' | 'cards' | 'quiz' | 'quizzes' | 'sources';
  targetId?: string;
};

export type ProjectOutlineTask = {
  id: string;
  chapterId: string;
  kind: ProjectOutlineTaskKind;
  kindLabel: '资料' | '牌组' | '测验';
  title: string;
  summary: string;
  completed: boolean;
  status: ProjectOutlineStatus;
  statusLabel: string;
  action?: ProjectOutlineAction;
};

export type ProjectOutlineChapter = {
  id: string;
  parentId: string | null;
  depth: number;
  number: string;
  title: string;
  done: number;
  total: number;
  tasks: ProjectOutlineTask[];
  children: ProjectOutlineChapter[];
};

export type ProjectOutline = {
  chapters: ProjectOutlineChapter[];
  taskCount: number;
  completedTasks: number;
};

export function outlineDeletionMessage(view: Workspace | undefined, id: string) {
  const base = '删除此项及其全部下级内容？';
  if (!view) return base;
  const chapterIds = view.chapters.some(c => c.id === id) ? new Set(branch(view.chapters, id).map(c => c.id)) : new Set<string>();
  const descendants = chapterIds.size
    ? branch(view.chapters, id).slice(1).map(chapter => chapter.title)
    : [];
  const removedTasks = view.tasks.filter(t => t.id === id || chapterIds.has(t.chapter_id));
  const taskIds = new Set(removedTasks.map(t => t.id));
  const quizzes = view.quizzes.filter(q => taskIds.has(q.taskPointId));
  const questions = quizzes.reduce((count, q) => count + q.questions.length, 0);
  const attempts = quizzes.reduce((count, q) => count + q.attempts.length, 0);
  const details = [base];
  if (descendants.length) details.push(`同时移除子章节：${descendants.join('、')}。`);
  if (removedTasks.length) details.push(`同时移除任务点：${removedTasks.map(task => task.title).join('、')}。`);
  if (quizzes.length) details.push(`同时删除 ${quizzes.length} 个测验、${questions} 道题和 ${attempts} 条作答记录。`);
  return details.join('\n');
}

function branch(rows: Chapter[], id: string) {
  const start = rows.findIndex((c) => c.id === id);
  if (start < 0) throw new Error('章节不存在');
  const result = [rows[start]];
  for (const row of rows.slice(start + 1)) {
    if (row.depth <= rows[start].depth) break;
    result.push(row);
  }
  return result;
}

export function learning(
  db: SqlDatabase,
  now: () => number,
  importing: Set<string>,
  files?: FileStoreAdapter,
) {
  type Listener = { refresh: () => void; fail: (error: Error) => void };
  const queued = new Map<string, Listener>();
  let tail = Promise.resolve();
  function scheduleCovers(
    project: string,
    sources: Source[],
    generate: (source: Source) => Promise<void>,
    listener: Listener,
  ) {
    for (const source of sources) {
      if (source.thumb_state !== 'pending') continue;
      const waiting = queued.has(source.id);
      queued.set(source.id, listener);
      if (waiting) continue;
      tail = tail.then(async () => {
        try {
          const pending = await db.get(
            "SELECT id FROM sources WHERE project_id=? AND id=? AND thumb_state='pending'",
            [project, source.id],
          );
          if (pending) await generate(source);
          queued.get(source.id)?.refresh();
        } catch (error) {
          queued.get(source.id)?.fail(error instanceof Error ? error : new Error('无法生成资料封面'));
        } finally {
          queued.delete(source.id);
        }
      });
    }
  }
  return {
    scheduleCovers,
    async importSource(project: string, copy: (id: string) => Promise<{ filename: string; size: number }>) {
      const id = generateId();
      importing.add(id);
      try {
        const { filename, size } = await copy(id);
        const ext = filename.split('.').pop()?.toLowerCase() ?? '';
        const kind =
          ext === 'pdf'
            ? 'pdf'
            : ['epub', 'mobi', 'azw', 'azw3'].includes(ext)
              ? 'book'
              : ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi'].includes(ext)
                ? 'video'
                : '';
        if (!kind || !size) throw new Error('文件为空或格式不支持');
        await db.transaction(async (tx) => {
          await read(tx, project);
          await tx.run(
            "INSERT INTO sources (id,project_id,title,kind,filename,size_bytes,thumb_state,created_at,updated_at) VALUES (?,?,?,?,?,?,'pending',?,?)",
            [id, project, filename, kind, filename, size, now(), now()],
          );
        });
        return id;
      } catch (error) {
        await files?.deleteFiles([id]);
        throw error;
      } finally {
        importing.delete(id);
      }
    },
    async cover(project: string, id: string, meta: Metadata, bytes: number) {
      const result = await db.run(
        "UPDATE sources SET thumb_state=?,thumb_bytes=?,meta_json=? WHERE project_id=? AND id=? AND thumb_state<>'deleting'",
        [bytes ? 'ready' : 'failed', bytes, JSON.stringify(meta), project, id],
      );
      if (!result.changes && bytes) await files?.deleteFiles(['thumb:' + id]);
    },
    async removeSource(project: string, id: string) {
      // Persist intent before touching either file. A failure or crash leaves a retryable row.
      const marked = await db.run("UPDATE sources SET thumb_state='deleting' WHERE project_id=? AND id=?", [
        project,
        id,
      ]);
      if (!marked.changes) throw new Error('资料不存在');
      try {
        await files?.deleteFiles([id, 'thumb:' + id]);
      } catch {
        throw new Error('本地文件未能全部删除，请关闭占用文件的程序后重试移除');
      }
      await db.transaction(async (tx) => {
        await tx.run(
          `UPDATE cards SET source_annotation_id = NULL
            WHERE project_id = ? AND source_annotation_id IN (
              SELECT id FROM annotations WHERE project_id = ? AND source_id = ?
            )`,
          [project, project, id],
        );
        await tx.run('DELETE FROM annotations WHERE source_id=?', [id]);
        await tx.run('DELETE FROM task_points WHERE project_id=? AND source_id=?', [project, id]);
        await tx.run('DELETE FROM sources WHERE id=? AND project_id=?', [id, project]);
        await pruneSourcePreferences(tx, [id], now());
      });
    },
    async saveTask(
      project: string,
      input: { chapter: string; title: string; source: string; range: string; id?: string },
    ): Promise<string> {
      const { chapter, title, source, range, id } = input;
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        if (!view.chapters.some((c) => c.id === chapter)) throw new Error('请选择章节');
        const item = view.sources.find((s) => s.id === source);
        if (!item || item.thumb_state === 'deleting') throw new Error('请选择项目内资料');
        const material = JSON.stringify(parseRange(item, range.trim()));
        const old = view.tasks.find((t) => t.id === id);
        const order = Math.max(0, ...view.tasks.map((t) => Number(t.sort_order))) + 1;
        if (id) {
          if (!old || old.task_type !== 'material') throw new Error('资料任务不存在');
          const reset = old.source_id !== source || old.material_json !== material;
          await tx.run(
            'UPDATE task_points SET chapter_id=?,title=?,source_id=?,material_json=?,sort_order=?,completed=?,completed_at=?,updated_at=? WHERE id=?',
            [
              chapter,
              titleOf(title),
              source,
              material,
              old.chapter_id === chapter ? old.sort_order : order,
              reset ? 0 : old.completed,
              reset ? null : old.completed_at,
              now(),
              id,
            ],
          );
        } else {
          const key = generateId();
          await tx.run(
            "INSERT INTO task_points (id,project_id,chapter_id,title,task_type,source_id,material_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,'material',?,?,?,?,?)",
            [key, project, chapter, titleOf(title), source, material, order, now(), now()],
          );
          return key;
        }
        return id as string;
      });
    },
    progress(project: string, source: string, position: number, percent = 0, location?: BookLocation) {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const item = view.sources.find(s => s.id === source);
        if (!item) throw new Error('资料不存在');
        if (
          (location !== undefined && (
            item.kind !== 'book' || !location || typeof location.cfi !== 'string' || !location.cfi ||
            !Array.isArray(location.starts) || !location.starts.length ||
            location.starts.some(n => !Number.isFinite(n) || n < 0 || n > 100) ||
            !Number.isInteger(position) || position > location.starts.length
          )) ||
          !Number.isFinite(position) ||
          position < 0 ||
          !Number.isFinite(percent) ||
          percent < 0 ||
          percent > 100
        )
          throw new Error('进度无效');
        const time = now();
        await tx.run('UPDATE sources SET position=?,percent=?,updated_at=? WHERE id=?', [
          location ? JSON.stringify(location) : String(position),
          percent,
          time,
          source,
        ]);
        for (const t of view.tasks.filter((t) => t.source_id === source && !Number(t.completed))) {
          const goal = JSON.parse(t.material_json);
          const reached = location
            ? reachedChapter(location, position, percent, goal.end)
            : goal.percent ? percent >= goal.percent : position >= goal.end;
          if (reached) {
            await tx.run('UPDATE task_points SET completed=1,completed_at=?,updated_at=? WHERE id=?', [
              time,
              time,
              t.id,
            ]);
          }
        }
      });
    },
    workspace: (project: string) => read(db, project),
    chapter(project: string, title: string, parent: string | null = null, id?: string) {
      return db.transaction(async (tx) => {
        const { chapters } = await read(tx, project);
        const tree = id ? branch(chapters, id) : [];
        const target = chapters.find((c) => c.id === parent);
        if (parent !== null && !target) throw new Error('父章节不存在');
        if (tree.some((c) => c.id === parent)) throw new Error('不能循环移动章节');
        const height = Math.max(1, ...tree.map((c) => c.depth - tree[0].depth + 1));
        if ((target?.depth ?? 0) + height > 3) throw new Error('章节最多三级');
        const key = id ?? generateId();
        const time = now();
        const order = Math.max(0, ...chapters.map((c) => Number(c.sort_order))) + 1;
        if (id)
          await tx.run('UPDATE chapters SET title=?, parent_id=?, sort_order=?, updated_at=? WHERE id=?', [
            titleOf(title),
            parent,
            tree[0].parent_id === parent ? tree[0].sort_order : order,
            time,
            id,
          ]);
        else
          await tx.run('INSERT INTO chapters VALUES (?,?,?,?,?,?,?)', [
            key,
            project,
            parent,
            titleOf(title),
            order,
            time,
            time,
          ]);
        return key;
      });
    },
    shift(project: string, id: string, delta: -1 | 1) {
      return db.transaction(async (tx) => {
        const { chapters, tasks } = await read(tx, project);
        const chapter = chapters.find((c) => c.id === id);
        const task = tasks.find((t) => t.id === id);
        const siblings: Entry[] = chapter
          ? chapters.filter((c) => c.parent_id === chapter.parent_id)
          : tasks.filter((t) => t.chapter_id === task?.chapter_id);
        const index = siblings.findIndex((row) => row.id === id);
        if (index < 0 || !siblings[index + delta]) return;
        siblings.splice(index + delta, 0, ...siblings.splice(index, 1));
        for (const [i, row] of siblings.entries()) {
          await tx.run(`UPDATE ${chapter ? 'chapters' : 'task_points'} SET sort_order=? WHERE id=?`, [
            i,
            row.id,
          ]);
        }
      });
    },
    removeNode(project: string, id: string) {
      return db.transaction(async (tx) => {
        const { chapters, tasks, decks, quizzes } = await read(tx, project);
        const deleteTaskDecks = async (taskIds: readonly string[]) => {
          if (!taskIds.length) return;
          const taskIdSet = new Set(taskIds);
          const linkedDecks = decks.filter((d) => taskIdSet.has(d.taskPointId));
          for (const d of linkedDecks) {
            await tx.run('DELETE FROM cards WHERE project_id=? AND deck_id=?', [project, d.id]);
            await tx.run('DELETE FROM decks WHERE project_id=? AND id=?', [project, d.id]);
          }
        };
        if (tasks.some((t) => t.id === id)) {
          await deleteTaskDecks([id]);
          await deleteQuizzesForTasks(tx, project, quizzes, [id]);
          await tx.run('DELETE FROM task_points WHERE project_id=? AND id=?', [project, id]);
          return;
        }
        for (const row of branch(chapters, id).reverse()) {
          const chapterTaskIds = tasks.filter((t) => t.chapter_id === row.id).map((t) => t.id);
          await deleteTaskDecks(chapterTaskIds);
          await deleteQuizzesForTasks(tx, project, quizzes, chapterTaskIds);
          await tx.run('DELETE FROM task_points WHERE project_id=? AND chapter_id=?', [project, row.id]);
          await tx.run('DELETE FROM chapters WHERE project_id=? AND id=?', [project, row.id]);
        }
      });
    },
    ...deckOperations(db, now, read),
    ...quizOperations(db, now),
  };
}

export type Metadata = { pages?: number; duration?: number; author?: string; chapters?: number };

function parseRange(source: Source, input: string) {
  const meta: Metadata = JSON.parse(source.meta_json || '{}');
  const video = source.kind === 'video';
  if (video && (!input || /^\d+%$/.test(input))) {
    const percent = input ? Number(input.slice(0, -1)) : 90;
    if (percent < 1 || percent > 100) throw new Error('完成百分比必须在 1 到 100 之间');
    return { percent };
  }
  const book = source.kind === 'book';
  const [start, end = start] = input.split('-').map(Number);
  const outline = book && source.position ? JSON.parse(source.position)?.starts : undefined;
  const limit = video ? meta.duration : book ? outline?.length ?? meta.chapters : meta.pages;
  if (!limit) throw new Error('尚未解析出资料范围，请等待生成完成或重试');
  if (
    !(book ? /^\d+$/ : /^\d+-\d+$/).test(input) ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < (video ? 0 : 1) ||
    (video ? end <= start : end < start) ||
    (limit !== undefined && end > limit)
  )
    throw new Error('资料范围无效，请检查起止位置');
  return { start, end, kind: source.kind };
}

export function goalText(task: Task) {
  const goal = JSON.parse(task.material_json || '{}');
  if (goal.kind === 'book') return String(goal.start);
  return goal.percent ? goal.percent + '%' : goal.end ? goal.start + '-' + goal.end : '';
}

function outlineTask(
  view: Workspace,
  task: Task,
  nowMs: number,
): ProjectOutlineTask {
  const completed = Boolean(Number(task.completed));
  const base = {
    id: task.id,
    chapterId: task.chapter_id,
    title: task.title,
    completed,
  };
  if (task.task_type === 'deck') {
    const deck = view.decks.find(item => item.taskPointId === task.id);
    if (!deck) {
      return {
        ...base,
        kind: 'deck',
        kindLabel: '牌组',
        summary: '关联牌组已缺失，请编辑任务点重新创建',
        status: 'error',
        statusLabel: '牌组已缺失',
      };
    }
    const cards = deckCards(view.cards, deck.id);
    const due = dueCards(cards, new Date(nowMs)).length;
    const reviewed = deckProgress(deck, cards).reviewed;
    const suspended = cards.filter(card => card.suspended).length;
    const allSuspended = cards.length > 0 && cards.every(card => card.suspended);
    const status: ProjectOutlineStatus = completed
      ? 'completed'
      : allSuspended
        ? 'suspended'
        : due > 0
          ? 'due'
          : reviewed > 0
            ? 'reviewed'
            : 'pending';
    const statusLabel = completed
      ? '已完成'
        : allSuspended
        ? '已暂停'
        : due > 0
          ? '待复习'
          : reviewed > 0
            ? '已复习'
            : suspended > 0
              ? '部分已暂停'
            : cards.length
              ? '待学习'
              : '待添加卡片';
    return {
      ...base,
      kind: 'deck',
      kindLabel: '牌组',
      summary: `${cards.length} 张卡片 · ${due} 张待复习 · ${reviewed} 张已复习${suspended ? ` · ${suspended} 张已暂停` : ''}`,
      status,
      statusLabel,
      action: { label: cards.length ? '前往复习' : '管理牌组', destination: cards.length ? 'review' : 'cards', targetId: deck.id },
    };
  }
  if (task.task_type === 'quiz') {
    const quiz = view.quizzes.find(item => item.taskPointId === task.id);
    if (!quiz) {
      return {
        ...base,
        kind: 'quiz',
        kindLabel: '测验',
        summary: '关联测验已缺失，请编辑任务点重新创建',
        status: 'error',
        statusLabel: '测验已缺失',
      };
    }
    const latest = quiz.attempts[0];
    return {
      ...base,
      kind: 'quiz',
      kindLabel: '测验',
      summary: `${quiz.questions.length} 道题${latest ? ` · 最近成绩 ${latest.score} / ${latest.total}` : ''}`,
      status: completed ? 'completed' : 'pending',
      statusLabel: completed ? '已完成' : quiz.questions.length ? '待作答' : '待添加题目',
      action: {
        label: quiz.questions.length ? '开始作答' : '添加题目',
        destination: quiz.questions.length ? 'quiz' : 'quizzes',
        targetId: quiz.id,
      },
    };
  }
  const source = view.sources.find(item => item.id === task.source_id);
  if (!source) {
    return {
      ...base,
      kind: 'material',
      kindLabel: '资料',
      summary: '引用资料已缺失，请回到目录更新任务点',
      status: 'error',
      statusLabel: '资料已缺失',
    };
  }
  let detail = '';
  try {
    detail = materialDetail(view, task);
  } catch {
    detail = `学习《${source.title}》中的指定范围`;
  }
  return {
    ...base,
    kind: 'material',
    kindLabel: '资料',
    summary: detail,
    status: completed ? 'completed' : 'pending',
    statusLabel: completed ? '已完成' : '待学习',
    action: { label: '打开资料', destination: 'reader', targetId: source.id },
  };
}

/**
 * 学习目录的读取模型。层级编号来自同一父章节内的顺序，折叠与界面菜单不属于模型。
 */
export function buildProjectOutline(
  view: Workspace,
  nowMs: number = Date.now(),
): ProjectOutline {
  const byParent = new Map<string | null, Workspace['chapters']>();
  for (const chapter of view.chapters) {
    const siblings = byParent.get(chapter.parent_id) ?? [];
    siblings.push(chapter);
    byParent.set(chapter.parent_id, siblings);
  }
  function children(parentId: string | null, prefix = ''): ProjectOutlineChapter[] {
    return (byParent.get(parentId) ?? []).map((chapter, index) => {
      const number = prefix ? `${prefix}.${index + 1}` : String(index + 1);
      return {
        id: chapter.id,
        parentId: chapter.parent_id,
        depth: chapter.depth,
        number,
        title: chapter.title,
        done: Math.max(0, Number(chapter.done) || 0),
        total: Math.max(0, Number(chapter.total) || 0),
        tasks: view.tasks
          .filter(task => task.chapter_id === chapter.id)
          .map(task => outlineTask(view, task, nowMs)),
        children: children(chapter.id, number),
      };
    });
  }
  const chapters = children(null);
  return {
    chapters,
    taskCount: view.tasks.length,
    completedTasks: view.tasks.filter(task => Boolean(Number(task.completed))).length,
  };
}

function chapterTrail(view: Workspace, chapterId: string) {
  const trail: string[] = [];
  const seen = new Set<string>();
  let current = view.chapters.find((chapter) => chapter.id === chapterId);
  while (current && !seen.has(current.id)) {
    trail.unshift(current.title);
    seen.add(current.id);
    current = view.chapters.find((chapter) => chapter.id === current?.parent_id);
  }
  return trail;
}

function pageRange(goal: { start?: number; end?: number }, unit: string) {
  const start = Number(goal.start);
  const end = Number(goal.end);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return `指定的${unit}`;
  return start === end ? `第 ${start} ${unit}` : `第 ${start}–${end} ${unit}`;
}

function videoClock(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  return `${minutes}:${String(safe % 60).padStart(2, '0')}`;
}

function materialDetail(view: Workspace, task: Task) {
  const source = view.sources.find((item) => item.id === task.source_id);
  const goal = JSON.parse(task.material_json || '{}') as {
    start?: number;
    end?: number;
    percent?: number;
  };
  if (!source) return '资料已不存在，请回到目录更新任务点';
  if (source.kind === 'video') {
    const percent = Number(goal.percent);
    if (Number.isFinite(percent) && percent > 0) return `观看《${source.title}》至 ${percent}%`;
    const start = Number(goal.start);
    const end = Number(goal.end);
    if (Number.isFinite(start) && Number.isFinite(end)) {
      return `观看《${source.title}》${videoClock(start)}–${videoClock(end)}`;
    }
    return `观看《${source.title}》中的指定片段`;
  }
  if (source.kind === 'book') return `阅读《${source.title}》${pageRange(goal, '章')}`;
  return `阅读《${source.title}》${pageRange(goal, '页')}`;
}

export function buildProjectHome(view: Workspace, nowMs: number = Date.now()): ProjectHome {
  const total = view.tasks.length;
  const done = view.tasks.filter((task) => Number(task.completed)).length;
  const percent = total ? Math.round((done / total) * 100) : 0;
  const dueCardCount = dueCards(view.cards, new Date(nowMs)).length;
  const task = view.next;
  if (!task) {
    return {
      state: total ? 'complete' : 'empty',
      progress: { done, total, percent },
      dueCardCount,
      next: null,
    };
  }
  const chapterPath = chapterTrail(view, task.chapter_id);
  if (task.task_type === 'deck') {
    const deck = view.decks.find((item) => item.taskPointId === task.id);
    const cards = deck ? deckCards(view.cards, deck.id) : [];
    const due = dueCards(cards, new Date(nowMs)).length;
    return {
      progress: { done, total, percent },
      dueCardCount,
      state: 'active',
      next: {
        id: task.id,
        title: task.title,
        chapterPath,
        kindLabel: '牌组',
        detail: cards.length ? `牌组共 ${cards.length} 张卡片，${due} 张到期` : '牌组尚未添加卡片',
        action: {
          label: due > 0 ? '前往复习' : '前往卡片',
          destination: due > 0 ? 'review' : 'cards',
          targetId: deck?.id,
        },
      },
    };
  }
  if (task.task_type === 'quiz') {
    const quiz = view.quizzes.find((item) => item.taskPointId === task.id);
    const questions = quiz?.questions.length ?? 0;
    const latest = quiz?.attempts[0];
    return {
      progress: { done, total, percent },
      dueCardCount,
      state: 'active',
      next: {
        id: task.id,
        title: task.title,
        chapterPath,
        kindLabel: '测验',
        detail: questions
          ? `共 ${questions} 道题${latest ? `，最近成绩 ${latest.score} / ${latest.total}` : ''}`
          : '尚未添加题目',
        action: {
          label: questions ? '开始作答' : '添加题目',
          destination: questions ? 'quiz' : 'quizzes',
          targetId: quiz?.id,
        },
      },
    };
  }
  const source = view.sources.find((item) => item.id === task.source_id);
  const started = Number(source?.percent) > 0 || Number(source?.position) > 0;
  const playing = source?.kind === 'video';
  return {
    progress: { done, total, percent },
    dueCardCount,
    state: 'active',
    next: {
      id: task.id,
      title: task.title,
      chapterPath,
      kindLabel: '资料',
      detail: materialDetail(view, task),
      action: {
        label: `${started ? '继续' : '开始'}${playing ? '播放' : '阅读'}`,
        destination: 'reader',
        targetId: source?.id,
      },
    },
  };
}

export function buildProjectActivity(
  view: Workspace,
  nowMs: number = Date.now(),
): ProjectActivity[] {
  return view.recent.map((row) => {
    const chapter = view.chapters.find((item) => item.id === row.id);
    const source = view.sources.find((item) => item.id === row.id);
    const task = view.tasks.find((item) => item.id === row.id);
    const kind: ProjectActivity['kind'] = source
      ? 'source'
      : chapter
        ? 'chapter'
        : task?.task_type === 'deck'
          ? 'deck'
          : task?.task_type === 'quiz'
            ? 'quiz'
            : 'material';
    const typeLabel =
      kind === 'source'
        ? '资料'
        : kind === 'chapter'
          ? '章节'
          : kind === 'deck'
            ? '牌组任务'
            : kind === 'quiz'
              ? '测验任务'
              : '资料任务';
    const timestamp = Number(row.updated_at);
    return {
      id: row.id,
      title: row.title,
      kind,
      typeLabel,
      timestamp,
      timeLabel: formatRelativeTime(timestamp, nowMs) || '时间未知',
    };
  });
}

export function buildProjectMoreSummary(
  view: Workspace,
  nowMs: number = Date.now(),
): ProjectMoreSummary {
  return {
    sourceCount: view.sources.length,
    excerptCount: view.excerptCount,
    cardCount: view.cards.length,
    dueCardCount: dueCards(view.cards, new Date(nowMs)).length,
    quizCount: view.quizzes.length,
    questionCount: view.quizzes.reduce((total, quiz) => total + quiz.questions.length, 0),
    pendingQuizCount: view.tasks.filter(
      (task) => task.task_type === 'quiz' && !Number(task.completed),
    ).length,
  };
}
