import { TurboModuleRegistry, type TurboModule } from 'react-native';
import {
  adaptTursoDatabase, createProjectRepository, type ProjectRepository,
  type SqlDatabase, type SqlRow, type SqlValue,
} from '@zhiyu/storage';
import { runStorageContract } from './storage-contract.windows';

interface NativeStorage extends TurboModule {
  request(input: string): Promise<string>;
}

const native = TurboModuleRegistry.getEnforcing<NativeStorage>('NativeZhiyuStorage');

function encode(value: SqlValue) {
  if (typeof value === 'bigint') return { integer: value.toString() };
  if (value instanceof ArrayBuffer) value = new Uint8Array(value);
  return value instanceof Uint8Array ? { blob: Array.from(value) } : value;
}

async function request<T>(op: string, args: object = {}): Promise<T> {
  const result = JSON.parse(await native.request(JSON.stringify({ op, ...args })));
  if (result.error) throw new Error(result.error);
  const rows = op === 'all' ? result.value : op === 'run' ? [result.value] : [];
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      const value = row[key];
      if (typeof value?.integer === 'string') row[key] = BigInt(value.integer);
      if (Array.isArray(value?.blob)) row[key] = Uint8Array.from(value.blob);
    }
  }
  return result.value;
}

async function openDatabase(test?: number): Promise<SqlDatabase> {
  await request('open', { test });
  const query = (sql: string, ...params: unknown[]) =>
    request<SqlRow[]>('all', { sql, params: (params as SqlValue[]).map(encode) });
  const db = adaptTursoDatabase({
    exec: (sql) => request('exec', { sql, params: [] }),
    run: (sql, ...params) => request('run', { sql, params: (params as SqlValue[]).map(encode) }),
    all: query,
    get: async (sql, ...params) => (await query(sql, ...params))[0],
  });

  // Reserve the single connection for the entire transaction, including awaits.
  let tail = Promise.resolve();
  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = tail.then(work);
    tail = result.then(() => {}, () => {});
    return result;
  }
  return {
    exec: sql => enqueue(() => db.exec(sql)),
    run: (sql, params) => enqueue(() => db.run(sql, params)),
    get: <T extends SqlRow>(sql: string, params?: readonly SqlValue[]) => enqueue(() => db.get<T>(sql, params)),
    all: <T extends SqlRow>(sql: string, params?: readonly SqlValue[]) => enqueue(() => db.all<T>(sql, params)),
    transaction: fn => enqueue(() => db.transaction(fn)),
    close: () => enqueue(() => request<void>('close')),
  };
}

export type NativeStorageHandle =
  | { available: true; repo: ProjectRepository }
  | { available: false; reason: string };

async function initialize(): Promise<NativeStorageHandle> {
  if (await request<boolean>('smoke')) await runStorageContract(openDatabase);
  const db = await openDatabase();
  const repo = createProjectRepository(db, {
    fileStore: {
      listFiles: () => request('files'),
      deleteFiles: keys => request('delete', { keys }),
      databaseSizeBytes: () => request('size'),
    },
  });
  await repo.migrate();
  return { available: true, repo };
}

let cached: Promise<NativeStorageHandle> | undefined;

export function getNativeStorage() {
  return cached ??= initialize().catch(error => {
    cached = undefined;
    throw error;
  });
}
