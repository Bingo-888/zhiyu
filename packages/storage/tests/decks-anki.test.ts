import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from '@tursodatabase/database';
import initSqlJs from 'sql.js';
import {
  adaptTursoDatabase,
  cardDueLabel,
  cardDueState,
  createProjectRepository,
  deckComplete,
  deckProgress,
  dueCards,
  exportableProjectCards,
  exportApkgToDb,
  importAnkiToProject,
  importApkgFromDb,
  importedProjectCards,
  intervalLabel,
  packApkg,
  projectCardSignature,
  readAnkiText,
  reviewChoices,
  unpackApkg,
  validateAnkiImportTarget,
  writeAnkiText,
  type SqlDatabase,
  type SqlRow,
  type SqlRunResult,
  type SqlValue,
} from '../dist/index.js';

function createSqlJsSession(SQL: Awaited<ReturnType<typeof initSqlJs>>, initial?: Uint8Array) {
  const raw = new SQL.Database(initial);
  const execSql = (sql: string) => {
    raw.run(sql);
  };
  const db: SqlDatabase = {
    async exec(sql: string) {
      execSql(sql);
    },
    async run(sql: string, params: readonly SqlValue[] = []): Promise<SqlRunResult> {
      raw.run(sql, params as unknown[]);
      return { changes: raw.getRowsModified() };
    },
    async get<T extends SqlRow = SqlRow>(sql: string, params: readonly SqlValue[] = []): Promise<T | undefined> {
      const stmt = raw.prepare(sql, params as unknown[]);
      try {
        return stmt.step() ? (stmt.getAsObject() as T) : undefined;
      } finally {
        stmt.free();
      }
    },
    async all<T extends SqlRow = SqlRow>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
      const stmt = raw.prepare(sql, params as unknown[]);
      try {
        const rows: T[] = [];
        while (stmt.step()) rows.push(stmt.getAsObject() as T);
        return rows;
      } finally {
        stmt.free();
      }
    },
    async transaction<T>(fn: (tx: SqlDatabase) => Promise<T>): Promise<T> {
      raw.run('BEGIN');
      try {
        const result = await fn(db);
        raw.run('COMMIT');
        return result;
      } catch (error) {
        raw.run('ROLLBACK');
        throw error;
      }
    },
    close() {
      raw.close();
    },
  };
  return {
    db,
    exportBytes(): Uint8Array {
      return raw.export();
    },
  };
}

