import { applyFsrsReview, isValidGrade } from './cards.js';
import {
  deckComplete,
  emptyCardSchedule,
  MAX_ANKI_KEY_LENGTH,
  MAX_CARD_TAGS,
  MAX_GENERATED_CARDS,
  MAX_IMPORTED_CARDS,
  normalizeCardSchedule,
  normalizeReviewLogs,
  rowToCard,
  rowToDeck,
  validateCardBasis,
  validateCardText,
  validateDeckTitle,
  type Card,
  type Deck,
} from './decks.js';
import { qaSignature, type ImportedCardInput } from './project-anki.js';
import { generateId, StorageError } from './project.js';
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
type Source = Entry & {
  position: string | null;
  percent: number;
  size_bytes: number;
  filename: string;
  kind: string;
  thumb_state: string;
  meta_json: string | null;
};

function titleOf(value: string) {
  if (!value.trim()) throw new Error('名称不能为空');
  return value.trim();
}

async function read(tx: SqlQueryExecutor, project: string) {
  if (!(await tx.get('SELECT id FROM projects WHERE id=?', [project]))) throw new Error('项目不存在');
  const rows = await tx.all<Chapter>('SELECT * FROM chapters WHERE project_id=? ORDER BY sort_order, rowid', [
    project,
  ]);
  const sources = await tx.all<Source>('SELECT * FROM sources WHERE project_id=? ORDER BY created_at DESC', [
    project,
  ]);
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
    recent,
    done: tasks.filter((t) => Number(t.completed)).length,
    next: tasks.find((t) => !Number(t.completed)),
  };
}

