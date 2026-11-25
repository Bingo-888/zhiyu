import test from 'node:test';
import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import { createCard, dueCards, reviewCard, reviewChoices } from '../src/cards.js';
import { exportApkg, importApkg, readAnkiText, writeAnkiText } from '../src/anki.js';
import { chatRequest, endpoint, generate, parseGeneratedCards, responseText, splitSource } from '../src/ai.js';
import { readSubtitles, subtitleTranscript } from '../src/subtitles.js';
import { resourceProgress } from '../src/resource-progress.js';
import {
  DEFAULT_READER_PREFERENCES, hasResourceReaderSettings, normalizeReaderPreferences,
  normalizeReaderStore, readerSettingsFor, readerStyleText, withGlobalReaderSettings,
  withResourceReaderSettings, withoutResourceReaderSettings,
} from '../src/reader-preferences.js';

test('FSRS 的四种评分均安排下次复习，结果按记忆难度变化', () => {
  const now = new Date();
  const card = createCard('问题', '答案', '语言');
  const options = reviewChoices(card, now);
  assert.deepEqual(Object.keys(options).map(Number), [1, 2, 3, 4]);
  assert.ok(options[1].card.due < options[4].card.due);
  const reviewed = reviewCard(card, 3, now);
  assert.equal(reviewed.reviews[0].rating, 3);
  assert.equal(reviewed.schedule.reps, 1);
  assert.equal(card.schedule.reps, 0);
  assert.deepEqual(dueCards([reviewed], now), []);
  assert.deepEqual(dueCards([reviewed], reviewed.schedule.due), [reviewed]);
  assert.equal(dueCards([{ ...reviewed, suspended: true }], reviewed.schedule.due).length, 0);
});

test('Anki 文本保留多行、引号、制表符、牌组和标签', () => {
  const card = createCard('# 含有 "引号"\n第二行', '第三行\t测试', '书籍::章节', { tags: ['学习'] });
  const [roundTrip] = readAnkiText(writeAnkiText([card]));
  assert.equal(roundTrip.front, card.front);
  assert.equal(roundTrip.back, card.back);
  assert.equal(roundTrip.deck, card.deck);
  assert.deepEqual(roundTrip.tags, card.tags);
  assert.equal(readAnkiText('#separator:comma\n"a,b",c')[0].front, 'a,b');
  assert.throws(() => readAnkiText('"左引号没有关闭'), /未闭合/);
});

test('APKG 文件能往返复习历史、多牌组与停用状态', async () => {
  const SQL = await initSqlJs();
  const now = new Date();
  const reviewed = reviewCard(createCard('2 < 4？', '是，2 < 4\n与 4 > 2 等价', '数学::比较',
    { tags: ['大小'], suspended: true }), 4, now);
  const another = createCard('汉字', '字义', '语言');
  const exported = await exportApkg(SQL, [reviewed, another], now);
  const [first, second] = importApkg(SQL, exported, now);
  assert.equal(first.front, reviewed.front);
  assert.equal(first.back, reviewed.back);
  assert.equal(first.deck, '数学::比较');
  assert.deepEqual(first.tags, ['大小']);
  assert.equal(first.suspended, true);
  assert.equal(first.schedule.reps, 1);
  assert.equal(first.reviews[0].rating, 4);
  assert.equal(second.deck, '语言');
  assert.equal(second.schedule.reps, 0);
});

test('字幕按时间排序并转换为带时间戳的逐字稿', () => {
  const cues = readSubtitles('WEBVTT\r\n\r\n00:08.000 --> 00:12.000\r\n第二句\r\n\r\n1\r\n00:00:02,000 --> 00:00:05,000\r\n<b>第一句</b>');
  assert.equal(cues[0].start, 2);
  assert.equal(cues[1].end, 12);
  assert.equal(subtitleTranscript(cues), '[00:02] 第一句\n[00:08] 第二句');
});

