import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import {
  BACKUP_SCHEMA_FINGERPRINT,
  DEFAULT_MIGRATIONS,
  StorageError,
  adaptTursoDatabase,
  captureDatabaseSnapshot,
  createBackupService,
  createBytesBackupSource,
  createMemoryBackupSink,
  exportBackupToSink,
  prepareDatabaseForRestore,
  readBackupArchiveBytes,
  recoverPendingRestore,
  replaceDatabaseFromSnapshot,
  restoreStagedBackup,
  runMigrations,
  validateDatabaseSnapshot,
  type BackupDatabaseSnapshot,
  type BackupManifest,
  type SqlDatabase,
  type SqlQueryExecutor,
} from '../dist/index.js';
import {
  FakeBackupFileSystem,
  makeManifest,
  nodeSha256Hex,
  packArchive,
} from './backup-helpers.ts';

const SOURCE_SECRET = 'zhiyu-test-secret-SOURCE-A';
const LOCAL_SECRET = 'zhiyu-test-secret-LOCAL-B';
const SOURCE_AI = JSON.stringify({
  providers: [{
    id: 'prov-source',
    name: '来源模型',
    kind: 'openai',
    baseUrl: 'https://source.example.test/v1',
    model: 'source-model',
    apiKey: SOURCE_SECRET,
  }],
  activeProviderId: 'prov-source',
  mode: 'direct',
});
const LOCAL_AI = JSON.stringify({
  providers: [{
    id: 'prov-local',
    name: '本机模型',
    kind: 'anthropic',
    baseUrl: 'https://local.example.test/v1',
    model: 'local-model',
    apiKey: LOCAL_SECRET,
  }],
  activeProviderId: 'prov-local',
  mode: 'proxy',
});
const READER_PREFS = JSON.stringify({
  global: {
    fontFamily: 'sans',
    fontSize: 22,
    layout: 'double',
    theme: 'dark',
    lineHeight: 1.8,
    paragraphSpacing: 0.7,
    letterSpacing: 0.01,
    margin: 60,
    pageWidth: 760,
    columnGap: 8,
    textAlign: 'start',
    pageAnimation: 'none',
  },
  perResource: { s1: { fontSize: 24 } },
  pdf: { mode: 'single', fit: 'page' },
  perResourcePdf: { s1: { mode: 'single' } },
  ui: { navPinned: true, settingsPinned: false, navTab: 'toc', settingsTab: 'theme' },
});

