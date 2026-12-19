import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { connect } from '@tursodatabase/database';
import {
  BACKUP_DUPLICATE_JSON_KEY,
  DEFAULT_MIGRATIONS,
  StorageError,
  adaptTursoDatabase,
  captureDatabaseSnapshot,
  createBytesBackupSource,
  createMemoryBackupSink,
  exportBackupToSink,
  normalizeReaderPreferencesJson,
  readBackupArchive,
  readBackupArchiveBytes,
  replaceDatabaseFromSnapshot,
  runMigrations,
  sanitizeAiMessageMeta,
  validateDatabaseSnapshot,
  validateLiveSchema,
  validateStrictJson,
  type BackupCell,
  type BackupDatabaseSnapshot,
  type SqlDatabase,
  type SqlQueryExecutor,
} from '../dist/index.js';
import { FakeBackupFileSystem, makeEmptySnapshot, makeManifest, packArchive } from './backup-helpers.ts';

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

function assertThrowsCode(fn: () => unknown, code: string): void {
  assert.throws(fn, (error: unknown) => error instanceof StorageError && error.code === code);
}

function packRaw(manifestBytes: Uint8Array, databaseBytes: Uint8Array, fileBytes: Uint8Array[] = []): Uint8Array {
  const header = Buffer.alloc(12);
  header.write('ZYBK', 0, 'ascii');
  header.writeUInt16LE(1, 4);
  header.writeUInt16LE(0, 6);
  header.writeUInt32LE(manifestBytes.length, 8);
  const body = Buffer.concat([
    header,
    Buffer.from(manifestBytes),
    Buffer.from(databaseBytes),
    ...fileBytes.map((bytes) => Buffer.from(bytes)),
  ]);
  return new Uint8Array(Buffer.concat([body, createHash('sha256').update(body).digest()]));
}

function withTableRows(
  snapshot: BackupDatabaseSnapshot,
  tableName: string,
  rows: readonly (readonly BackupCell[])[],
): BackupDatabaseSnapshot {
  return {
    ...snapshot,
    tables: snapshot.tables.map((table) => table.name === tableName ? { ...table, rows } : table),
  };
}

function cardRow(
  id: string,
  projectId: string,
  annotationId: BackupCell,
  overrides: Partial<Record<number, BackupCell>> = {},
): BackupCell[] {
  const row: BackupCell[] = [
    id, projectId, 'd1', 'front', 'back', null, ['int', '0'], ['int', '0'], ['int', '0'], ['int', '0'],
    null, null, ['int', '1'], ['int', '1'], null, null, annotationId,
  ];
  for (const [index, cell] of Object.entries(overrides)) row[Number(index)] = cell as BackupCell;
  return row;
}

async function freshDb(): Promise<SqlDatabase> {
  const db = adaptTursoDatabase(await connect(':memory:'));
  await runMigrations(db, DEFAULT_MIGRATIONS, () => 1000);
  return db;
}

