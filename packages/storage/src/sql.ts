import type { SqlDatabase, SqlQueryExecutor, SqlRow, SqlRunResult, SqlValue } from './types.js';

export interface TursoLikeExecutor {
  exec(sql: string): Promise<void>;
  run(sql: string, ...params: unknown[]): Promise<{ changes: number; lastInsertRowid?: number | bigint }>;
  get(sql: string, ...params: unknown[]): Promise<unknown>;
  all(sql: string, ...params: unknown[]): Promise<unknown[]>;
}

export interface TursoLikeDatabase extends TursoLikeExecutor {
  transactionAsync?<F extends (tx: TursoLikeExecutor) => Promise<unknown>>(
    fn: F,
  ): (() => ReturnType<F>) & { immediate?: () => ReturnType<F> };
  transaction?<T>(fn: () => Promise<T>): Promise<T>;
  close?(): Promise<void> | void;
}

function wrapExecutor(target: TursoLikeExecutor): SqlQueryExecutor {
  return {
    exec: (sql: string) => target.exec(sql),
    run: (sql: string, params: readonly SqlValue[] = []): Promise<SqlRunResult> =>
      target.run(sql, ...params),
    get: async <T extends SqlRow = SqlRow>(
      sql: string,
      params: readonly SqlValue[] = [],
    ): Promise<T | undefined> => {
      const row = await target.get(sql, ...params);
      return (row as T | undefined) ?? undefined;
    },
    all: async <T extends SqlRow = SqlRow>(
      sql: string,
      params: readonly SqlValue[] = [],
    ): Promise<T[]> => {
      const rows = await target.all(sql, ...params);
      return Array.isArray(rows) ? (rows as T[]) : [];
    },
  };
}

/**
 * 将 `@tursodatabase/database`、`@tursodatabase/database-wasm` 或
 * `@tursodatabase/sync-react-native` 实例适配为统一的 `SqlDatabase` 接口。
 */
export function adaptTursoDatabase(db: TursoLikeDatabase): SqlDatabase {
  const base = wrapExecutor(db);
  return {
    ...base,
    async transaction<T>(fn: (tx: SqlQueryExecutor) => Promise<T>): Promise<T> {
      if (typeof db.transactionAsync === 'function') {
        const wrapped = db.transactionAsync(async (tx) => fn(wrapExecutor(tx)));
        return (typeof wrapped.immediate === 'function' ? wrapped.immediate() : wrapped()) as Promise<T>;
      }
      if (typeof db.transaction === 'function') {
        return db.transaction(() => fn(base));
      }
      await base.exec('BEGIN');
      try {
        const result = await fn(base);
        await base.exec('COMMIT');
        return result;
      } catch (error) {
        await base.exec('ROLLBACK').catch(() => {});
        throw error;
      }
    },
    close: db.close ? () => db.close!() : undefined,
  };
}
