import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  BACKUP_SCHEMA_FINGERPRINT,
  BACKUP_TABLES,
  Sha256,
  StorageError,
  bytesToHex,
  createBytesBackupSource,
  createMemoryBackupSink,
  readBackupArchive,
  readBackupArchiveBytes,
  sha256Hex,
  utf8Decode,
  utf8Encode,
  validateDatabaseSnapshot,
  writeBackupArchive,
  type BackupDatabaseSnapshot,
  type BackupManifest,
} from '../dist/index.js';
import { FakeBackupFileSystem, makeEmptySnapshot, makeManifest, nodeSha256Hex, packArchive } from './backup-helpers.ts';

function bytes(...parts: (number[] | Uint8Array | string)[]): Uint8Array {
  const arrays = parts.map((part) => typeof part === 'string' ? Buffer.from(part, 'utf8') : Uint8Array.from(part));
  const total = arrays.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of arrays) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

async function rejectsWithCode(promise: Promise<unknown>, code?: string): Promise<StorageError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof StorageError, `expected StorageError, got ${String(error)}`);
    if (code) assert.equal(error.code, code);
    return error;
  }
  assert.fail('expected promise to reject');
}

function snapshotWithOneSource(): BackupDatabaseSnapshot {
  const base = makeEmptySnapshot();
  return {
    ...base,
    tables: base.tables.map((table) => {
      if (table.name === 'projects') {
        return {
          ...table,
          rows: [['p1', '项目', 'trust', ['int', '100'], ['int', '100'], 'm1']],
        };
      }
      if (table.name === 'sources') {
        return {
          ...table,
          rows: [[
            's1', 'p1', '资料', 'pdf', 'book.pdf', ['int', '5'], 'ready', ['int', '3'],
            null, ['real', 12.5], null, ['int', '100'], ['int', '100'], null,
          ]],
        };
      }
      return table;
    }),
  };
}

function validArchiveWithFile() {
  const snapshot = snapshotWithOneSource();
  const databaseBytes = utf8Encode(JSON.stringify(snapshot));
  const fileBytes = new Map<string, Uint8Array>([
    ['s1', new Uint8Array([1, 2, 3, 4, 5])],
    ['thumb:s1', new Uint8Array([9, 8, 7])],
  ]);
  const manifest = makeManifest(snapshot, databaseBytes, [
    { key: 's1', size: 5, kind: 'source' },
    { key: 'thumb:s1', size: 3, kind: 'cover' },
  ]);
  return { snapshot, databaseBytes, fileBytes, manifest, archive: packArchive(manifest, databaseBytes, fileBytes) };
}

test('纯 TS SHA-256 增量分块与 Node crypto 一致，严格 UTF-8 可往返并拒绝坏序列', () => {
  const vectors = [new Uint8Array(), utf8Encode('abc'), utf8Encode('知屿学习 📚 — backup'), randomBytes(1_100_003)];
  for (const data of vectors) {
    assert.equal(sha256Hex(data), nodeSha256Hex(data));
    const incremental = new Sha256();
    for (let offset = 0; offset < data.length; offset += 7777) {
      incremental.update(data.subarray(offset, Math.min(data.length, offset + 7777)));
    }
    assert.equal(incremental.digestHex(), nodeSha256Hex(data));
  }
  assert.equal(bytesToHex(utf8Encode('知屿📚')), 'e79fa5e5b1bff09f939a');
  assert.equal(utf8Decode(utf8Encode('知屿📚\u0000"\\')), '知屿📚\u0000"\\');
  for (const bad of [
    new Uint8Array([0x80]),
    new Uint8Array([0xc0, 0xaf]),
    new Uint8Array([0xe0, 0x80, 0x80]),
    new Uint8Array([0xed, 0xa0, 0x80]),
    new Uint8Array([0xf4, 0x90, 0x80, 0x80]),
    new Uint8Array([0xe7, 0x9f]),
  ]) {
    assert.throws(() => utf8Decode(bad));
  }
});

test('容器读写往返：流式写 sink、随机源分块读、footer SHA-256 与 staging seal', async () => {
  const { snapshot, databaseBytes, fileBytes, manifest, archive } = validArchiveWithFile();
  const sink = createMemoryBackupSink();
  const files = manifest.files.map((entry) => ({
    ...entry,
    async read(offset: number, length: number) {
      return fileBytes.get(entry.key)!.slice(offset, offset + length);
    },
  }));
  const written = await writeBackupArchive({
    manifest,
    databaseBytes,
    files,
    sink,
    limits: { chunkBytes: 2 },
  });
  const bytesWritten = sink.toBytes();
  assert.deepEqual(Buffer.from(bytesWritten), Buffer.from(archive));
  assert.equal(written.checksum, nodeSha256Hex(bytesWritten.subarray(0, bytesWritten.length - 32)));
  assert.equal(manifest.schemaFingerprint, BACKUP_SCHEMA_FINGERPRINT);
  assert.equal(BACKUP_TABLES.length, 14);

  const fs = new FakeBackupFileSystem();
  const staging = await fs.createStaging('valid-staging-token-1234');
  const parsed = await readBackupArchive(createBytesBackupSource(bytesWritten), { sink: staging });
  assert.equal(parsed.checksum, written.checksum);
  assert.deepEqual(parsed.manifest, manifest);
  assert.deepEqual(parsed.database, snapshot);
  assert.equal(staging.sealed, true);
  assert.deepEqual([...staging.files.get('s1')!], [1, 2, 3, 4, 5]);
  assert.deepEqual([...staging.files.get('thumb:s1')!], [9, 8, 7]);
  assert.equal(fs.installCalls, 0);
});

