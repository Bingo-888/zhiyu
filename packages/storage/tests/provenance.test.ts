import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import {
  adaptTursoDatabase,
  createProjectRepository,
  type ProjectRepository,
  type SqlDatabase,
} from '../dist/index.js';

async function openRepository(clock: { value: number }) {
  const db = adaptTursoDatabase(await connect(':memory:'));
  const repo = createProjectRepository(db, { now: () => clock.value });
  await repo.migrate();
  return { db, repo };
}

async function seedBasics(repo: ProjectRepository, title: string) {
  const project = await repo.createProject({ title });
  const chapter = await repo.chapter(project.id, '第一章');
  const deck = await repo.saveDeckTask(project.id, { chapter, title: '摘录牌组' });
  return { project, chapter, deck };
}

async function snapshot(db: SqlDatabase): Promise<Record<string, unknown[]>> {
  const tables = [
    'schema_migrations',
    'projects',
    'chapters',
    'task_points',
    'sources',
    'decks',
    'cards',
    'quizzes',
    'quiz_questions',
    'quiz_submissions',
    'conversations',
    'messages',
    'annotations',
    'settings',
  ];
  const result: Record<string, unknown[]> = {};
  for (const table of tables) {
    result[table] = await db.all(`SELECT * FROM ${table} ORDER BY rowid`);
  }
  return result;
}