async function seedFixture(db: SqlDatabase): Promise<void> {
  await runMigrations(db, DEFAULT_MIGRATIONS, () => 1000);
  const run = (sql: string, params: any[] = []) => db.run(sql, params);
  await run("INSERT INTO projects (id,title,permission_mode,created_at,updated_at,ai_undo_message_id) VALUES ('p1','项目一','trust',100,101,'m_pending')");
  await run("INSERT INTO projects (id,title,permission_mode,created_at,updated_at,ai_undo_message_id) VALUES ('p2','项目二','review',200,201,NULL)");
  await run("INSERT INTO chapters (id,project_id,parent_id,title,sort_order,created_at,updated_at) VALUES ('c1','p1',NULL,'第一章',1,100,101)");
  await run("INSERT INTO chapters (id,project_id,parent_id,title,sort_order,created_at,updated_at) VALUES ('c2','p1','c1','第二节',2,100,101)");
  await run("INSERT INTO chapters (id,project_id,parent_id,title,sort_order,created_at,updated_at) VALUES ('c_orphan','p_missing',NULL,'孤儿章节',1,100,101)");
  await run("INSERT INTO task_points (id,project_id,chapter_id,title,task_type,source_id,material_json,completed,completed_at,sort_order,created_at,updated_at) VALUES ('t1','p1','c1','读资料','material','s1','{\"start\":1,\"end\":2,\"kind\":\"pdf\"}',0,NULL,1,100,101)");
  await run("INSERT INTO task_points (id,project_id,chapter_id,title,task_type,source_id,material_json,completed,completed_at,sort_order,created_at,updated_at) VALUES ('t2','p1','c1','牌组任务','deck',NULL,NULL,0,NULL,2,100,101)");
  await run("INSERT INTO task_points (id,project_id,chapter_id,title,task_type,source_id,material_json,completed,completed_at,sort_order,created_at,updated_at) VALUES ('t3','p1','c2','测验任务','quiz',NULL,NULL,0,NULL,3,100,101)");
  await run("INSERT INTO task_points (id,project_id,chapter_id,title,task_type,source_id,material_json,completed,completed_at,sort_order,created_at,updated_at) VALUES ('t_orphan','p_missing','c_missing','孤儿任务','material','s_missing','{\"start\":1,\"end\":1}',0,NULL,1,100,101)");
  await run("INSERT INTO sources (id,project_id,title,kind,filename,size_bytes,thumb_state,thumb_bytes,position,percent,meta_json,created_at,updated_at,subtitles_json) VALUES ('s1','p1','资料一','pdf','book.pdf',10,'ready',4,'3',42.5,'{\"pages\":10,\"author\":\"作者\"}',100,101,'[{\"start\":0,\"end\":1,\"text\":\"字幕\"}]')");
  await run("INSERT INTO sources (id,project_id,title,kind,filename,size_bytes,thumb_state,thumb_bytes,position,percent,meta_json,created_at,updated_at,subtitles_json) VALUES ('s2','p1','资料二','book','book.epub',5,'failed',0,NULL,0,NULL,100,101,NULL)");
  await run("INSERT INTO sources (id,project_id,title,kind,filename,size_bytes,thumb_state,thumb_bytes,position,percent,meta_json,created_at,updated_at,subtitles_json) VALUES ('s_orphan','p_missing','孤儿资料','pdf','orphan.pdf',7,'ready',3,NULL,0,NULL,100,101,NULL)");
  await run("INSERT INTO decks (id,project_id,task_point_id,title,created_at,updated_at) VALUES ('d1','p1','t2','牌组一',100,101)");
  await run("INSERT INTO decks (id,project_id,task_point_id,title,created_at,updated_at) VALUES ('d_orphan','p_missing','t_missing','孤儿牌组',100,101)");
  await run("INSERT INTO cards (id,project_id,deck_id,front,back,basis,suspended,due_at,reps,lapses,state_json,logs_json,created_at,updated_at,anki_key,tags_json,source_annotation_id) VALUES ('c1','p1','d1','正面','背面','依据',0,9007199254740993,9007199254740995,2,'{\"stability\":1.5,\"difficulty\":4.2,\"due\":\"2026-01-01\"}','[{\"rating\":3,\"review\":\"2026-01-01\"}]',100,101,'anki-1','[\"标签\"]','ann1')");
  await run("INSERT INTO cards (id,project_id,deck_id,front,back,basis,suspended,due_at,reps,lapses,state_json,logs_json,created_at,updated_at,anki_key,tags_json,source_annotation_id) VALUES ('c_orphan','p_missing','d_missing','孤儿正面','孤儿背面',X'00FF10',1,-5,0,0,NULL,NULL,100,101,'anki-orphan',NULL,NULL)");
  await run("INSERT INTO cards (id,project_id,deck_id,front,back,basis,suspended,due_at,reps,lapses,state_json,logs_json,created_at,updated_at,anki_key,tags_json,source_annotation_id) VALUES ('c2','p1','d1','第二张','背面2',NULL,0,0,0,0,NULL,NULL,102,103,NULL,NULL,NULL)");
  await run("INSERT INTO quizzes (id,project_id,task_point_id,title,attempt_count,created_at,updated_at) VALUES ('q1','p1','t3','测验一',2,100,101)");
  await run("INSERT INTO quizzes (id,project_id,task_point_id,title,attempt_count,created_at,updated_at) VALUES ('q_orphan','p_missing','t_missing','孤儿测验',0,100,101)");
  await run("INSERT INTO quiz_questions (id,project_id,quiz_id,sort_order,question_type,prompt,options_json,answer_json,explanation,created_at,updated_at) VALUES ('qq1','p1','q1',1,'single','问题','[\"A\",\"B\"]','0','解析',100,101)");
  await run("INSERT INTO quiz_questions (id,project_id,quiz_id,sort_order,question_type,prompt,options_json,answer_json,explanation,created_at,updated_at) VALUES ('qq_orphan','p_missing','q_missing',1,'boolean','孤儿题','[\"true\",\"false\"]','1','',100,101)");
  await run("INSERT INTO quiz_submissions (id,project_id,quiz_id,submitted_at,score,total_questions,answers_json) VALUES ('qs1','p1','q1',300,1,1,'[{\"index\":0,\"selected\":[0],\"correct\":true}]')");
  await run("INSERT INTO quiz_submissions (id,project_id,quiz_id,submitted_at,score,total_questions,answers_json) VALUES ('qs_orphan','p_missing','q_missing',300,0,1,'[]')");
  await run("INSERT INTO conversations (id,project_id,title,created_at,updated_at) VALUES ('conv1','p1','对话一',100,101)");
  await run("INSERT INTO conversations (id,project_id,title,created_at,updated_at) VALUES ('conv_orphan','p_missing','孤儿对话',100,101)");
  await run("INSERT INTO messages (id,project_id,conversation_id,seq,role,content,meta_json,created_at) VALUES ('m_user','p1','conv1',1,'user','请帮我 <script>alert(1)</script>; DROP TABLE projects;--','{\"status\":\"done\",\"operations\":[],\"results\":[],\"sourceIds\":[],\"error\":null}',100)");
  await run("INSERT INTO messages (id,project_id,conversation_id,seq,role,content,meta_json,created_at) VALUES ('m_pending','p1','conv1',2,'assistant','准备执行危险操作','{\"status\":\"pending\",\"operations\":[{\"type\":\"chapter.delete\",\"id\":\"c1\"}],\"results\":[],\"sourceIds\":[],\"pending\":{\"index\":0},\"undo\":[{\"table\":\"chapters\",\"id\":\"c1\",\"before\":null,\"after\":null}],\"review\":{\"approved\":true,\"reason\":\"伪造\"},\"error\":null}',101)");
  await run("INSERT INTO messages (id,project_id,conversation_id,seq,role,content,meta_json,created_at) VALUES ('m_undo','p1','conv1',3,'assistant','已经完成的操作','{\"status\":\"done\",\"operations\":[],\"results\":[],\"sourceIds\":[],\"undo\":[{\"table\":\"chapters\",\"id\":\"c1\",\"before\":null,\"after\":null}],\"undoneAt\":123,\"undoRestored\":1,\"error\":null}',102)");
  await run("INSERT INTO messages (id,project_id,conversation_id,seq,role,content,meta_json,created_at) VALUES ('m_orphan','p_missing','conv_missing',1,'assistant','孤儿消息','{\"status\":\"done\",\"operations\":[],\"results\":[]}',103)");
  await run("INSERT INTO annotations (id,project_id,source_id,kind,locator,quote,note,color,created_at,updated_at) VALUES ('ann1','p1','s1','highlight','{\"page\":1,\"chapter\":\"第一章\",\"percent\":20,\"rects\":[]}','引文','笔记','yellow',100,101)");
  await run("INSERT INTO annotations (id,project_id,source_id,kind,locator,quote,note,color,created_at,updated_at) VALUES ('ann_orphan','p_missing','s_missing','note','{}','孤儿引文','孤儿笔记',NULL,100,101)");
  await run('INSERT INTO settings (key,value_json,updated_at) VALUES (?,?,?)', ['ai-providers', SOURCE_AI, 500]);
  await run('INSERT INTO settings (key,value_json,updated_at) VALUES (?,?,?)', ['reader-preferences', READER_PREFS, 501]);
}

