import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import { State } from 'ts-fsrs';
import {
  StorageError,
  adaptTursoDatabase,
  captureDatabaseSnapshot,
  createProjectRepository,
  deckProgress,
  exportableProjectCards,
  isCardReviewedInApp,
  type Card,
  type CardReviewLog,
  type ProjectRepository,
  type ReviewUndoHandle,
  type SqlDatabase,
  type SqlQueryExecutor,
} from '../dist/index.js';

type Snapshot = Awaited<ReturnType<typeof captureDatabaseSnapshot>>;
type TableSnapshot = Snapshot['tables'][number];

const BASE = new Date(2026, 11, 16, 9, 0, 0, 123).getTime();

async function fullSnapshot(db: SqlDatabase): Promise<Snapshot> {
  return db.transaction((tx) => captureDatabaseSnapshot(tx));
}

function tableOf(snapshot: Snapshot, name: string): TableSnapshot {
  const table = snapshot.tables.find((item) => item.name === name);
  assert.ok(table, `missing snapshot table ${name}`);
  return table;
}

function rowsById(table: TableSnapshot): Map<string, unknown[]> {
  const index = table.columns.indexOf('id');
  assert.ok(index >= 0, `${table.name} should have id`);
  return new Map(table.rows.map((row) => [String(row[index]), row]));
}

function expectedUpdatedRow(
  table: TableSnapshot,
  row: readonly unknown[],
  updatedAt: number,
): unknown[] {
  const index = table.columns.indexOf('updated_at');
  assert.ok(index >= 0, `${table.name} should have updated_at`);
  const next = [...row];
  next[index] = ['int', String(updatedAt)];
  return next;
}

function assertUndoSnapshots(
  before: Snapshot,
  afterUndo: Snapshot,
  options: { cardId: string; undoAt: number; owned: boolean; taskPointId?: string },
): void {
  for (const table of before.tables) {
    const afterTable = tableOf(afterUndo, table.name);
    if (table.name === 'cards') {
      const beforeRows = rowsById(table);
      const afterRows = rowsById(afterTable);
      assert.deepEqual([...afterRows.keys()], [...beforeRows.keys()], 'card membership and order');
      for (const [id, row] of beforeRows) {
        const actual = afterRows.get(id);
        assert.ok(actual);
        if (id === options.cardId) {
          assert.deepEqual(actual, expectedUpdatedRow(table, row, options.undoAt), 'target card row');
        } else {
          assert.deepEqual(actual, row, `unrelated card ${id}`);
        }
      }
    } else if (table.name === 'task_points') {
      if (!options.owned) {
        assert.deepEqual(afterTable.rows, table.rows, 'task_points must stay byte-for-byte unchanged');
      } else {
        assert.ok(options.taskPointId);
        const beforeRows = rowsById(table);
        const afterRows = rowsById(afterTable);
        assert.deepEqual([...afterRows.keys()], [...beforeRows.keys()], 'task point membership');
        for (const [id, row] of beforeRows) {
          const actual = afterRows.get(id);
          assert.ok(actual);
          if (id === options.taskPointId) {
            assert.deepEqual(actual, expectedUpdatedRow(table, row, options.undoAt), 'restored task point');
          } else {
            assert.deepEqual(actual, row, `unrelated task point ${id}`);
          }
        }
      }
    } else {
      assert.deepEqual(afterTable.rows, table.rows, `${table.name} must be unchanged`);
    }
  }
}

function assertOnlyTargetCardChanged(before: Snapshot, after: Snapshot, cardId: string): void {
  for (const table of before.tables) {
    const afterTable = tableOf(after, table.name);
    if (table.name !== 'cards') {
      assert.deepEqual(afterTable.rows, table.rows, `${table.name} must be unchanged`);
      continue;
    }
    const beforeRows = rowsById(table);
    const afterRows = rowsById(afterTable);
    assert.deepEqual([...afterRows.keys()], [...beforeRows.keys()]);
    for (const [id, row] of beforeRows) {
      if (id !== cardId) assert.deepEqual(afterRows.get(id), row, `card ${id} must be unchanged`);
    }
  }
}

async function rejectsCode(promise: Promise<unknown>, code: string): Promise<StorageError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof StorageError, `expected StorageError, got ${String(error)}`);
    assert.equal(error.code, code);
    assert.ok(error.message.length > 0);
    return error;
  }
  assert.fail(`expected rejection with ${code}`);
}

type FaultController = {
  db: SqlDatabase;
  failOnceOn(pattern: string): void;
  loseResponseAfterCommitOnce(): void;
};

function createFaultController(base: SqlDatabase): FaultController {
  let failOn: string | null = null;
  let loseAfterCommit = false;
  const db: SqlDatabase = {
    exec: (sql) => base.exec(sql),
    run: (sql, params) => base.run(sql, params),
    get: (sql, params) => base.get(sql, params),
    all: (sql, params) => base.all(sql, params),
    async transaction<T>(fn: (tx: SqlQueryExecutor) => Promise<T>): Promise<T> {
      const result = await base.transaction(async (tx) => {
        const guarded: SqlQueryExecutor = {
          exec: (sql) => tx.exec(sql),
          run: async (sql, params) => {
            if (failOn && sql.includes(failOn)) {
              failOn = null;
              throw new Error('temporary write failure');
            }
            return tx.run(sql, params);
          },
          get: (sql, params) => tx.get(sql, params),
          all: (sql, params) => tx.all(sql, params),
        };
        return fn(guarded);
      });
      if (loseAfterCommit) {
        loseAfterCommit = false;
        throw new Error('response lost after commit');
      }
      return result;
    },
    close: () => base.close?.(),
  };
  return {
    db,
    failOnceOn(pattern) {
      failOn = pattern;
    },
    loseResponseAfterCommitOnce() {
      loseAfterCommit = true;
    },
  };
}

async function openHarness(start = BASE) {
  const base = adaptTursoDatabase(await connect(':memory:'));
  const fault = createFaultController(base);
  let clock = start;
  const repo = createProjectRepository(fault.db, { now: () => clock });
  await repo.migrate();
  return {
    db: base,
    fault,
    repo,
    now: () => clock,
    setClock(value: number) {
      clock = value;
    },
    tick(delta = 1000) {
      clock += delta;
      return clock;
    },
    async close() {
      await base.close?.();
    },
  };
}

type Harness = Awaited<ReturnType<typeof openHarness>>;

