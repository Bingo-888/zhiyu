import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from '@tursodatabase/database';
import {
  adaptTursoDatabase,
  annotationColor,
  activeCueAt,
  createProjectRepository,
  DEFAULT_PDF_SETTINGS,
  DEFAULT_READER_PREFERENCES,
  cuesToVtt,
  findBookmark,
  groupAnnotations,
  hasResourceReaderSettings,
  HIGHLIGHT_COLORS,
  normalizeAnnotation,
  normalizeReaderPreferences,
  normalizeReaderStore,
  parseSubtitles,
  pdfSettingsFor,
  readerSettingsFor,
  readerStyleText,
  readerThemePalette,
  resolveReaderPageAnimation,
  sortAnnotations,
  subtitleTranscript,
  timeLabel,
  videoPercent,
  VIDEO_PLAYBACK_RATES,
  withGlobalReaderSettings,
  withoutResourceReaderSettings,
  withPdfReaderSettings,
  withReaderUi,
  withResourcePdfSettings,
  withResourceReaderSettings,
} from '../dist/index.js';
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
    await assert.rejects(repo.saveTask(a, { chapter: c, title: '读', source: y, range: '1-2' }), /资料/);
    await assert.rejects(repo.saveTask(a, { chapter: c, title: '读', source: x, range: '5-4' }), /范围/);
    await assert.rejects(repo.saveTask(a, { chapter: c, title: '读', source: x, range: '1-11' }), /范围/);
    await repo.saveTask(a, { chapter: c, title: '读', source: x, range: '1-5' });
    await repo.saveTask(a, { chapter: c, title: '续', source: x, range: '6-10' });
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
      await assert.rejects(
        repo.saveTask(id, { chapter: chapter, title: '错误', source: video, range: invalid }),
      );
    }
    for (const invalid of ['0', '4', '1-2'])
      await assert.rejects(
        repo.saveTask(id, { chapter: chapter, title: '错误', source: book, range: invalid }),
      );
    await repo.saveTask(id, { chapter: chapter, title: '整段', source: video, range: '' });
    await repo.saveTask(id, { chapter: chapter, title: '片段', source: video, range: '10-20' });
    await repo.saveTask(id, { chapter: chapter, title: '阅读', source: book, range: '2' });
    const reading = (await repo.workspace(id)).tasks[2];
    await repo.saveTask(id, { chapter: other, title: '第二章', source: book, range: '2', id: reading.id });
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
    await assert.rejects(reopened.progress(id, book, 1, 48, { cfi: 'x', starts: [0, -1] }), /进度/);
    await reopened.progress(id, book, 2, 48, { cfi: 'epubcfi(/6/4)', starts: [0, 30, 70] });
    const partial = await reopened.workspace(id);
    assert.equal(partial.done, 2);
    assert.equal(JSON.parse(partial.sources.find(s => s.id === book)!.position!).cfi, 'epubcfi(/6/4)');
    await reopened.progress(id, book, 2, 48, { cfi: 'epubcfi(/6/4)', starts: [0, 30, 30] });
    assert.equal((await reopened.workspace(id)).done, 2);
    await reopened.progress(id, book, 2, 70, { cfi: 'epubcfi(/6/6)', starts: [0, 30, 70] });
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
test('资料元信息就绪前不能保存未经校验的页码，文件删除失败后可重试', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  let busy = true;
  try {
    const repo = createProjectRepository(db, {
      fileStore: {
        listFiles: async () => [],
        deleteFiles: async () => {
          if (busy) throw new Error('文件占用');
        },
      },
    });
    await repo.migrate();
    const { id } = await repo.createProject({ title: '重试' });
    const chapter = await repo.chapter(id, '第一章');
    const source = await repo.importSource(id, async () => ({ filename: '数学.pdf', size: 5 }));
    await assert.rejects(
      repo.saveTask(id, { chapter: chapter, title: '读', source: source, range: '1-999' }),
      /解析/,
    );
    await repo.cover(id, source, { pages: 1 }, 1);
    await repo.saveTask(id, { chapter: chapter, title: '读', source: source, range: '1-1' });
    await assert.rejects(repo.removeSource(id, source), /重试/);
    assert.equal((await repo.workspace(id)).tasks.length, 1);
    busy = false;
    await repo.removeSource(id, source);
    assert.equal((await repo.workspace(id)).tasks.length, 0);
  } finally {
    await db.close?.();
  }
});