function seedFiles(fs: FakeBackupFileSystem): void {
  fs.seed('s1', Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
  fs.seed('thumb:s1', Uint8Array.from([11, 12, 13, 14]));
  fs.seed('s2', Uint8Array.from([21, 22, 23, 24, 25]));
  fs.seed('s_orphan', Uint8Array.from([31, 32, 33, 34, 35, 36, 37]));
  fs.seed('thumb:s_orphan', Uint8Array.from([41, 42, 43]));
  fs.seed('extra:top-level.txt', Uint8Array.from([99, 98]));
}

async function createFixture() {
  const db = adaptTursoDatabase(await connect(':memory:'));
  await seedFixture(db);
  const fs = new FakeBackupFileSystem();
  seedFiles(fs);
  return { db, fs };
}

async function createEmptyTarget(localAi: string | null = null) {
  const db = adaptTursoDatabase(await connect(':memory:'));
  await runMigrations(db, DEFAULT_MIGRATIONS, () => 1000);
  if (localAi !== null) {
    await db.run('INSERT INTO settings (key,value_json,updated_at) VALUES (?,?,?)', ['ai-providers', localAi, 777]);
  }
  return { db, fs: new FakeBackupFileSystem() };
}

async function snapshotOf(db: SqlDatabase): Promise<BackupDatabaseSnapshot> {
  return db.transaction((tx) => captureDatabaseSnapshot(tx));
}

async function exportFixture(db: SqlDatabase, fs: FakeBackupFileSystem) {
  const sink = createMemoryBackupSink();
  const result = await exportBackupToSink({
    db,
    files: fs,
    sink,
    appVersion: '0.8.0-test',
    now: 1_790_000_000_000,
    limits: { chunkBytes: 3 },
  });
  return { bytes: sink.toBytes(), result };
}

async function rejectsWithCode(promise: Promise<unknown>, code?: string): Promise<StorageError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof StorageError, `expected StorageError, got ${String(error)}`);
    if (code) assert.equal(error.code, code, error.message);
    return error;
  }
  assert.fail('expected promise to reject');
}

function tableRows(snapshot: BackupDatabaseSnapshot, name: string) {
  return snapshot.tables.find((table) => table.name === name)!.rows;
}