test('位翻转、截断、尾随字节、坏头、坏长度全部在接触 live 前拒绝，损坏包不 seal staging', async () => {
  const { archive } = validArchiveWithFile();
  const positions = [0, 3, 4, 5, 6, 8, 11, 12, 25, Math.floor(archive.length / 2), archive.length - 33, archive.length - 32, archive.length - 1];
  for (const position of positions) {
    const corrupt = archive.slice();
    corrupt[position] ^= 0x01;
    await rejectsWithCode(readBackupArchiveBytes(corrupt));
  }
  for (const cut of [0, 1, 11, 12, 20, 30, archive.length - 33, archive.length - 32, archive.length - 1]) {
    await rejectsWithCode(readBackupArchiveBytes(archive.slice(0, cut)));
  }
  await rejectsWithCode(readBackupArchiveBytes(bytes(archive, [0])));
  await rejectsWithCode(readBackupArchiveBytes(bytes(archive, archive)));

  const badVersion = archive.slice();
  badVersion[4] = 2;
  await rejectsWithCode(readBackupArchiveBytes(badVersion), 'BACKUP_UNSUPPORTED_VERSION');
  const badFlags = archive.slice();
  badFlags[6] = 1;
  await rejectsWithCode(readBackupArchiveBytes(badFlags), 'BACKUP_INVALID_HEADER');
  const hugeLength = archive.slice();
  hugeLength[8] = 0xff;
  hugeLength[9] = 0xff;
  hugeLength[10] = 0xff;
  hugeLength[11] = 0x7f;
  await rejectsWithCode(readBackupArchiveBytes(hugeLength), 'BACKUP_MANIFEST_TOO_LARGE');
  await rejectsWithCode(readBackupArchiveBytes(archive, { limits: { maxArchiveBytes: 100 } }), 'BACKUP_TOO_LARGE');
  await rejectsWithCode(readBackupArchiveBytes(archive, { limits: { maxManifestBytes: 32 } }), 'BACKUP_MANIFEST_TOO_LARGE');
  await rejectsWithCode(readBackupArchiveBytes(archive, { limits: { maxDatabaseBytes: 16 } }));

  const corrupt = archive.slice();
  corrupt[corrupt.length - 1] ^= 0xff;
  const fs = new FakeBackupFileSystem();
  const staging = await fs.createStaging('corrupt-staging-token-123');
  await rejectsWithCode(readBackupArchive(createBytesBackupSource(corrupt), { sink: staging }), 'BACKUP_CHECKSUM_MISMATCH');
  assert.equal(staging.sealed, false);
  assert.equal(fs.installCalls, 0);
  assert.equal(fs.live.size, 0);
});

