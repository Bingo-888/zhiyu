import type { TursoLikeDatabase } from '@zhiyu/storage';

declare module '@tursodatabase/database-wasm/turbopack' {
  export function connect(path: string, opts?: Record<string, unknown>): Promise<TursoLikeDatabase>;
}