async function seedDeck(
  h: Harness,
  options: { title?: string; count?: number; projectTitle?: string; basis?: string } = {},
) {
  const title = options.title ?? '牌组';
  const project = await h.repo.createProject({ title: options.projectTitle ?? '项目' });
  h.tick();
  const chapter = await h.repo.chapter(project.id, '第一章');
  h.tick();
  const saved = await h.repo.saveDeckTask(project.id, { chapter, title });
  const cards: Card[] = [];
  for (let index = 0; index < (options.count ?? 1); index += 1) {
    h.tick();
    cards.push(
      await h.repo.createCard(project.id, {
        deckId: saved.deckId,
        front: `${title}-正面-${index + 1}`,
        back: `${title}-背面-${index + 1}`,
        ...(options.basis ? { basis: options.basis } : {}),
      }),
    );
  }
  return {
    project,
    chapter,
    taskPointId: saved.taskPointId,
    deckId: saved.deckId,
    cards,
  };
}

async function rawCardRow(
  db: SqlDatabase,
  projectId: string,
  cardId: string,
): Promise<Record<string, unknown>> {
  const row = await db.get<Record<string, unknown>>(
    'SELECT * FROM cards WHERE project_id=? AND id=?',
    [projectId, cardId],
  );
  assert.ok(row);
  return row;
}

async function rawTaskRow(
  db: SqlDatabase,
  projectId: string,
  taskPointId: string,
): Promise<Record<string, unknown>> {
  const row = await db.get<Record<string, unknown>>(
    'SELECT * FROM task_points WHERE project_id=? AND id=?',
    [projectId, taskPointId],
  );
  assert.ok(row);
  return row;
}

async function workspaceCard(
  repo: ProjectRepository,
  projectId: string,
  cardId: string,
): Promise<Card> {
  const card = (await repo.workspace(projectId)).cards.find((item) => item.id === cardId);
  assert.ok(card);
  return card;
}

test('四档评分撤回精确恢复旧 due Date 毫秒、state/logs 与全库差分，任务点未自动完成时零改动', async () => {
  for (const rating of [1, 2, 3, 4]) {
    const h = await openHarness();
    try {
      const seed = await seedDeck(h, { count: 2, title: `牌组-${rating}` });
      const [target] = seed.cards;
      const beforeCard = await workspaceCard(h.repo, seed.project.id, target.id);
      const beforeRow = await rawCardRow(h.db, seed.project.id, target.id);
      const beforeAll = await fullSnapshot(h.db);

      h.tick(1234);
      const reviewAt = h.now();
      const reviewed = await h.repo.reviewCard(seed.project.id, target.id, rating);
      assert.ok(Object.isFrozen(reviewed.undo));
      assert.deepEqual(Object.keys(reviewed.undo as object), []);
      assert.equal(reviewed.card.updatedAt, reviewAt);
      assert.equal(reviewed.taskPointCompleted, null);
      assert.equal((await rawCardRow(h.db, seed.project.id, target.id)).logs_json !== beforeRow.logs_json, true);

      const undoAt = h.tick(5432);
      const undone = await h.repo.undoLastReview(seed.project.id, target.id, reviewed.undo);
      assert.equal(undone.undoneAt, undoAt);
      assert.equal(undone.card.updatedAt, undoAt);
      assert.ok(undone.card.schedule.due instanceof Date);
      assert.equal(undone.card.schedule.due.getTime(), beforeCard.schedule.due.getTime());
      assert.deepEqual({ ...undone.card, updatedAt: beforeCard.updatedAt }, beforeCard);
      assert.deepEqual(undone.deck, reviewed.deck);
      assert.equal(undone.taskPointRestored, null);

      const afterRow = await rawCardRow(h.db, seed.project.id, target.id);
      for (const column of ['due_at', 'reps', 'lapses', 'state_json', 'logs_json']) {
        assert.deepEqual(afterRow[column], beforeRow[column], `restore raw ${column}`);
      }
      assert.equal(Number(afterRow.updated_at), undoAt);
      const afterAll = await fullSnapshot(h.db);
      assertUndoSnapshots(beforeAll, afterAll, { cardId: target.id, undoAt, owned: false });
    } finally {
      await h.close();
    }
  }
});