test('可用出处返回确切同项目摘录 id 与完整资料 DTO；普通/导入/错目标/无效参数稳定不可用', async () => {
  const clock = { value: new Date(2026, 11, 18, 9, 0, 0).getTime() };
  const { db, repo } = await openRepository(clock);
  try {
    const seeded = await seedBasics(repo, '高等数学');
    const other = await seedBasics(repo, '其他项目');
    const sourcePdf = await repo.importSource(seeded.project.id, async () => ({
      filename: '高等数学.pdf',
      size: 1234,
    }));
    clock.value += 1000;
    await repo.cover(seeded.project.id, sourcePdf, { pages: 320, author: '李老师', chapters: 7 }, 88);
    clock.value += 1000;
    await repo.progress(seeded.project.id, sourcePdf, 12, 23.5);
    clock.value += 1000;
    await repo.saveSourceSubtitles(seeded.project.id, sourcePdf, [
      { start: 0, end: 1.5, text: '第一段字幕' },
    ]);

    clock.value += 1000;
    const highlight = await repo.saveAnnotation(seeded.project.id, {
      sourceId: sourcePdf,
      kind: 'highlight',
      page: 2,
      chapter: '第一章 极限',
      quote: '高亮原文不应出现在出处结果里',
      color: 'yellow',
      percent: 20,
      rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.04 }],
    });
    const fromHighlight = await repo.createCardFromAnnotation(seeded.project.id, {
      annotationId: highlight.id,
      deckId: seeded.deck.deckId,
      front: '怎样理解函数极限？',
      back: '趋近过程的描述。',
      basis: '《高等数学》· 第 2 页',
    });
    assert.equal(fromHighlight.created, true);

    const workspaceSource = (await repo.workspace(seeded.project.id)).sources.find(
      (item) => item.id === sourcePdf,
    );
    assert.ok(workspaceSource);
    const available = await repo.getCardProvenance(seeded.project.id, fromHighlight.card.id);
    assert.equal(available.status, 'available');
    if (available.status === 'available') {
      assert.deepEqual(Object.keys(available).sort(), [
        'annotationId',
        'cardId',
        'projectId',
        'source',
        'status',
      ]);
      assert.equal(available.projectId, seeded.project.id);
      assert.equal(available.cardId, fromHighlight.card.id);
      assert.equal(available.annotationId, highlight.id);
      assert.deepEqual(available.source, workspaceSource, '应返回与 Workspace 完全一致的来源 DTO');
      assert.equal(available.source.id, sourcePdf);
      assert.equal(available.source.project_id, seeded.project.id);
      assert.equal(available.source.title, '高等数学.pdf');
      assert.equal(available.source.kind, 'pdf');
      assert.equal(available.source.filename, '高等数学.pdf');
      assert.equal(available.source.size_bytes, 1234);
      assert.equal(available.source.position, '12');
      assert.equal(available.source.percent, 23.5);
      assert.equal(available.source.thumb_state, 'ready');
      assert.equal(available.source.thumb_bytes, 88);
      assert.equal(available.source.created_at, workspaceSource.created_at);
      assert.equal(available.source.updated_at, workspaceSource.updated_at);
      assert.deepEqual(Object.keys(available.source).sort(), [
        'created_at',
        'filename',
        'id',
        'kind',
        'meta_json',
        'percent',
        'position',
        'project_id',
        'size_bytes',
        'subtitles_json',
        'thumb_bytes',
        'thumb_state',
        'title',
        'updated_at',
      ]);
      assert.deepEqual(JSON.parse(available.source.meta_json || '{}'), {
        pages: 320,
        author: '李老师',
        chapters: 7,
      });
      assert.deepEqual(JSON.parse(available.source.subtitles_json || '[]'), [
        { start: 0, end: 1.5, text: '第一段字幕' },
      ]);
      assert.equal(JSON.stringify(available).includes('高亮原文不应出现在出处结果里'), false);
      assert.equal('quote' in available, false);
      assert.equal('locator' in available, false);
    }

    const sourceBook = await repo.importSource(seeded.project.id, async () => ({
      filename: '线性代数.epub',
      size: 567,
    }));
    const note = await repo.saveAnnotation(seeded.project.id, {
      sourceId: sourceBook,
      kind: 'note',
      cfi: 'epubcfi(/6/4!/4/2/2,/1:0,/1:12)',
      chapter: '第二章 特征值',
      quote: '摘录句子',
      note: '笔记正文不应出现在出处结果里',
      percent: 40,
    });
    const fromNote = await repo.createCardFromAnnotation(seeded.project.id, {
      annotationId: note.id,
      deckId: seeded.deck.deckId,
      front: '特征值有哪些性质？',
      back: '来自笔记的答案。',
      basis: '《线性代数》· 第二章',
    });
    assert.equal(fromNote.created, true);
    const availableNote = await repo.getCardProvenance(seeded.project.id, fromNote.card.id);
    assert.equal(availableNote.status, 'available');
    if (availableNote.status === 'available') {
      assert.equal(availableNote.annotationId, note.id);
      assert.equal(availableNote.source.id, sourceBook);
      assert.equal(availableNote.source.kind, 'book');
      assert.equal(availableNote.source.filename, '线性代数.epub');
      assert.equal(JSON.stringify(availableNote).includes('笔记正文不应出现在出处结果里'), false);
    }

    const manual = await repo.createCard(seeded.project.id, {
      deckId: seeded.deck.deckId,
      front: '手写普通卡',
      back: '答案',
      basis: '《高等数学.pdf》· 第 2 页',
    });
    assert.deepEqual(await repo.getCardProvenance(seeded.project.id, manual.id), {
      status: 'unavailable',
      projectId: seeded.project.id,
      cardId: manual.id,
      reason: 'not-linked',
    });
    const imported = await repo.importCards(seeded.project.id, seeded.deck.deckId, [
      { front: 'Anki 导入卡', back: '答案' },
    ]);
    assert.deepEqual(await repo.getCardProvenance(seeded.project.id, imported.cards[0].id), {
      status: 'unavailable',
      projectId: seeded.project.id,
      cardId: imported.cards[0].id,
      reason: 'not-linked',
    });

    const otherCard = await repo.createCard(other.project.id, {
      deckId: other.deck.deckId,
      front: '别项目卡',
      back: '答案',
    });
    assert.deepEqual(await repo.getCardProvenance(other.project.id, fromHighlight.card.id), {
      status: 'unavailable',
      projectId: other.project.id,
      cardId: fromHighlight.card.id,
      reason: 'not-linked',
    });
    assert.deepEqual(await repo.getCardProvenance(seeded.project.id, otherCard.id), {
      status: 'unavailable',
      projectId: seeded.project.id,
      cardId: otherCard.id,
      reason: 'not-linked',
    });
    assert.deepEqual(await repo.getCardProvenance(seeded.project.id, 'missing-card'), {
      status: 'unavailable',
      projectId: seeded.project.id,
      cardId: 'missing-card',
      reason: 'not-linked',
    });
    assert.deepEqual(await repo.getCardProvenance('missing-project', fromHighlight.card.id), {
      status: 'unavailable',
      projectId: 'missing-project',
      cardId: fromHighlight.card.id,
      reason: 'not-linked',
    });
    assert.deepEqual(await repo.getCardProvenance(other.project.id, otherCard.id), {
      status: 'unavailable',
      projectId: other.project.id,
      cardId: otherCard.id,
      reason: 'not-linked',
    });
    assert.deepEqual(await repo.getCardProvenance('', fromHighlight.card.id), {
      status: 'unavailable',
      projectId: '',
      cardId: fromHighlight.card.id,
      reason: 'not-linked',
    });
    assert.deepEqual(await repo.getCardProvenance('   ', fromHighlight.card.id), {
      status: 'unavailable',
      projectId: '',
      cardId: fromHighlight.card.id,
      reason: 'not-linked',
    });
    assert.deepEqual(await repo.getCardProvenance(seeded.project.id, ''), {
      status: 'unavailable',
      projectId: seeded.project.id,
      cardId: '',
      reason: 'not-linked',
    });
    assert.deepEqual(
      await repo.getCardProvenance(null as unknown as string, fromHighlight.card.id),
      {
        status: 'unavailable',
        projectId: '',
        cardId: fromHighlight.card.id,
        reason: 'not-linked',
      },
    );
    assert.deepEqual(
      await repo.getCardProvenance(
        {
          toString() {
            throw new Error('不应读取非字符串参数');
          },
        } as unknown as string,
        { valueOf: () => fromHighlight.card.id } as unknown as string,
      ),
      { status: 'unavailable', projectId: '', cardId: '', reason: 'not-linked' },
    );

    for (const injected of ["' OR 1=1 --", `${seeded.project.id}' OR '1'='1`, 'x"; DROP TABLE cards; --']) {
      const result = await repo.getCardProvenance(injected, fromHighlight.card.id);
      assert.equal(result.status, 'unavailable');
      if (result.status === 'unavailable') assert.equal(result.reason, 'not-linked');
    }
    assert.equal((await repo.getCardProvenance(seeded.project.id, fromHighlight.card.id)).status, 'available');
  } finally {
    await db.close?.();
  }
});