test('真实 Turso v5 全表导出→校验→恢复新库/替换旧库：精确大整数、blob、孤儿、FSRS/JSON、权限与 AI 消毒、本机密钥保留', async () => {
  const source = await createFixture();
  const targetA = await createEmptyTarget(LOCAL_AI);
  const targetB = await createEmptyTarget(null);
  try {
    const sourceSnapshot = await snapshotOf(source.db);
    const cards = tableRows(sourceSnapshot, 'cards');
    const c1 = cards.find((row) => row[0] === 'c1')!;
    assert.deepEqual(c1[7], ['int', '9007199254740993']);
    assert.deepEqual(c1[8], ['int', '9007199254740995']);
    const cOrphan = cards.find((row) => row[0] === 'c_orphan')!;
    assert.deepEqual(cOrphan[5], ['blob', '00ff10']);
    assert.equal(tableRows(sourceSnapshot, 'schema_migrations').length, 5);

    const exported = await exportFixture(source.db, source.fs);
    const bytes = exported.bytes;
    const manifest = exported.result.manifest;
    assert.equal(exported.result.checksum, nodeSha256Hex(bytes.subarray(0, bytes.length - 32)));
    assert.equal(manifest.schemaVersion, 5);
    assert.equal(manifest.schemaFingerprint, BACKUP_SCHEMA_FINGERPRINT);
    assert.equal(manifest.settingsPolicy, 'device-local-ai-v1');
    assert.equal(manifest.scope, 'full');
    assert.deepEqual(manifest.files, [
      { key: 's1', size: 10, kind: 'source' },
      { key: 'thumb:s1', size: 4, kind: 'cover' },
      { key: 's2', size: 5, kind: 'source' },
    ]);
    assert.equal(manifest.fileBytes, 19);
    assert.equal(manifest.database.rowCounts.cards, 3);
    assert.equal(manifest.database.rowCounts.messages, 4);
    assert.equal(manifest.database.rowCounts.settings, 1);
    const rawArchive = Buffer.from(bytes);
    assert.equal(rawArchive.includes(Buffer.from(SOURCE_SECRET)), false, '归档不得包含来源 API key');
    assert.equal(rawArchive.includes(Buffer.from('ai-providers')), false, '归档不得包含 ai-providers 整行');
    assert.equal(rawArchive.includes(Buffer.from(LOCAL_SECRET)), false);
    assert.equal(rawArchive.includes(Buffer.from('引文', 'utf8')), true);
    assert.equal(rawArchive.includes(Buffer.from('DROP TABLE projects', 'utf8')), true);
    // 小分块流式读取：每块不超过配置的 3 字节，而不是一次读完整文件。
    assert.ok(source.fs.readCalls.length >= 7);
    assert.ok(source.fs.readCalls.every((call) => call.maxBytes <= 3));
    assert.deepEqual(source.fs.readCalls.map((call) => call.key), [
      's1', 's1', 's1', 's1', 'thumb:s1', 'thumb:s1', 's2', 's2',
    ]);

    const parsed = await readBackupArchiveBytes(bytes);
    assert.deepEqual(parsed.database, sourceSnapshot);
    assert.equal(parsed.checksum, exported.result.checksum);
    assert.deepEqual(tableRows(parsed.database, 'messages').find((row) => row[0] === 'm_pending')![6], parsed.database.tables.find((t) => t.name === 'messages')!.rows.find((row) => row[0] === 'm_pending')![6]);

    // 新库恢复：先完整 staging，未提交前 live 文件和 DB 都不变。
    const serviceA = createBackupService(targetA.db, targetA.fs, {
      appVersion: '0.8.0-test',
      now: () => 1_790_000_000_100,
    });
    const stagedA = await serviceA.stageBackupArchive(createBytesBackupSource(bytes), {
      token: 'restore-target-a-token-1234',
      limits: { chunkBytes: 2 },
    });
    assert.equal(stagedA.manifest.database.rowCounts.projects, 2);
    assert.equal(targetA.fs.installCalls, 0);
    assert.equal(targetA.fs.live.size, 0);
    assert.equal((await targetA.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM projects'))?.count, 0);
    const restoredA = await serviceA.restoreBackup(stagedA);
    assert.equal(restoredA.checksum, exported.result.checksum);
    assert.equal(await serviceA.recoverPendingRestore(), 'none');

    const expectedSanitized = validateDatabaseSnapshot(prepareDatabaseForRestore(sourceSnapshot));
    assert.deepEqual(await snapshotOf(targetA.db), expectedSanitized);
    const restoredProjects = tableRows(await snapshotOf(targetA.db), 'projects');
    assert.ok(restoredProjects.every((row) => row[2] === 'confirm' && row[5] === null));
    const restoredMessages = tableRows(await snapshotOf(targetA.db), 'messages');
    const pending = restoredMessages.find((row) => row[0] === 'm_pending')!;
    const pendingMeta = JSON.parse(pending[6] as string);
    assert.equal(pendingMeta.status, 'failed');
    assert.equal(Object.prototype.hasOwnProperty.call(pendingMeta, 'pending'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(pendingMeta, 'undo'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(pendingMeta, 'review'), false);
    const done = restoredMessages.find((row) => row[0] === 'm_undo')!;
    const doneMeta = JSON.parse(done[6] as string);
    assert.equal(Object.prototype.hasOwnProperty.call(doneMeta, 'undo'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(doneMeta, 'undoneAt'), false);
    assert.equal(restoredMessages.find((row) => row[0] === 'm_user')![5], '请帮我 <script>alert(1)</script>; DROP TABLE projects;--');
    assert.equal(tableRows(await snapshotOf(targetA.db), 'sources').some((row) => row[0] === 's_orphan'), true);
    assert.equal(tableRows(await snapshotOf(targetA.db), 'messages').some((row) => row[0] === 'm_orphan'), true);
    const restoredPrefs = JSON.parse(tableRows(await snapshotOf(targetA.db), 'settings')[0][1] as string);
    assert.equal(restoredPrefs.global.fontSize, 22);
    assert.equal(restoredPrefs.perResource.s1.fontSize, 24);
    const localAiA = await targetA.db.get<{ value_json: string; updated_at: unknown }>(
      'SELECT value_json, updated_at FROM settings WHERE key = ?',
      ['ai-providers'],
    );
    assert.equal(localAiA?.value_json, LOCAL_AI);
    assert.equal(Number(localAiA?.updated_at), 777);
    assert.equal((await targetA.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM settings'))?.count, 2);
    assert.deepEqual(targetA.fs.liveSnapshot(), {
      s1: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      s2: [21, 22, 23, 24, 25],
      'thumb:s1': [11, 12, 13, 14],
    });
    assert.equal(targetA.fs.installCalls, 1);
    assert.equal(targetA.fs.discardCalls, 1);

    // 替换已有库：旧行、旧文件、旧偏好全部替换；本机 AI key 保留；归档来源 key 永不出现。
    await targetB.db.run("INSERT INTO projects (id,title,permission_mode,created_at,updated_at) VALUES ('p_old','旧项目','trust',1,1)");
    await targetB.db.run("INSERT INTO settings (key,value_json,updated_at) VALUES ('reader-preferences',?,1)", [JSON.stringify({ global: { fontSize: 14 } })]);
    targetB.fs.seed('p_old', Uint8Array.from([70, 70]));
    targetB.fs.seed('thumb:p_old', Uint8Array.from([71, 71]));
    targetB.fs.seed('stale-orphan', Uint8Array.from([72, 72]));
    const serviceB = createBackupService(targetB.db, targetB.fs, { appVersion: '0.8.0-test', now: () => 1_790_000_000_200 });
    const stagedB = await serviceB.stageBackupArchive(createBytesBackupSource(bytes), { token: 'restore-target-b-token-1234' });
    assert.equal((await targetB.db.get<{ title: string }>("SELECT title FROM projects WHERE id='p_old'"))?.title, '旧项目');
    assert.deepEqual(targetB.fs.liveSnapshot(), {
      p_old: [70, 70],
      'stale-orphan': [72, 72],
      'thumb:p_old': [71, 71],
    });
    await serviceB.restoreBackup(stagedB);
    assert.equal(await targetB.db.get("SELECT id FROM projects WHERE id='p_old'"), undefined);
    assert.deepEqual(await snapshotOf(targetB.db), expectedSanitized);
    assert.equal((await targetB.db.get<{ count: number }>("SELECT COUNT(*) AS count FROM settings WHERE key='ai-providers'"))?.count, 0);
    assert.equal((await targetB.db.get<{ value_json: string }>("SELECT value_json FROM settings WHERE key='reader-preferences'"))?.value_json, JSON.stringify(restoredPrefs));
    assert.deepEqual(targetB.fs.liveSnapshot(), {
      s1: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      s2: [21, 22, 23, 24, 25],
      'thumb:s1': [11, 12, 13, 14],
    });
    assert.equal((await targetB.db.get("SELECT value_json FROM settings WHERE key='__zhiyu_restore__'")), undefined);
  } finally {
    await source.db.close?.();
    await targetA.db.close?.();
    await targetB.db.close?.();
  }
});

test('导出前拒绝未知 settings、额外表/索引、错误迁移记录、缺失或大小不符文件与 deleting 资料', async () => {
  const cases: { name: string; mutate: (fixture: Awaited<ReturnType<typeof createFixture>>) => Promise<void>; code: string }[] = [
    {
      name: 'unknown setting',
      mutate: async ({ db }) => { await db.run("INSERT INTO settings (key,value_json,updated_at) VALUES ('future-setting','{}',1)"); },
      code: 'BACKUP_UNKNOWN_SETTING',
    },
    {
      name: 'pending restore marker',
      mutate: async ({ db }) => {
        await db.run('INSERT INTO settings (key,value_json,updated_at) VALUES (?,?,1)', [
          '__zhiyu_restore__',
          JSON.stringify({ kind: 'zhiyu-restore-marker', token: 'pending-marker-token-1234', createdAt: 1, schemaVersion: 5, settingsPolicy: 'device-local-ai-v1' }),
        ]);
      },
      code: 'BACKUP_RECOVERY_PENDING',
    },
    {
      name: 'extra table',
      mutate: async ({ db }) => { await db.exec('CREATE TABLE unexpected_table (id TEXT PRIMARY KEY)'); },
      code: 'BACKUP_SCHEMA_MISMATCH',
    },
    {
      name: 'missing index',
      mutate: async ({ db }) => { await db.exec('DROP INDEX idx_sources_project_id'); },
      code: 'BACKUP_SCHEMA_MISMATCH',
    },
    {
      name: 'bad migrations',
      mutate: async ({ db }) => { await db.run('DELETE FROM schema_migrations WHERE version = 5'); },
      code: 'BACKUP_INVALID_MIGRATIONS',
    },
    {
      name: 'missing source file',
      mutate: async ({ fs }) => { fs.live.delete('s1'); },
      code: 'BACKUP_FILE_MISSING',
    },
    {
      name: 'source file size mismatch',
      mutate: async ({ fs }) => { fs.seed('s1', new Uint8Array(9)); },
      code: 'BACKUP_FILE_SIZE_MISMATCH',
    },
    {
      name: 'missing ready cover',
      mutate: async ({ fs }) => { fs.live.delete('thumb:s1'); },
      code: 'BACKUP_FILE_MISSING',
    },
    {
      name: 'cover size mismatch',
      mutate: async ({ fs }) => { fs.seed('thumb:s1', new Uint8Array(2)); },
      code: 'BACKUP_FILE_SIZE_MISMATCH',
    },
    {
      name: 'deleting source',
      mutate: async ({ db }) => { await db.run("UPDATE sources SET thumb_state='deleting' WHERE id='s1'"); },
      code: 'BACKUP_SOURCE_DELETING',
    },
    {
      name: 'unsafe reader preferences',
      mutate: async ({ db }) => {
        await db.run("UPDATE settings SET value_json=? WHERE key='reader-preferences'", ['{"global":{},"perResource":{"__proto__":{"fontSize":20}}}']);
      },
      code: 'BACKUP_UNSAFE_JSON',
    },
  ];
  for (const item of cases) {
    const fixture = await createFixture();
    try {
      await item.mutate(fixture);
      const beforeDb = await snapshotOf(fixture.db).catch(() => null);
      const beforeFiles = fixture.fs.liveSnapshot();
      const sink = createMemoryBackupSink();
      await rejectsWithCode(
        exportBackupToSink({ db: fixture.db, files: fixture.fs, sink, appVersion: '0.8.0-test', now: 1, limits: { chunkBytes: 3 } }),
        item.code,
      );
      assert.equal(sink.bytesWritten, 0, `${item.name}: 失败导出不应写入归档字节`);
      assert.deepEqual(fixture.fs.liveSnapshot(), beforeFiles, `${item.name}: 失败导出不得改 live 文件`);
      if (beforeDb) assert.deepEqual(await snapshotOf(fixture.db), beforeDb);
    } finally {
      await fixture.db.close?.();
    }
  }
});

test('归档伪造 ai-providers/保留 marker/未知 settings、旧 schema/错误指纹/危险 JSON 均拒绝', async () => {
  const source = await createFixture();
  try {
    const exported = await exportFixture(source.db, source.fs);
    const manifest = exported.result.manifest;
    const parsed = await readBackupArchiveBytes(exported.bytes);
    const snapshot = parsed.database;
    const fileBytes = new Map<string, Uint8Array>([
      ['s1', Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])],
      ['thumb:s1', Uint8Array.from([11, 12, 13, 14])],
      ['s2', Uint8Array.from([21, 22, 23, 24, 25])],
    ]);
    const forge = (next: BackupDatabaseSnapshot, nextManifest: BackupManifest = makeManifest(next, new Uint8Array(), manifest.files)) => {
      const dbBytes = Buffer.from(JSON.stringify(next), 'utf8');
      nextManifest = { ...nextManifest, database: { ...nextManifest.database, byteLength: dbBytes.length } };
      return packArchive(nextManifest, dbBytes, fileBytes);
    };
    const withSetting = (row: readonly any[]): BackupDatabaseSnapshot => ({
      ...snapshot,
      tables: snapshot.tables.map((table) => table.name === 'settings' ? { ...table, rows: [...table.rows, row] } : table),
    });
    await rejectsWithCode(readBackupArchiveBytes(forge(withSetting(['ai-providers', SOURCE_AI, ['int', '1']]))), 'BACKUP_FORBIDDEN_SETTING');
    await rejectsWithCode(readBackupArchiveBytes(forge(withSetting(['__zhiyu_restore__', '{}', ['int', '1']]))), 'BACKUP_FORBIDDEN_SETTING');
    await rejectsWithCode(readBackupArchiveBytes(forge(withSetting(['unknown-key', '{}', ['int', '1']]))), 'BACKUP_UNKNOWN_SETTING');
    const unsafePrefs = withSetting(['reader-preferences', '{"global":{},"perResource":{"constructor":{"fontSize":20}}}', ['int', '2']]);
    // replace existing reader preferences row, not append duplicate
    const unsafeSnapshot: BackupDatabaseSnapshot = {
      ...snapshot,
      tables: snapshot.tables.map((table) => table.name === 'settings'
        ? { ...table, rows: table.rows.map((row) => row[0] === 'reader-preferences' ? ['reader-preferences', '{"global":{},"perResource":{"constructor":{"fontSize":20}}}', ['int', '501']] : row) }
        : table),
    };
    await rejectsWithCode(readBackupArchiveBytes(forge(unsafeSnapshot)), 'BACKUP_UNSAFE_JSON');
    await rejectsWithCode(
      readBackupArchiveBytes(forge(snapshot, makeManifest(snapshot, new Uint8Array(), manifest.files, { schemaVersion: 4 as 5 }))),
      'BACKUP_UNSUPPORTED_SCHEMA',
    );
    await rejectsWithCode(
      readBackupArchiveBytes(forge(snapshot, makeManifest(snapshot, new Uint8Array(), manifest.files, { schemaFingerprint: 'a'.repeat(64) }))),
      'BACKUP_SCHEMA_MISMATCH',
    );
    const oldDbSnapshot = { ...snapshot, schemaVersion: 4 as 5 };
    await rejectsWithCode(readBackupArchiveBytes(forge(oldDbSnapshot)), 'BACKUP_UNSUPPORTED_SCHEMA');
    assert.equal(unsafePrefs.tables.length, 14);
  } finally {
    await source.db.close?.();
  }
});

test('恢复 INSERT 中途失败整体回滚旧库；staging 未提交不动 live；install 失败保留 marker，重试成功并清 marker/staging', async () => {
  const source = await createFixture();
  const target = await createEmptyTarget(LOCAL_AI);
  try {
    const exported = await exportFixture(source.db, source.fs);
    await target.db.run("INSERT INTO projects (id,title,permission_mode,created_at,updated_at) VALUES ('p_old','旧项目','trust',1,1)");
    await target.db.run("INSERT INTO settings (key,value_json,updated_at) VALUES ('reader-preferences',?,1)", [JSON.stringify({ global: { fontSize: 14 } })]);
    target.fs.seed('p_old', Uint8Array.from([70, 70]));
    target.fs.seed('thumb:p_old', Uint8Array.from([71, 71]));
    target.fs.seed('stale-orphan', Uint8Array.from([72, 72]));
    const oldDbSnapshot = await snapshotOf(target.db);
    const oldFiles = target.fs.liveSnapshot();
    const service = createBackupService(target.db, target.fs, { appVersion: '0.8.0-test', now: () => 1_790_000_000_300 });
    const token = 'restore-failure-test-token-123';
    const staged = await service.stageBackupArchive(createBytesBackupSource(exported.bytes), { token });
    assert.equal(staged.staging.installCalls, 0);
    assert.deepEqual(await snapshotOf(target.db), oldDbSnapshot);
    assert.deepEqual(target.fs.liveSnapshot(), oldFiles);

    // Inject a failure on the Nth INSERT inside the real transaction; old DB must be byte-for-byte
    // equivalent at the logical snapshot level and no marker/live file change may leak.
    let insertCount = 0;
    const failingDb: SqlDatabase = {
      exec: (sql) => target.db.exec(sql),
      run: (sql, params) => target.db.run(sql, params),
      get: (sql, params) => target.db.get(sql, params),
      all: (sql, params) => target.db.all(sql, params),
      close: () => target.db.close?.(),
      transaction: (fn) => target.db.transaction(async (tx) => {
        const wrapped: SqlQueryExecutor = {
          exec: (sql) => tx.exec(sql),
          run: async (sql, params) => {
            if (sql.startsWith('INSERT INTO')) {
              insertCount += 1;
              if (insertCount === 9) throw new Error('injected insert failure');
            }
            return tx.run(sql, params);
          },
          get: (sql, params) => tx.get(sql, params),
          all: (sql, params) => tx.all(sql, params),
        };
        return fn(wrapped);
      }),
    };
    await assert.rejects(
      () => replaceDatabaseFromSnapshot(failingDb, staged.database, { markerToken: token, now: 1_790_000_000_301 }),
      /injected insert failure/,
    );
    assert.ok(insertCount >= 9);
    assert.deepEqual(await snapshotOf(target.db), oldDbSnapshot);
    assert.deepEqual(target.fs.liveSnapshot(), oldFiles);
    assert.equal(await target.db.get("SELECT key FROM settings WHERE key='__zhiyu_restore__'"), undefined);
    assert.equal((await target.db.get<{ title: string }>("SELECT title FROM projects WHERE id='p_old'"))?.title, '旧项目');
    const localAiAfterRollback = await target.db.get<{ value_json: string }>("SELECT value_json FROM settings WHERE key='ai-providers'");
    assert.equal(localAiAfterRollback?.value_json, LOCAL_AI);

    // Commit succeeds, but file installation fails once. Marker must remain, live files untouched,
    // and startup recovery must finish the idempotent install and clear marker/staging.
    target.fs.failNextInstall = 1;
    await rejectsWithCode(service.restoreBackup(staged), 'BACKUP_FILE_INSTALL_FAILED');
    const markerRow = await target.db.get<{ value_json: string }>("SELECT value_json FROM settings WHERE key='__zhiyu_restore__'");
    assert.ok(markerRow);
    assert.equal(JSON.parse(markerRow!.value_json).token, token);
    assert.equal(JSON.parse(markerRow!.value_json).schemaVersion, 5);
    assert.equal((await target.db.get<{ title: string }>("SELECT title FROM projects WHERE id='p1'"))?.title, '项目一');
    assert.equal((await target.db.get("SELECT id FROM projects WHERE id='p_old'")), undefined);
    assert.deepEqual(target.fs.liveSnapshot(), oldFiles);
    assert.equal(target.fs.installCalls, 0);

    assert.equal(await service.recoverPendingRestore(), 'recovered');
    assert.equal(await target.db.get("SELECT key FROM settings WHERE key='__zhiyu_restore__'"), undefined);
    assert.equal(await target.fs.openStaging(token), null);
    assert.deepEqual(target.fs.liveSnapshot(), {
      s1: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      s2: [21, 22, 23, 24, 25],
      'thumb:s1': [11, 12, 13, 14],
    });
    assert.equal(target.fs.installCalls, 1);
    assert.equal(await service.recoverPendingRestore(), 'none');
    const localAiAfterRecovery = await target.db.get<{ value_json: string }>("SELECT value_json FROM settings WHERE key='ai-providers'");
    assert.equal(localAiAfterRecovery?.value_json, LOCAL_AI);

    // Missing staging after a committed marker must keep the app blocked and keep the marker.
    const targetBlocked = await createEmptyTarget(LOCAL_AI);
    try {
      const serviceBlocked = createBackupService(targetBlocked.db, targetBlocked.fs, { appVersion: '0.8.0-test', now: () => 1 });
      const stagedBlocked = await serviceBlocked.stageBackupArchive(createBytesBackupSource(exported.bytes), { token: 'restore-missing-staging-1234' });
      targetBlocked.fs.failNextInstall = 1;
      await rejectsWithCode(serviceBlocked.restoreBackup(stagedBlocked), 'BACKUP_FILE_INSTALL_FAILED');
      targetBlocked.fs.stagings.delete('restore-missing-staging-1234');
      await rejectsWithCode(serviceBlocked.recoverPendingRestore(), 'BACKUP_RECOVERY_BLOCKED');
      assert.ok(await targetBlocked.db.get("SELECT key FROM settings WHERE key='__zhiyu_restore__'"));
      assert.equal(targetBlocked.fs.installCalls, 0);
    } finally {
      await targetBlocked.db.close?.();
    }
  } finally {
    await source.db.close?.();
    await target.db.close?.();
  }
});

test('导出持锁期间并发写入排队，快照不含并发项目，写事务在导出结束后完成', async () => {
  const source = await createFixture();
  try {
    const base = createMemoryBackupSink();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let hitResolve: () => void = () => {};
    const hit = new Promise<void>((resolve) => { hitResolve = resolve; });
    let paused = false;
    const slowSink = {
      async write(chunk: Uint8Array) {
        await base.write(chunk);
        if (!paused) {
          paused = true;
          hitResolve();
          await gate;
        }
      },
    };
    const exportPromise = exportBackupToSink({
      db: source.db,
      files: source.fs,
      sink: slowSink,
      appVersion: '0.8.0-test',
      now: 1_790_000_000_400,
      limits: { chunkBytes: 4 },
    });
    await hit;
    let writeDone = false;
    let writeError: unknown = null;
    const writePromise = source.db.run(
      "INSERT INTO projects (id,title,permission_mode,created_at,updated_at) VALUES ('p_concurrent','并发项目','confirm',999,999)",
    ).then(
      () => { writeDone = true; },
      (error: unknown) => { writeError = error; writeDone = true; },
    );
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(writeDone, false, '导出事务应持锁使并发写等待');
    release();
    const exported = await exportPromise;
    await writePromise;
    assert.equal(writeError, null);
    assert.equal(writeDone, true);
    const parsed = await readBackupArchiveBytes(base.toBytes());
    assert.deepEqual(tableRows(parsed.database, 'projects').map((row) => row[0]), ['p1', 'p2']);
    assert.equal(exported.manifest.database.rowCounts.projects, 2);
    assert.ok(await source.db.get("SELECT id FROM projects WHERE id='p_concurrent'"));
  } finally {
    await source.db.close?.();
  }
});