test('BKP-01 严格 JSON 任意层拒绝冲突/转义同名/嵌套重复 key，并拒绝伪造归档且不 seal staging', async () => {
  assert.equal(validateStrictJson('{"a":1,"b":[{"c":true},null,"x"]}'), true);
  assert.equal(validateStrictJson('{"a":1,}'), false);
  assert.equal(validateStrictJson('{"a":1} trailing'), false);
  assert.equal(validateStrictJson('{"a":01}'), false);
  for (const duplicate of [
    '{"a":1,"a":2}',
    '{"a":1,"\\u0061":2}',
    '{"\\u0061":1,"a":2}',
    '{"outer":{"x":1,"\\u0078":2}}',
    '[{"a":1,"b":2,"a":3}]',
    '{"emoji":"😀","emoji":"😀"}',
    '{"\\ud83d\\ude00":1,"😀":2}',
  ]) {
    assertThrowsCode(() => validateStrictJson(duplicate), BACKUP_DUPLICATE_JSON_KEY);
  }

  const snapshot = makeEmptySnapshot();
  const dbBytes = Buffer.from(JSON.stringify(snapshot), 'utf8');
  const manifest = makeManifest(snapshot, dbBytes, []);
  const manifestText = JSON.stringify(manifest);
  const duplicateManifestText = manifestText.replace('"scope":"full"', '"scope":"not-full","scope":"full"');
  assert.notEqual(duplicateManifestText, manifestText);
  const fs1 = new FakeBackupFileSystem();
  const staging1 = await fs1.createStaging('audit-json-staging-token-1');
  await rejectsWithCode(
    readBackupArchive(createBytesBackupSource(packRaw(Buffer.from(duplicateManifestText, 'utf8'), dbBytes)), { sink: staging1 }),
    BACKUP_DUPLICATE_JSON_KEY,
  );
  assert.equal(staging1.sealed, false);

  const duplicateDb = Buffer.from(
    JSON.stringify(snapshot).replace('"schemaVersion":5', '"schemaVersion":4,"schemaVersion":5'),
    'utf8',
  );
  const manifest2 = makeManifest(snapshot, duplicateDb, []);
  const fs2 = new FakeBackupFileSystem();
  const staging2 = await fs2.createStaging('audit-json-staging-token-2');
  await rejectsWithCode(
    readBackupArchive(createBytesBackupSource(packRaw(Buffer.from(JSON.stringify(manifest2), 'utf8'), duplicateDb)), { sink: staging2 }),
    BACKUP_DUPLICATE_JSON_KEY,
  );
  assert.equal(staging2.sealed, false);

  const nestedDb = Buffer.from(
    JSON.stringify(snapshot).replace('"name":"projects"', '"name":"other","name":"projects"'),
    'utf8',
  );
  const manifest3 = makeManifest(snapshot, nestedDb, []);
  await rejectsWithCode(
    readBackupArchiveBytes(packRaw(Buffer.from(JSON.stringify(manifest3), 'utf8'), nestedDb)),
    BACKUP_DUPLICATE_JSON_KEY,
  );

  assertThrowsCode(
    () => normalizeReaderPreferencesJson('{"global":{"fontSize":12,"fontSize":44}}'),
    BACKUP_DUPLICATE_JSON_KEY,
  );
  assertThrowsCode(
    () => normalizeReaderPreferencesJson('{"global":{"font\\u0053ize":12,"fontSize":44}}'),
    BACKUP_DUPLICATE_JSON_KEY,
  );
  assert.equal(normalizeReaderPreferencesJson('{"global":{"fontSize":22}}').includes('"fontSize":22'), true);
  assert.equal(sanitizeAiMessageMeta('not valid json'), null);
  assertThrowsCode(() => sanitizeAiMessageMeta('{"status":"done","status":"pending"}'), BACKUP_DUPLICATE_JSON_KEY);
  assertThrowsCode(
    () => sanitizeAiMessageMeta('{"status":"done","operations":[{"type":"x","type":"y"}]}'),
    BACKUP_DUPLICATE_JSON_KEY,
  );

  const meta = '{"status":"done","status":"pending","operations":[]}';
  const messageRow: BackupCell[] = ['m1', 'p1', 'c1', ['int', '1'], 'assistant', 'hi', meta, ['int', '1']];
  const messageSnapshot = withTableRows(snapshot, 'messages', [messageRow]);
  assertThrowsCode(() => validateDatabaseSnapshot(messageSnapshot), BACKUP_DUPLICATE_JSON_KEY);
  const msgBytes = Buffer.from(JSON.stringify(messageSnapshot), 'utf8');
  const msgManifest = makeManifest(messageSnapshot, msgBytes, []);
  const fs3 = new FakeBackupFileSystem();
  const staging3 = await fs3.createStaging('audit-json-staging-token-3');
  await rejectsWithCode(
    readBackupArchive(createBytesBackupSource(packRaw(Buffer.from(JSON.stringify(msgManifest), 'utf8'), msgBytes)), { sink: staging3 }),
    BACKUP_DUPLICATE_JSON_KEY,
  );
  assert.equal(staging3.sealed, false);
});

