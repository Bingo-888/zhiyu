import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from '@tursodatabase/database';
import { adaptTursoDatabase } from '../dist/index.js';
import { storageContract } from './contract.ts';

storageContract(test, assert, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhiyu-storage-'));
  const reopen = async () => adaptTursoDatabase(await connect(join(dir, 'test.db')));
  const db = await reopen();
  return {
    db,
    reopen,
    cleanup: async () => {
      await db.close?.();
      rmSync(dir, { recursive: true, force: true });
    },
  };
});
import { createProjectRepository } from '../dist/index.js';

test('移动整棵子树时拒绝第四级和循环，排序、改名与删除持久化', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const repo = createProjectRepository(db);
    await repo.migrate();
    const { id } = await repo.createProject({ title: '数学' });
    const a = await repo.chapter(id, '一');
    const b = await repo.chapter(id, '二');
    const c = await repo.chapter(id, '子', a);
    const d = await repo.chapter(id, '孙', c);
    await assert.rejects(repo.chapter(id, '超限', d), /三级/);
    await assert.rejects(repo.chapter(id, '一', b, a), /三级/);
    await assert.rejects(repo.chapter(id, '一', c, a), /循环/);
    await repo.chapter(id, '新子', b, c);
    await repo.shift(id, b, -1);
    assert.deepEqual(
      (await repo.workspace(id)).chapters.map((x) => x.title),
      ['二', '新子', '孙', '一'],
    );
    await repo.removeNode(id, b);
    assert.equal((await repo.workspace(id)).chapters.length, 1);
  } finally {
    await db.close?.();
  }
});
test('跨项目独立导入，范围校验、进度和移除仅影响当前项目', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  const files = new Set<string>();
  try {
    const repo = createProjectRepository(db, {
      fileStore: {
        listFiles: async () => [...files].map((key) => ({ key, size: 42 })),
        deleteFiles: async (keys) => {
          keys.forEach((key) => files.delete(key));
        },
      },
    });
    await repo.migrate();
    const a = (await repo.createProject({ title: '甲' })).id;
    const b = (await repo.createProject({ title: '乙' })).id;
    const copy = async (key: string) => {
      files.add(key);
      return { filename: '教材.pdf', size: 42 };
    };
    const x = await repo.importSource(a, copy);
    const y = await repo.importSource(b, copy);
    files.add('thumb:' + x);
    await repo.cover(a, x, { pages: 10 }, 42);
    const c = await repo.chapter(a, '阅读');
    await assert.rejects(repo.task(a, c, '读', y, '1-2'), /资料/);
    await assert.rejects(repo.task(a, c, '读', x, '5-4'), /范围/);
    await assert.rejects(repo.task(a, c, '读', x, '1-11'), /范围/);
    await repo.task(a, c, '读', x, '1-5');
    await repo.task(a, c, '续', x, '6-10');
    await repo.progress(a, x, 5);
    const view = await repo.workspace(a);
    assert.equal(view.done, 1);
    assert.equal(view.next?.title, '续');
    await repo.removeSource(a, x);
    assert.equal((await repo.workspace(a)).tasks.length, 0);
    assert.deepEqual([...files], [y]);
    await repo.deleteProject(b);
    assert.equal(files.size, 0);
  } finally {
    await db.close?.();
  }
});
test('重开数据库后保留视频进度和跨章移动的电子书任务', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhiyu-learning-'));
  const path = join(dir, 'study.db');
  let db = adaptTursoDatabase(await connect(path));
  try {
    const repo = createProjectRepository(db);
    await repo.migrate();
    const { id } = await repo.createProject({ title: '语言' });
    const chapter = await repo.chapter(id, '视听');
    const other = await repo.chapter(id, '精读');
    const video = await repo.importSource(id, async () => ({ filename: '课程.mp4', size: 123 }));
    const book = await repo.importSource(id, async () => ({ filename: '书.epub', size: 123 }));
    await repo.cover(id, video, { duration: 60 }, 4);
    await repo.cover(id, book, { chapters: 3 }, 4);
    for (const invalid of ['0%', '101%', '23-23', '0-61', '-1-4']) {
      await assert.rejects(repo.task(id, chapter, '错误', video, invalid));
    }
    for (const invalid of ['0', '4', '1-2'])
      await assert.rejects(repo.task(id, chapter, '错误', book, invalid));
    await repo.task(id, chapter, '整段', video, '');
    await repo.task(id, chapter, '片段', video, '10-20');
    await repo.task(id, chapter, '阅读', book, '2');
    const reading = (await repo.workspace(id)).tasks[2];
    await repo.task(id, other, '第二章', book, '2', reading.id);
    await repo.progress(id, video, 20, 89);
    assert.equal((await repo.workspace(id)).done, 1);
    await repo.progress(id, video, 54, 90);
    await db.close?.();
    db = adaptTursoDatabase(await connect(path));
    const reopened = createProjectRepository(db);
    const home = await reopened.workspace(id);
    assert.equal(home.done, 2);
    assert.equal(home.next?.title, '第二章');
    assert.equal(home.next?.chapter_id, other);
    assert.ok(home.recent.some((row) => row.id === video));
    await reopened.progress(id, book, 2);
    assert.equal((await reopened.workspace(id)).done, 3);
    await reopened.removeNode(id, other);
    assert.equal((await reopened.workspace(id)).tasks.length, 2);
  } finally {
    await db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('孤儿清理跳过正在复制的文件，封面迟到不会恢复已移除资料', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  const files = new Set<string>();
  try {
    const repo = createProjectRepository(db, {
      fileStore: {
        listFiles: async () => [...files].map((key) => ({ key, size: 1 })),
        deleteFiles: async (keys) => {
          for (const key of keys) files.delete(key);
        },
      },
    });
    await repo.migrate();
    const { id } = await repo.createProject({ title: '文件' });
    const source = await repo.importSource(id, async (key) => {
      files.add(key);
      assert.equal((await repo.cleanupOrphans()).removedFiles, 0);
      return { filename: 'test.mobi', size: 1 };
    });
    await repo.removeSource(id, source);
    files.add('thumb:' + source);
    await repo.cover(id, source, {}, 1);
    assert.equal(files.size, 0);
  } finally {
    await db.close?.();
  }
});
