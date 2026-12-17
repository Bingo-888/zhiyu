import { fromByteArray } from 'base64-js';
import { material } from './storage';

const TEMP_CHUNK_BYTES = 2 * 1024 * 1024;

/** 将文本或二进制内容分块写入原生临时文件，供后续导出。 */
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

/** 复用原生保存对话框导出临时文件。 */
export async function exportNativeFile(tempId: string, filename: string): Promise<boolean> {
  return (await material('saveFile', tempId, filename)) === 'saved';
}
