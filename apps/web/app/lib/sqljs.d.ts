declare module 'sql.js' {
  export interface SqlJsStatement {
    step(): boolean;
    getAsObject(): Record<string, unknown>;
    free(): void;
  }

  export interface SqlJsDatabase {
    run(sql: string, params?: unknown[]): void;
    prepare(sql: string, params?: unknown[]): SqlJsStatement;
    getRowsModified(): number;
    export(): Uint8Array;
    close(): void;
  }

  export interface SqlJsStatic {
    Database: new (data?: ArrayLike<number> | Buffer | null) => SqlJsDatabase;
  }

  export default function initSqlJs(config?: {
    locateFile?: (filename: string, prefix: string) => string;
  }): Promise<SqlJsStatic>;
}
