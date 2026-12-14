import type { ExportableAnkiCard, GenericFlashcard } from '@zhiyu/storage';
import { ankiExportFilename, exportNativeAnki, pickAndReadNativeAnki } from './anki-shared';
import { openAnkiTempDatabase } from './storage.windows';

export { ankiExportFilename };

export function pickNativeAnkiFile(): Promise<{ filename: string; cards: GenericFlashcard[] } | null> {
  return pickAndReadNativeAnki(openAnkiTempDatabase);
}

export function exportNativeAnkiFile(
  filename: string,
  cards: readonly ExportableAnkiCard[],
  format: 'apkg' | 'tsv',
): Promise<boolean> {
  return exportNativeAnki(openAnkiTempDatabase, filename, cards, format);
}
