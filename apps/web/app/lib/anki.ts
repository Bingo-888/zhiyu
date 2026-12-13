'use client';

import {
  exportApkgToDb,
  importApkgFromDb,
  packApkg,
  readAnkiText,
  unpackApkg,
  writeAnkiText,
  type ExportableAnkiCard,
  type GenericFlashcard,
  type SqlDatabase,
  type SqlRow,
  type SqlRunResult,
  type SqlValue,
} from '@zhiyu/storage';
import type { SqlJsStatic } from 'sql.js';

let sqlLoader: Promise<SqlJsStatic> | undefined;

async function getSql(): Promise<SqlJsStatic> {
  if (!sqlLoader) {
    sqlLoader = import('sql.js')
      .then((mod) => mod.default({ locateFile: () => '/anki-assets/sql-wasm-browser.wasm' }))
      .catch((error) => {
        sqlLoader = undefined;
        throw error;
      });
  }
  return sqlLoader;
}

function createSqlJsDb(SQL: SqlJsStatic, initial?: Uint8Array): {
  db: SqlDatabase;
  exportBytes(): Uint8Array;
} {
  const raw = new SQL.Database(initial);
  const db: SqlDatabase = {
    async exec(sql: string) {
      raw.run(sql);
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
    exportBytes: () => raw.export(),
  };
}

export async function readWebAnkiFile(file: File): Promise<GenericFlashcard[]> {
  if (/\.apkg$/i.test(file.name)) {
    const SQL = await getSql();
    const collection = unpackApkg(new Uint8Array(await file.arrayBuffer()));
    const session = createSqlJsDb(SQL, collection);
    try {
      return await importApkgFromDb(session.db, new Date());
    } finally {
      session.db.close?.();
    }
  }
  return readAnkiText(
    await file.text(),
    file.name.replace(/\.[^.]+$/, ''),
    /\.csv$/i.test(file.name),
  );
}

export async function exportWebAnkiBlob(
  cards: readonly ExportableAnkiCard[],
  format: 'apkg' | 'tsv',
): Promise<Blob> {
  if (format === 'apkg') {
    const SQL = await getSql();
    const session = createSqlJsDb(SQL);
    try {
      await exportApkgToDb(session.db, cards, new Date());
      const apkgBytes = packApkg(session.exportBytes());
      const copy = new Uint8Array(apkgBytes.byteLength);
      copy.set(apkgBytes);
      return new Blob([copy.buffer], { type: 'application/zip' });
    } finally {
      session.db.close?.();
    }
  }
  return new Blob([writeAnkiText(cards)], { type: 'text/tab-separated-values;charset=utf-8' });
}

export function ankiExportFilename(title: string, format: 'apkg' | 'tsv'): string {
  const safe = String(title).replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 60) || 'zhiyu';
  return `zhiyu-${safe}.${format}`;
}

export function triggerWebDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