test('BKP-02 INTEGER 列中 1e20/-1e20/越界整数型 REAL/极值合法往返；仅会被亲和性转换的值拒绝', async () => {
  const source = await freshDb();
  try {
    const insertCard = `INSERT INTO cards
      (id,project_id,deck_id,front,back,basis,suspended,due_at,reps,lapses,state_json,logs_json,created_at,updated_at,anki_key,tags_json,source_annotation_id)
      VALUES ('c1','p1','d1','front','back',NULL,0,?,0,0,NULL,NULL,1,1,NULL,NULL,NULL)`;
    const values = [
      1.5,
      1e20,
      -1e20,
      2 ** 63 + 2048,
      -(2 ** 63) - 2048,
      Number.MAX_VALUE,
      Number.MIN_VALUE,
    ];
    for (const value of values) {
      await source.run('DELETE FROM cards');
      await source.run(insertCard, [value]);
      const liveType = await source.get<{ t: string }>('SELECT typeof(due_at) AS t FROM cards');
      assert.equal(liveType?.t, 'real', `value ${value} should stay REAL in INTEGER affinity`);
      const snapshot = await source.transaction((tx) => captureDatabaseSnapshot(tx));
      assert.deepEqual(snapshot.tables.find((table) => table.name === 'cards')!.rows[0][7], ['real', value]);
      const sink = createMemoryBackupSink();
      await exportBackupToSink({
        db: source,
        files: new FakeBackupFileSystem(),
        sink,
        appVersion: '0.8.0-audit',
        now: 1,
        limits: { chunkBytes: 64 },
      });
      const parsed = await readBackupArchiveBytes(sink.toBytes());
      assert.deepEqual(parsed.database, snapshot);
      const target = await freshDb();
      try {
        await replaceDatabaseFromSnapshot(target, parsed.database);
        const restored = await target.get<{ t: string; v: number }>('SELECT typeof(due_at) AS t, due_at AS v FROM cards');
        assert.equal(restored?.t, 'real');
        assert.equal(restored?.v, value);
      } finally {
        await target.close?.();
      }
    }

    // SQL REAL literals (not JS parameter binding) at the exact int64 affinity boundaries.
    const boundaryCases = [
      { literal: '9223372036854774784.0', type: 'integer', cell: ['int', '9223372036854774784'] },
      { literal: '-9223372036854774784.0', type: 'integer', cell: ['int', '-9223372036854774784'] },
      { literal: '9223372036854775808.0', type: 'real', cell: ['real', 2 ** 63] },
      { literal: '-9223372036854775808.0', type: 'real', cell: ['real', -(2 ** 63)] },
    ];
    for (const boundary of boundaryCases) {
      await source.run('DELETE FROM cards');
      await source.run(insertCard, [0]);
      await source.exec(`UPDATE cards SET due_at = ${boundary.literal}`);
      const live = await source.get<{ t: string }>('SELECT typeof(due_at) AS t FROM cards');
      assert.equal(live?.t, boundary.type, `SQL literal ${boundary.literal}`);
      const snapshot = await source.transaction((tx) => captureDatabaseSnapshot(tx));
      assert.deepEqual(snapshot.tables.find((table) => table.name === 'cards')!.rows[0][7], boundary.cell);
      const sink = createMemoryBackupSink();
      await exportBackupToSink({
        db: source,
        files: new FakeBackupFileSystem(),
        sink,
        appVersion: '0.8.0-audit',
        now: 1,
        limits: { chunkBytes: 64 },
      });
      const parsed = await readBackupArchiveBytes(sink.toBytes());
      const target = await freshDb();
      try {
        await replaceDatabaseFromSnapshot(target, parsed.database);
        const restored = await target.transaction((tx) => captureDatabaseSnapshot(tx));
        assert.deepEqual(restored.tables.find((table) => table.name === 'cards')!.rows[0][7], boundary.cell);
        const restoredLive = await target.get<{ t: string }>('SELECT typeof(due_at) AS t FROM cards');
        assert.equal(restoredLive?.t, boundary.type);
      } finally {
        await target.close?.();
      }
    }
  } finally {
    await source.close?.();
  }

  const base = makeEmptySnapshot();
  for (const rejectedReal of [9223372036854774784, -9223372036854774784, 1, 0, -0]) {
    const forged = withTableRows(base, 'cards', [cardRow('c1', 'p1', null, { 7: ['real', rejectedReal] })]);
    assertThrowsCode(() => validateDatabaseSnapshot(forged), 'BACKUP_CELL_AFFINITY_MISMATCH');
  }
  for (const acceptedReal of [
    1.5,
    1e20,
    -1e20,
    2 ** 63,
    -(2 ** 63),
    2 ** 63 + 2048,
    -(2 ** 63) - 2048,
  ]) {
    const accepted = withTableRows(base, 'cards', [cardRow('c1', 'p1', null, { 7: ['real', acceptedReal] })]);
    assert.doesNotThrow(() => validateDatabaseSnapshot(accepted));
  }
});