export type Workspace = Awaited<ReturnType<typeof read>>;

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
        await tx.run('DELETE FROM annotations WHERE source_id=?', [id]);
        await tx.run('DELETE FROM task_points WHERE project_id=? AND source_id=?', [project, id]);
        await tx.run('DELETE FROM sources WHERE id=? AND project_id=?', [id, project]);
        await pruneSourcePreferences(tx, [id], now());
      });
    },
    saveTask(
      project: string,
      input: { chapter: string; title: string; source: string; range: string; id?: string },
    ) {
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
        } else
          await tx.run(
            "INSERT INTO task_points (id,project_id,chapter_id,title,task_type,source_id,material_json,sort_order,created_at,updated_at) VALUES (?,?,?,?,'material',?,?,?,?,?)",
            [generateId(), project, chapter, titleOf(title), source, material, order, now(), now()],
          );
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
        const { chapters, tasks, decks } = await read(tx, project);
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
          await tx.run('DELETE FROM task_points WHERE project_id=? AND id=?', [project, id]);
          return;
        }
        for (const row of branch(chapters, id).reverse()) {
          const chapterTaskIds = tasks.filter((t) => t.chapter_id === row.id).map((t) => t.id);
          await deleteTaskDecks(chapterTaskIds);
          await tx.run('DELETE FROM task_points WHERE project_id=? AND chapter_id=?', [project, row.id]);
          await tx.run('DELETE FROM chapters WHERE project_id=? AND id=?', [project, row.id]);
        }
      });
    },
    saveDeckTask(
      project: string,
      input: { chapter: string; title: string; id?: string },
    ): Promise<{ taskPointId: string; deckId: string }> {
      const { chapter, title, id } = input;
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        if (!view.chapters.some((c) => c.id === chapter)) throw new StorageError('CHAPTER_NOT_FOUND', '请选择章节');
        const checked = validateDeckTitle(title);
        if (!checked.ok) throw new StorageError(checked.code, checked.error);
        const time = now();
        const order = Math.max(0, ...view.tasks.map((t) => Number(t.sort_order))) + 1;
        if (id) {
          const old = view.tasks.find((t) => t.id === id);
          if (!old || old.task_type !== 'deck') throw new StorageError('TASK_POINT_NOT_FOUND', '牌组任务不存在');
          const deck = view.decks.find((d) => d.taskPointId === id);
          if (!deck) throw new StorageError('DECK_NOT_FOUND', '找不到对应的牌组');
          await tx.run(
            'UPDATE task_points SET chapter_id=?,title=?,sort_order=?,updated_at=? WHERE project_id=? AND id=?',
            [chapter, checked.title, old.chapter_id === chapter ? old.sort_order : order, time, project, id],
          );
          await tx.run('UPDATE decks SET title=?,updated_at=? WHERE project_id=? AND id=?', [
            checked.title,
            time,
            project,
            deck.id,
          ]);
          return { taskPointId: id, deckId: deck.id };
        }
        const taskPointId = generateId();
        const deckId = generateId();
        await tx.run(
          "INSERT INTO task_points (id,project_id,chapter_id,title,task_type,sort_order,created_at,updated_at) VALUES (?,?,?,?,'deck',?,?,?)",
          [taskPointId, project, chapter, checked.title, order, time, time],
        );
        await tx.run(
          'INSERT INTO decks (id,project_id,task_point_id,title,created_at,updated_at) VALUES (?,?,?,?,?,?)',
          [deckId, project, taskPointId, checked.title, time, time],
        );
        return { taskPointId, deckId };
      });
    },
    renameDeck(project: string, deckId: string, rawTitle: string): Promise<Deck> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const deck = view.decks.find((d) => d.id === deckId);
        if (!deck) throw new StorageError('DECK_NOT_FOUND', '找不到指定的牌组');
        const checked = validateDeckTitle(rawTitle);
        if (!checked.ok) throw new StorageError(checked.code, checked.error);
        const time = now();
        await tx.run('UPDATE decks SET title=?,updated_at=? WHERE project_id=? AND id=?', [
          checked.title,
          time,
          project,
          deckId,
        ]);
        await tx.run('UPDATE task_points SET title=?,updated_at=? WHERE project_id=? AND id=?', [
          checked.title,
          time,
          project,
          deck.taskPointId,
        ]);
        return { ...deck, title: checked.title, updatedAt: time };
      });
    },
    deleteDeck(project: string, deckId: string): Promise<void> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const deck = view.decks.find((d) => d.id === deckId);
        if (!deck) throw new StorageError('DECK_NOT_FOUND', '找不到指定的牌组');
        await tx.run('DELETE FROM cards WHERE project_id=? AND deck_id=?', [project, deckId]);
        await tx.run('DELETE FROM decks WHERE project_id=? AND id=?', [project, deckId]);
        await tx.run('DELETE FROM task_points WHERE project_id=? AND id=?', [project, deck.taskPointId]);
      });
    },
    createCard(
      project: string,
      input: { deckId: string; front: string; back: string; basis?: string; id?: string },
    ): Promise<Card> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const deck = view.decks.find((d) => d.id === input.deckId);
        if (!deck) throw new StorageError('DECK_NOT_FOUND', '找不到指定的牌组');
        const front = validateCardText(input.front, '正面');
        if (!front.ok) throw new StorageError(front.code, front.error);
        const back = validateCardText(input.back, '背面');
        if (!back.ok) throw new StorageError(back.code, back.error);
        let basis: string | undefined;
        if (input.basis !== undefined && input.basis.trim()) {
          const checkedBasis = validateCardBasis(input.basis);
          if (!checkedBasis.ok) throw new StorageError(checkedBasis.code, checkedBasis.error);
          basis = checkedBasis.text;
        }
        const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : generateId();
        if (view.cards.some((c) => c.id === id)) {
          throw new StorageError('DUPLICATE_CARD_ID', '卡片标识已存在');
        }
        const time = now();
        const schedule = emptyCardSchedule(time);
        const card: Card = {
          id,
          projectId: project,
          deckId: deck.id,
          front: front.text,
          back: back.text,
          ...(basis ? { basis } : {}),
          suspended: false,
          schedule,
          reviews: [],
          createdAt: time,
          updatedAt: time,
        };
        await tx.run(
          `INSERT INTO cards (id,project_id,deck_id,front,back,basis,suspended,due_at,reps,lapses,state_json,logs_json,anki_key,tags_json,created_at,updated_at)
           VALUES (?,?,?,?,?,?,0,?,0,0,?,?,NULL,NULL,?,?)`,
          [
            card.id,
            card.projectId,
            card.deckId,
            card.front,
            card.back,
            card.basis ?? null,
            schedule.due.getTime(),
            JSON.stringify(schedule),
            '[]',
            time,
            time,
          ],
        );
        await tx.run('UPDATE decks SET updated_at=? WHERE project_id=? AND id=?', [time, project, deck.id]);
        return card;
      });
    },
    createManyCards(
      project: string,
      input: { taskPointId: string; cards: ReadonlyArray<{ front: string; back: string; basis: string }> },
    ): Promise<{ deck: Deck; taskPoint: Task; cards: Card[]; skipped: number }> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const taskPoint = view.tasks.find((t) => t.id === input.taskPointId);
        if (!taskPoint) throw new StorageError('TASK_POINT_NOT_FOUND', '找不到指定的任务点');
        if (taskPoint.task_type !== 'deck') {
          throw new StorageError('INVALID_TASK_POINT_TYPE', '只有牌组任务点可以生成卡片');
        }
        const deck = view.decks.find((d) => d.taskPointId === taskPoint.id);
        if (!deck) throw new StorageError('DECK_NOT_FOUND', '找不到任务点对应的牌组');
        if (!Array.isArray(input.cards) || input.cards.length === 0) {
          throw new StorageError('INVALID_CARDS', '没有可新增的卡片');
        }
        if (input.cards.length > MAX_GENERATED_CARDS) {
          throw new StorageError('TOO_MANY_CARDS', `一次最多生成 ${MAX_GENERATED_CARDS} 张卡片，请分批生成`);
        }

        const seen = new Set(
          view.cards.filter((c) => c.deckId === deck.id).map((c) => qaSignature(c)),
        );
        const time = now();
        const created: Card[] = [];
        let skipped = 0;

        for (const raw of input.cards) {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            throw new StorageError('INVALID_CARDS', '卡片内容无效');
          }
          const front = validateCardText(raw.front, '正面');
          if (!front.ok) throw new StorageError(front.code, front.error);
          const back = validateCardText(raw.back, '背面');
          if (!back.ok) throw new StorageError(back.code, back.error);
          const basis = validateCardBasis(raw.basis);
          if (!basis.ok) throw new StorageError(basis.code, basis.error);
          const sig = qaSignature({ front: front.text, back: back.text });
          if (seen.has(sig)) {
            skipped += 1;
            continue;
          }
          seen.add(sig);
          const schedule = emptyCardSchedule(time);
          const card: Card = {
            id: generateId(),
            projectId: project,
            deckId: deck.id,
            front: front.text,
            back: back.text,
            basis: basis.text,
            suspended: false,
            schedule,
            reviews: [],
            createdAt: time,
            updatedAt: time,
          };
          await tx.run(
            `INSERT INTO cards (id,project_id,deck_id,front,back,basis,suspended,due_at,reps,lapses,state_json,logs_json,anki_key,tags_json,created_at,updated_at)
             VALUES (?,?,?,?,?,?,0,?,0,0,?,?,NULL,NULL,?,?)`,
            [
              card.id,
              card.projectId,
              card.deckId,
              card.front,
              card.back,
              card.basis ?? null,
              schedule.due.getTime(),
              JSON.stringify(schedule),
              '[]',
              time,
              time,
            ],
          );
          created.push(card);
        }

        if (created.length > 0) {
          await tx.run('UPDATE decks SET updated_at=? WHERE project_id=? AND id=?', [time, project, deck.id]);
        }
        return {
          deck: created.length > 0 ? { ...deck, updatedAt: time } : deck,
          taskPoint,
          cards: created,
          skipped,
        };
      });
    },
    updateCard(
      project: string,
      cardId: string,
      patch: { front?: string; back?: string; basis?: string | null },
    ): Promise<Card> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const existing = view.cards.find((c) => c.id === cardId);
        if (!existing) throw new StorageError('CARD_NOT_FOUND', '找不到指定的卡片');
        let front = existing.front;
        let back = existing.back;
        let changed = false;
        if (patch.front !== undefined) {
          const checked = validateCardText(patch.front, '正面');
          if (!checked.ok) throw new StorageError(checked.code, checked.error);
          changed = changed || checked.text !== front;
          front = checked.text;
        }
        if (patch.back !== undefined) {
          const checked = validateCardText(patch.back, '背面');
          if (!checked.ok) throw new StorageError(checked.code, checked.error);
          changed = changed || checked.text !== back;
          back = checked.text;
        }
        let basis = existing.basis;
        let basisChanged = false;
        if ('basis' in patch) {
          const raw = typeof patch.basis === 'string' ? patch.basis : '';
          if (!raw.trim()) {
            basisChanged = basis !== undefined;
            basis = undefined;
          } else {
            const checked = validateCardBasis(raw);
            if (!checked.ok) throw new StorageError(checked.code, checked.error);
            basisChanged = checked.text !== basis;
            basis = checked.text;
          }
        }
        if (!changed && !basisChanged) {
          throw new StorageError('NO_CHANGE', '没有需要保存的修改');
        }
        const time = now();
        await tx.run(
          'UPDATE cards SET front=?,back=?,basis=?,updated_at=? WHERE project_id=? AND id=?',
          [front, back, basis ?? null, time, project, cardId],
        );
        const updated: Card = { ...existing, front, back, updatedAt: time };
        if (basis === undefined) delete updated.basis;
        else updated.basis = basis;
        return updated;
      });
    },
    suspendCard(project: string, cardId: string, suspended: boolean): Promise<Card> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const existing = view.cards.find((c) => c.id === cardId);
        if (!existing) throw new StorageError('CARD_NOT_FOUND', '找不到指定的卡片');
        if (typeof suspended !== 'boolean') {
          throw new StorageError('INVALID_SUSPENDED', '卡片暂停状态无效');
        }
        const time = now();
        await tx.run('UPDATE cards SET suspended=?,updated_at=? WHERE project_id=? AND id=?', [
          suspended ? 1 : 0,
          time,
          project,
          cardId,
        ]);
        return { ...existing, suspended, updatedAt: time };
      });
    },
    deleteCard(project: string, cardId: string): Promise<void> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        if (!view.cards.some((c) => c.id === cardId)) {
          throw new StorageError('CARD_NOT_FOUND', '找不到指定的卡片');
        }
        await tx.run('DELETE FROM cards WHERE project_id=? AND id=?', [project, cardId]);
      });
    },
    reviewCard(
      project: string,
      cardId: string,
      rating: number,
    ): Promise<{ card: Card; deck: Deck | null; taskPointCompleted: { id: string; completedAt: number } | null }> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const existing = view.cards.find((c) => c.id === cardId);
        if (!existing) throw new StorageError('CARD_NOT_FOUND', '找不到指定的卡片');
        if (!isValidGrade(rating)) {
          throw new StorageError('INVALID_RATING', '请选择 1–4 档 FSRS 评分');
        }
        if (existing.suspended) {
          throw new StorageError('CARD_SUSPENDED', '卡片已暂停，无法复习');
        }
        const time = now();
        const nextCard = { ...applyFsrsReview(existing, rating, new Date(time)), updatedAt: time };
        await tx.run(
          `UPDATE cards SET due_at=?,reps=?,lapses=?,state_json=?,logs_json=?,updated_at=?
           WHERE project_id=? AND id=?`,
          [
            nextCard.schedule.due.getTime(),
            nextCard.schedule.reps,
            nextCard.schedule.lapses,
            JSON.stringify(nextCard.schedule),
            JSON.stringify(nextCard.reviews),
            time,
            project,
            cardId,
          ],
        );

        const deck = view.decks.find((d) => d.id === nextCard.deckId) ?? null;
        let taskPointCompleted: { id: string; completedAt: number } | null = null;
        if (deck) {
          const updatedCards = view.cards.map((c) => (c.id === cardId ? nextCard : c));
          const taskPoint = view.tasks.find((t) => t.task_type === 'deck' && t.id === deck.taskPointId);
          if (taskPoint && !Number(taskPoint.completed) && deckComplete(deck, updatedCards)) {
            await tx.run('UPDATE task_points SET completed=1,completed_at=?,updated_at=? WHERE project_id=? AND id=?', [
              time,
              time,
              project,
              taskPoint.id,
            ]);
            taskPointCompleted = { id: taskPoint.id, completedAt: time };
          }
        }
        return { card: nextCard, deck, taskPointCompleted };
      });
    },
    importCards(
      project: string,
      deckId: string,
      rawCards: readonly ImportedCardInput[],
    ): Promise<{ deck: Deck; cards: Card[] }> {
      return db.transaction(async (tx) => {
        const view = await read(tx, project);
        const deck = view.decks.find((d) => d.id === deckId);
        if (!deck) throw new StorageError('DECK_NOT_FOUND', '找不到指定的牌组');
        if (!Array.isArray(rawCards) || rawCards.length === 0) {
          throw new StorageError('INVALID_IMPORT', '没有可导入的卡片');
        }
        if (rawCards.length > MAX_IMPORTED_CARDS) {
          throw new StorageError('IMPORT_TOO_LARGE', `一次最多导入 ${MAX_IMPORTED_CARDS} 张卡片`);
        }

        const time = now();
        const created: Card[] = [];
        for (const raw of rawCards) {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            throw new StorageError('INVALID_IMPORT', '导入内容无效');
          }
          const front = validateCardText(raw.front, '正面');
          if (!front.ok) throw new StorageError(front.code, front.error);
          const back = validateCardText(raw.back, '背面');
          if (!back.ok) throw new StorageError(back.code, back.error);
          if (raw.suspended !== undefined && typeof raw.suspended !== 'boolean') {
            throw new StorageError('INVALID_IMPORT', '卡片暂停状态无效');
          }
          let tags: string[] | undefined;
          if (raw.tags !== undefined) {
            if (!Array.isArray(raw.tags) || raw.tags.some((tag: unknown) => typeof tag !== 'string')) {
              throw new StorageError('INVALID_IMPORT', '卡片标签格式无效');
            }
            tags = (raw.tags as string[]).map((tag) => tag.trim()).filter(Boolean).slice(0, MAX_CARD_TAGS);
          }
          let ankiKey: string | undefined;
          if (raw.ankiKey !== undefined) {
            if (typeof raw.ankiKey !== 'string') {
              throw new StorageError('INVALID_IMPORT', 'Anki 卡片标识格式无效');
            }
            ankiKey = raw.ankiKey.trim().slice(0, MAX_ANKI_KEY_LENGTH) || undefined;
          }
          const schedule = normalizeCardSchedule(raw.schedule, time);
          const reviews = normalizeReviewLogs(raw.reviews);
          const card: Card = {
            id: generateId(),
            projectId: project,
            deckId: deck.id,
            front: front.text,
            back: back.text,
            suspended: raw.suspended === true,
            schedule,
            reviews,
            ...(ankiKey ? { ankiKey } : {}),
            ...(tags && tags.length > 0 ? { tags } : {}),
            createdAt: time,
            updatedAt: time,
          };
          await tx.run(
            `INSERT INTO cards (id,project_id,deck_id,front,back,basis,suspended,due_at,reps,lapses,state_json,logs_json,anki_key,tags_json,created_at,updated_at)
             VALUES (?,?,?,?,?,NULL,?,?,?,?,?,?,?,?,?,?)`,
            [
              card.id,
              card.projectId,
              card.deckId,
              card.front,
              card.back,
              card.suspended ? 1 : 0,
              schedule.due.getTime(),
              schedule.reps,
              schedule.lapses,
              JSON.stringify(schedule),
              JSON.stringify(reviews),
              ankiKey ?? null,
              tags && tags.length > 0 ? JSON.stringify(tags) : null,
              time,
              time,
            ],
          );
          created.push(card);
        }

        await tx.run('UPDATE decks SET updated_at=? WHERE project_id=? AND id=?', [time, project, deck.id]);
        return { deck: { ...deck, updatedAt: time }, cards: created };
      });
    },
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