test('牌组任务点创建、改名同步与级联删除在真实 Turso 上持久化且无冗余卡片 ID 列表', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhiyu-deck-sync-'));
  const dbPath = join(dir, 'study.db');
  let db = adaptTursoDatabase(await connect(dbPath));
  let clock = 1000;
  const now = () => ++clock;
  try {
    const repo = createProjectRepository(db, { now });
    await repo.migrate();

    // 验证 decks 与 task_points 表不持久化冗余 card_ids 列
    const deckColumns = await db.all<{ name: string }>('PRAGMA table_info(decks)');
    assert.equal(deckColumns.some((c) => c.name.includes('card')), false);

    const { id: projectId } = await repo.createProject({ title: '词汇项目' });
    const ch1 = await repo.chapter(projectId, '第一章');
    const ch2 = await repo.chapter(projectId, '第二章');

    const created = await repo.saveDeckTask(projectId, { chapter: ch1, title: '核心词汇' });
    let ws = await repo.workspace(projectId);
    assert.equal(ws.tasks.length, 1);
    assert.equal(ws.tasks[0].task_type, 'deck');
    assert.equal(ws.tasks[0].title, '核心词汇');
    assert.equal(ws.decks.length, 1);
    assert.equal(ws.decks[0].id, created.deckId);
    assert.equal(ws.decks[0].taskPointId, created.taskPointId);
    assert.equal(ws.decks[0].title, '核心词汇');

    // 在任务点侧改名并移动到 ch2 -> 牌组同步改名
    await repo.saveDeckTask(projectId, { id: created.taskPointId, chapter: ch2, title: '高频词汇' });
    ws = await repo.workspace(projectId);
    assert.equal(ws.tasks[0].chapter_id, ch2);
    assert.equal(ws.tasks[0].title, '高频词汇');
    assert.equal(ws.decks[0].title, '高频词汇');

    // 在牌组侧改名 -> 任务点同步改名
    await repo.renameDeck(projectId, created.deckId, '精选词汇');
    ws = await repo.workspace(projectId);
    assert.equal(ws.tasks[0].title, '精选词汇');
    assert.equal(ws.decks[0].title, '精选词汇');

    // 建卡后删除牌组 -> 卡片、牌组与任务点级联删除
    await repo.createCard(projectId, { deckId: created.deckId, front: 'apple', back: '苹果' });
    await repo.deleteDeck(projectId, created.deckId);
    ws = await repo.workspace(projectId);
    assert.equal(ws.cards.length, 0);
    assert.equal(ws.decks.length, 0);
    assert.equal(ws.tasks.length, 0);

    // 建新牌组任务点后删章节 -> 级联删除牌组与卡片
    const second = await repo.saveDeckTask(projectId, { chapter: ch1, title: '第二组' });
    await repo.createCard(projectId, { deckId: second.deckId, front: 'book', back: '书' });
    await repo.removeNode(projectId, ch1);
    await db.close?.();
    db = adaptTursoDatabase(await connect(dbPath));
    const reopened = createProjectRepository(db, { now });
    ws = await reopened.workspace(projectId);
    assert.equal(ws.chapters.length, 1);
    assert.equal(ws.decks.length, 0);
    assert.equal(ws.cards.length, 0);
    assert.equal(ws.tasks.length, 0);
  } finally {
    await db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('抽认卡 CRUD、依据修正/清空、FSRS 四档评分推进与牌组完成判定', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhiyu-fsrs-'));
  const dbPath = join(dir, 'study.db');
  let db = adaptTursoDatabase(await connect(dbPath));
  let clock = Date.parse('2026-06-01T00:00:00.000Z');
  const now = () => clock;
  try {
    const repo = createProjectRepository(db, { now });
    await repo.migrate();
    const { id: projectId } = await repo.createProject({ title: '高数' });
    const ch = await repo.chapter(projectId, '极限');
    const { deckId, taskPointId } = await repo.saveDeckTask(projectId, { chapter: ch, title: '极限概念' });

    // AI 批量建卡带依据，手动建卡无依据
    const batch = await repo.createManyCards(projectId, {
      taskPointId,
      cards: [{ front: '什么是极限？', back: '无限趋近的值', basis: '第 12 页' }],
    });
    assert.equal(batch.cards.length, 1);
    assert.equal(batch.cards[0].basis, '第 12 页');

    const manual = await repo.createCard(projectId, { deckId, front: 'ε-δ 定义', back: '任意小正数' });
    const third = await repo.createCard(projectId, { deckId, front: '夹逼定理', back: '两边趋同' });

    // 修正依据再清空依据
    const rebased = await repo.updateCard(projectId, batch.cards[0].id, { basis: ' 第 13 页 ' });
    assert.equal(rebased.basis, '第 13 页');
    const cleared = await repo.updateCard(projectId, batch.cards[0].id, { basis: '   ' });
    assert.equal(cleared.basis, undefined);

    // 暂停第三张卡并校验暂停状态与复习拒绝
    await repo.suspendCard(projectId, third.id, true);
    let ws = await repo.workspace(projectId);
    const suspendedCard = ws.cards.find((c) => c.id === third.id)!;
    assert.equal(cardDueState(suspendedCard, new Date(clock)), 'suspended');
    assert.equal(cardDueLabel(suspendedCard, new Date(clock)), '已暂停');
    await assert.rejects(() => repo.reviewCard(projectId, third.id, 3), /暂停/);

    // 预览四档选项并复习前两张
    const choices = reviewChoices(ws.cards.find((c) => c.id === manual.id)!, new Date(clock));
    assert.ok(choices[1].card.due <= choices[4].card.due);
    assert.ok(intervalLabel(choices[4].card.due, new Date(clock)).length > 0);

    clock += 1000;
    const r1 = await repo.reviewCard(projectId, batch.cards[0].id, 3);
    assert.equal(r1.card.reviews.length, 1);
    assert.equal(r1.card.schedule.reps, 1);
    assert.equal(r1.taskPointCompleted, null);

    clock += 1000;
    const r2 = await repo.reviewCard(projectId, manual.id, 4);
    assert.equal(r2.taskPointCompleted, null, '仍有暂停且未复习的卡片，不能完成任务点');

    // 恢复第三张卡并复习，全部卡片均有复习记录 -> 任务点自动完成
    await repo.suspendCard(projectId, third.id, false);
    clock += 1000;
    const r3 = await repo.reviewCard(projectId, third.id, 3);
    assert.equal(r3.taskPointCompleted?.id, taskPointId);
    assert.equal(r3.taskPointCompleted?.completedAt, clock);

    // 重开数据库验证调度推进、到期筛选与完成状态持久化
    await db.close?.();
    db = adaptTursoDatabase(await connect(dbPath));
    const reopened = createProjectRepository(db, { now });
    ws = await reopened.workspace(projectId);
    assert.equal(ws.done, 1);
    assert.equal(dueCards(ws.cards, new Date(clock)).length, 0);
    assert.equal(deckComplete(ws.decks[0], ws.cards), true);
    assert.deepEqual(deckProgress(ws.decks[0], ws.cards), { total: 3, reviewed: 3, percent: 100 });
  } finally {
    await db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Anki .apkg 与 .tsv 在真实 Turso 和 sql.js 间双向往返，保留状态与历史且不自动完成任务点', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhiyu-anki-rt-'));
  const appDbPath = join(dir, 'app.db');
  const exportDbPath = join(dir, 'export.db');
  const importDbPath = join(dir, 'import.db');
  const db = adaptTursoDatabase(await connect(appDbPath));
  const nowDate = new Date('2026-06-01T00:00:00.000Z');
  let clock = nowDate.getTime();
  try {
    const repo = createProjectRepository(db, { now: () => clock });
    await repo.migrate();
    const { id: projectId } = await repo.createProject({ title: '英语' });
    const ch = await repo.chapter(projectId, '第一单元');
    const src = await repo.saveDeckTask(projectId, { chapter: ch, title: '源牌组' });

    const c1 = await repo.createCard(projectId, { deckId: src.deckId, front: '2 < 4？', back: '是，2 < 4\n等价于 4 > 2' });
    const c2 = await repo.createCard(projectId, { deckId: src.deckId, front: 'pause', back: '暂停' });
    clock += 1000;
    await repo.reviewCard(projectId, c1.id, 4);
    await repo.suspendCard(projectId, c2.id, true);

    let ws = await repo.workspace(projectId);
    const exportable = exportableProjectCards(ws.cards, ws.decks);

    // 1. Turso 导出 .apkg -> Web sql.js 解析
    const tursoExportDb = adaptTursoDatabase(await connect(exportDbPath));
    await exportApkgToDb(tursoExportDb, exportable, nowDate);
    await tursoExportDb.all('PRAGMA wal_checkpoint(TRUNCATE)');
    await tursoExportDb.close?.();
    const fs = await import('node:fs');
    const apkgFromTurso = packApkg(fs.readFileSync(exportDbPath));

    const SQL = await initSqlJs();
    const webImportSession = createSqlJsSession(SQL, unpackApkg(apkgFromTurso));
    const parsedByWeb = await importApkgFromDb(webImportSession.db, nowDate);
    webImportSession.db.close?.();
    assert.equal(parsedByWeb.length, 2);
    const webC1 = parsedByWeb.find((c) => c.front === '2 < 4？')!;
    const webC2 = parsedByWeb.find((c) => c.front === 'pause')!;
    assert.equal(webC1.deck, '源牌组');
    assert.equal(webC1.reviews.length, 1);
    assert.equal(webC1.reviews[0].rating, 4);
    assert.equal(webC2.suspended, true);

    // 2. Web sql.js 导出 .apkg -> Turso 解析并导入新牌组（校验去重与不完成任务点）
    const webExportSession = createSqlJsSession(SQL);
    await exportApkgToDb(webExportSession.db, exportable, nowDate);
    const apkgFromWeb = packApkg(webExportSession.exportBytes());
    webExportSession.db.close?.();

    fs.writeFileSync(importDbPath, unpackApkg(apkgFromWeb));
    const tursoImportDb = adaptTursoDatabase(await connect(importDbPath));
    const parsedByTurso = await importApkgFromDb(tursoImportDb, nowDate);
    await tursoImportDb.close?.();

    const dst = await repo.saveDeckTask(projectId, { chapter: ch, title: '目标牌组' });
    const mapped = importedProjectCards(parsedByTurso, []);
    assert.equal(mapped.duplicates, 0);
    await repo.importCards(projectId, dst.deckId, mapped.cards);

    ws = await repo.workspace(projectId);
    const dstTask = ws.tasks.find((t) => t.id === dst.taskPointId)!;
    assert.equal(Number(dstTask.completed), 0, '导入的 Anki 历史不能自动完成牌组任务点');

    const dstCards = ws.cards.filter((c) => c.deckId === dst.deckId);
    assert.equal(dstCards.length, 2);
    assert.equal(dstCards.find((c) => c.front === 'pause')?.suspended, true);
    assert.equal(dstCards.find((c) => c.front === '2 < 4？')?.reviews.length, 1);

    // 再次导入同一批：按 ankiKey 去重
    const dupCheck = importedProjectCards(parsedByTurso, dstCards);
    assert.equal(dupCheck.cards.length, 0);
    assert.equal(dupCheck.duplicates, 2);

    // 正反面去重签名验证（源牌组中的手建卡无 ankiKey）
    const srcCards = ws.cards.filter((c) => c.deckId === src.deckId);
    assert.equal(projectCardSignature(srcCards[0]).startsWith('qa:'), true);
    const sameDeckDup = importedProjectCards(parsedByTurso, srcCards);
    assert.equal(sameDeckDup.cards.length, 0);
    assert.equal(sameDeckDup.duplicates, 2);

    // 3. TSV 往返保留正反面、牌组与标签
    const tsv = writeAnkiText([
      { ...exportable[0], tags: ['重点', '代数'] },
    ]);
    const parsedTsv = readAnkiText(tsv, '默认');
    assert.equal(parsedTsv.length, 1);
    assert.equal(parsedTsv[0].front, exportable[0].front);
    assert.equal(parsedTsv[0].back, exportable[0].back);
    assert.equal(parsedTsv[0].deck, '源牌组');
    assert.deepEqual(parsedTsv[0].tags, ['重点', '代数']);

    // 4. 导入含复习历史的卡片不会直接完成任务点；即使牌组中其他卡片被复习，仍须所有卡片均经过应用内实际复习才完成
    const manualInDst = await repo.createCard(projectId, { deckId: dst.deckId, front: '手建卡', back: '背面' });
    clock += 10000;
    const pausedCard = dstCards.find((c) => c.front === 'pause')!;
    await repo.suspendCard(projectId, pausedCard.id, false);
    clock += 1000;
    await repo.reviewCard(projectId, pausedCard.id, 3);
    clock += 1000;
    const afterManualOnly = await repo.reviewCard(projectId, manualInDst.id, 3);
    assert.equal(afterManualOnly.taskPointCompleted, null, '仅有导入历史的卡片尚未在应用内复习，不能完成任务点');

    clock += 1000;
    const importedReviewCard = dstCards.find((c) => c.front === '2 < 4？')!;
    const completed = await repo.reviewCard(projectId, importedReviewCard.id, 3);
    assert.equal(completed.taskPointCompleted?.id, dst.taskPointId);

    // 5. 按文件内牌组名称自动创建/匹配多牌组导入
    const multi = await repo.importAnkiByDecks(projectId, ch, [
      { front: '多1', back: '答1', deck: '新分组甲' },
      { front: '多2', back: '答2', deck: '新分组乙' },
      { front: '手建卡', back: '背面', deck: '目标牌组' },
    ]);
    assert.equal(multi.imported, 2);
    assert.equal(multi.duplicates, 1);
    assert.equal(multi.decksCreated, 2);

    // 6. 项目级联删除清理 decks 与 cards
    const summary = await repo.getProjectDeletionSummary(projectId);
    assert.equal(summary.counts.decks, 4);
    assert.equal(summary.counts.cards, 7);
    await repo.deleteProject(projectId);
    assert.equal((await db.all('SELECT id FROM decks WHERE project_id=?', [projectId])).length, 0);
    assert.equal((await db.all('SELECT id FROM cards WHERE project_id=?', [projectId])).length, 0);
  } finally {
    await db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('边界校验：批量建卡去重、cloze 解析与无效输入拒绝', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const repo = createProjectRepository(db, { now: () => 5000 });
    await repo.migrate();
    const { id: projectId } = await repo.createProject({ title: '校验' });
    const ch = await repo.chapter(projectId, '第一章');
    const { taskPointId, deckId } = await repo.saveDeckTask(projectId, { chapter: ch, title: '牌组' });

    // createManyCards 批内与批间去重，缺依据拒绝
    await assert.rejects(
      () => repo.createManyCards(projectId, { taskPointId, cards: [{ front: 'Q', back: 'A', basis: ' ' }] }),
      /依据/,
    );
    const res1 = await repo.createManyCards(projectId, {
      taskPointId,
      cards: [
        { front: 'Q1', back: 'A1', basis: '第 1 页' },
        { front: 'Q1', back: 'A1', basis: '第 1 页' },
      ],
    });
    assert.equal(res1.cards.length, 1);
    assert.equal(res1.skipped, 1);

    // updateCard 空改报错
    await assert.rejects(() => repo.updateCard(projectId, res1.cards[0].id, { front: 'Q1' }), /修改/);

    // deleteCard 正常删除
    await repo.deleteCard(projectId, res1.cards[0].id);
    assert.equal((await repo.workspace(projectId)).cards.length, 0);

    // 空牌组或仅含未复习暂停卡不完成任务点
    await repo.createCard(projectId, { deckId, front: 'Q2', back: 'A2' });
    const ws = await repo.workspace(projectId);
    assert.equal(deckComplete(ws.decks[0], ws.cards), false);

    // Cloze 与 HTML 清洗在 SQLite 中往返
    const SQL = await initSqlJs();
    const session = createSqlJsSession(SQL);
    await session.db.exec(`
      CREATE TABLE col (id integer primary key, crt integer, decks text, models text);
      CREATE TABLE notes (id integer primary key, guid text, mid integer, tags text, flds text);
      CREATE TABLE cards (id integer primary key, nid integer, did integer, ord integer, type integer, queue integer, due integer, odue integer, odid integer);
      CREATE TABLE revlog (id integer primary key, cid integer, ease integer);
    `);
    await session.db.run('INSERT INTO col VALUES (1, 1000, ?, ?)', [
      JSON.stringify({ 1: { name: 'ClozeDeck' } }),
      JSON.stringify({ 10: { type: 1 } }),
    ]);
    await session.db.run('INSERT INTO notes VALUES (100, ?, 10, ?, ?)', [
      'guid-cloze',
      ' tag1 ',
      '{{c1::牛顿::物理学家}}发现了万有引力\x1f补充说明',
    ]);
    await session.db.run('INSERT INTO cards VALUES (200, 100, 1, 0, 0, 0, 1, 0, 0)');
    const parsed = await importApkgFromDb(session.db, new Date(5000));
    session.db.close?.();
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].front, '[物理学家]发现了万有引力');
    assert.equal(parsed[0].back, '牛顿发现了万有引力\n\n补充说明');
    assert.equal(parsed[0].deck, 'ClozeDeck');
    assert.deepEqual(parsed[0].tags, ['tag1']);
  } finally {
    await db.close?.();
  }
});

