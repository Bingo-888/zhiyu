import {
  type SqlDatabase,
  createProjectRepository,
  DEFAULT_MIGRATIONS,
  MAX_PROJECT_TITLE_LENGTH,
  runMigrations,
  validateProjectTitle,
  type Migration,
} from '../dist/index.js';


interface Assertions {
  equal(actual: unknown, expected: unknown, message?: string): void;
  deepEqual(actual: unknown, expected: unknown): void;
  ok(value: unknown, message?: string): void;
  rejects(action: () => Promise<unknown>, pattern?: RegExp): Promise<void>;
}

export function storageContract(
  test: (name: string, run: () => Promise<void>) => void,
  assert: Assertions,
  openTempDb: () => Promise<{ db: SqlDatabase; reopen(): Promise<SqlDatabase>; cleanup(): Promise<void> }>,
) {
  test('版本化 SQL 迁移在真实 Turso 实例上完成建表、幂等重跑、升级与失败回滚', async () => {
    const { db, reopen, cleanup } = await openTempDb();
    try {
      const expectedVersions = DEFAULT_MIGRATIONS.map((migration) => migration.version);
      const applied1 = await runMigrations(db, DEFAULT_MIGRATIONS, () => 1000);
      assert.deepEqual(applied1, expectedVersions);

      // 幂等重跑不应重复执行已应用的迁移
      const applied2 = await runMigrations(db, DEFAULT_MIGRATIONS, () => 2000);
      assert.deepEqual(applied2, []);

      const tables = await db.all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      );
      const tableNames = tables.map((row) => row.name);
      for (const expected of [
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
      ]) {
        assert.ok(tableNames.includes(expected), `缺少表 ${expected}`);
      }

      // 模拟版本升级到下一版本，以及失败的再下一版本事务回滚
      const nextVersion = Math.max(0, ...expectedVersions) + 1;
      const brokenVersion = nextVersion + 1;
      const upgradeAndBroken: Migration[] = [
        ...DEFAULT_MIGRATIONS,
        {
          version: nextVersion,
          name: 'add_test_flag',
          statements: ['ALTER TABLE projects ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0'],
        },
        {
          version: brokenVersion,
          name: 'broken_migration',
          statements: [
            'CREATE TABLE should_rollback (id TEXT PRIMARY KEY)',
            'THIS IS INVALID SQL SYNTAX',
          ],
        },
      ];

      await assert.rejects(() => runMigrations(db, upgradeAndBroken, () => 3000));

      // 合法升级应成功保留，失败迁移应完整回滚（既无表也无迁移记录）
      const versions = await db.all<{ version: number; name: string }>(
        'SELECT version, name FROM schema_migrations ORDER BY version',
      );
      assert.deepEqual(versions.map((v) => v.version), [...expectedVersions, nextVersion]);

      const afterRollbackTables = await db.all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'should_rollback'",
      );
      assert.equal(afterRollbackTables.length, 0);

      // 重新打开同一数据库文件应保留迁移版本与列
      await db.close?.();
      const reopened = await reopen();
      const repo = createProjectRepository(reopened);
      await repo.migrate();
      const reopenedVersions = await reopened.all<{ version: number }>(
        'SELECT version FROM schema_migrations ORDER BY version',
      );
      assert.deepEqual(reopenedVersions.map((v) => v.version), [...expectedVersions, nextVersion]);
      await reopened.close?.();
    } finally {
      await cleanup();
    }
  });

  test('项目标题校验与 CRUD 持久化（创建、查询、改名与重开保留）', async () => {
    assert.equal(MAX_PROJECT_TITLE_LENGTH, 120);
    assert.deepEqual(validateProjectTitle('   '), { ok: false, code: 'INVALID_TITLE', error: '请输入项目名称' });
    assert.deepEqual(validateProjectTitle('a'.repeat(121)), {
      ok: false,
      code: 'INVALID_TITLE',
      error: '项目名称不能超过 120 个字',
    });
    assert.deepEqual(validateProjectTitle('  线性代数  '), { ok: true, title: '线性代数' });

    let clock = 1000;
    const { db, reopen, cleanup } = await openTempDb();
    try {
      const repo = createProjectRepository(db, { now: () => ++clock });
      await repo.migrate();

      assert.deepEqual(await repo.listProjects(), []);

      await assert.rejects(() => repo.createProject({ title: '  ' }), /请输入项目名称/);

      const first = await repo.createProject({ title: '  线性代数  ' });
      assert.equal(first.title, '线性代数');
      assert.equal(first.permissionMode, 'confirm');
      assert.ok(first.id.length > 0);

      const second = await repo.createProject({ title: '英语精读' });
      const listBeforeRename = await repo.listProjects();
      assert.deepEqual(listBeforeRename.map((item) => item.id), [second.id, first.id]);

      const renamed = await repo.renameProject(first.id, '  高等代数  ');
      assert.equal(renamed.title, '高等代数');
      assert.ok(renamed.updatedAt > first.updatedAt);

      await assert.rejects(() => repo.renameProject('missing-id', '新名称'), /找不到指定的项目/);
      await assert.rejects(() => repo.renameProject(first.id, ''), /请输入项目名称/);

      await db.close?.();
      const reopenedRaw = await reopen();
      const reopenedRepo = createProjectRepository(reopenedRaw);
      await reopenedRepo.migrate();
      const persisted = await reopenedRepo.listProjects();
      assert.deepEqual(
        persisted.map((item) => item.title),
        ['高等代数', '英语精读'],
      );
      const fetched = await reopenedRepo.getProject(first.id);
      assert.equal(fetched?.title, '高等代数');
      await reopenedRaw.close?.();
    } finally {
      await cleanup();
    }
  });

  function createMemoryFileStore(initial: Array<{ key: string; size: number }> = []) {
    const files = new Map(initial.map((item) => [item.key, item.size]));
    return {
      files,
      adapter: {
        async listFiles() {
          return [...files.entries()].map(([key, size]) => ({ key, size }));
        },
        async deleteFiles(keys: string[]) {
          for (const key of keys) {
            files.delete(key);
          }
        },
        async estimateStorage() {
          return null;
        },
        async databaseSizeBytes() {
          return 4096;
        },
      },
    };
  }

  async function seedProjectGraph(
    db: SqlDatabase,
    projectId: string,
    suffix: string,
  ) {
    await db.run(
      'INSERT INTO chapters (id, project_id, parent_id, title, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [`c-${suffix}`, projectId, null, `章节-${suffix}`, 0, 100, 100],
    );
    await db.run(
      'INSERT INTO sources (id, project_id, title, kind, filename, size_bytes, thumb_state, thumb_bytes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [`s-${suffix}`, projectId, `资料-${suffix}`, 'pdf', `${suffix}.pdf`, 1000, 'ready', 50, 100, 100],
    );
    await db.run(
      'INSERT INTO task_points (id, project_id, chapter_id, title, task_type, source_id, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [`t-${suffix}`, projectId, `c-${suffix}`, `任务-${suffix}`, 'material', `s-${suffix}`, 0, 100, 100],
    );
    await db.run(
      'INSERT INTO decks (id, project_id, task_point_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [`d-${suffix}`, projectId, `t-${suffix}`, `牌组-${suffix}`, 100, 100],
    );
    await db.run(
      'INSERT INTO cards (id, project_id, deck_id, front, back, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [`card-${suffix}`, projectId, `d-${suffix}`, '正面', '背面', 100, 100],
    );
    await db.run(
      'INSERT INTO quizzes (id, project_id, task_point_id, title, attempt_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [`q-${suffix}`, projectId, `t-${suffix}`, `测验-${suffix}`, 3, 100, 100],
    );
    await db.run(
      'INSERT INTO quiz_questions (id, project_id, quiz_id, sort_order, question_type, prompt, options_json, answer_json, explanation, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [`qq-${suffix}-1`, projectId, `q-${suffix}`, 0, 'single', '题干1', '["A","B"]', '"A"', '解析', 100, 100],
    );
    await db.run(
      'INSERT INTO quiz_questions (id, project_id, quiz_id, sort_order, question_type, prompt, options_json, answer_json, explanation, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [`qq-${suffix}-2`, projectId, `q-${suffix}`, 1, 'boolean', '题干2', '["对","错"]', 'true', '解析', 100, 100],
    );
    await db.run(
      'INSERT INTO quiz_submissions (id, project_id, quiz_id, submitted_at, score, total_questions, answers_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [`qs-${suffix}`, projectId, `q-${suffix}`, 200, 2, 2, '{}'],
    );
    await db.run(
      'INSERT INTO conversations (id, project_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      [`conv-${suffix}`, projectId, `对话-${suffix}`, 100, 100],
    );
    await db.run(
      'INSERT INTO messages (id, project_id, conversation_id, seq, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [`m-${suffix}`, projectId, `conv-${suffix}`, 1, 'user', '你好', 100],
    );
    await db.run(
      'INSERT INTO annotations (id, project_id, source_id, kind, locator, quote, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [`a-${suffix}`, projectId, `s-${suffix}`, 'highlight', 'page=1', '摘录', 100, 100],
    );
  }

  test('删除项目摘要统计与事务级联清理全量关联记录及文件', async () => {
    const { db, cleanup } = await openTempDb();
    const fileStore = createMemoryFileStore([
      { key: 's-one', size: 1000 },
      { key: 'thumb:s-one', size: 50 },
      { key: 's-two', size: 2000 },
      { key: 'thumb:s-two', size: 80 },
    ]);
    try {
      const repo = createProjectRepository(db, { fileStore: fileStore.adapter });
      await repo.migrate();

      const p1 = await repo.createProject({ id: 'p-one', title: '待删除项目' });
      const p2 = await repo.createProject({ id: 'p-two', title: '保留项目' });
      await seedProjectGraph(db, p1.id, 'one');
      await seedProjectGraph(db, p2.id, 'two');

      const summary = await repo.getProjectDeletionSummary(p1.id);
      assert.equal(summary.project.id, p1.id);
      assert.deepEqual(summary.counts, {
        sources: 1,
        chapters: 1,
        taskPoints: 1,
        decks: 1,
        cards: 1,
        quizzes: 1,
        questions: 2,
        attempts: 3,
        conversations: 1,
        messages: 1,
        annotations: 1,
      });
      assert.equal(summary.totalRelated, 14);

      const deleted = await repo.deleteProject(p1.id);
      assert.equal(deleted.project.id, p1.id);
      assert.equal(await repo.getProject(p1.id), null);
      assert.ok(await repo.getProject(p2.id));

      for (const table of [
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
      ]) {
        const p1Rows = await db.all(`SELECT id FROM ${table} WHERE project_id = ?`, [p1.id]);
        const p2Rows = await db.all(`SELECT id FROM ${table} WHERE project_id = ?`, [p2.id]);
        assert.equal(p1Rows.length, 0, `${table} 应已清空待删项目数据`);
        assert.ok(p2Rows.length > 0, `${table} 不应误删其他项目数据`);
      }

      assert.equal(fileStore.files.has('s-one'), false);
      assert.equal(fileStore.files.has('thumb:s-one'), false);
      assert.equal(fileStore.files.has('s-two'), true);
      assert.equal(fileStore.files.has('thumb:s-two'), true);

      await assert.rejects(() => repo.getProjectDeletionSummary(p1.id), /找不到指定的项目/);
      await assert.rejects(() => repo.deleteProject(p1.id), /找不到指定的项目/);
    } finally {
      await cleanup();
    }
  });

  test('存储用量统计、孤儿检测与清理（仅清理已删项目及失主资源，保留现存项目内悬空父级）', async () => {
    const { db, cleanup } = await openTempDb();
    const fileStore = createMemoryFileStore([
      { key: 's-live', size: 1000 },
      { key: 'thumb:s-live', size: 50 },
      { key: 's-orphan', size: 500 },
      { key: 'thumb:s-orphan', size: 20 },
      { key: 'orphan-file', size: 77 },
      { key: 'thumb:missing', size: 11 },
    ]);
    try {
      const repo = createProjectRepository(db, { fileStore: fileStore.adapter });
      await repo.migrate();

      const live = await repo.createProject({ id: 'p-live', title: '现存项目' });
      await seedProjectGraph(db, live.id, 'live');
      // 现存项目内部悬空父级：不应被视为孤儿误删
      await db.run(
        'INSERT INTO task_points (id, project_id, chapter_id, title, task_type, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        ['t-dangling', live.id, 'missing-chapter', '悬空任务', 'material', 1, 100, 100],
      );

      // 属于已删除项目 'p-gone' 的残留记录 + 失主标注
      await seedProjectGraph(db, 'p-gone', 'orphan');
      await db.run(
        'INSERT INTO annotations (id, project_id, source_id, kind, locator, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ['a-missing-source', live.id, 'missing-source', 'bookmark', 'page=2', 100, 100],
      );

      const summary = await repo.getStorageSummary();
      assert.equal(summary.databaseBytes, 4096);
      assert.equal(summary.measuredBytes, 4096 + 1000 + 50 + 500 + 20 + 77 + 11);
      assert.equal(summary.usageBytes, summary.measuredBytes);
      assert.equal(summary.quotaBytes, 0);

      assert.deepEqual(summary.files.sources, { count: 1, bytes: 1000 });
      assert.deepEqual(summary.files.covers, { count: 1, bytes: 50 });
      assert.deepEqual(summary.files.orphans, { count: 4, bytes: 608 });
      assert.equal(summary.orphans.bytes, 608);

      assert.deepEqual(summary.counts, {
        projects: 1,
        chapters: 1,
        taskPoints: 2,
        sources: 1,
        decks: 1,
        cards: 1,
        quizzes: 1,
        questions: 2,
        attempts: 3,
        conversations: 1,
        messages: 1,
        annotations: 1,
      });

      assert.equal(summary.orphans.total, 17);
      assert.deepEqual(summary.orphans.files.sort(), [
        'orphan-file',
        's-orphan',
        'thumb:missing',
        'thumb:s-orphan',
      ]);

      const cleaned = await repo.cleanupOrphans();
      assert.equal(cleaned.removedFiles, 4);
      assert.equal(cleaned.freedBytes, 608);
      assert.equal(cleaned.removedRecords, 13);

      // 清理后再次统计，残留应归零，现存项目及其内部悬空任务点保留完整
      const after = await repo.getStorageSummary();
      assert.equal(after.orphans.total, 0);
      assert.equal(after.orphans.bytes, 0);
      assert.equal(after.counts.projects, 1);
      assert.equal(after.counts.taskPoints, 2);
      assert.equal(fileStore.files.has('s-live'), true);
      assert.equal(fileStore.files.has('thumb:s-live'), true);
      assert.equal(fileStore.files.size, 2);
    } finally {
      await cleanup();
    }
  });

  test('标注 CRUD、阅读偏好持久化与移除资料/删除项目时的级联清理', async () => {
    const { db, reopen, cleanup } = await openTempDb();
    try {
      const repo = createProjectRepository(db);
      await repo.migrate();

      const p1 = await repo.createProject({ title: '阅读项目甲' });
      const p2 = await repo.createProject({ title: '阅读项目乙' });
      const s1 = await repo.importSource(p1.id, async () => ({ filename: '教材.pdf', size: 100 }));
      const s2 = await repo.importSource(p2.id, async () => ({ filename: '读本.epub', size: 200 }));

      // 拒绝跨项目或无效标注
      await assert.rejects(
        () => repo.saveAnnotation(p1.id, { sourceId: s2, kind: 'bookmark', page: 1 }),
        /资料/,
      );
      await assert.rejects(
        () => repo.saveAnnotation(p1.id, { sourceId: s1, kind: 'note', page: 1, note: '   ' }),
        /标注/,
      );

      // 创建并编辑 PDF 书签、高亮与笔记
      const bm = await repo.saveAnnotation(p1.id, {
        sourceId: s1,
        kind: 'bookmark',
        page: 2,
        chapter: '第二章',
        quote: '第 2 页',
        percent: 50,
      });
      const hl = await repo.saveAnnotation(p1.id, {
        sourceId: s1,
        kind: 'highlight',
        page: 1,
        rects: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.05 }],
        color: 'yellow',
        quote: '关键句',
        percent: 25,
      });
      const note = await repo.saveAnnotation(p1.id, {
        sourceId: s1,
        kind: 'note',
        page: 1,
        rects: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.05 }],
        quote: '关键句',
        note: '第一版笔记',
        percent: 25,
      });
      const updatedNote = await repo.saveAnnotation(p1.id, {
        id: note.id,
        sourceId: s1,
        kind: 'note',
        page: 1,
        rects: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.05 }],
        quote: '关键句',
        note: '修订后笔记',
        percent: 25,
      });
      assert.equal(updatedNote.note, '修订后笔记');

      const bookHl = await repo.saveAnnotation(p2.id, {
        sourceId: s2,
        kind: 'highlight',
        cfi: 'epubcfi(/6/4)',
        color: 'blue',
        quote: '电子书摘录',
        percent: 30,
      });
      assert.equal(bookHl.color, 'blue');

      const list1 = await repo.listAnnotations(p1.id, s1);
      assert.deepEqual(list1.map((a) => a.id), [hl.id, note.id, bm.id]);

      await repo.deleteAnnotation(p1.id, hl.id);
      assert.equal((await repo.listAnnotations(p1.id, s1)).length, 2);

      // 全局与单文件阅读偏好持久化
      const prefs0 = await repo.getReaderPreferences();
      assert.equal(prefs0.global.fontSize, 18);
      const savedPrefs = await repo.saveReaderPreferences({
        ...prefs0,
        global: { ...prefs0.global, fontSize: 21, theme: 'sepia' },
        perResource: {
          [s1]: { ...prefs0.global, fontSize: 24, layout: 'double' },
          [s2]: { ...prefs0.global, fontSize: 16, theme: 'dark' },
        },
        pdf: { mode: 'single', fit: 'page' },
      });
      assert.equal(savedPrefs.global.fontSize, 21);
      assert.equal(savedPrefs.perResource[s1]?.fontSize, 24);
      assert.equal(savedPrefs.pdf.fit, 'page');

      // 重开数据库验证持久化
      await db.close?.();
      const reopenedRaw = await reopen();
      const reopenedRepo = createProjectRepository(reopenedRaw);
      await reopenedRepo.migrate();
      assert.equal((await reopenedRepo.listAnnotations(p1.id, s1)).length, 2);
      const reloadedPrefs = await reopenedRepo.getReaderPreferences();
      assert.equal(reloadedPrefs.global.theme, 'sepia');
      assert.equal(reloadedPrefs.perResource[s1]?.layout, 'double');

      // 移除资料级联清理关联标注和单文件偏好
      await reopenedRepo.removeSource(p1.id, s1);
      const remainingAnnotations = await reopenedRaw.all('SELECT id FROM annotations WHERE source_id = ?', [s1]);
      assert.equal(remainingAnnotations.length, 0);
      const prefsAfterRemoveSource = await reopenedRepo.getReaderPreferences();
      assert.equal(prefsAfterRemoveSource.perResource[s1], undefined);
      assert.equal(prefsAfterRemoveSource.perResource[s2]?.theme, 'dark');

      // 删除项目级联清理关联标注和单文件偏好
      await reopenedRepo.deleteProject(p2.id);
      const remainingBookAnnotations = await reopenedRaw.all('SELECT id FROM annotations WHERE source_id = ?', [s2]);
      assert.equal(remainingBookAnnotations.length, 0);
      const prefsAfterDeleteProject = await reopenedRepo.getReaderPreferences();
      assert.equal(prefsAfterDeleteProject.perResource[s2], undefined);

      await reopenedRaw.close?.();
    } finally {
      await cleanup();
    }
  });
}