test('标注规范化校验书籍 CFI 与 PDF 页码/矩形坐标，支持排序、分组与书签查重', () => {
  assert.equal(HIGHLIGHT_COLORS.length, 4);
  assert.ok(annotationColor('yellow', false).includes('rgba('));
  assert.ok(annotationColor('blue', true).includes('rgba('));
  assert.equal(annotationColor('unknown', false), '');

  // 非法输入返回 null
  assert.equal(normalizeAnnotation(null), null);
  assert.equal(normalizeAnnotation({ id: 'a', projectId: 'p', sourceId: 's', kind: 'bookmark' }), null);
  assert.equal(
    normalizeAnnotation({ id: 'a', projectId: 'p', sourceId: 's', kind: 'highlight', cfi: 'epubcfi(/6/2)', color: 'red' }),
    null,
  );
  assert.equal(
    normalizeAnnotation({ id: 'a', projectId: 'p', sourceId: 's', kind: 'highlight', page: 2, color: 'yellow', rects: [] }),
    null,
  );
  assert.equal(
    normalizeAnnotation({ id: 'a', projectId: 'p', sourceId: 's', kind: 'note', page: 2, note: '   ' }),
    null,
  );

  // 合法 PDF 高亮（归一化矩形）、笔记与书签，字段夹取与截断
  const pdfHighlight = normalizeAnnotation({
    id: 'h1',
    projectId: 'p1',
    sourceId: 's1',
    kind: 'highlight',
    page: 3.4,
    rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.04 }, { x: 0, y: 0, w: 0, h: 0.1 }],
    color: 'green',
    quote: '  ' + '字'.repeat(600),
    chapter: '  第3章  ',
    percent: 150,
    createdAt: 200,
    updatedAt: 250,
  });
  assert.ok(pdfHighlight);
  assert.equal(pdfHighlight.page, 3);
  assert.equal(pdfHighlight.rects.length, 1);
  assert.equal(pdfHighlight.quote.length, 500);
  assert.equal(pdfHighlight.chapter, '第3章');
  assert.equal(pdfHighlight.percent, 100);

  const bookNote = normalizeAnnotation({
    id: 'n1',
    projectId: 'p1',
    sourceId: 's2',
    kind: 'note',
    cfi: 'epubcfi(/6/4)',
    note: '核心定义',
    percent: 12.345,
    createdAt: 100,
  });
  assert.ok(bookNote);
  assert.equal(bookNote.percent, 12.35);
  assert.equal(bookNote.color, '');

  const bookmark = normalizeAnnotation({
    id: 'b1',
    projectId: 'p1',
    sourceId: 's1',
    kind: 'bookmark',
    page: 2,
    percent: 40,
    createdAt: 150,
  });
  assert.ok(bookmark);

  const sorted = sortAnnotations([pdfHighlight, bookmark, bookNote]);
  assert.deepEqual(sorted.map((item) => item.id), ['n1', 'b1', 'h1']);
  const grouped = groupAnnotations(sorted);
  assert.equal(grouped.bookmarks.length, 1);
  assert.equal(grouped.highlights.length, 1);
  assert.equal(grouped.notes.length, 1);
  assert.equal(findBookmark(sorted, { page: 2 })?.id, 'b1');
  assert.equal(findBookmark(sorted, { page: 5 }), null);
});