test('不同模型协议生成正确请求与文本，HTTP 仅允许本机接口', () => {
  const profile = { model: 'test-model', key: 'test-token', endpoint: 'https://example.com/v1/' };
  const compatible = chatRequest({ ...profile, kind: 'compatible' }, '总结', '材料');
  assert.equal(compatible.url, 'https://example.com/v1/chat/completions');
  assert.equal(compatible.body.messages.at(-1).content.endsWith('材料'), true);
  const anthropic = chatRequest({ ...profile, kind: 'anthropic' }, '总结', '材料');
  assert.equal(anthropic.headers['x-api-key'], 'test-token');
  assert.equal(anthropic.url, 'https://example.com/v1/messages');
  assert.equal(responseText('anthropic', { content: [{ type: 'text', text: '摘要' }] }), '摘要');
  const google = chatRequest({ ...profile, kind: 'google' }, '总结', '材料');
  assert.equal(google.url, 'https://example.com/v1/models/test-model:generateContent');
  assert.equal(responseText('google', { candidates: [{ content: { parts: [{ text: '内容' }] } }] }), '内容');
  assert.equal(endpoint('http://localhost:8000/v1/'), 'http://localhost:8000/v1');
  assert.throws(() => endpoint('http://example.com/v1'));
  assert.throws(() => endpoint('https://user@example.com/v1'));
});

test('长章节分段总结后生成去重卡片，并拦截无效模型格式', async () => {
  const profile = { kind: 'compatible', model: 'test-model', endpoint: 'https://example.com/v1' };
  const source = '词'.repeat(29000);
  const requests = [];
  const reply = content => ({ choices: [{ message: { content } }] });
  const cards = await generate(profile, source, 'cards', request => {
    requests.push(request);
    if (requests.length < 4) return reply('课堂知识点');
    return reply('卡片如下\n[{"front":"定义？","back":"答案"},{"front":"定义？","back":"重复"}]');
  });
  assert.equal(requests.length, 4);
  assert.deepEqual(cards, [{ front: '定义？', back: '答案' }]);
  assert.equal(splitSource('a😀bc', 2).join(''), 'a😀bc');
  assert.throws(() => parseGeneratedCards('无效数据'), /格式无效/);
});

test('阅读偏好补齐排版字段、夹取范围并迁移旧的阅读方式', () => {
  const invalid = normalizeReaderPreferences({ fontFamily: 'unknown', fontSize: 99, mode: 'flow' });
  assert.equal(invalid.fontFamily, DEFAULT_READER_PREFERENCES.fontFamily);
  assert.equal(invalid.fontSize, 32);
  assert.equal(invalid.layout, 'single');
  assert.equal(invalid.theme, 'auto');

  const scroll = normalizeReaderPreferences({
    fontFamily: 'kai', fontSize: 18.6, mode: 'scroll',
    lineHeight: 9, paragraphSpacing: -1, letterSpacing: 0.2,
    margin: 3, pageWidth: 2000, columnGap: 99, textAlign: 'center',
  });
  assert.equal(scroll.fontFamily, 'kai');
  assert.equal(scroll.fontSize, 19);
  assert.equal(scroll.layout, 'scroll');
  assert.equal(scroll.lineHeight, 2.4);
  assert.equal(scroll.paragraphSpacing, 0);
  assert.equal(scroll.letterSpacing, 0.08);
  assert.equal(scroll.margin, 16);
  assert.equal(scroll.pageWidth, 1000);
  assert.equal(scroll.columnGap, 12);
  assert.equal(scroll.textAlign, 'justify');
  assert.equal(normalizeReaderPreferences({ fontSize: 3 }).fontSize, 14);
  assert.equal(normalizeReaderPreferences({ lineHeight: 1.73 }).lineHeight, 1.7);

  let store = withGlobalReaderSettings(undefined, {
    fontFamily: 'sans', fontSize: 20, layout: 'scroll',
  });
  assert.equal(readerSettingsFor(store, 'book-a').layout, 'scroll');
  assert.equal(hasResourceReaderSettings(store, 'book-a'), false);

  store = withResourceReaderSettings(store, 'book-a', {
    fontFamily: 'kai', fontSize: 24, mode: 'paginated',
  });
  assert.equal(readerSettingsFor(store, 'book-a').fontFamily, 'kai');
  assert.equal(readerSettingsFor(store, 'book-a').fontSize, 24);
  assert.equal(readerSettingsFor(store, 'book-a').layout, 'single');
  assert.equal(readerSettingsFor(store, 'book-b').layout, 'scroll');

  const normalized = normalizeReaderStore(store);
  assert.equal(normalized.perResource['book-a'].fontSize, 24);
  assert.deepEqual(store.pdf, { mode: 'continuous', fit: 'width' });
  assert.equal(store.ui.navTab, 'toc');
  store = withoutResourceReaderSettings(store, 'book-a');
  assert.equal(readerSettingsFor(store, 'book-a').layout, 'scroll');
  assert.equal(hasResourceReaderSettings(store, 'book-a'), false);
});