test('BKP-03 本机 ai-providers 为合法 BLOB、畸形文本与异常 updated_at 时原样保留并通过恢复校验', async () => {
  const snapshot = makeEmptySnapshot();
  const blobTarget = await freshDb();
  try {
    await blobTarget.run("INSERT INTO projects (id,title,permission_mode,created_at,updated_at) VALUES ('p_old','old','trust',1,1)");
    await blobTarget.run("INSERT INTO settings (key,value_json,updated_at) VALUES ('ai-providers',X'00FF41',9007199254740993)");
    await replaceDatabaseFromSnapshot(blobTarget, snapshot, { markerToken: 'audit-local-ai-token-1234', now: 2000 });
    assert.equal(await blobTarget.get("SELECT id FROM projects WHERE id='p_old'"), undefined);
    const row = await blobTarget.get<{ t: string; h: string; u: string }>(
      "SELECT typeof(value_json) AS t, hex(value_json) AS h, CAST(updated_at AS TEXT) AS u FROM settings WHERE key='ai-providers'",
    );
    assert.deepEqual(row, { t: 'blob', h: '00FF41', u: '9007199254740993' });
  } finally {
    await blobTarget.close?.();
  }

  const textTarget = await freshDb();
  try {
    const malformed = '{not valid json: secret-local';
    await textTarget.run("INSERT INTO projects (id,title,permission_mode,created_at,updated_at) VALUES ('p_old','old','trust',1,1)");
    await textTarget.run('INSERT INTO settings (key,value_json,updated_at) VALUES (?,?,?)', ['ai-providers', malformed, 777]);
    await replaceDatabaseFromSnapshot(textTarget, snapshot, { markerToken: 'audit-local-ai-token-5678', now: 2000 });
    assert.equal(await textTarget.get("SELECT id FROM projects WHERE id='p_old'"), undefined);
    const row = await textTarget.get<{ t: string; v: string; u: number }>(
      "SELECT typeof(value_json) AS t, value_json AS v, updated_at AS u FROM settings WHERE key='ai-providers'",
    );
    assert.deepEqual(row, { t: 'text', v: malformed, u: 777 });
  } finally {
    await textTarget.close?.();
  }
});