test('Anki 导入校验与分牌组/单牌组去重导入返回一致状态文案', async () => {
  assert.equal(validateAnkiImportTarget({ destination: 'new', title: ' ', chapterId: 'c1' }).ok, false);
  assert.equal(validateAnkiImportTarget({ destination: 'byDeck', title: '', chapterId: '' }).ok, false);
  assert.equal(validateAnkiImportTarget({ destination: 'byDeck', title: '', chapterId: 'c1' }).ok, true);

  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const repo = createProjectRepository(db, { now: () => 6000 });
    await repo.migrate();
    const { id: projectId } = await repo.createProject({ title: '导入汇总' });
    const chapterId = await repo.chapter(projectId, '第一章');

    const created = await importAnkiToProject(repo, {
      projectId,
      chapterId,
      destination: 'new',
      title: '英语牌组',
      parsed: [
        { front: 'apple', back: '苹果' },
        { front: 'apple', back: '苹果' },
      ],
      existingCards: [],
    });
    assert.equal(created.imported, 1);
    assert.equal(created.duplicates, 1);
    assert.match(created.status, /已导入 1 张卡片，跳过 1 张重复卡片/);

    const ws = await repo.workspace(projectId);
    const byDeck = await importAnkiToProject(repo, {
      projectId,
      chapterId,
      destination: 'byDeck',
      title: '',
      parsed: [
        { front: 'apple', back: '苹果', deck: '英语牌组' },
        { front: 'banana', back: '香蕉', deck: '水果牌组' },
      ],
      existingCards: ws.cards,
    });
    assert.equal(byDeck.imported, 1);
    assert.equal(byDeck.duplicates, 1);
    assert.equal(byDeck.decksCreated, 1);
    assert.match(byDeck.status, /已导入 1 张卡片（新建 1 个牌组），跳过 1 张重复卡片/);
  } finally {
    await db.close?.();
  }
});