test('删标注、换关联、失联、删来源与删卡后出处失效，卡片及 FSRS 历史保持不变', async () => {
  const clock = { value: new Date(2026, 11, 18, 10, 0, 0).getTime() };
  const { db, repo } = await openRepository(clock);
  try {
    const { project, deck } = await seedBasics(repo, '出处生命周期');
    const sourceA = await repo.importSource(project.id, async () => ({
      filename: '资料甲.pdf',
      size: 10,
    }));
    const sourceB = await repo.importSource(project.id, async () => ({
      filename: '资料乙.pdf',
      size: 20,
    }));
    clock.value += 1000;
    const annotationA = await repo.saveAnnotation(project.id, {
      sourceId: sourceA,
      kind: 'highlight',
      page: 1,
      quote: '甲的引文',
      color: 'yellow',
      percent: 10,
      rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.04 }],
    });
    const annotationB = await repo.saveAnnotation(project.id, {
      sourceId: sourceB,
      kind: 'note',
      page: 2,
      quote: '乙的引文',
      note: '乙的笔记',
      percent: 20,
      rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.04 }],
    });
    const converted = await repo.createCardFromAnnotation(project.id, {
      annotationId: annotationA.id,
      deckId: deck.deckId,
      front: '生命周期问题？',
      back: '生命周期答案。',
      basis: '《资料甲》',
    });
    assert.equal(converted.created, true);
    const cardId = converted.card.id;
    clock.value += 60_000;
    const reviewed = await repo.reviewCard(project.id, cardId, 3);
    const keptReviews = reviewed.card.reviews;
    const keptSchedule = reviewed.card.schedule;
    assert.equal(reviewed.card.reviews.length, 1);

    const keptAfter = async () => {
      const workspace = await repo.workspace(project.id);
      const card = workspace.cards.find((item) => item.id === cardId);
      assert.ok(card, '卡片不应被出处失效连带删除');
      assert.deepEqual(card.reviews, keptReviews, '复习历史不应被查询或删来源改写');
      assert.deepEqual(card.schedule, keptSchedule, 'FSRS 排程不应被查询或删来源改写');
      return card;
    };

    // 正常删除标注：先解除关系，卡片与排程仍在。
    await repo.deleteAnnotation(project.id, annotationA.id);
    assert.deepEqual(await repo.getCardProvenance(project.id, cardId), {
      status: 'unavailable',
      projectId: project.id,
      cardId,
      reason: 'not-linked',
    });
    let card = await keptAfter();
    assert.equal(card.sourceAnnotationId, undefined);

    // 换关联到同项目另一条摘录：立即解析到新的摘录与资料。
    await db.run('UPDATE cards SET source_annotation_id = ? WHERE project_id = ? AND id = ?', [
      annotationB.id,
      project.id,
      cardId,
    ]);
    let provenance = await repo.getCardProvenance(project.id, cardId);
    assert.equal(provenance.status, 'available');
    if (provenance.status === 'available') {
      assert.equal(provenance.annotationId, annotationB.id);
      assert.equal(provenance.source.id, sourceB);
      assert.equal(provenance.source.filename, '资料乙.pdf');
    }

    // 标注行失联（保留卡上指针）必须报告 removed，不能误开旧资料。
    await db.run('DELETE FROM annotations WHERE project_id = ? AND id = ?', [project.id, annotationB.id]);
    assert.deepEqual(await repo.getCardProvenance(project.id, cardId), {
      status: 'unavailable',
      projectId: project.id,
      cardId,
      reason: 'removed',
    });
    card = await keptAfter();
    assert.equal(card.sourceAnnotationId, annotationB.id, '测试夹具保留失联指针以覆盖防御路径');

    // 重新关联到来源 A，再走真实移除资料路径：连带解除关系但保留卡片。
    const annotationC = await repo.saveAnnotation(project.id, {
      sourceId: sourceA,
      kind: 'highlight',
      page: 3,
      quote: '丙的引文',
      color: 'blue',
      percent: 30,
      rects: [{ x: 0.1, y: 0.3, w: 0.2, h: 0.04 }],
    });
    await db.run('UPDATE cards SET source_annotation_id = ? WHERE project_id = ? AND id = ?', [
      annotationC.id,
      project.id,
      cardId,
    ]);
    assert.equal((await repo.getCardProvenance(project.id, cardId)).status, 'available');
    await repo.removeSource(project.id, sourceA);
    assert.deepEqual(await repo.getCardProvenance(project.id, cardId), {
      status: 'unavailable',
      projectId: project.id,
      cardId,
      reason: 'not-linked',
    });
    card = await keptAfter();
    assert.equal(card.sourceAnnotationId, undefined);

    await repo.deleteCard(project.id, cardId);
    assert.deepEqual(await repo.getCardProvenance(project.id, cardId), {
      status: 'unavailable',
      projectId: project.id,
      cardId,
      reason: 'not-linked',
    });
  } finally {
    await db.close?.();
  }
});