test('多次评分与 Anki imported 历史：撤回只去掉最后一次并逐字保留旧日志与旧排期', async () => {
  const h = await openHarness();
  try {
    const seed = await seedDeck(h, { count: 2, title: '历史牌组' });
    const [multi] = seed.cards;
    await h.repo.reviewCard(seed.project.id, multi.id, 3);
    h.tick(2500);
    await h.repo.reviewCard(seed.project.id, multi.id, 2);
    h.tick(3500);
    const beforeThird = await workspaceCard(h.repo, seed.project.id, multi.id);
    const beforeThirdRow = await rawCardRow(h.db, seed.project.id, multi.id);
    h.tick(4500);
    const third = await h.repo.reviewCard(seed.project.id, multi.id, 4);
    assert.equal(third.card.reviews.length, 3);
    const undoAt = h.tick(5500);
    const undone = await h.repo.undoLastReview(seed.project.id, multi.id, third.undo);
    assert.equal(undone.card.reviews.length, 2);
    assert.deepEqual(undone.card.reviews, beforeThird.reviews);
    assert.deepEqual(undone.card.schedule, beforeThird.schedule);
    assert.equal(undone.card.updatedAt, undoAt);
    const afterRow = await rawCardRow(h.db, seed.project.id, multi.id);
    for (const column of ['due_at', 'reps', 'lapses', 'state_json', 'logs_json']) {
      assert.deepEqual(afterRow[column], beforeThirdRow[column], `raw ${column} must be word-for-word old`);
    }

    h.tick(1000);
    const importedDeck = await h.repo.saveDeckTask(seed.project.id, {
      chapter: seed.chapter,
      title: '导入历史牌组',
    });
    h.tick(1000);
    const importedReview: CardReviewLog = {
      rating: 3,
      state: State.Review,
      due: new Date(BASE - 5_000),
      stability: 2.5,
      difficulty: 4.25,
      elapsed_days: 1,
      last_elapsed_days: 0,
      scheduled_days: 2,
      learning_steps: 0,
      review: new Date(BASE - 10_000),
    };
    const imported = await h.repo.importCards(seed.project.id, importedDeck.deckId, [
      {
        front: '导入正面',
        back: '导入背面',
        schedule: {
          due: new Date(BASE + 123),
          stability: 2.5,
          difficulty: 4.25,
          elapsed_days: 1,
          scheduled_days: 2,
          reps: 1,
          lapses: 0,
          learning_steps: 0,
          state: State.Review,
          last_review: new Date(BASE - 10_000),
        },
        reviews: [importedReview],
      },
    ]);
    const importedCard = imported.cards[0];
    h.tick(2000);
    const beforeImportedRow = await rawCardRow(h.db, seed.project.id, importedCard.id);
    const beforeImportedCard = await workspaceCard(h.repo, seed.project.id, importedCard.id);
    assert.equal(beforeImportedCard.reviews.every((log) => log.imported === true), true);
    assert.equal(isCardReviewedInApp(beforeImportedCard), false);

    h.tick(3000);
    const importedReviewResult = await h.repo.reviewCard(seed.project.id, importedCard.id, 4);
    assert.equal(importedReviewResult.card.reviews.length, 2);
    assert.equal(importedReviewResult.taskPointCompleted?.id, importedDeck.taskPointId);
    const importedUndoAt = h.tick(4000);
    const importedUndone = await h.repo.undoLastReview(
      seed.project.id,
      importedCard.id,
      importedReviewResult.undo,
    );
    assert.equal(importedUndone.card.reviews.length, 1);
    assert.deepEqual(importedUndone.card.reviews, beforeImportedCard.reviews);
    assert.equal(importedUndone.card.reviews[0].imported, true);
    assert.equal(isCardReviewedInApp(importedUndone.card), false);
    assert.equal(importedUndone.card.updatedAt, importedUndoAt);
    assert.deepEqual(importedUndone.taskPointRestored, {
      id: importedDeck.taskPointId,
      completedAt: null,
      updatedAt: importedUndoAt,
    });
    const afterImportedRow = await rawCardRow(h.db, seed.project.id, importedCard.id);
    for (const column of ['due_at', 'reps', 'lapses', 'state_json', 'logs_json']) {
      assert.deepEqual(afterImportedRow[column], beforeImportedRow[column]);
    }
    const deck = (await h.repo.workspace(seed.project.id)).decks.find(
      (item) => item.id === importedDeck.deckId,
    );
    assert.equal(deckProgress(deck, (await h.repo.workspace(seed.project.id)).cards).reviewed, 0);
  } finally {
    await h.close();
  }
});

test('最后一张首次评分（含 Again）自动完成任务点，撤回恢复旧值，换档重评只追加一条日志并再次真实完成', async () => {
  const h = await openHarness();
  try {
    const seed = await seedDeck(h, { count: 1, title: '单卡牌组' });
    const [target] = seed.cards;
    const beforeAll = await fullSnapshot(h.db);
    const beforeCard = await workspaceCard(h.repo, seed.project.id, target.id);

    const firstAt = h.tick(1000);
    const first = await h.repo.reviewCard(seed.project.id, target.id, 1);
    assert.deepEqual(first.taskPointCompleted, { id: seed.taskPointId, completedAt: firstAt });
    assert.equal(first.card.reviews.length, 1);
    const firstTaskRow = await rawTaskRow(h.db, seed.project.id, seed.taskPointId);
    assert.equal(Number(firstTaskRow.completed), 1);
    assert.equal(Number(firstTaskRow.completed_at), firstAt);
    assert.equal(Number(firstTaskRow.updated_at), firstAt);

    const undo1At = h.tick(5000);
    const undone1 = await h.repo.undoLastReview(seed.project.id, target.id, first.undo);
    assert.deepEqual(undone1.taskPointRestored, {
      id: seed.taskPointId,
      completedAt: null,
      updatedAt: undo1At,
    });
    assert.equal(undone1.card.reviews.length, 0);
    assert.deepEqual(undone1.card.schedule, beforeCard.schedule);
    assertUndoSnapshots(beforeAll, await fullSnapshot(h.db), {
      cardId: target.id,
      taskPointId: seed.taskPointId,
      undoAt: undo1At,
      owned: true,
    });

    const beforeSecond = await fullSnapshot(h.db);
    const secondAt = h.tick(3000);
    const second = await h.repo.reviewCard(seed.project.id, target.id, 4);
    assert.deepEqual(second.taskPointCompleted, { id: seed.taskPointId, completedAt: secondAt });
    assert.equal(second.card.reviews.length, 1, 're-review appends one fresh log only');
    assert.equal(second.card.reviews[0].rating, 4);
    assert.equal(second.card.reviews[0].imported, undefined);
    const secondTaskRow = await rawTaskRow(h.db, seed.project.id, seed.taskPointId);
    assert.equal(Number(secondTaskRow.completed), 1);
    assert.equal(Number(secondTaskRow.completed_at), secondAt);
    assert.equal(Number(secondTaskRow.updated_at), secondAt);

    const undo2At = h.tick(4000);
    const undone2 = await h.repo.undoLastReview(seed.project.id, target.id, second.undo);
    assert.deepEqual(undone2.taskPointRestored, {
      id: seed.taskPointId,
      completedAt: null,
      updatedAt: undo2At,
    });
    assert.equal(undone2.card.reviews.length, 0);
    assertUndoSnapshots(beforeSecond, await fullSnapshot(h.db), {
      cardId: target.id,
      taskPointId: seed.taskPointId,
      undoAt: undo2At,
      owned: true,
    });

    // 旧行即使本来带有非空的 completed_at，也必须恢复原始值，而不是假设一定为 NULL。
    const legacy = await seedDeck(h, { count: 1, title: '旧完成时间牌组' });
    await h.db.run(
      'UPDATE task_points SET completed=0,completed_at=?,updated_at=? WHERE project_id=? AND id=?',
      [777, 888, legacy.project.id, legacy.taskPointId],
    );
    const legacyBefore = await fullSnapshot(h.db);
    h.tick(1000);
    const legacyReview = await h.repo.reviewCard(legacy.project.id, legacy.cards[0].id, 2);
    assert.equal(legacyReview.taskPointCompleted?.id, legacy.taskPointId);
    const legacyUndoAt = h.tick(2000);
    const legacyUndo = await h.repo.undoLastReview(
      legacy.project.id,
      legacy.cards[0].id,
      legacyReview.undo,
    );
    assert.deepEqual(legacyUndo.taskPointRestored, {
      id: legacy.taskPointId,
      completedAt: 777,
      updatedAt: legacyUndoAt,
    });
    const legacyTask = await rawTaskRow(h.db, legacy.project.id, legacy.taskPointId);
    assert.equal(Number(legacyTask.completed), 0);
    assert.equal(Number(legacyTask.completed_at), 777);
    assert.equal(Number(legacyTask.updated_at), legacyUndoAt);
    assertUndoSnapshots(legacyBefore, await fullSnapshot(h.db), {
      cardId: legacy.cards[0].id,
      taskPointId: legacy.taskPointId,
      undoAt: legacyUndoAt,
      owned: true,
    });
  } finally {
    await h.close();
  }
});