test('BKP-04 同名 partial/COLLATE/DESC/表达式/额外列索引漂移被拒，规范引号 DDL 仍可通过', async () => {
  const mutations = [
    {
      name: 'partial regular index',
      sql: [
        'DROP INDEX idx_quiz_questions_quiz_id',
        'CREATE INDEX idx_quiz_questions_quiz_id ON quiz_questions(quiz_id) WHERE quiz_id IS NOT NULL',
      ],
    },
    {
      name: 'partial unique index',
      sql: [
        'DROP INDEX idx_cards_source_annotation',
        "CREATE UNIQUE INDEX idx_cards_source_annotation ON cards(project_id, source_annotation_id) WHERE project_id = 'p1'",
      ],
    },
    {
      name: 'collation drift',
      sql: [
        'DROP INDEX idx_annotations_source_id',
        'CREATE INDEX idx_annotations_source_id ON annotations(source_id COLLATE NOCASE)',
      ],
    },
    {
      name: 'DESC drift',
      sql: [
        'DROP INDEX idx_cards_deck_id',
        'CREATE INDEX idx_cards_deck_id ON cards(deck_id DESC)',
      ],
    },
    {
      name: 'expression drift',
      sql: [
        'DROP INDEX idx_messages_project_id',
        'CREATE INDEX idx_messages_project_id ON messages(lower(project_id))',
      ],
    },
  ];
  for (const mutation of mutations) {
    const db = await freshDb();
    try {
      for (const statement of mutation.sql) await db.exec(statement);
      await rejectsWithCode(validateLiveSchema(db), 'BACKUP_SCHEMA_MISMATCH');
      await rejectsWithCode(db.transaction((tx) => captureDatabaseSnapshot(tx)), 'BACKUP_SCHEMA_MISMATCH');
      const sink = createMemoryBackupSink();
      await rejectsWithCode(
        exportBackupToSink({ db, files: new FakeBackupFileSystem(), sink, appVersion: '0.8.0-audit', now: 1 }),
        'BACKUP_SCHEMA_MISMATCH',
      );
      assert.equal(sink.bytesWritten, 0, mutation.name);
    } finally {
      await db.close?.();
    }
  }

  const canonicalQuoted = await freshDb();
  try {
    await canonicalQuoted.exec('DROP INDEX idx_annotations_project_id');
    await canonicalQuoted.exec('CREATE INDEX "idx_annotations_project_id" ON "annotations" ("project_id")');
    await validateLiveSchema(canonicalQuoted);
    await canonicalQuoted.transaction((tx) => captureDatabaseSnapshot(tx));
  } finally {
    await canonicalQuoted.close?.();
  }

  const extraColumn = await freshDb();
  try {
    await extraColumn.exec('ALTER TABLE projects ADD COLUMN hidden_extra TEXT');
    await rejectsWithCode(validateLiveSchema(extraColumn), 'BACKUP_SCHEMA_MISMATCH');
  } finally {
    await extraColumn.close?.();
  }
});