test('跨项目标注/资料与书签的坏关联全部阻断，不返回别项目资料；正常同项目关系仍可用', async () => {
  const clock = { value: new Date(2026, 11, 18, 11, 0, 0).getTime() };
  const { db, repo } = await openRepository(clock);
  try {
    const first = await seedBasics(repo, '项目一');
    const second = await seedBasics(repo, '项目二');
    const sourceFirst = await repo.importSource(first.project.id, async () => ({
      filename: '一.pdf',
      size: 1,
    }));
    const sourceSecond = await repo.importSource(second.project.id, async () => ({
      filename: '二.pdf',
      size: 2,
    }));
    const annotationFirst = await repo.saveAnnotation(first.project.id, {
      sourceId: sourceFirst,
      kind: 'highlight',
      page: 1,
      quote: '项目一的原文',
      color: 'green',
      percent: 10,
      rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.04 }],
    });
    const annotationSecond = await repo.saveAnnotation(second.project.id, {
      sourceId: sourceSecond,
      kind: 'highlight',
      page: 2,
      quote: '项目二的原文',
      color: 'pink',
      percent: 20,
      rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.04 }],
    });
    const card = await repo.createCard(first.project.id, {
      deckId: first.deck.deckId,
      front: '手工卡',
      back: '答案',
    });
    const link = (annotationId: string) =>
      db.run('UPDATE cards SET source_annotation_id = ? WHERE project_id = ? AND id = ?', [
        annotationId,
        first.project.id,
        card.id,
      ]);

    // 同项目卡手工指向别的项目摘录：即便另一项目确有该资料，也不能跨项目返回。
    await link(annotationSecond.id);
    assert.deepEqual(await repo.getCardProvenance(first.project.id, card.id), {
      status: 'unavailable',
      projectId: first.project.id,
      cardId: card.id,
      reason: 'removed',
    });
    assert.deepEqual(await repo.getCardProvenance(second.project.id, card.id), {
      status: 'unavailable',
      projectId: second.project.id,
      cardId: card.id,
      reason: 'not-linked',
    });

    // 本项目标注的 source_id 被手工指向别项目资料：同样阻断。
    const crossSourceAnnotation = await repo.saveAnnotation(first.project.id, {
      sourceId: sourceFirst,
      kind: 'note',
      page: 4,
      quote: '引用',
      note: '笔记',
      percent: 40,
      rects: [{ x: 0.1, y: 0.4, w: 0.2, h: 0.04 }],
    });
    await db.run('UPDATE annotations SET source_id = ? WHERE project_id = ? AND id = ?', [
      sourceSecond,
      first.project.id,
      crossSourceAnnotation.id,
    ]);
    await link(crossSourceAnnotation.id);
    assert.deepEqual(await repo.getCardProvenance(first.project.id, card.id), {
      status: 'unavailable',
      projectId: first.project.id,
      cardId: card.id,
      reason: 'removed',
    });

    // 关联到不存在的摘录或来源：不抛普通查无，稳定报告 removed。
    await link('missing-annotation');
    assert.deepEqual(await repo.getCardProvenance(first.project.id, card.id), {
      status: 'unavailable',
      projectId: first.project.id,
      cardId: card.id,
      reason: 'removed',
    });
    await link(crossSourceAnnotation.id);
    await db.run('UPDATE annotations SET source_id = ? WHERE project_id = ? AND id = ?', [
      'missing-source',
      first.project.id,
      crossSourceAnnotation.id,
    ]);
    assert.deepEqual(await repo.getCardProvenance(first.project.id, card.id), {
      status: 'unavailable',
      projectId: first.project.id,
      cardId: card.id,
      reason: 'removed',
    });

    // 书签不是可回查摘录，即使坏关联也不应打开。
    const bookmark = await repo.saveAnnotation(first.project.id, {
      sourceId: sourceFirst,
      kind: 'bookmark',
      page: 5,
      quote: '书签',
      percent: 50,
    });
    await link(bookmark.id);
    assert.deepEqual(await repo.getCardProvenance(first.project.id, card.id), {
      status: 'unavailable',
      projectId: first.project.id,
      cardId: card.id,
      reason: 'not-linked',
    });

    // 对照：项目二自己的真实关联仍正常可用，坏关联未污染其它项目。
    const validSecond = await repo.createCardFromAnnotation(second.project.id, {
      annotationId: annotationSecond.id,
      deckId: second.deck.deckId,
      front: '项目二的问题？',
      back: '项目二的答案。',
      basis: '《二.pdf》',
    });
    const validProvenance = await repo.getCardProvenance(second.project.id, validSecond.card.id);
    assert.equal(validProvenance.status, 'available');
    if (validProvenance.status === 'available') {
      assert.equal(validProvenance.annotationId, annotationSecond.id);
      assert.equal(validProvenance.source.id, sourceSecond);
      assert.equal(validProvenance.source.filename, '二.pdf');
    }
    for (const injected of ["' OR 1=1 --", 'second" OR "1"="1']) {
      const blocked = await repo.getCardProvenance(injected, validSecond.card.id);
      assert.equal(blocked.status, 'unavailable');
      if (blocked.status === 'unavailable') assert.equal(blocked.reason, 'not-linked');
    }
    assert.equal(
      (await repo.getCardProvenance(second.project.id, validSecond.card.id)).status,
      'available',
    );
  } finally {
    await db.close?.();
  }
});