test('manifest 伪造版本/指纹/重复或非法 key/未引用文件/行数不一致均拒绝', async () => {
  const { snapshot, databaseBytes, fileBytes, manifest } = validArchiveWithFile();
  const forged = (overrides: Partial<BackupManifest>) => {
    const next = makeManifest(snapshot, databaseBytes, manifest.files, overrides);
    return packArchive(next, databaseBytes, fileBytes);
  };
  await rejectsWithCode(readBackupArchiveBytes(forged({ schemaVersion: 4 as 5 })), 'BACKUP_UNSUPPORTED_SCHEMA');
  await rejectsWithCode(readBackupArchiveBytes(forged({ schemaVersion: 6 as 5 })), 'BACKUP_UNSUPPORTED_SCHEMA');
  await rejectsWithCode(readBackupArchiveBytes(forged({ schemaFingerprint: '0'.repeat(64) })), 'BACKUP_SCHEMA_MISMATCH');
  await rejectsWithCode(readBackupArchiveBytes(forged({ settingsPolicy: 'unsafe' as never })), 'BACKUP_INVALID_MANIFEST');
  await rejectsWithCode(readBackupArchiveBytes(forged({ scope: 'database-only' as never })), 'BACKUP_INVALID_MANIFEST');

  const badKeys = ['', '../evil', '../../x', '/etc/x', 'C:\\x', 'a/b', 'a\\b', 'extra:x', 'thumb:../x', 'thumb:a/b', 'x\0y', 'x'.repeat(129)];
  for (const key of badKeys) {
    const files = [{ key, size: 1, kind: 'source' as const }];
    const badManifest = makeManifest(snapshot, databaseBytes, files);
    await rejectsWithCode(readBackupArchiveBytes(packArchive(badManifest, databaseBytes, new Map([[key, new Uint8Array([1])]]))));
  }
  const duplicate = makeManifest(snapshot, databaseBytes, [
    { key: 's1', size: 1, kind: 'source' },
    { key: 's1', size: 1, kind: 'source' },
  ]);
  await rejectsWithCode(
    readBackupArchiveBytes(packArchive(duplicate, databaseBytes, new Map([['s1', new Uint8Array([1])]]))),
    'BACKUP_DUPLICATE_FILE_KEY',
  );
  const unreferenced = makeManifest(snapshot, databaseBytes, [
    ...manifest.files,
    { key: 'extra-source', size: 1, kind: 'source' },
  ]);
  const withExtra = new Map(fileBytes);
  withExtra.set('extra-source', new Uint8Array([7]));
  await rejectsWithCode(readBackupArchiveBytes(packArchive(unreferenced, databaseBytes, withExtra)), 'BACKUP_FILE_LEDGER_MISMATCH');
  const wrongCount = makeManifest(snapshot, databaseBytes, manifest.files);
  wrongCount.database.rowCounts.projects += 1;
  await rejectsWithCode(readBackupArchiveBytes(packArchive(wrongCount, databaseBytes, fileBytes)), 'BACKUP_ROW_COUNT_MISMATCH');
  const badFileBytes = makeManifest(snapshot, databaseBytes, manifest.files);
  badFileBytes.fileBytes += 1;
  await rejectsWithCode(readBackupArchiveBytes(packArchive(badFileBytes, databaseBytes, fileBytes)), 'BACKUP_INVALID_MANIFEST');
  const badDbLength = makeManifest(snapshot, databaseBytes, manifest.files);
  badDbLength.database.byteLength += 1;
  await rejectsWithCode(readBackupArchiveBytes(packArchive(badDbLength, databaseBytes, fileBytes)), 'BACKUP_INVALID_LENGTH');
});

test('伪造 settings（ai-providers/保留标记/未知键/__proto__）与错误 schema 快照在纯校验层拒绝', () => {
  const base = makeEmptySnapshot();
  const withSettings = (key: string, value: string): BackupDatabaseSnapshot => ({
    ...base,
    tables: base.tables.map((table) => table.name === 'settings'
      ? { ...table, rows: [[key, value, ['int', '100']]] }
      : table),
  });
  assert.throws(
    () => validateDatabaseSnapshot(withSettings('ai-providers', '{"providers":[{"apiKey":"secret"}]}')),
    (error: unknown) => error instanceof StorageError && error.code === 'BACKUP_FORBIDDEN_SETTING',
  );
  assert.throws(
    () => validateDatabaseSnapshot(withSettings('__zhiyu_restore__', '{}')),
    (error: unknown) => error instanceof StorageError && error.code === 'BACKUP_FORBIDDEN_SETTING',
  );
  assert.throws(
    () => validateDatabaseSnapshot(withSettings('future-setting', '{}')),
    (error: unknown) => error instanceof StorageError && error.code === 'BACKUP_UNKNOWN_SETTING',
  );
  for (const proto of ['__proto__', 'constructor', 'prototype']) {
    const raw = `{"global":{},"perResource":{"${proto}":{"fontSize":20}}}`;
    assert.throws(
      () => validateDatabaseSnapshot(withSettings('reader-preferences', raw)),
      (error: unknown) => error instanceof StorageError && error.code === 'BACKUP_UNSAFE_JSON',
    );
  }
  const wrongFingerprint = { ...base, schemaFingerprint: 'f'.repeat(64) };
  assert.throws(
    () => validateDatabaseSnapshot(wrongFingerprint),
    (error: unknown) => error instanceof StorageError && error.code === 'BACKUP_SCHEMA_MISMATCH',
  );
  const badCell = {
    ...base,
    tables: base.tables.map((table) => table.name === 'projects'
      ? { ...table, rows: [['p1', 'title', 'confirm', ['int', 'not-a-number'], ['int', '1'], null]] }
      : table),
  };
  assert.throws(
    () => validateDatabaseSnapshot(badCell),
    (error: unknown) => error instanceof StorageError && error.code === 'BACKUP_INVALID_CELL',
  );
  const wrongAffinity = {
    ...base,
    tables: base.tables.map((table) => table.name === 'projects'
      ? { ...table, rows: [['p1', 'title', 'confirm', ['int', '1'], ['int', '2'], null]] }
      : table.name === 'cards'
        ? { ...table, rows: [['c1', 'p1', 'd1', 'front', 'back', ['int', '9007199254740993'], ['int', '0'], ['int', '0'], ['int', '0'], ['int', '0'], null, null, ['int', '1'], ['int', '1'], null, null, null]] }
        : table),
  };
  assert.throws(
    () => validateDatabaseSnapshot(wrongAffinity),
    (error: unknown) => error instanceof StorageError && error.code === 'BACKUP_CELL_AFFINITY_MISMATCH',
  );
});
