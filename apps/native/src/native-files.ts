import { fromByteArray } from 'base64-js';
import { material } from './storage';

const TEMP_CHUNK_BYTES = 2 * 1024 * 1024;


export async function writeNativeTempBytes(tempId: string, bytes: Uint8Array): Promise<void> {
  if (bytes.length === 0) {
    await material('writeTemp', tempId, '');
    return;
  }
  let offset = 0;
  while (offset < bytes.length) {
    const slice = bytes.subarray(offset, Math.min(bytes.length, offset + TEMP_CHUNK_BYTES));
    const b64 = fromByteArray(slice);
    await material('writeTemp', tempId, offset === 0 ? b64 : `append:${b64}`);
    offset += slice.length;
  }
}


export async function exportNativeFile(tempId: string, filename: string): Promise<boolean> {
  return (await material('saveFile', tempId, filename)) === 'saved';
}
