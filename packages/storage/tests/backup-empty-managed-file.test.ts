import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import {
  DEFAULT_MIGRATIONS,
  StorageError,
  adaptTursoDatabase,
  createBackupService,
  createBytesBackupSource,
  createMemoryBackupSink,
  exportBackupToSink,
  readBackupArchive,
  readBackupArchiveBytes,
  replaceDatabaseFromSnapshot,
  runMigrations,
  validateBackupManifest,
  validateDatabaseSnapshot,
  writeBackupArchive,
  type BackupCell,
  type BackupDatabaseSnapshot,
  type SqlDatabase,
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

function withRows(
  snapshot: BackupDatabaseSnapshot,
  tableName: string,
  rows: readonly (readonly BackupCell[])[],
): BackupDatabaseSnapshot {
  return {
    ...snapshot,
    tables: snapshot.tables.map((table) => table.name === tableName ? { ...table, rows } : table),
  };
}

const projectRow: BackupCell[] = ['p1', '项目', 'confirm', ['int', '1'], ['int', '1'], null];

function sourceRow(
  sizeBytes: number,
  thumbState: string | null,
  thumbBytes: number,
  projectId = 'p1',
): BackupCell[] {
  return [
    's1', projectId, '资料', 'pdf', 'a.pdf', ['int', String(sizeBytes)], thumbState, ['int', String(thumbBytes)],
    null, ['real', 0], null, ['int', '1'], ['int', '1'], null,
  ];
}

function snapshotWithSource(sizeBytes: number, thumbState: string | null, thumbBytes: number): BackupDatabaseSnapshot {
  return withRows(
    withRows(makeEmptySnapshot(), 'projects', [projectRow]),
    'sources',
    [sourceRow(sizeBytes, thumbState, thumbBytes)],
  );
}

async function freshDb(): Promise<SqlDatabase> {
  const db = adaptTursoDatabase(await connect(':memory:'));
  await runMigrations(db, DEFAULT_MIGRATIONS, () => 1000);
  return db;
}

test('零字节 manifest 文件条目（source/cover/未引用）在任何 staging 写入前被拒，不 seal、不安装', async () => {
  const snapshot = makeEmptySnapshot();
  const databaseBytes = Buffer.from(JSON.stringify(snapshot), 'utf8');
  const serviceDb = await freshDb();
  try {
    for (const entry of [
      { key: 'ghost', size: 0, kind: 'source' as const },
      { key: 'thumb:ghost', size: 0, kind: 'cover' as const },
      { key: 's-zero', size: 0, kind: 'source' as const },
    ]) {
    const manifest = makeManifest(snapshot, databaseBytes, [entry]);
    assertThrowsCode(() => validateBackupManifest(manifest), 'BACKUP_EMPTY_MANAGED_FILE');
    const writeSink = createMemoryBackupSink();
    await rejectsWithCode(
      writeBackupArchive({ manifest, databaseBytes, files: [], sink: writeSink }),
      'BACKUP_EMPTY_MANAGED_FILE',
    );
    assert.equal(writeSink.bytesWritten, 0);

    const archive = packArchive(manifest, databaseBytes);
    const fs = new FakeBackupFileSystem();
    const staging = await fs.createStaging('zero-entry-staging-token-123');
    await rejectsWithCode(
      readBackupArchive(createBytesBackupSource(archive), { sink: staging }),
      'BACKUP_EMPTY_MANAGED_FILE',
    );
    assert.equal(staging.sealed, false);
    assert.equal(staging.chunks.size, 0);
    assert.equal(fs.installCalls, 0);

    const service = createBackupService(serviceDb, fs, { appVersion: '0.8.1-test', now: () => 1 });
    await rejectsWithCode(
      service.stageBackupArchive(createBytesBackupSource(archive), { token: 'zero-entry-service-token-1' }),
      'BACKUP_EMPTY_MANAGED_FILE',
    );
    assert.equal(fs.stagings.has('zero-entry-service-token-1'), false);
    assert.equal(fs.installCalls, 0);
    }
  } finally {
    await serviceDb.close?.();
  }
});

test('归档中受管 source size_bytes=0 或 ready 封面 thumb_bytes=0 在 validate/read/stage 前拒绝', async () => {
  const zeroSource = snapshotWithSource(0, 'pending', 0);
  assertThrowsCode(() => validateDatabaseSnapshot(zeroSource), 'BACKUP_EMPTY_MANAGED_FILE');
  const zeroSourceBytes = Buffer.from(JSON.stringify(zeroSource), 'utf8');
  const zeroSourceManifest = makeManifest(zeroSource, zeroSourceBytes, []);
  const zeroSourceArchive = packArchive(zeroSourceManifest, zeroSourceBytes);
  const fs1 = new FakeBackupFileSystem();
  const staging1 = await fs1.createStaging('zero-source-db-staging-token');
  await rejectsWithCode(
    readBackupArchive(createBytesBackupSource(zeroSourceArchive), { sink: staging1 }),
    'BACKUP_EMPTY_MANAGED_FILE',
  );
  assert.equal(staging1.sealed, false);
  assert.equal(fs1.installCalls, 0);
  const liveBefore = fs1.liveSnapshot();
  const service1 = createBackupService(await freshDb(), fs1, { appVersion: '0.8.1-test', now: () => 1 });
  await rejectsWithCode(
    service1.stageBackupArchive(createBytesBackupSource(zeroSourceArchive), { token: 'zero-source-service-token-1' }),
    'BACKUP_EMPTY_MANAGED_FILE',
  );
  assert.equal(fs1.stagings.has('zero-source-service-token-1'), false);
  assert.deepEqual(fs1.liveSnapshot(), liveBefore);

  // Manifest itself has a positive size, but the DB row claims 0: still rejected before seal.
  const oneSource = snapshotWithSource(1, 'failed', 0);
  const oneSourceBytes = Buffer.from(JSON.stringify(oneSource), 'utf8');
  const zeroDbBytes = Buffer.from(JSON.stringify(zeroSource), 'utf8');
  const mismatchManifest = makeManifest(zeroSource, zeroDbBytes, [{ key: 's1', size: 1, kind: 'source' }]);
  const mismatchArchive = packArchive(mismatchManifest, zeroDbBytes, new Map([['s1', new Uint8Array([7])]]));
  const fs2 = new FakeBackupFileSystem();
  const staging2 = await fs2.createStaging('zero-source-mismatch-token-1');
  await rejectsWithCode(
    readBackupArchive(createBytesBackupSource(mismatchArchive), { sink: staging2 }),
    'BACKUP_EMPTY_MANAGED_FILE',
  );
  assert.equal(staging2.sealed, false);
  assert.equal(fs2.installCalls, 0);

  const readyZeroCover = snapshotWithSource(1, 'ready', 0);
  assertThrowsCode(() => validateDatabaseSnapshot(readyZeroCover), 'BACKUP_EMPTY_MANAGED_FILE');
  const readyBytes = Buffer.from(JSON.stringify(readyZeroCover), 'utf8');
  const readyManifest = makeManifest(readyZeroCover, readyBytes, [{ key: 's1', size: 1, kind: 'source' }]);
  const readyArchive = packArchive(readyManifest, readyBytes, new Map([['s1', new Uint8Array([7])]]));
  const fs3 = new FakeBackupFileSystem();
  const staging3 = await fs3.createStaging('zero-cover-staging-token-123');
  await rejectsWithCode(
    readBackupArchive(createBytesBackupSource(readyArchive), { sink: staging3 }),
    'BACKUP_EMPTY_MANAGED_FILE',
  );
  assert.equal(staging3.sealed, false);
  assert.equal(fs3.installCalls, 0);

  const coverEntryZero = makeManifest(oneSource, oneSourceBytes, [
    { key: 's1', size: 1, kind: 'source' },
    { key: 'thumb:s1', size: 0, kind: 'cover' },
  ]);
  assertThrowsCode(() => validateBackupManifest(coverEntryZero), 'BACKUP_EMPTY_MANAGED_FILE');
});

test('真实 Turso 导出前拒绝零字节受管原件/ready 零字节封面，孤儿零大小行仍可保留', async () => {
  const zeroSourceDb = await freshDb();
  try {
    await zeroSourceDb.run("INSERT INTO projects (id,title,permission_mode,created_at,updated_at) VALUES ('p1','项目','confirm',1,1)");
    await zeroSourceDb.run(
      "INSERT INTO sources (id,project_id,title,kind,filename,size_bytes,thumb_state,thumb_bytes,created_at,updated_at) VALUES ('s1','p1','空原件','pdf','a.pdf',0,'pending',0,1,1)",
    );
    const fs = new FakeBackupFileSystem();
    fs.seed('s1', new Uint8Array());
    const before = fs.liveSnapshot();
    const sink = createMemoryBackupSink();
    await rejectsWithCode(
      exportBackupToSink({ db: zeroSourceDb, files: fs, sink, appVersion: '0.8.1-test', now: 1 }),
      'BACKUP_EMPTY_MANAGED_FILE',
    );
    assert.equal(sink.bytesWritten, 0);
    assert.deepEqual(fs.liveSnapshot(), before);
  } finally {
    await zeroSourceDb.close?.();
  }

  const zeroCoverDb = await freshDb();
  try {
    await zeroCoverDb.run("INSERT INTO projects (id,title,permission_mode,created_at,updated_at) VALUES ('p1','项目','confirm',1,1)");
    await zeroCoverDb.run(
      "INSERT INTO sources (id,project_id,title,kind,filename,size_bytes,thumb_state,thumb_bytes,created_at,updated_at) VALUES ('s1','p1','零封面','pdf','a.pdf',1,'ready',0,1,1)",
    );
    const fs = new FakeBackupFileSystem();
    fs.seed('s1', new Uint8Array([1]));
    const before = fs.liveSnapshot();
    const sink = createMemoryBackupSink();
    await rejectsWithCode(
      exportBackupToSink({ db: zeroCoverDb, files: fs, sink, appVersion: '0.8.1-test', now: 1 }),
      'BACKUP_EMPTY_MANAGED_FILE',
    );
    assert.equal(sink.bytesWritten, 0);
    assert.deepEqual(fs.liveSnapshot(), before);
  } finally {
    await zeroCoverDb.close?.();
  }

  // Orphan rows are preserved as raw DB data and never enter the managed file ledger.
  const orphanDb = await freshDb();
  try {
    await orphanDb.run(
      "INSERT INTO sources (id,project_id,title,kind,filename,size_bytes,thumb_state,thumb_bytes,created_at,updated_at) VALUES ('s_orphan','p_missing','孤儿零大小','pdf','orphan.pdf',0,'ready',0,1,1)",
    );
    const sink = createMemoryBackupSink();
    const exported = await exportBackupToSink({
      db: orphanDb,
      files: new FakeBackupFileSystem(),
      sink,
      appVersion: '0.8.1-test',
      now: 1,
    });
    assert.deepEqual(exported.manifest.files, []);
    const parsed = await readBackupArchiveBytes(sink.toBytes());
    const orphan = parsed.database.tables.find((table) => table.name === 'sources')!.rows[0];
    assert.equal(orphan[0], 's_orphan');
    assert.deepEqual(orphan[5], ['int', '0']);
  } finally {
    await orphanDb.close?.();
  }
});

test('合法空 BLOB（X\'\'）不受受管文件非空规则影响，仍可导出、读取并恢复', async () => {
  const source = await freshDb();
  const target = await freshDb();
  try {
    await source.run("INSERT INTO projects (id,title,permission_mode,created_at,updated_at) VALUES ('p1','项目','confirm',1,1)");
    await source.run(
      `INSERT INTO cards (id,project_id,deck_id,front,back,basis,suspended,due_at,reps,lapses,state_json,logs_json,created_at,updated_at,anki_key,tags_json,source_annotation_id)
       VALUES ('c1','p1','d1','front','back',X'',0,0,0,0,NULL,NULL,1,1,NULL,NULL,NULL)`,
    );
    const sink = createMemoryBackupSink();
    await exportBackupToSink({
      db: source,
      files: new FakeBackupFileSystem(),
      sink,
      appVersion: '0.8.1-test',
      now: 1,
    });
    const parsed = await readBackupArchiveBytes(sink.toBytes());
    const card = parsed.database.tables.find((table) => table.name === 'cards')!.rows[0];
    assert.deepEqual(card[5], ['blob', '']);
    await replaceDatabaseFromSnapshot(target, parsed.database);
    const restored = await target.get<{ t: string; h: string }>("SELECT typeof(basis) AS t, hex(basis) AS h FROM cards WHERE id='c1'");
    assert.deepEqual(restored, { t: 'blob', h: '' });
  } finally {
    await source.close?.();
    await target.close?.();
  }
});
