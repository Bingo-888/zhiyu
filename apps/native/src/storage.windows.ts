import { TurboModuleRegistry, type TurboModule } from 'react-native';
import {
  adaptTursoDatabase, createProjectRepository, type ProjectRepository,
  type FileEntry, type SqlDatabase, type SqlRow, type SqlRunResult, type SqlValue,
} from '@zhiyu/storage';
import { runStorageContract } from './storage-contract.windows';

interface NativeStorage extends TurboModule {
  material(op:string,id:string,argument:string):Promise<string>;
  request(input: string): Promise<string>;
}

const native = TurboModuleRegistry.getEnforcing<NativeStorage>('NativeZhiyuStorage');

function encode(value: SqlValue) {
  if (typeof value === 'bigint') return { integer: value.toString() };
  if (value instanceof ArrayBuffer) value = new Uint8Array(value);
  return value instanceof Uint8Array ? { blob: Array.from(value) } : value;
}

type Statement = { sql: string; params: ReturnType<typeof encode>[] };
type Operations = {
  smoke: [[], boolean];
  open: [[{ test?: number }], void];
  close: [[], void];
  files: [[], FileEntry[]];
  delete: [[{ keys: string[] }], void];
  size: [[], number];
  exec: [[Statement], void];
  run: [[Statement], SqlRunResult];
  all: [[Statement], SqlRow[]];
  anki_open: [[{ tempId: string }], void];
  anki_close: [[], void];
  anki_exec: [[Statement], void];
  anki_run: [[Statement], SqlRunResult];
  anki_all: [[Statement], SqlRow[]];
};

async function request<K extends keyof Operations>(
  op: K, ...args: Operations[K][0]
): Promise<Operations[K][1]> {
  const result = JSON.parse(await native.request(JSON.stringify({ op, ...args[0] })));
  if (result.error) {
    const message = op === 'delete' ? '无法删除本地资料或封面'
      : op === 'files' || op === 'size' ? '无法读取本地存储用量'
      : op === 'open' || op === 'anki_open' ? '无法打开本地数据库' : '本地数据库操作失败';
    throw new Error(message, { cause: result.error });
  }
  const rows = op === 'all' || op === 'anki_all' ? result.value : op === 'run' || op === 'anki_run' ? [result.value] : [];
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
    request('all', { sql, params: (params as SqlValue[]).map(encode) });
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
    close: () => enqueue(() => request('close')),
  };
}

export type NativeStorageHandle =
  | { available: true; repo: ProjectRepository }
  | { available: false; reason: string };

async function initialize(): Promise<NativeStorageHandle> {
  if (await request('smoke')) await runStorageContract(openDatabase);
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

export async function material(op: string, id: string, argument = '') {
  try {
    return await native.material(op, id, argument);
  } catch (cause) {
    throw new Error(op === 'pick' || op === 'pickAnki' ? '无法选择或复制文件' : op === 'saveAnki' ? '无法导出文件' : '无法读取资料或生成封面', { cause });
  }
}

export async function openAnkiTempDatabase(tempId: string): Promise<SqlDatabase> {
  await request('anki_open', { tempId });
  const query = (sql: string, ...params: unknown[]) =>
    request('anki_all', { sql, params: (params as SqlValue[]).map(encode) });
  return adaptTursoDatabase({
    exec: (sql) => request('anki_exec', { sql, params: [] }),
    run: (sql, ...params) => request('anki_run', { sql, params: (params as SqlValue[]).map(encode) }),
    all: query,
    get: async (sql, ...params) => (await query(sql, ...params))[0],
    close: () => request('anki_close'),
  });
}