test('阅读偏好支持全局默认、单文件独立设置、样式文本生成与减弱动效降级', () => {
  assert.deepEqual(normalizeReaderPreferences({}), DEFAULT_READER_PREFERENCES);
  assert.deepEqual(normalizeReaderPreferences({ fontSize: 99, lineHeight: 0.5, mode: 'paginated' }), {
    ...DEFAULT_READER_PREFERENCES,
    fontSize: 32,
    lineHeight: 1.2,
    layout: 'single',
  });
  assert.equal(resolveReaderPageAnimation({ pageAnimation: 'slide' }, { reducedMotion: false }), 'slide');
  assert.equal(resolveReaderPageAnimation({ pageAnimation: 'slide' }, { reducedMotion: true }), 'none');

  let store = normalizeReaderStore(null);
  assert.deepEqual(store.pdf, DEFAULT_PDF_SETTINGS);
  store = withGlobalReaderSettings(store, { fontSize: 20, theme: 'sepia' });
  store = withResourceReaderSettings(store, 'src-1', { layout: 'double', pageAnimation: 'slide' });
  store = withPdfReaderSettings(store, { mode: 'continuous', fit: 'width' });
  store = withResourcePdfSettings(store, 'pdf-1', { mode: 'single', fit: 'page' });
  store = withReaderUi(store, { navPinned: true, navTab: 'highlights' });

  assert.equal(hasResourceReaderSettings(store, 'src-1'), true);
  assert.equal(hasResourceReaderSettings(store, 'pdf-1'), true);
  assert.equal(hasResourceReaderSettings(store, 'src-2'), false);
  assert.equal(readerSettingsFor(store, 'src-1').layout, 'double');
  assert.equal(readerSettingsFor(store, 'src-1').fontSize, 20);
  assert.equal(readerSettingsFor(store, 'src-2').theme, 'sepia');
  assert.equal(pdfSettingsFor(store, 'pdf-1').mode, 'single');
  assert.equal(pdfSettingsFor(store, 'pdf-1').fit, 'page');
  assert.equal(pdfSettingsFor(store, 'pdf-2').mode, 'continuous');
  assert.equal(pdfSettingsFor(store, 'pdf-2').fit, 'width');
  assert.equal(store.ui.navPinned, true);

  store = withoutResourceReaderSettings(store, 'src-1');
  store = withoutResourceReaderSettings(store, 'pdf-1');
  assert.equal(hasResourceReaderSettings(store, 'src-1'), false);
  assert.equal(hasResourceReaderSettings(store, 'pdf-1'), false);

  const palette = readerThemePalette('sepia');
  assert.ok(palette);
  const css = readerStyleText({ fontFamily: 'sans', fontSize: 22 }, palette);
  assert.ok(css.includes('22px'));
  assert.ok(css.includes(palette.paper));
});