test('任务点已完成后撤销最后一张评分：不拥有任务点，连 updated_at 在内一列不改', async () => {
  const h = await openHarness();
  try {
    const seed = await seedDeck(h, { count: 2, title: '已完成任务点' });
    const [first, second] = seed.cards;
    await h.repo.reviewCard(seed.project.id, first.id, 3);
    h.tick(1000);
    const completed = await h.repo.reviewCard(seed.project.id, second.id, 3);
    assert.equal(completed.taskPointCompleted?.id, seed.taskPointId);
    const completionTime = completed.taskPointCompleted!.completedAt;
    const completedTaskRow = await rawTaskRow(h.db, seed.project.id, seed.taskPointId);

    h.tick(5000);
    const beforeLastReview = await fullSnapshot(h.db);
    const lastAt = h.tick(1000);
    const last = await h.repo.reviewCard(seed.project.id, second.id, 2);
    assert.equal(lastAt > completionTime, true);
    assert.equal(last.taskPointCompleted, null);
    const undoAt = h.tick(3000);
    const undone = await h.repo.undoLastReview(seed.project.id, second.id, last.undo);
    assert.equal(undone.taskPointRestored, null);
    assert.equal(undone.undoneAt, undoAt);
    assert.deepEqual(await rawTaskRow(h.db, seed.project.id, seed.taskPointId), completedTaskRow);
    assertUndoSnapshots(beforeLastReview, await fullSnapshot(h.db), {
      cardId: second.id,
      undoAt,
      owned: false,
    });
  } finally {
    await h.close();
  }
});

