import { fromByteArray, toByteArray } from 'base64-js';
import { strFromU8, strToU8 } from 'fflate';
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
} from '@zhiyu/storage';
import { material } from './storage';

const CHUNK_BYTES = 2 * 1024 * 1024;

function makeTempId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function readTempBytes(tempId: string, size: number): Promise<Uint8Array> {
  const out = new Uint8Array(size);
  let offset = 0;
  while (offset < size) {
    const count = Math.min(CHUNK_BYTES, size - offset);
    const b64 = await material('readTemp', tempId, `${offset},${count}`);
    const chunk = toByteArray(b64);
    out.set(chunk, offset);
    offset += chunk.length;
    if (chunk.length === 0) break;
  }
  return out;
}

async function writeTempBytes(tempId: string, bytes: Uint8Array): Promise<void> {
  if (bytes.length === 0) {
    await material('writeTemp', tempId, '');
    return;
  }
  let offset = 0;
  while (offset < bytes.length) {
    const slice = bytes.subarray(offset, Math.min(bytes.length, offset + CHUNK_BYTES));
    const b64 = fromByteArray(slice);
    await material('writeTemp', tempId, offset === 0 ? b64 : `append:${b64}`);
    offset += slice.length;
  }
}

export function ankiExportFilename(title: string, format: 'apkg' | 'tsv'): string {
  const safe = String(title).replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 60) || 'zhiyu';
  return `zhiyu-${safe}.${format}`;
}

export async function pickAndReadNativeAnki(
  openTempDb: (tempId: string) => Promise<SqlDatabase>,
): Promise<{ filename: string; cards: GenericFlashcard[] } | null> {
  const fileTempId = makeTempId('anki-in');
  const dbTempId = makeTempId('anki-db');
  try {
    const picked = await material('pickAnki', fileTempId, '');
    if (!picked) return null;
    const { filename, size } = JSON.parse(picked) as { filename: string; size: number };
    const bytes = await readTempBytes(fileTempId, Number(size));
    if (/\.apkg$/i.test(filename)) {
      const collection = unpackApkg(bytes);
      await writeTempBytes(dbTempId, collection);
      const db = await openTempDb(dbTempId);
      try {
        const cards = await importApkgFromDb(db, new Date());
        return { filename, cards };
      } finally {
        await db.close?.();
      }
    }
    const text = strFromU8(bytes);
    const cards = readAnkiText(
      text,
      filename.replace(/\.[^.]+$/, ''),
      /\.csv$/i.test(filename),
    );
    return { filename, cards };
  } finally {
    await material('deleteTemp', fileTempId, '').catch(() => {});
    await material('deleteTemp', dbTempId, '').catch(() => {});
  }
}

export async function exportNativeAnki(
  openTempDb: (tempId: string) => Promise<SqlDatabase>,
  filename: string,
  cards: readonly ExportableAnkiCard[],
  format: 'apkg' | 'tsv',
): Promise<boolean> {
  const dbTempId = makeTempId('anki-exp-db');
  const outTempId = makeTempId('anki-out');
  try {
    if (format === 'apkg') {
      const db = await openTempDb(dbTempId);
      try {
        await exportApkgToDb(db, cards, new Date());
        await db.all('PRAGMA wal_checkpoint(TRUNCATE)');
      } finally {
        await db.close?.();
      }
      const size = Number(await material('tempSize', dbTempId, '')) || 0;
      const dbBytes = await readTempBytes(dbTempId, size);
      await writeTempBytes(outTempId, packApkg(dbBytes));
    } else {
      await writeTempBytes(outTempId, strToU8(writeAnkiText(cards)));
    }
    const saved = await material('saveAnki', outTempId, filename);
    return saved === 'saved';
  } finally {
    await material('deleteTemp', dbTempId, '').catch(() => {});
    await material('deleteTemp', outTempId, '').catch(() => {});
  }
}
