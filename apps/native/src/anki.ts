import { connect, type BindParams } from '@tursodatabase/sync-react-native';
import {
  adaptTursoDatabase,
  type ExportableAnkiCard,
  type GenericFlashcard,
  type SqlDatabase,
  type TursoLikeDatabase,
} from '@zhiyu/storage';
import { ankiExportFilename, exportNativeAnki, pickAndReadNativeAnki } from './anki-shared';
import { material } from './storage';

async function openAndroidAnkiDb(tempId: string): Promise<SqlDatabase> {
  const path = await material('tempDbPath', tempId, '');
  const db = await connect({ path });
  const adapter: TursoLikeDatabase = {
    exec: (sql: string) => db.exec(sql),
    run: (sql: string, ...params: unknown[]) => db.run(sql, ...(params as BindParams[])),
    get: (sql: string, ...params: unknown[]) => db.get(sql, ...(params as BindParams[])),
    all: (sql: string, ...params: unknown[]) => db.all(sql, ...(params as BindParams[])),
    transaction: <T>(fn: () => Promise<T>) => db.transaction(fn),
    close: () => db.close(),
  };
  return adaptTursoDatabase(adapter);
}

export { ankiExportFilename };

export function pickNativeAnkiFile(): Promise<{ filename: string; cards: GenericFlashcard[] } | null> {
  return pickAndReadNativeAnki(openAndroidAnkiDb);
}

export function exportNativeAnkiFile(
  filename: string,
  cards: readonly ExportableAnkiCard[],
  format: 'apkg' | 'tsv',
): Promise<boolean> {
  return exportNativeAnki(openAndroidAnkiDb, filename, cards, format);
}