test('所属牌组或任务点原始行缺失时按 null 闭包处理，之后补出对应行会冲突', async () => {
  // 任务点原始行不存在：评分不自动完成，撤回不凭空创建或改写任务点。
  const missingTask = await openHarness();
  try {
    const seed = await seedDeck(missingTask, { count: 1, title: '缺任务点牌组' });
    await missingTask.db.run('DELETE FROM task_points WHERE project_id=? AND id=?', [
      seed.project.id,
      seed.taskPointId,
    ]);
    missingTask.tick(1000);
    const reviewed = await missingTask.repo.reviewCard(seed.project.id, seed.cards[0].id, 3);
    assert.equal(reviewed.taskPointCompleted, null);
    const beforeUndo = await fullSnapshot(missingTask.db);
    const undoAt = missingTask.tick(1000);
    const undone = await missingTask.repo.undoLastReview(
      seed.project.id,
      seed.cards[0].id,
      reviewed.undo,
    );
    assert.equal(undone.taskPointRestored, null);
    assert.equal(undone.undoneAt, undoAt);
    const afterUndo = await fullSnapshot(missingTask.db);
    assert.deepEqual(tableOf(beforeUndo, 'task_points').rows, []);
    assert.deepEqual(tableOf(afterUndo, 'task_points').rows, []);
    assertOnlyTargetCardChanged(beforeUndo, afterUndo, seed.cards[0].id);
  } finally {
    await missingTask.close();
  }

  // 所属牌组原始行不存在：牌组和任务点快照均为 null，撤回仍只恢复卡片语义列。
  const missingDeck = await openHarness();
  try {
    const seed = await seedDeck(missingDeck, { count: 1, title: '缺牌组牌组' });
    await missingDeck.db.run('DELETE FROM decks WHERE project_id=? AND id=?', [
      seed.project.id,
      seed.deckId,
    ]);
    missingDeck.tick(1000);
    const reviewed = await missingDeck.repo.reviewCard(seed.project.id, seed.cards[0].id, 2);
    assert.equal(reviewed.deck, null);
    assert.equal(reviewed.taskPointCompleted, null);
    const beforeUndo = await fullSnapshot(missingDeck.db);
    missingDeck.tick(1000);
    const undone = await missingDeck.repo.undoLastReview(
      seed.project.id,
      seed.cards[0].id,
      reviewed.undo,
    );
    assert.equal(undone.deck, null);
    assert.equal(undone.taskPointRestored, null);
    assertOnlyTargetCardChanged(beforeUndo, await fullSnapshot(missingDeck.db), seed.cards[0].id);
  } finally {
    await missingDeck.close();
  }

  // 评分时任务点行不存在，撤回前若补出同 id 的行，闭包不再是 null，必须冲突零写。
  const appearedTask = await openHarness();
  try {
    const seed = await seedDeck(appearedTask, { count: 1, title: '补出任务点牌组' });
    const original = await rawTaskRow(appearedTask.db, seed.project.id, seed.taskPointId);
    await appearedTask.db.run('DELETE FROM task_points WHERE project_id=? AND id=?', [
      seed.project.id,
      seed.taskPointId,
    ]);
    appearedTask.tick(1000);
    const reviewed = await appearedTask.repo.reviewCard(seed.project.id, seed.cards[0].id, 3);
    assert.equal(reviewed.taskPointCompleted, null);
    await appearedTask.db.run(
      `INSERT INTO task_points
       (id,project_id,chapter_id,title,task_type,source_id,material_json,completed,completed_at,sort_order,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        original.id as string,
        original.project_id as string,
        original.chapter_id as string,
        original.title as string,
        original.task_type as string,
        original.source_id as string | null,
        original.material_json as string | null,
        0,
        null,
        original.sort_order as number,
        original.created_at as number,
        original.updated_at as number,
      ],
    );
    const beforeUndo = await fullSnapshot(appearedTask.db);
    await rejectsCode(
      appearedTask.repo.undoLastReview(seed.project.id, seed.cards[0].id, reviewed.undo),
      'REVIEW_UNDO_CONFLICT',
    );
    assert.deepEqual(await fullSnapshot(appearedTask.db), beforeUndo);
  } finally {
    await appearedTask.close();
  }
});

test('单槽能力语义：伪造、序列化、跨实例、并发、二次和参数错均不可用且零写入；新评分替换旧 handle', async () => {
  const h = await openHarness();
  try {
    const seed = await seedDeck(h, { count: 2, title: '能力牌组' });
    const [a, b] = seed.cards;
    await h.repo.reviewCard(seed.project.id, a.id, 3);
    const reviewedSnapshot = await fullSnapshot(h.db);

    // 失败的评分不替换现有 handle。
    await assert.rejects(() => h.repo.reviewCard(seed.project.id, a.id, 9));
    assert.deepEqual(await fullSnapshot(h.db), reviewedSnapshot);

    // 先取得一个真实 handle，再用它做伪造/错误参数测试。
    h.tick(1000);
    const initial = await h.repo.reviewCard(seed.project.id, a.id, 2);
    const initialSnapshot = await fullSnapshot(h.db);
    const initialHandle = initial.undo;
    const forged: unknown[] = [
      {},
      Object.freeze({}),
      { ...initialHandle },
      JSON.parse(JSON.stringify(initialHandle)),
      structuredClone(initialHandle),
      null,
      undefined,
      'review-undo-handle',
    ];
    for (const handle of forged) {
      await rejectsCode(
        h.repo.undoLastReview(seed.project.id, a.id, handle as ReviewUndoHandle),
        'REVIEW_UNDO_UNAVAILABLE',
      );
      assert.deepEqual(await fullSnapshot(h.db), initialSnapshot);
    }

    // 每个仓储实例各自持有槽；另一实例不能消费本实例的 handle。
    const otherRepo = createProjectRepository(h.db, { now: h.now });
    await rejectsCode(
      otherRepo.undoLastReview(seed.project.id, a.id, initialHandle),
      'REVIEW_UNDO_UNAVAILABLE',
    );
    assert.deepEqual(await fullSnapshot(h.db), initialSnapshot);

    // 参数错是确定性 unavailable：不写 DB，并烧掉该 active handle。
    await rejectsCode(
      h.repo.undoLastReview(seed.project.id, b.id, initialHandle),
      'REVIEW_UNDO_UNAVAILABLE',
    );
    assert.deepEqual(await fullSnapshot(h.db), initialSnapshot);
    await rejectsCode(
      h.repo.undoLastReview(seed.project.id, a.id, initialHandle),
      'REVIEW_UNDO_UNAVAILABLE',
    );
    assert.deepEqual(await fullSnapshot(h.db), initialSnapshot);

    // 新评分成功才发布新 handle；随后并发两次只允许一次进入事务。
    h.tick(2000);
    const beforeConcurrentReview = await fullSnapshot(h.db);
    const concurrent = await h.repo.reviewCard(seed.project.id, a.id, 4);
    const concurrentAt = h.tick(5000);
    const results = await Promise.allSettled([
      h.repo.undoLastReview(seed.project.id, a.id, concurrent.undo),
      h.repo.undoLastReview(seed.project.id, a.id, concurrent.undo),
    ]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    const failures = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    assert.equal(failures.length, 1);
    assert.equal((failures[0].reason as StorageError).code, 'REVIEW_UNDO_UNAVAILABLE');
    const afterConcurrentUndo = await fullSnapshot(h.db);
    assertUndoSnapshots(beforeConcurrentReview, afterConcurrentUndo, {
      cardId: a.id,
      undoAt: concurrentAt,
      owned: false,
    });
    await rejectsCode(
      h.repo.undoLastReview(seed.project.id, a.id, concurrent.undo),
      'REVIEW_UNDO_UNAVAILABLE',
    );
    await rejectsCode(
      h.repo.undoLastReview(seed.project.id, a.id, initialHandle),
      'REVIEW_UNDO_UNAVAILABLE',
    );
    assert.deepEqual(await fullSnapshot(h.db), afterConcurrentUndo);

    // 评分 A 得 HA、评分 B 得 HB 后 HA 失效；撤回 HB 也不能链式撤回更早的 A。
    h.tick(1500);
    const secondReview = await h.repo.reviewCard(seed.project.id, b.id, 3);
    assert.equal(secondReview.taskPointCompleted?.id, seed.taskPointId);
    // 上一步只撤回了并发那次评分，A 更早的评分仍在，故 B 首次评分完成两卡任务点。
    h.tick(1500);
    const latest = await h.repo.reviewCard(seed.project.id, a.id, 2);
    const beforeReplacementUndo = await fullSnapshot(h.db);
    await rejectsCode(
      h.repo.undoLastReview(seed.project.id, b.id, secondReview.undo),
      'REVIEW_UNDO_UNAVAILABLE',
    );
    assert.deepEqual(await fullSnapshot(h.db), beforeReplacementUndo);
    const latestUndoAt = h.tick(2500);
    const latestUndo = await h.repo.undoLastReview(seed.project.id, a.id, latest.undo);
    assert.equal(latestUndo.undoneAt, latestUndoAt);
    assert.equal(latestUndo.taskPointRestored, null);
    // B 的评分未被链式撤回：B 仍在应用内已复习。
    const afterChainUndo = await fullSnapshot(h.db);
    assert.equal((await workspaceCard(h.repo, seed.project.id, b.id)).reviews.length, 1);
    await rejectsCode(
      h.repo.undoLastReview(seed.project.id, b.id, secondReview.undo),
      'REVIEW_UNDO_UNAVAILABLE',
    );
    assert.deepEqual(await fullSnapshot(h.db), afterChainUndo);

    // 正确 handle 配错卡片参数属于确定性 unavailable：零写 DB 且烧掉该 handle。
    h.tick(1000);
    const wrongParam = await h.repo.reviewCard(seed.project.id, a.id, 3);
    const beforeWrongParam = await fullSnapshot(h.db);
    await rejectsCode(
      h.repo.undoLastReview(seed.project.id, b.id, wrongParam.undo),
      'REVIEW_UNDO_UNAVAILABLE',
    );
    assert.deepEqual(await fullSnapshot(h.db), beforeWrongParam);
    await rejectsCode(
      h.repo.undoLastReview(seed.project.id, a.id, wrongParam.undo),
      'REVIEW_UNDO_UNAVAILABLE',
    );
    assert.deepEqual(await fullSnapshot(h.db), beforeWrongParam);
  } finally {
    await h.close();
  }
});

test('评分后的完整闭包被修改：真实方法与直接 SQL 冲突均整体回滚、烧掉 handle 且零库改动', async () => {
  type ConflictCase = {
    name: string;
    mutate: (h: Harness, seed: Awaited<ReturnType<typeof seedDeck>>) => Promise<void>;
  };
  const cases: ConflictCase[] = [
    {
      name: '编辑目标卡正面',
      async mutate(h, seed) {
        await h.repo.updateCard(seed.project.id, seed.cards[0].id, { front: '已改正面' });
      },
    },
    {
      name: '清空目标卡依据',
      async mutate(h, seed) {
        await h.repo.updateCard(seed.project.id, seed.cards[0].id, { basis: '' });
      },
    },
    {
      name: '暂停后再恢复仍留下新 updated_at',
      async mutate(h, seed) {
        h.tick(1000);
        await h.repo.suspendCard(seed.project.id, seed.cards[0].id, true);
        h.tick(1000);
        await h.repo.suspendCard(seed.project.id, seed.cards[0].id, false);
      },
    },
    {
      name: '删除目标卡',
      async mutate(h, seed) {
        await h.repo.deleteCard(seed.project.id, seed.cards[0].id);
      },
    },
    {
      name: '直接 SQL 改目标卡正文但不改 updated_at',
      async mutate(h, seed) {
        await h.db.run('UPDATE cards SET front=? WHERE project_id=? AND id=?', [
          '直接改正文',
          seed.project.id,
          seed.cards[0].id,
        ]);
      },
    },
    {
      name: '直接 SQL 改目标卡 FSRS/日志列',
      async mutate(h, seed) {
        await h.db.run('UPDATE cards SET logs_json=? WHERE project_id=? AND id=?', [
          '[]',
          seed.project.id,
          seed.cards[0].id,
        ]);
      },
    },
    {
      name: '同牌组新增卡片',
      async mutate(h, seed) {
        await h.repo.createCard(seed.project.id, {
          deckId: seed.deckId,
          front: '新增卡',
          back: '新增背面',
        });
      },
    },
    {
      name: '同牌组删除另一张卡',
      async mutate(h, seed) {
        await h.repo.deleteCard(seed.project.id, seed.cards[1].id);
      },
    },
    {
      name: '同牌组编辑另一张卡',
      async mutate(h, seed) {
        await h.repo.updateCard(seed.project.id, seed.cards[1].id, { back: '别卡背面已改' });
      },
    },
    {
      name: '同牌组暂停另一张卡',
      async mutate(h, seed) {
        await h.repo.suspendCard(seed.project.id, seed.cards[1].id, true);
      },
    },
    {
      name: '同牌组移出卡片',
      async mutate(h, seed) {
        h.tick();
        const otherDeck = await h.repo.saveDeckTask(seed.project.id, {
          chapter: seed.chapter,
          title: '另一个牌组',
        });
        await h.db.run('UPDATE cards SET deck_id=? WHERE project_id=? AND id=?', [
          otherDeck.deckId,
          seed.project.id,
          seed.cards[1].id,
        ]);
      },
    },
    {
      name: '同牌组移入卡片',
      async mutate(h, seed) {
        h.tick();
        const otherDeck = await h.repo.saveDeckTask(seed.project.id, {
          chapter: seed.chapter,
          title: '来源牌组',
        });
        h.tick();
        const otherCard = await h.repo.createCard(seed.project.id, {
          deckId: otherDeck.deckId,
          front: '来自他组',
          back: '来自他组背面',
        });
        await h.db.run('UPDATE cards SET deck_id=? WHERE project_id=? AND id=?', [
          seed.deckId,
          seed.project.id,
          otherCard.id,
        ]);
      },
    },
    {
      name: '另一仓库实例再次评分目标卡',
      async mutate(h, seed) {
        const secondRepo = createProjectRepository(h.db, { now: h.now });
        await secondRepo.reviewCard(seed.project.id, seed.cards[0].id, 4);
      },
    },
    {
      name: '另一仓库实例评分同牌组另一张卡',
      async mutate(h, seed) {
        const secondRepo = createProjectRepository(h.db, { now: h.now });
        await secondRepo.reviewCard(seed.project.id, seed.cards[1].id, 3);
      },
    },
    {
      name: '重命名牌组（同步改任务点）',
      async mutate(h, seed) {
        await h.repo.renameDeck(seed.project.id, seed.deckId, '牌组新名称');
      },
    },
    {
      name: '改任务点标题',
      async mutate(h, seed) {
        await h.db.run('UPDATE task_points SET title=? WHERE project_id=? AND id=?', [
          '任务改标题',
          seed.project.id,
          seed.taskPointId,
        ]);
      },
    },
    {
      name: '改任务点完成列与时间',
      async mutate(h, seed) {
        await h.db.run(
          'UPDATE task_points SET completed=1,completed_at=?,updated_at=? WHERE project_id=? AND id=?',
          [999, 999, seed.project.id, seed.taskPointId],
        );
      },
    },
    {
      name: '删除任务点',
      async mutate(h, seed) {
        await h.db.run('DELETE FROM task_points WHERE project_id=? AND id=?', [
          seed.project.id,
          seed.taskPointId,
        ]);
      },
    },
    {
      name: '删除牌组',
      async mutate(h, seed) {
        await h.repo.deleteDeck(seed.project.id, seed.deckId);
      },
    },
    {
      name: '删除章节（级联删除）',
      async mutate(h, seed) {
        await h.repo.removeNode(seed.project.id, seed.chapter);
      },
    },
    {
      name: '删除项目',
      async mutate(h, seed) {
        await h.repo.deleteProject(seed.project.id);
      },
    },
    {
      name: '只删除项目行保留子表',
      async mutate(h, seed) {
        await h.db.run('DELETE FROM projects WHERE id=?', [seed.project.id]);
      },
    },
  ];

  for (const item of cases) {
    const h = await openHarness();
    try {
      const seed = await seedDeck(h, {
        count: 3,
        title: '冲突牌组',
        basis: '原始依据',
      });
      h.tick(1000);
      const reviewed = await h.repo.reviewCard(seed.project.id, seed.cards[0].id, 3);
      await item.mutate(h, seed);
      const beforeUndo = await fullSnapshot(h.db);
      let caught: StorageError;
      try {
        caught = await rejectsCode(
          h.repo.undoLastReview(seed.project.id, seed.cards[0].id, reviewed.undo),
          'REVIEW_UNDO_CONFLICT',
        );
      } catch (error) {
        throw new Error(`${item.name}: ${String(error)}`);
      }
      assert.match(caught.message, /撤回/);
      assert.deepEqual(await fullSnapshot(h.db), beforeUndo, `${item.name}: transaction must roll back with zero writes`);
      await rejectsCode(
        h.repo.undoLastReview(seed.project.id, seed.cards[0].id, reviewed.undo),
        'REVIEW_UNDO_UNAVAILABLE',
      );
      assert.deepEqual(await fullSnapshot(h.db), beforeUndo, `${item.name}: burned handle retry must not write`);
    } finally {
      await h.close();
    }
  }
});

test('同仓储再次成功评分目标卡会替换旧 handle（旧 handle 不可用而非冲突），且失败不替换', async () => {
  const h = await openHarness();
  try {
    const seed = await seedDeck(h, { count: 2, title: '替换牌组' });
    const [a] = seed.cards;
    h.tick(1000);
    const first = await h.repo.reviewCard(seed.project.id, a.id, 3);
    h.tick(1000);
    const second = await h.repo.reviewCard(seed.project.id, a.id, 4);
    const afterSecond = await fullSnapshot(h.db);
    await rejectsCode(
      h.repo.undoLastReview(seed.project.id, a.id, first.undo),
      'REVIEW_UNDO_UNAVAILABLE',
    );
    assert.deepEqual(await fullSnapshot(h.db), afterSecond);
    await assert.rejects(() => h.repo.reviewCard(seed.project.id, a.id, 5));
    assert.deepEqual(await fullSnapshot(h.db), afterSecond, 'failed review leaves current handle and DB alone');
    const undoAt = h.tick(1000);
    const undone = await h.repo.undoLastReview(seed.project.id, a.id, second.undo);
    assert.equal(undone.undoneAt, undoAt);
    assert.equal(undone.card.reviews.length, 1);
    assert.equal(undone.card.reviews[0].rating, 3);
  } finally {
    await h.close();
  }
});

test('无关项目、其他牌组与项目改名不阻止撤回，且不覆盖外部修改', async () => {
  const h = await openHarness();
  try {
    const main = await seedDeck(h, { count: 2, title: '主牌组', projectTitle: '主项目' });
    const [target] = main.cards;
    const unrelated = await seedDeck(h, { count: 2, title: '别组', projectTitle: '其他项目' });

    h.tick(1000);
    const beforeReviewRow = await rawCardRow(h.db, main.project.id, target.id);
    const reviewed = await h.repo.reviewCard(main.project.id, target.id, 3);

    // 无关修改：改项目名、增加同项目另一牌组、改同项目其他牌组卡、改另一个项目的卡。
    h.tick(1000);
    await h.repo.renameProject(main.project.id, '主项目改名');
    h.tick(1000);
    const spare = await h.repo.saveDeckTask(main.project.id, {
      chapter: main.chapter,
      title: '无关新牌组',
    });
    h.tick(1000);
    const spareCard = await h.repo.createCard(main.project.id, {
      deckId: spare.deckId,
      front: '新组正面',
      back: '新组背面',
    });
    h.tick(1000);
    await h.repo.updateCard(main.project.id, spareCard.id, { front: '同项目别组改名' });
    h.tick(1000);
    await h.repo.suspendCard(unrelated.project.id, unrelated.cards[0].id, true);
    h.tick(1000);
    const unrelatedRepo = createProjectRepository(h.db, { now: h.now });
    await unrelatedRepo.reviewCard(unrelated.project.id, unrelated.cards[1].id, 1);

    const beforeUndo = await fullSnapshot(h.db);
    const undoAt = h.tick(2000);
    const undone = await h.repo.undoLastReview(main.project.id, target.id, reviewed.undo);
    assert.equal(undone.undoneAt, undoAt);
    assert.equal(undone.card.updatedAt, undoAt);
    const afterUndo = await fullSnapshot(h.db);
    assertOnlyTargetCardChanged(beforeUndo, afterUndo, target.id);
    const restoredRow = await rawCardRow(h.db, main.project.id, target.id);
    for (const column of ['due_at', 'reps', 'lapses', 'state_json', 'logs_json']) {
      assert.deepEqual(restoredRow[column], beforeReviewRow[column]);
    }
    assert.equal(Number(restoredRow.updated_at), undoAt);
    assert.equal((await h.repo.getProject(main.project.id))?.title, '主项目改名');
    assert.equal((await workspaceCard(h.repo, main.project.id, spareCard.id)).front, '同项目别组改名');
    assert.equal((await workspaceCard(h.repo, unrelated.project.id, unrelated.cards[0].id)).suspended, true);
  } finally {
    await h.close();
  }
});

test('临时事务错误整体回滚并释放 handle 可重试；提交响应丢失后重试冲突且不二次恢复', async () => {
  // 1) 卡片更新已执行、任务点更新临时失败：任务点和卡片都回滚，handle 保持可重试。
  const h1 = await openHarness();
  try {
    const seed = await seedDeck(h1, { count: 1, title: '临时失败牌组' });
    const [card] = seed.cards;
    const beforeReview = await fullSnapshot(h1.db);
    const reviewed = await h1.repo.reviewCard(seed.project.id, card.id, 3);
    const beforeUndo = await fullSnapshot(h1.db);
    h1.tick(1000);
    h1.fault.failOnceOn('UPDATE task_points SET completed=?,completed_at=?,updated_at=?');
    await assert.rejects(
      () => h1.repo.undoLastReview(seed.project.id, card.id, reviewed.undo),
      /temporary write failure/,
    );
    assert.deepEqual(await fullSnapshot(h1.db), beforeUndo, 'partial card update must roll back too');
    const retryAt = h1.tick(2000);
    const undone = await h1.repo.undoLastReview(seed.project.id, card.id, reviewed.undo);
    assert.equal(undone.undoneAt, retryAt);
    assert.deepEqual(undone.taskPointRestored, {
      id: seed.taskPointId,
      completedAt: null,
      updatedAt: retryAt,
    });
    assertUndoSnapshots(beforeReview, await fullSnapshot(h1.db), {
      cardId: card.id,
      taskPointId: seed.taskPointId,
      undoAt: retryAt,
      owned: true,
    });
  } finally {
    await h1.close();
  }

  // 2) 提交已成功但响应丢失：DB 已恢复，重试同 handle 必须冲突而不是再撤一次。
  const h2 = await openHarness();
  try {
    const seed = await seedDeck(h2, { count: 1, title: '响应丢失牌组' });
    const [card] = seed.cards;
    const reviewed = await h2.repo.reviewCard(seed.project.id, card.id, 2);
    h2.tick(1000);
    const commitAt = h2.now();
    h2.fault.loseResponseAfterCommitOnce();
    await assert.rejects(
      () => h2.repo.undoLastReview(seed.project.id, card.id, reviewed.undo),
      /response lost after commit/,
    );
    const committedState = await fullSnapshot(h2.db);
    const rowAfterCommit = await rawCardRow(h2.db, seed.project.id, card.id);
    assert.equal(Number(rowAfterCommit.updated_at), commitAt);

    h2.tick(3000);
    await rejectsCode(
      h2.repo.undoLastReview(seed.project.id, card.id, reviewed.undo),
      'REVIEW_UNDO_CONFLICT',
    );
    assert.deepEqual(await fullSnapshot(h2.db), committedState, 'retry conflict must not write a second time');
    const rowAfterConflict = await rawCardRow(h2.db, seed.project.id, card.id);
    assert.equal(Number(rowAfterConflict.updated_at), commitAt);
    await rejectsCode(
      h2.repo.undoLastReview(seed.project.id, card.id, reviewed.undo),
      'REVIEW_UNDO_UNAVAILABLE',
    );
    assert.deepEqual(await fullSnapshot(h2.db), committedState);
  } finally {
    await h2.close();
  }
});

test('撤回后 overview、Today、insights 与可导出 Anki 卡数据均回到评分前语义', async () => {
  const h = await openHarness(new Date(2026, 11, 16, 9, 0, 0, 0).getTime());
  try {
    const seed = await seedDeck(h, { count: 1, title: '派生牌组', projectTitle: '派生项目' });
    const [card] = seed.cards;
    const beforeNow = h.tick(1000);
    const beforeWorkspace = await h.repo.workspace(seed.project.id);
    const beforeExport = exportableProjectCards(beforeWorkspace.cards, beforeWorkspace.decks);
    const beforeOverview = await h.repo.getProjectOverview(seed.project.id);
    const beforeToday = await h.repo.getTodayReviewQueue();
    const beforeInsights = await h.repo.getLearningInsights('thisWeek');
    assert.ok(beforeOverview);
    assert.equal(beforeOverview.completedTasks, 0);
    assert.equal(beforeOverview.dueCardCount, 1);
    assert.equal(beforeToday.totalDue, 1);
    assert.equal(beforeToday.items[0].id, card.id);
    assert.equal(beforeToday.items[0].bucket, 'new');
    assert.equal(beforeInsights.review.totalReviews, 0);

    const reviewAt = h.tick(10_000);
    const reviewed = await h.repo.reviewCard(seed.project.id, card.id, 3);
    assert.equal(reviewed.taskPointCompleted?.id, seed.taskPointId);
    const afterReviewWorkspace = await h.repo.workspace(seed.project.id);
    const afterReviewOverview = await h.repo.getProjectOverview(seed.project.id);
    const afterReviewToday = await h.repo.getTodayReviewQueue();
    const afterReviewInsights = await h.repo.getLearningInsights('thisWeek');
    assert.ok(afterReviewOverview);
    assert.equal(afterReviewOverview.completedTasks, 1);
    assert.equal(afterReviewOverview.dueCardCount, 0);
    assert.equal(afterReviewToday.items.some((item) => item.id === card.id), false);
    assert.equal(afterReviewInsights.review.totalReviews, 1);
    assert.deepEqual(afterReviewInsights.review.ratings, {
      again: 0,
      hard: 0,
      good: 1,
      easy: 0,
    });
    assert.equal(
      exportableProjectCards(afterReviewWorkspace.cards, afterReviewWorkspace.decks)[0].reviews.length,
      1,
    );

    const undoAt = h.tick(20_000);
    const undone = await h.repo.undoLastReview(seed.project.id, card.id, reviewed.undo);
    assert.equal(undone.undoneAt, undoAt);
    const afterUndoWorkspace = await h.repo.workspace(seed.project.id);
    const afterUndoExport = exportableProjectCards(afterUndoWorkspace.cards, afterUndoWorkspace.decks);
    assert.deepEqual(afterUndoExport, beforeExport);
    assert.equal(afterUndoExport[0].reviews.length, 0);

    const afterUndoOverview = await h.repo.getProjectOverview(seed.project.id);
    assert.ok(afterUndoOverview);
    assert.equal(afterUndoOverview.completedTasks, beforeOverview.completedTasks);
    assert.equal(afterUndoOverview.dueCardCount, beforeOverview.dueCardCount);
    assert.equal(afterUndoOverview.totalTasks, beforeOverview.totalTasks);
    assert.equal(afterUndoOverview.sourceCount, beforeOverview.sourceCount);
    assert.equal(afterUndoOverview.chapterCount, beforeOverview.chapterCount);
    assert.equal(afterUndoOverview.recentActivityAt, undoAt);

    const afterUndoToday = await h.repo.getTodayReviewQueue();
    assert.equal(afterUndoToday.now, undoAt);
    assert.deepEqual(afterUndoToday.items, beforeToday.items);
    assert.equal(afterUndoToday.totalDue, beforeToday.totalDue);
    assert.equal(afterUndoToday.newCount, beforeToday.newCount);
    assert.equal(afterUndoToday.reviewCount, beforeToday.reviewCount);
    assert.equal(afterUndoToday.projectCount, beforeToday.projectCount);

    const afterUndoInsights = await h.repo.getLearningInsights('thisWeek');
    assert.deepEqual(afterUndoInsights.review, beforeInsights.review);
    assert.equal(afterUndoInsights.hasAnyActivity, beforeInsights.hasAnyActivity);
    assert.equal(afterUndoInsights.review.totalReviews, 0);
    assert.deepEqual(afterUndoInsights.review.ratings, {
      again: 0,
      hard: 0,
      good: 0,
      easy: 0,
    });
    assert.equal(reviewAt < undoAt && beforeNow < reviewAt, true);
  } finally {
    await h.close();
  }
});