test('BKP-05 非空摘录关联唯一性在读/stage 前拒绝且不 seal；restore 约束错误规范化为稳定备份码并回滚', async () => {
  const base = makeEmptySnapshot();
  const duplicateCards = withTableRows(base, 'cards', [
    cardRow('c1', 'p1', 'a1'),
    cardRow('c2', 'p1', 'a1'),
  ]);
  assertThrowsCode(() => validateDatabaseSnapshot(duplicateCards), 'BACKUP_DUPLICATE_ANNOTATION_LINK');
  const dbBytes = Buffer.from(JSON.stringify(duplicateCards), 'utf8');
  const manifest = makeManifest(duplicateCards, dbBytes, []);
  const archive = packArchive(manifest, dbBytes);
  const fs = new FakeBackupFileSystem();
  const staging = await fs.createStaging('audit-unique-staging-token-1');
  await rejectsWithCode(
    readBackupArchive(createBytesBackupSource(archive), { sink: staging }),
    'BACKUP_DUPLICATE_ANNOTATION_LINK',
  );
  assert.equal(staging.sealed, false);
  assert.equal(fs.installCalls, 0);

  // NULL links never conflict; BLOB and TEXT with identical bytes are distinct storage classes.
  const nullLinks = withTableRows(base, 'cards', [
    cardRow('c1', 'p1', null),
    cardRow('c2', 'p1', null),
  ]);
  assert.doesNotThrow(() => validateDatabaseSnapshot(nullLinks));
  const blobAndText = withTableRows(base, 'cards', [
    cardRow('c1', 'p1', ['blob', '61']),
    cardRow('c2', 'p1', 'a'),
  ]);
  assert.doesNotThrow(() => validateDatabaseSnapshot(blobAndText));
  const duplicateBlobs = withTableRows(base, 'cards', [
    cardRow('c1', 'p1', ['blob', '61']),
    cardRow('c2', 'p1', ['blob', '61']),
  ]);
  assertThrowsCode(() => validateDatabaseSnapshot(duplicateBlobs), 'BACKUP_DUPLICATE_ANNOTATION_LINK');
  // Bound TEXT is persisted as UTF-8: distinct lone surrogates both become U+FFFD and collide.
  const loneSurrogateCollision = withTableRows(base, 'cards', [
    cardRow('c1', 'p1', '\ud800'),
    cardRow('c2', 'p1', '\ud801'),
  ]);
  assertThrowsCode(() => validateDatabaseSnapshot(loneSurrogateCollision), 'BACKUP_DUPLICATE_ANNOTATION_LINK');

  // Real driver NOT NULL constraint failure inside restore maps to a stable backup code and rolls back.
  const target = await freshDb();
  try {
    await target.run("INSERT INTO projects (id,title,permission_mode,created_at,updated_at) VALUES ('p_old','old','trust',1,1)");
    await target.run("INSERT INTO settings (key,value_json,updated_at) VALUES ('ai-providers','{\"providers\":[]}',777)");
    const badFront = withTableRows(base, 'cards', [cardRow('c1', 'p1', null, { 3: null })]);
    await rejectsWithCode(
      replaceDatabaseFromSnapshot(target, badFront, { markerToken: 'audit-constraint-token-1234', now: 10 }),
      'BACKUP_RESTORE_CONSTRAINT_FAILED',
    );
    assert.equal((await target.get<{ id: string }>("SELECT id FROM projects WHERE id='p_old'"))?.id, 'p_old');
    assert.equal(await target.get("SELECT key FROM settings WHERE key='__zhiyu_restore__'"), undefined);
    assert.equal((await target.get<{ value_json: string }>("SELECT value_json FROM settings WHERE key='ai-providers'"))?.value_json, '{"providers":[]}');
  } finally {
    await target.close?.();
  }

  // Injected driver UNIQUE constraint error is also normalized (not leaked as GenericFailure text).
  const uniqueTarget = await freshDb();
  try {
    await uniqueTarget.run("INSERT INTO projects (id,title,permission_mode,created_at,updated_at) VALUES ('p_old','old','trust',1,1)");
    const validOneCard = withTableRows(base, 'cards', [cardRow('c1', 'p1', 'a1')]);
    const wrapped: SqlDatabase = {
      exec: (sql) => uniqueTarget.exec(sql),
      run: (sql, params) => uniqueTarget.run(sql, params),
      get: (sql, params) => uniqueTarget.get(sql, params),
      all: (sql, params) => uniqueTarget.all(sql, params),
      transaction: (fn) => uniqueTarget.transaction(async (tx) => {
        const faultyTx: SqlQueryExecutor = {
          exec: (sql) => tx.exec(sql),
          run: async (sql, params) => {
            if (sql.startsWith('INSERT INTO "cards"')) {
              throw new Error('SQLITE_CONSTRAINT_UNIQUE: UNIQUE constraint failed: cards.(project_id, source_annotation_id)');
            }
            return tx.run(sql, params);
          },
          get: (sql, params) => tx.get(sql, params),
          all: (sql, params) => tx.all(sql, params),
        };
        return fn(faultyTx);
      }),
    };
    const error = await rejectsWithCode(
      replaceDatabaseFromSnapshot(wrapped, validOneCard, { markerToken: 'audit-constraint-token-5678', now: 10 }),
      'BACKUP_RESTORE_CONSTRAINT_FAILED',
    );
    assert.equal(/UNIQUE constraint failed/.test(error.message), false);
    assert.equal((await uniqueTarget.get<{ id: string }>("SELECT id FROM projects WHERE id='p_old'"))?.id, 'p_old');
    assert.equal(await uniqueTarget.get("SELECT key FROM settings WHERE key='__zhiyu_restore__'"), undefined);
  } finally {
    await uniqueTarget.close?.();
  }
});
