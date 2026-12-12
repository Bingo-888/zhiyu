import type { Workspace, ProjectRepository, Metadata } from '@zhiyu/storage';

async function handle(id: string, cover: boolean, create: boolean) {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('zhiyu-files', { create });
  return (await root.getDirectoryHandle(cover ? 'covers' : 'sources', { create })).getFileHandle(id, {
    create,
  });
}

export async function save(id: string, file: Blob, cover = false) {
  const output = await (await handle(id, cover, true)).createWritable();
  await file.stream().pipeTo(output);
  return { filename: file instanceof File ? file.name : id, size: file.size };
}

export async function original(item: Workspace['sources'][number]) {
  const file = await (await handle(item.id, false, false)).getFile();
  return new File([file], item.filename);
}

export async function thumbnail(id: string) {
  return URL.createObjectURL(await (await handle(id, true, false)).getFile());
}

const pending = new Map<string, Promise<void>>();
export function generate(repo: ProjectRepository, project: string, item: Workspace['sources'][number]) {
  const existing = pending.get(item.id);
  if (existing) return existing;
  async function process() {
    let meta: Metadata = {};
    let bytes = 0;
    try {
      const { createCover } = await import('../../../../src/cover-engine.js');
      const file = await (await handle(item.id, false, false)).getFile();
      const result = await createCover(item, new File([file], item.filename), async () => ({
        worker: '/pdf-assets/legacy/build/pdf.worker.min.mjs',
        base: '/pdf-assets/',
      }));
      meta = result?.meta ?? {};
      if (result?.blob) bytes = (await save(item.id, result.blob, true)).size;
    } catch (error) {
      console.warn('封面生成失败', error);
    }
    await repo.cover(project, item.id, meta, bytes);
  }
  const job = process().finally(() => pending.delete(item.id));
  pending.set(item.id, job);
  return job;
}