test('阅读样式会应用所选字体和像素字号，且不覆盖代码排版', () => {
  const css = readerStyleText({ fontFamily: 'kai', fontSize: 22, mode: 'scroll' });
  assert.match(css, /html \{ font-size: 22px !important; \}/);
  assert.match(css, /Kaiti/);
  assert.match(css, /h1/);
  assert.doesNotMatch(css, /code|pre/);
  assert.doesNotMatch(css, /background|::selection|color-scheme/);
});

test('阅读样式在提供主题颜色时输出纸张、链接、色板与选区样式', () => {
  const css = readerStyleText({ fontFamily: 'sans', fontSize: 18 }, {
    paper: '#141218',
    ink: '#e6e0e9',
    link: '#d0bcff',
    selectionBg: '#4a4458',
    selectionInk: '#e6e0e9',
    colorScheme: 'dark',
  });
  assert.match(css, /html \{ font-size: 18px !important; color-scheme: dark !important; \}/);
  assert.match(css, /font-family: "Microsoft YaHei UI"/);
  assert.match(css, /html, body \{ background: #141218 !important; color: #e6e0e9 !important; \}/);
  assert.match(css, /a \{ color: #d0bcff !important; text-decoration: underline !important; \}/);
  assert.match(css, /::selection \{ background: #4a4458 !important; color: #e6e0e9 !important; \}/);
  assert.doesNotMatch(css, /code|pre/);
});

test('资料进度按视频时间、PDF 页数和电子书百分比推导', () => {
  assert.deepEqual(resourceProgress({}), { percent: 0, label: '未开始' });
  assert.deepEqual(resourceProgress({ kind: 'video' }), { percent: 0, label: '未开始' });
  assert.deepEqual(
    resourceProgress({ kind: 'video', lastOpened: 1, position: 1180, duration: 2712 }),
    { percent: 44, label: '19:40 / 45:12' });
  assert.deepEqual(
    resourceProgress({ kind: 'video', lastOpened: 1, position: 10 }),
    { percent: 0, label: '00:10' });
  assert.deepEqual(
    resourceProgress({ kind: 'pdf', lastOpened: 1, position: 12, pageCount: 64 }),
    { percent: 19, label: '第 12 页 / 64 页' });
  assert.deepEqual(
    resourceProgress({ kind: 'pdf', lastOpened: 1, position: 3, pageCount: 10, percent: 30 }),
    { percent: 30, label: '第 3 页 / 10 页' });
  assert.deepEqual(
    resourceProgress({ kind: 'book', lastOpened: 1, percent: 37 }),
    { percent: 37, label: '37%' });
});

test('资料进度会夹取异常值，不产生负值或超过 100%', () => {
  assert.deepEqual(
    resourceProgress({ kind: 'book', lastOpened: 1, percent: 180 }),
    { percent: 100, label: '100%' });
  assert.deepEqual(
    resourceProgress({ kind: 'pdf', lastOpened: 1, position: -4, pageCount: -9 }),
    { percent: 0, label: '第 1 页' });
  assert.deepEqual(
    resourceProgress({ kind: 'video', lastOpened: 1, position: 500, duration: 100 }),
    { percent: 100, label: '08:20 / 01:40' });
});