test('视频任务点按各自百分比与时间范围独立完成，断点在重开后保留', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhiyu-video-'));
  const path = join(dir, 'study.db');
  let db = adaptTursoDatabase(await connect(path));
  try {
    const repo = createProjectRepository(db);
    await repo.migrate();
    const { id } = await repo.createProject({ title: '视频课' });
    const chapter = await repo.chapter(id, '视频章');
    const video = await repo.importSource(id, async () => ({ filename: '课程.mp4', size: 123 }));
    await repo.cover(id, video, { duration: 100 }, 4);
    await repo.saveTask(id, { chapter, title: '整段进度', source: video, range: '' });
    await repo.saveTask(id, { chapter, title: '时间片段', source: video, range: '10-20' });
    await repo.saveTask(id, { chapter, title: '过半进度', source: video, range: '50%' });
    await assert.rejects(repo.progress(id, video, Number.NaN, 50), /进度/);

    const completedTitles = (view: Awaited<ReturnType<typeof repo.workspace>>) =>
      view.tasks.filter((t) => Number(t.completed)).map((t) => t.title);

    // 位置到达 20 秒只触发时间范围任务；默认 90% 与 50% 均未达到
    await repo.progress(id, video, 20, 20);
    let view = await repo.workspace(id);
    assert.deepEqual(completedTitles(view), ['时间片段']);
    assert.equal(view.next?.title, '整段进度');

    // 百分比到达 50 只触发百分比任务，默认 90% 仍未完成
    await repo.progress(id, video, 20, 50);
    view = await repo.workspace(id);
    assert.deepEqual(completedTitles(view).sort(), ['时间片段', '过半进度']);

    // 89% 与 89.5 秒不足以触发默认 90%，断点位置与比例被持久化
    await repo.progress(id, video, 89.5, 89);
    await db.close?.();
    db = adaptTursoDatabase(await connect(path));
    const reopened = createProjectRepository(db);
    const home = await reopened.workspace(id);
    const saved = home.sources.find((s) => s.id === video);
    assert.equal(saved?.position, '89.5');
    assert.equal(Number(saved?.percent), 89);
    assert.equal(home.done, 2);
    assert.equal(home.next?.title, '整段进度');

    // 达到 90% 后最后一个任务点完成
    await reopened.progress(id, video, 90, 90);
    assert.equal((await reopened.workspace(id)).done, 3);
  } finally {
    await db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('字幕解析支持 SRT 与 VTT，跳过注释和无效片段并生成标准 VTT', () => {
  const srt = [
    '1',
    '00:00:01,000 --> 00:00:04,000',
    '第一行字幕',
    '',
    '2',
    '00:00:05,500 --> 00:00:07,250',
    '第二行',
    '跨行文本',
    '',
    '3',
    '00:00:08,000 --> 00:00:08,000',
    '无效片段',
    '',
  ].join('\n');
  const cues = parseSubtitles('\uFEFF' + srt.replaceAll('\n', '\r\n'));
  assert.deepEqual(cues, [
    { start: 1, end: 4, text: '第一行字幕' },
    { start: 5.5, end: 7.25, text: '第二行\n跨行文本' },
  ]);

  const vtt = [
    'WEBVTT',
    '',
    'NOTE 注释不应出现',
    '00:00:09.000 --> 00:00:10.000',
    '不应出现',
    '',
    'cue-1',
    '00:00:02.000 --> 00:00:03.500 position:50%',
    '<b>粗体</b>文本',
    '',
  ].join('\n');
  assert.deepEqual(parseSubtitles(vtt), [{ start: 2, end: 3.5, text: '粗体文本' }]);
  assert.deepEqual(parseSubtitles('没有任何时间轴的文本'), []);

  assert.equal(
    cuesToVtt(cues),
    'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n第一行字幕\n\n00:00:05.500 --> 00:00:07.250\n第二行\n跨行文本\n',
  );
  assert.equal(
    cuesToVtt([{ start: 3661.5, end: 3662, text: '一小时后' }]),
    'WEBVTT\n\n01:01:01.500 --> 01:01:02.000\n一小时后\n',
  );

  assert.equal(activeCueAt(cues, 2)?.text, '第一行字幕');
  assert.equal(activeCueAt(cues, 4), null);
  assert.equal(activeCueAt(cues, 5.5)?.text, '第二行\n跨行文本');
  assert.equal(activeCueAt(cues, 0), null);

  assert.equal(timeLabel(0), '00:00');
  assert.equal(timeLabel(65), '01:05');
  assert.equal(timeLabel(3665), '1:01:05');
  assert.equal(timeLabel(Number.NaN), '00:00');
  assert.equal(
    subtitleTranscript(cues),
    '[00:01] 第一行字幕\n[00:05] 第二行 跨行文本',
  );
  assert.deepEqual([...VIDEO_PLAYBACK_RATES], [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);
  assert.equal(videoPercent(45, 100), 45);
  assert.equal(videoPercent(10, 0), 0);
  assert.equal(videoPercent(150, 100), 100);
  assert.equal(videoPercent(Number.NaN, 100), 0);
});