test('出处回查只读：查询前后数据库快照、卡片排程、日志、任务点与笔记完全一致', async () => {
  const clock = { value: new Date(2026, 11, 18, 12, 0, 0).getTime() };
  const { db, repo } = await openRepository(clock);
  try {
    const { project, deck } = await seedBasics(repo, '只读核对');
    const source = await repo.importSource(project.id, async () => ({
      filename: '只读资料.pdf',
      size: 64,
    }));
    clock.value += 1000;
    await repo.cover(project.id, source, { pages: 100 }, 32);
    const annotation = await repo.saveAnnotation(project.id, {
      sourceId: source,
      kind: 'note',
      page: 8,
      quote: '原文引用内容',
      note: '不应被改写的笔记',
      percent: 18,
      rects: [{ x: 0.1, y: 0.3, w: 0.4, h: 0.05 }],
    });
    const converted = await repo.createCardFromAnnotation(project.id, {
      annotationId: annotation.id,
      deckId: deck.deckId,
      front: '只读核对问题？',
      back: '只读核对答案。',
      basis: '《只读资料》· 第 8 页',
    });
    const manual = await repo.createCard(project.id, {
      deckId: deck.deckId,
      front: '无关联卡',
      back: '答案',
      basis: '《只读资料》· 第 8 页',
    });
    clock.value += 60_000;
    await repo.reviewCard(project.id, converted.card.id, 3);
    const before = await snapshot(db);
    const workspacesBefore = await repo.workspace(project.id);

    const hit = await repo.getCardProvenance(project.id, converted.card.id);
    assert.equal(hit.status, 'available');
    const miss = await repo.getCardProvenance(project.id, manual.id);
    assert.deepEqual(miss, {
      status: 'unavailable',
      projectId: project.id,
      cardId: manual.id,
      reason: 'not-linked',
    });
    await repo.getCardProvenance(project.id, 'missing-card');
    await repo.getCardProvenance('', converted.card.id);
    await repo.getTodayReviewQueue();

    const after = await snapshot(db);
    assert.deepEqual(after, before, '只读查询不得改动任何表、排程、日志、任务点、笔记或项目时间');
    const workspacesAfter = await repo.workspace(project.id);
    assert.deepEqual(workspacesAfter.cards, workspacesBefore.cards);
    assert.deepEqual(workspacesAfter.tasks, workspacesBefore.tasks);
    assert.deepEqual(workspacesAfter.sources, workspacesBefore.sources);
  } finally {
    await db.close?.();
  }
});

test('真实数据库读取失败从 getCardProvenance 向上抛出，而不是伪报 unavailable', async () => {
  const clock = { value: 1000 };
  const { db, repo } = await openRepository(clock);
  try {
    const { project, deck } = await seedBasics(repo, '故障传播');
    const card = await repo.createCard(project.id, {
      deckId: deck.deckId,
      front: '卡',
      back: '答案',
    });
    await db.exec('DROP TABLE cards');
    await assert.rejects(
      () => repo.getCardProvenance(project.id, card.id),
      (error: unknown) =>
        error instanceof Error && /cards|no such table/i.test(error.message),
      '底层读取异常必须原样向上抛，供 UI 与普通关联失效区分',
    );
  } finally {
    await db.close?.();
  }
});
