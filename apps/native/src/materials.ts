import { fromByteArray, toByteArray } from 'base64-js';
import { inflateSync, strFromU8 } from 'fflate';
import type { Metadata, ProjectRepository, Workspace } from '@zhiyu/storage';
import { material } from './storage';

type Source = Workspace['sources'][number];
type Read = (offset: number, length: number) => Promise<Uint8Array>;
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const limit = 8 * 1024 * 1024;

// Only transfer the archive directory, metadata and selected image across the bridge.
async function epub(read: Read, size: number, meta: Metadata) {
  const tail = await read(Math.max(0, size - 65557), Math.min(size, 65557));
  const end = view(tail);
  let i = tail.length - 22;
  while (i >= 0 && end.getUint32(i, true) !== 0x06054b50) i--;
  const index = await read(end.getUint32(i + 16, true), end.getUint32(i + 12, true));
  const data = view(index);
  const entries = new Map<string, () => Promise<Uint8Array>>();
  for (let p = 0; p + 46 <= index.length; ) {
    if (data.getUint32(p, true) !== 0x02014b50) break;
    const length = data.getUint16(p + 28, true);
    const name = strFromU8(index.subarray(p + 46, p + 46 + length));
    const offset = data.getUint32(p + 42, true);
    const compressed = data.getUint32(p + 20, true);
    const bytes = data.getUint32(p + 24, true);
    const method = data.getUint16(p + 10, true);
    entries.set(name, async () => {
      if (bytes > limit) throw new Error('封面过大');
      const header = view(await read(offset, 30));
      const raw = await read(
        offset + 30 + header.getUint16(26, true) + header.getUint16(28, true),
        compressed,
      );
      return method === 8 ? inflateSync(raw, { out: new Uint8Array(bytes) }) : raw;
    });
    p += 46 + length + data.getUint16(p + 30, true) + data.getUint16(p + 32, true);
  }
  const names = [...entries.keys()];
  const opf = names.find((n) => /\.opf$/i.test(n));
  if (!opf) throw new Error('缺少电子书清单');
  const xml = strFromU8(await entries.get(opf)!());
  meta.author = xml.match(/<dc:creator\b[^>]*>([^<]+)/i)?.[1];
  const coverId = xml.match(/<meta\b[^>]*name=["']cover["'][^>]*content=["']([^"']+)/i)?.[1];
  const item = xml
    .match(/<item\b[^>]+>/gi)
    ?.find(
      (tag) => tag.includes('cover-image') || (coverId && tag.match(/\bid=["']([^"']+)/)?.[1] === coverId),
    );
  const href = item?.match(/\bhref=["']([^"']+)/)?.[1];
  const image =
    names.find((n) => href && n.endsWith(decodeURIComponent(href))) ??
    names.find((n) => /cover[^/]*\.(jpg|png|jpeg)$/i.test(n));
  if (!image) throw new Error('没有封面');
  return entries.get(image)!();
}

async function kindle(read: Read, size: number, meta: Metadata) {
  const count = view(await read(76, 2)).getUint16(0);
  const records = view(await read(78, count * 8));
  const offset = (n: number) => (n === count ? size : records.getUint32(n * 8));
  const header = await read(offset(0), offset(1) - offset(0));
  const data = view(header);
  let image = data.getUint32(108);
  let p = 16 + data.getUint32(20);
  if (data.getUint32(p) === 0x45585448) {
    const total = data.getUint32(p + 8);
    p += 12;
    for (let n = 0; n < total; n++) {
      const type = data.getUint32(p),
        length = data.getUint32(p + 4);
      if (length < 8 || p + length > header.length) break;
      if (type === 100) meta.author = strFromU8(header.subarray(p + 8, p + length));
      if (type === 201) image += data.getUint32(p + 8);
      p += length;
    }
  }
  return read(offset(image), offset(image + 1) - offset(image));
}

const jobs = new Map<string, Promise<void>>();
export function generate(repo: ProjectRepository, project: string, s: Source) {
  const current = jobs.get(s.id);
  if (current) return current;
  async function work() {
    const meta: Metadata = {};
    let bytes = 0;
    try {
      const size = Number(s.size_bytes);
      const read: Read = async (offset, length) => {
        if (length <= 0 || length > limit || offset < 0 || offset + length > size)
          throw new Error('电子书数据无效');
        return toByteArray(await material('read', s.id, offset + ',' + length));
      };
      const image =
        s.kind === 'book'
          ? fromByteArray(await (/\.epub$/i.test(s.filename) ? epub : kindle)(read, size, meta))
          : '';
      const result = JSON.parse(await material(s.kind, s.id, image));
      if (result.pages) meta.pages = result.pages;
      if (result.duration) meta.duration = result.duration;
      bytes = result.bytes;
    } catch {
      /* The persisted failed state exposes retry. */
    }
    await repo.cover(project, s.id, meta, bytes);
  }
  const job = work().finally(() => jobs.delete(s.id));
  jobs.set(s.id, job);
  return job;
}
