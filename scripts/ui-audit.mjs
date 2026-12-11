import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { strToU8, zipSync } from 'fflate';
import { createCard } from '../src/cards.js';

const reducedMotionMode = process.argv.includes('--reduced-motion');
const shotsDir = resolve(
  reducedMotionMode ? '.slim/deepwork/ui-refresh-0.5.0/shots-reduced' : '.slim/deepwork/ui-refresh-0.5.0/shots',
);
const mimeTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.pdf': 'application/pdf', '.map': 'application/json',
};

const server = createServer(async (request, response) => {
  if (request.url === '/favicon.ico') { response.writeHead(204).end(); return; }
  try {
    const path = new URL(request.url, 'http://127.0.0.1').pathname;
    if (path === '/__seed') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end('<!doctype html><meta charset="utf-8"><title>seed</title>');
      return;
    }
    const root = resolve('dist');
    const target = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    if (!target.startsWith(root) || !path.startsWith('/')) throw new Error('Invalid path');
    const data = await readFile(target);
    response.writeHead(200, { 'Content-Type': mimeTypes[extname(target)] || 'application/octet-stream' });
    response.end(data);
  } catch { response.writeHead(404).end(); }
});

const now = Date.now();
const hour = 3600000;
const day = 86400000;

const sources = [
  {
    id: 'audit-source-pdf', projectId: 'audit-project', kind: 'pdf',
    title: '线性代数第 3 章讲义', filename: 'linear-algebra-ch3.pdf', size: 5242880,
    created: now - 3 * day, updatedAt: now - 2 * hour, lastOpened: now - 2 * hour,
    position: 24, percent: 38, pageCount: 64,
  },
  {
    id: 'audit-source-book', projectId: 'audit-project', kind: 'book',
    title: '人类简史（项目副本）', filename: 'sapiens.epub', size: 3145728,
    created: now - 2 * day, updatedAt: now - day, lastOpened: now - day,
    percent: 12, position: 'epubcfi(/6/8!/4/2/2)', pageCount: 420,
  },
  {
    id: 'audit-source-video', projectId: 'audit-project', kind: 'video',
    title: '第 3 讲：特征值', filename: 'lecture-03.mp4', size: 20971520,
    created: now - day, updatedAt: now - hour, lastOpened: now - hour,
    duration: 1800, position: 300, percent: 17,
  },
];

const coverSvg = (label, from, to, width = 480, height = 720) => '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" '
  + 'viewBox="0 0 ' + width + ' ' + height + '"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
  + '<stop offset="0" stop-color="' + from + '"/><stop offset="1" stop-color="' + to + '"/>'
  + '</linearGradient></defs><rect width="' + width + '" height="' + height + '" fill="url(#g)"/>'
  + '<text x="' + width / 2 + '" y="' + (height / 2 + 20) + '" fill="#fff" font-size="58" font-family="sans-serif" '
  + 'text-anchor="middle">' + label + '</text></svg>';

const cards = [
  createCard('什么是特征值？', '使 Av = λv 成立的标量 λ，其中 v 是非零向量。', '线性代数'),
  createCard('矩阵可对角化的充分条件是什么？', 'n 阶矩阵有 n 个线性无关的特征向量。', '线性代数'),
  createCard('间隔复习的核心原理是什么？', '在即将遗忘时复习，以延长记忆保持时间。', '学习科学'),
  createCard('主动回忆为何有效？', '从记忆中提取信息比重复阅读更能强化记忆痕迹。', '学习科学'),
].map((card, index) => ({
  ...card,
  projectId: 'audit-project',
  deckId: 'audit-deck1',
  createdAt: now - (4 - index) * day,
  updatedAt: now - day,
}));
cards[0].schedule.due = new Date(now - 2 * day).toISOString();
cards[1].schedule.due = new Date(now - 3 * hour).toISOString();
cards[2].schedule.due = new Date(now + 2 * day).toISOString();
cards[3].schedule.due = new Date(now + 6 * day).toISOString();
// AI 生成的卡片带「依据」，审计矩阵里也要出现这一行。
cards[0].basis = '第 3 页';

const seedPayload = {
  version: 5,
  stores: {
    projects: [],
    chapters: [['projectId', 'projectId', { unique: false }]],
    taskPoints: [['projectId', 'projectId', { unique: false }], ['chapterId', 'chapterId', { unique: false }]],
    sources: [['projectId', 'projectId', { unique: false }]],
    decks: [['projectId', 'projectId', { unique: false }], ['taskPointId', 'taskPointId', { unique: false }]],
    cards: [['projectId', 'projectId', { unique: false }], ['deckId', 'deckId', { unique: false }]],
    quizzes: [['projectId', 'projectId', { unique: false }], ['taskPointId', 'taskPointId', { unique: false }]],
    conversations: [['projectId', 'projectId', { unique: false }]],
    messages: [['projectId', 'projectId', { unique: false }], ['conversationId', 'conversationId', { unique: false }]],
    files: [],
    settings: [],
    annotations: [['resourceId', 'resourceId', { unique: false }]],
  },
  data: {
    projects: [
      ['audit-project', { id: 'audit-project', title: '线性代数学习项目', createdAt: now - 5 * day, updatedAt: now - 2 * hour }],
    ],
    chapters: [
      ['audit-ch1', {
        id: 'audit-ch1', projectId: 'audit-project', parentId: null, title: '第一章 行列式',
        order: 0, createdAt: now - 5 * day, updatedAt: now - 2 * day,
      }],
      ['audit-ch1-1', {
        id: 'audit-ch1-1', projectId: 'audit-project', parentId: 'audit-ch1', title: '第一节 二阶行列式',
        order: 0, createdAt: now - 4 * day, updatedAt: now - 2 * day,
      }],
      ['audit-ch1-1-1', {
        id: 'audit-ch1-1-1', projectId: 'audit-project', parentId: 'audit-ch1-1', title: '一、定义',
        order: 0, createdAt: now - 3 * day, updatedAt: now - 2 * day,
      }],
      ['audit-ch2', {
        id: 'audit-ch2', projectId: 'audit-project', parentId: null, title: '第二章 矩阵',
        order: 1, createdAt: now - 2 * day, updatedAt: now - day,
      }],
    ],
    taskPoints: [
      ['audit-tp1', {
        id: 'audit-tp1', projectId: 'audit-project', chapterId: 'audit-ch1-1',
        title: '阅读讲义第 1–2 页', order: 0, type: 'material',
        material: {
          sourceId: 'audit-source-pdf',
          locator: { kind: 'pages', start: 1, end: 2 },
          target: { percent: 100 },
        },
        completedAt: null, createdAt: now - 3 * day, updatedAt: now - 2 * day,
      }],
      ['audit-tp2', {
        id: 'audit-tp2', projectId: 'audit-project', chapterId: 'audit-ch1-1-1',
        title: '观看第 3 讲前 10 分钟', order: 0, type: 'material',
        material: {
          sourceId: 'audit-source-video',
          locator: { kind: 'time', start: 0, end: 600 },
          target: { percent: 90 },
        },
        completedAt: now - day, createdAt: now - 3 * day, updatedAt: now - day,
      }],
      ['audit-tp3', {
        id: 'audit-tp3', projectId: 'audit-project', chapterId: 'audit-ch2',
        title: '阅读电子书第二章', order: 0, type: 'material',
        material: {
          sourceId: 'audit-source-book',
          locator: { kind: 'chapter', chapter: '第二章' },
          target: { percent: 100 },
        },
        completedAt: null, createdAt: now - 2 * day, updatedAt: now - day,
      }],
      ['audit-tp4', {
        id: 'audit-tp4', projectId: 'audit-project', chapterId: 'audit-ch1',
        title: '第一、二章词汇', order: 1, type: 'deck', deckId: 'audit-deck1',
        completedAt: null, createdAt: now - 2 * day, updatedAt: now - day,
      }],
      ['audit-tp5', {
        id: 'audit-tp5', projectId: 'audit-project', chapterId: 'audit-ch1',
        title: '第一章测验', order: 2, type: 'quiz', quizId: 'audit-quiz1',
        completedAt: null, createdAt: now - day, updatedAt: now - hour,
      }],
    ],
    decks: [
      ['audit-deck1', {
        id: 'audit-deck1', projectId: 'audit-project', taskPointId: 'audit-tp4',
        title: '第一、二章词汇', createdAt: now - 2 * day, updatedAt: now - day,
      }],
    ],
    sources: sources.map(source => [source.id, {
      ...source,
      thumb: true,
      thumbState: 'ready',
    }]),
    files: [
      ['thumb:audit-source-pdf', { __cover: coverSvg('讲义', '#0f766e', '#134e4a') }],
      ['thumb:audit-source-book', { __cover: coverSvg('人类简史', '#7d5260', '#2b2930') }],
      ['thumb:audit-source-video', { __cover: coverSvg('特征值', '#1d4ed8', '#0f172a', 640, 360) }],
    ],
    cards: cards.map(card => [card.id, card]),
    quizzes: [
      ['audit-quiz1', {
        id: 'audit-quiz1', projectId: 'audit-project', taskPointId: 'audit-tp5',
        title: '第一章测验',
        questions: [
          {
            id: 'audit-q1', type: 'single', prompt: '行列式的定义是什么？',
            options: ['数表', '方程', '矩阵'], answer: [0],
            explanation: '行列式是按一定顺序排列的数表。',
            createdAt: now - day, updatedAt: now - day,
          },
          {
            id: 'audit-q2', type: 'multiple', prompt: '哪些是矩阵运算？',
            options: ['加法', '乘法', '取对数'], answer: [0, 1],
            explanation: '矩阵支持加法和乘法。',
            createdAt: now - day, updatedAt: now - day,
          },
          {
            id: 'audit-q3', type: 'boolean', prompt: '行列式可以按行展开。',
            answer: [0], explanation: '拉普拉斯展开定理。',
            createdAt: now - day, updatedAt: now - day,
          },
        ],
        submissions: [{
          id: 'audit-sub1', submittedAt: now - hour, score: 2, total: 3, percent: 67,
          answers: { 'audit-q1': [0], 'audit-q2': [0, 1], 'audit-q3': [1] },
        }],
        createdAt: now - day, updatedAt: now - hour,
      }],
    ],
    conversations: [
      ['audit-conv-1', {
        id: 'audit-conv-1', projectId: 'audit-project', title: '按讲义整理目录',
        createdAt: now - 2 * hour, updatedAt: now - hour,
      }],
    ],
    messages: [
      ['audit-msg-1', {
        id: 'audit-msg-1', projectId: 'audit-project', conversationId: 'audit-conv-1', role: 'user',
        text: '把第一章拆成两节，并加一个阅读任务点。', operations: [], results: [],
        seq: 1, status: 'done', createdAt: now - 2 * hour,
      }],
      ['audit-msg-2', {
        id: 'audit-msg-2', projectId: 'audit-project', conversationId: 'audit-conv-1', role: 'assistant',
        text: '已经拆成两节，并创建了引用讲义的阅读任务点。',
        operations: [
          { type: 'chapter.create', id: 'audit-ch-new', title: '第一节 行列式的性质' },
          { type: 'taskPoint.create', chapterId: 'audit-ch-new', title: '阅读讲义第 1–2 页' },
        ],
        results: [
          { ok: true, type: 'chapter.create', label: '创建章节', message: '创建章节成功：章节「第一节 行列式的性质」' },
          { ok: true, type: 'taskPoint.create', label: '创建任务点', message: '创建任务点成功：任务点「阅读讲义第 1–2 页」' },
        ],
        seq: 2, status: 'done', createdAt: now - hour,
      }],
    ],
    settings: [
      ['profiles', [{
        id: 'audit-profile', name: '示例模型', kind: 'compatible',
        endpoint: 'https://api.example.com/v1', model: 'mock-model', key: '', remember: false,
        speechEndpoint: '', speechModel: '', speechKey: '',
      }]],
    ],
    annotations: [],
  },
};

function pdfFixture() {
  const stream = 'BT /F1 20 Tf 72 690 Td (A test for PDF.js) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ];
  let file = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = file.length;
    file += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  const xref = file.length;
  file += 'xref\n0 6\n0000000000 65535 f \n' + offsets.join('')
    + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(file);
}

function epubFixture() {
  const chapter = text => '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>测试</title></head><body><h1>'
    + text + '</h1><p>间隔复习可以帮助记忆。</p></body></html>';
  const entries = {
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'book.opf': '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:zhiyu-audit</dc:identifier><dc:title>阅读矩阵样本</dc:title><dc:language>zh-CN</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
    'nav.xhtml': '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><ol><li><a href="a.xhtml">第一章</a></li><li><a href="b.xhtml">第二章</a></li></ol></nav></body></html>',
    'a.xhtml': chapter('第一章正文'),
    'b.xhtml': chapter('第二章正文'),
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(entries)
    .map(([key, body]) => [key, strToU8(body)]))));
}

const readerFixtures = [
  { name: '阅读测试.pdf', mimeType: 'application/pdf', buffer: pdfFixture() },
  { name: '电子书测试.epub', mimeType: 'application/epub+zip', buffer: epubFixture() },
  { name: '损坏测试.pdf', mimeType: 'application/pdf', buffer: Buffer.from('this is not a valid PDF file') },
];

async function seedDatabase(payload) {
  if (!/^https?:$/.test(location.protocol)) return;
  try { if (sessionStorage.getItem('__zhiyuAuditSeeded')) return; } catch { return; }
  const storeNames = Object.keys(payload.stores);
  const request = indexedDB.open('zhiyu', payload.version);
  request.onupgradeneeded = () => {
    const db = request.result;
    for (const [name, indexes] of Object.entries(payload.stores)) {
      const store = db.objectStoreNames.contains(name)
        ? request.transaction.objectStore(name)
        : db.createObjectStore(name);
      for (const [indexName, keyPath, options] of indexes) {
        if (!store.indexNames.contains(indexName)) store.createIndex(indexName, keyPath, options);
      }
    }
  };
  request.onerror = () => { /* leave seed marker unset so the harness fails loudly */ };
  request.onsuccess = () => {
    const db = request.result;
    try {
      const transaction = db.transaction(storeNames, 'readwrite');
      for (const [name, entries] of Object.entries(payload.data)) {
        const store = transaction.objectStore(name);
        for (const [id, value] of entries) {
          const stored = value?.__cover
            ? new Blob([value.__cover], { type: 'image/svg+xml' })
            : value;
          store.put(stored, id);
        }
      }
      transaction.oncomplete = () => {
        try { sessionStorage.setItem('__zhiyuAuditSeeded', '1'); } catch { /* ignored */ }
        db.close();
      };
      transaction.onerror = () => db.close();
      transaction.onabort = () => db.close();
    } catch { db.close(); }
  };
}

const matrices = [];
for (const ui of ['md3', 'winui']) {
  for (const mode of ['light', 'dark']) {
    for (const [width, height] of [[412, 915], [1280, 800]]) {
      matrices.push({ ui, mode, width, height });
    }
  }
}
for (const mode of ['light', 'dark']) matrices.push({ ui: 'md3', mode, width: 820, height: 1180 });
// Phone breakpoints: bottom bar below 600, 80px rail at 600 and above.
for (const [width, height] of [[375, 812], [600, 900], [601, 900]]) {
  matrices.push({ ui: 'md3', mode: 'light', width, height });
}
// Medium rail window without overflow.
matrices.push({ ui: 'md3', mode: 'light', width: 700, height: 900 });

// Reader evidence matrices: re-enter the seeded context, import fixtures and open #reader/<id>.
const readerMatrices = [];
for (const ui of ['md3', 'winui']) {
  for (const mode of ['light', 'dark']) {
    for (const [width, height] of [[375, 812], [412, 915], [700, 900], [1280, 800]]) {
      readerMatrices.push({ ui, mode, width, height });
    }
  }
}
// Landscape phone.
for (const [ui, mode] of [['md3', 'light'], ['md3', 'dark'], ['winui', 'light'], ['winui', 'dark']]) {
  readerMatrices.push({ ui, mode, width: 812, height: 375 });
}
// Second short-wide cutoff: md3 sheet capped below the trigger row.
for (const mode of ['light', 'dark']) {
  readerMatrices.push({ ui: 'md3', mode, width: 701, height: 400 });
}
const readerPaperSamples = new Map();
let liveThemeDone = false;
let errorShotDone = false;

// Extended reader states run on a representative subset so the audit stays
// within a practical runtime. Base PDF/EPUB shots still cover every matrix.
const extendedReaderKeys = new Set([
  'md3-light-375', 'md3-dark-375',
  'md3-light-1280', 'winui-light-1280', 'winui-dark-1280',
  'md3-light-812',
]);

function isExtendedReader(spec) {
  return extendedReaderKeys.has(spec.ui + '-' + spec.mode + '-' + spec.width);
}

function readerShotsFor(spec) {
  // pdf, epub + chrome visible/hidden, pdf single, nav, settings, theme,
  // font, search, fullscreen, pseudo.
  return 2 + (isExtendedReader(spec) ? 10 : 0);
}
const expectedReaderShots = readerMatrices.reduce((total, spec) => total + readerShotsFor(spec), 0) + 1;

const routes = [
  ['projects', '项目'],
  ['project/audit-project/home', '线性代数学习项目'],
  ['project/audit-project/outline', '线性代数学习项目'],
  ['project/audit-project/more', '线性代数学习项目'],
  ['project/audit-project/sources', '线性代数学习项目'],
  ['project/audit-project/cards', '线性代数学习项目'],
  ['project/audit-project/review', '复习到期卡片'],
  ['project/audit-project/quizzes', '线性代数学习项目'],
  ['project/audit-project/quizzes/audit-quiz1', '第一章测验'],
  ['settings', '设置'],
  ['settings/appearance', width => width < 720 ? '外观' : '设置'],
  ['settings/reading', width => width < 720 ? '阅读偏好' : '设置'],
  ['settings/models', width => width < 720 ? '模型接口' : '设置'],
  ['settings/storage', width => width < 720 ? '本地存储' : '设置'],
  ['settings/about', width => width < 720 ? '关于与许可' : '设置'],
];

const failures = [];
const warnings = [];
let shotCount = 0;

function reportFailure(matrix, message) {
  failures.push(matrix.label + ': ' + message);
  console.error('FAIL ' + matrix.label + ': ' + message);
}

async function settle(page) {
  await page.evaluate(() => new Promise(done =>
    requestAnimationFrame(() => requestAnimationFrame(done))));
  // Route changes animate .page; screenshots must show the settled frame.
  // Skeleton shimmer loops forever, so only wait for finite animations.
  await page.evaluate(() => Promise.all(
    document.getAnimations()
      .filter(animation => animation.effect?.getTiming?.().iterations !== Infinity)
      .map(animation => animation.finished.catch(() => {}))));
  await page.evaluate(() => new Promise(done => requestAnimationFrame(done)));
}

async function capture(page, matrix, route) {
  const overflow = await page.evaluate(() =>
    document.documentElement.scrollWidth - innerWidth);
  if (overflow > 1) reportFailure(matrix, route + ' 横向溢出 ' + overflow + 'px');
  await settle(page);
  const file = join(shotsDir, matrix.label + '-' + route.replace(/[^\w-]+/g, '-') + '.png');
  await page.screenshot({ path: file });
  shotCount += 1;
}

async function assertLayout(page, spec, matrix) {
  const state = await page.evaluate(() => {
    const sidebar = document.querySelector('.sidebar');
    const shell = document.getElementById('shell');
    const toast = document.getElementById('toast');
    return {
      sidebar: sidebar ? {
        position: getComputedStyle(sidebar).position,
        bottom: getComputedStyle(sidebar).bottom,
        width: sidebar.getBoundingClientRect().width,
      } : null,
      grid: shell ? getComputedStyle(shell).gridTemplateColumns : '',
      toast: toast ? {
        display: getComputedStyle(toast).display,
        height: toast.getBoundingClientRect().height,
        empty: !toast.textContent.trim(),
      } : null,
    };
  });
  if (!state.sidebar) { reportFailure(matrix, '找不到侧栏'); return; }
  if (spec.ui === 'md3') {
    if (spec.width < 600) {
      if (state.sidebar.position !== 'fixed' || state.sidebar.bottom !== '0px') {
        reportFailure(matrix, '小屏应使用底部导航栏，实际 position=' + state.sidebar.position
          + ' bottom=' + state.sidebar.bottom);
      }
    } else {
      if (Math.abs(state.sidebar.width - 80) > 1) {
        reportFailure(matrix, '宽屏导轨宽度应为 80px，实际 ' + state.sidebar.width + 'px');
      }
      if (!state.grid.startsWith('80px')) {
        reportFailure(matrix, '宽屏导航栏应为 80px 导轨，实际 grid=' + state.grid);
      }
    }
  }
  if (state.toast && state.toast.empty && state.toast.display !== 'none' && state.toast.height > 1) {
    reportFailure(matrix, '空 #toast 应隐藏或零高度，实际 display=' + state.toast.display
      + ' height=' + state.toast.height);
  }
}

// 0.4.0 visual hierarchy: page title must outrank section titles, cards must
// sit on their own surface layer, heading actions must stay inside the viewport,
// and each page's responsive composition must match the breakpoint contract.
async function assertHierarchy(page, matrix, route) {
  const state = await page.evaluate(() => {
    const px = value => parseFloat(value) || 0;
    const heading = document.querySelector('#content h1');
    const section = document.querySelector('#content .section-title h2, #content .deck-title h2');
    const cards = [...document.querySelectorAll('#content .surface')].map(node => {
      const style = getComputedStyle(node);
      return { radius: px(style.borderTopLeftRadius), background: style.backgroundColor };
    });
    const actions = [...document.querySelectorAll('#content .page-heading .actions .button')].map(node => {
      const rect = node.getBoundingClientRect();
      return { width: rect.width, height: rect.height, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    });
    return {
      heading: heading ? {
        size: px(getComputedStyle(heading).fontSize),
        weight: Number(getComputedStyle(heading).fontWeight),
      } : null,
      section: section ? { size: px(getComputedStyle(section).fontSize) } : null,
      cards,
      actions,
      body: getComputedStyle(document.body).backgroundColor,
      viewport: { width: innerWidth, height: innerHeight },
    };
  });
  if (!state.heading) { reportFailure(matrix, route + ' 层级: 找不到页面标题'); return; }
  if (state.heading.size < 28) {
    reportFailure(matrix, route + ' 层级: 页面标题仅 ' + state.heading.size + 'px');
  }
  if (state.heading.weight < 500) {
    reportFailure(matrix, route + ' 层级: 页面标题字重仅 ' + state.heading.weight);
  }
  if (state.section && state.section.size >= state.heading.size) {
    reportFailure(matrix, route + ' 层级: 章节标题 ' + state.section.size
      + 'px 不小于页面标题 ' + state.heading.size + 'px');
  }
  for (const card of state.cards) {
    if (card.radius < 8) {
      reportFailure(matrix, route + ' 层级: 卡片圆角仅 ' + card.radius + 'px');
    }
    if (card.background === state.body) {
      reportFailure(matrix, route + ' 层级: 卡片背景与画布同色');
    }
  }
  for (const action of state.actions) {
    if (action.width < 24 || action.height < 26) {
      reportFailure(matrix, route + ' 页头操作过小 ' + action.width + '×' + action.height);
    }
    if (action.left < -1 || action.top < -1
      || action.right > state.viewport.width + 1 || action.bottom > state.viewport.height + 1) {
      reportFailure(matrix, route + ' 页头操作超出视口');
    }
  }
  if (route === 'projects') {
    const projectStats = await page.evaluate(() => ({
      cards: document.querySelectorAll('#content .project-card').length,
      progress: document.querySelectorAll('#content .project-card .progress').length,
    }));
    if (projectStats.cards < 1 || projectStats.progress < 1) {
      reportFailure(matrix, '项目列表缺少项目卡或进度条');
    }
  }
  if (route === 'project/audit-project/home') {
    const home = await page.evaluate(() => ({
      progress: document.querySelectorAll('#content .project-summary-card .progress').length,
      next: document.querySelectorAll('#content .project-next').length,
      nextTitle: document.querySelector('#content .next-task-title')?.textContent || '',
      activity: document.querySelectorAll('#content .activity-list .activity-item').length,
    }));
    if (!home.progress) reportFailure(matrix, '项目首页缺少总体进度条');
    if (home.next !== 1) reportFailure(matrix, '项目首页应显示下一个任务卡片');
    if (!home.nextTitle) reportFailure(matrix, '项目首页的下一个任务卡片缺少任务名称');
    if (!home.activity) reportFailure(matrix, '项目首页应显示最近活动列表');
  }
  if (route === 'project/audit-project/more') {
    const more = await page.evaluate(() => {
      const grid = document.querySelector('#content .more-grid');
      return {
        columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
        cards: document.querySelectorAll('#content .more-card').length,
      };
    });
    const expected = matrix.width <= 719 ? 1 : 3;
    if (more.columns !== expected) {
      reportFailure(matrix, '项目更多页列数应为 ' + expected + '，实际 ' + more.columns);
    }
    if (more.cards !== 3) reportFailure(matrix, '项目更多页入口卡数量应为 3，实际 ' + more.cards);
  }
  if (route === 'project/audit-project/sources') {
    const sourceStats = await page.evaluate(() => ({
      rows: document.querySelectorAll('#content .source-row').length,
      progress: document.querySelectorAll('#content .source-row .progress').length,
      covers: document.querySelectorAll('#content .source-row .cover-frame').length,
    }));
    if (sourceStats.rows !== 3) reportFailure(matrix, '项目资料页应列出 3 份资料，实际 ' + sourceStats.rows);
    if (sourceStats.progress !== sourceStats.rows) reportFailure(matrix, '每份项目资料都应显示进度条');
    if (sourceStats.covers !== sourceStats.rows) reportFailure(matrix, '每份项目资料都应显示封面缩略图');
  }
  if (route === 'project/audit-project/outline') {
    const outline = await page.evaluate(() => ({
      chapters: document.querySelectorAll('#content .outline-chapter').length,
      levels: [...document.querySelectorAll('#content .outline-chapter')]
        .map(node => Number(node.dataset.level)),
      taskPoints: document.querySelectorAll('#content .outline-task-point').length,
      goals: [...document.querySelectorAll('#content .outline-task-point .outline-goal')]
        .map(node => node.textContent || ''),
    }));
    if (outline.chapters !== 4) reportFailure(matrix, '目录页应渲染 4 个章节，实际 ' + outline.chapters);
    if (outline.taskPoints !== 5) reportFailure(matrix, '目录页应渲染 5 个任务点，实际 ' + outline.taskPoints);
    if (!outline.levels.includes(3)) reportFailure(matrix, '目录页应包含三级章节');
    if (!outline.goals.some(text => /第 1–2 页/.test(text))) reportFailure(matrix, '任务点应显示资料范围');
    if (!outline.goals.some(text => /共 3 道题/.test(text))) reportFailure(matrix, '测验任务点应显示题目数量');
    const completedTasks = await page.locator('#content .outline-task-point.is-complete').count();
    if (completedTasks !== 1) reportFailure(matrix, '目录页应标记已完成的任务点，实际 ' + completedTasks);
    await assertOutlineCollapse(page, matrix);
  }
  if (route === 'project/audit-project/quizzes') {
    const quizPage = await page.evaluate(() => ({
      groups: document.querySelectorAll('#content .quiz-group').length,
      rows: document.querySelectorAll('#content .quiz-question-row').length,
    }));
    if (quizPage.groups !== 1) reportFailure(matrix, '测验页应列出 1 个测验，实际 ' + quizPage.groups);
    if (quizPage.rows !== 3) reportFailure(matrix, '测验页应列出 3 道题目，实际 ' + quizPage.rows);
  }
  if (route === 'project/audit-project/quizzes/audit-quiz1') {
    const leaked = await page.locator('#content .quiz-answer, #content .quiz-explanation').count();
    if (leaked) reportFailure(matrix, '作答页在提交前不应显示答案或解析');
    if (!(await page.locator('#content .quiz-submit [data-command="submit-quiz"]').count())) {
      reportFailure(matrix, '作答页缺少提交测验按钮');
    }
  }
  if (route === 'project/audit-project/review') {
    const progress = await page.locator('#content .study-progress .progress').count();
    if (!progress) reportFailure(matrix, '复习页缺少本轮进度条');
    const flip = page.locator('#content [data-command="flip"]');
    if (!(await flip.count())) {
      reportFailure(matrix, '复习页缺少显示答案按钮');
    } else {
      await flip.click();
      const ratings = await page.locator('#content .review-actions [data-rating]').count();
      if (ratings !== 4) reportFailure(matrix, '复习页应有 4 个评分按钮，实际 ' + ratings);
    }
  }
  if (route === 'project/audit-project/cards') {
    const decks = await page.evaluate(() => ({
      groups: document.querySelectorAll('#content .deck-group').length,
      cards: document.querySelectorAll('#content .card-row').length,
      states: [...document.querySelectorAll('#content .card-row .card-state')]
        .map(node => node.textContent || ''),
      basis: [...document.querySelectorAll('#content .card-row .card-basis')]
        .map(node => node.textContent || ''),
    }));
    if (decks.groups !== 1) reportFailure(matrix, '卡片页应按牌组分组，实际 ' + decks.groups + ' 个牌组');
    if (decks.cards !== 4) reportFailure(matrix, '卡片页应列出 4 张卡片，实际 ' + decks.cards);
    if (!decks.states.some(text => /新卡片|待复习|未到期|已暂停/.test(text))) {
      reportFailure(matrix, '卡片行应显示到期状态');
    }
    if (decks.basis.length !== 1 || !/依据：第 3 页/.test(decks.basis[0])) {
      reportFailure(matrix, 'AI 生成的卡片应显示依据行，实际 ' + JSON.stringify(decks.basis));
    }
  }
  if (route === 'settings') {
    const overview = await page.evaluate(() => {
      const layout = document.querySelector('#content .settings-layout');
      const hub = document.querySelector('#content .settings-hub');
      const navItems = document.querySelectorAll('#content .settings-nav-item').length;
      const hubItems = document.querySelectorAll('#content .settings-hub-item').length;
      const headerButtons = document.querySelectorAll('#content .page-heading .actions .button').length;
      const layoutColumns = layout
        ? getComputedStyle(layout).gridTemplateColumns.split(' ').filter(Boolean).length
        : 0;
      const activePanel = document.querySelector('#content [data-settings-panel]')?.dataset.settingsPanel || '';
      return {
        layout: Boolean(layout),
        layoutColumns,
        hub: Boolean(hub),
        navItems,
        hubItems,
        headerButtons,
        activePanel,
      };
    });
    if (matrix.width < 720) {
      if (!overview.hub || overview.hubItems !== 5) {
        reportFailure(matrix, '设置一级页: 窄屏应展示 5 个分类入口，实际 ' + overview.hubItems);
      }
      if (overview.layout) reportFailure(matrix, '设置一级页: 窄屏不应渲染双栏 Master-Detail');
    } else {
      if (!overview.layout || overview.layoutColumns !== 2) {
        reportFailure(matrix, '设置宽屏: 应为双栏 Master-Detail 布局，实际列数 ' + overview.layoutColumns);
      }
      if (overview.navItems !== 5) {
        reportFailure(matrix, '设置宽屏: 左侧分类导航应有 5 项，实际 ' + overview.navItems);
      }
      if (overview.activePanel !== 'appearance') {
        reportFailure(matrix, '设置宽屏: 默认激活分类应为 appearance，实际 ' + overview.activePanel);
      }
    }
    if (overview.headerButtons !== 0) {
      reportFailure(matrix, '设置总览/外观页头不应出现多余主操作按钮，实际 ' + overview.headerButtons);
    }
  }
  if (route === 'settings/appearance') {
    const appearance = await page.evaluate(() => ({
      cards: document.querySelectorAll('#content [data-appearance]').length,
      hint: Boolean(document.querySelector('#content [data-appearance-hint]')?.textContent?.trim()),
      motionButtons: document.querySelectorAll('#content [data-motion-mode]').length,
      motionHint: Boolean(document.querySelector('#content [data-motion-hint]')?.textContent?.trim()),
      headerButtons: document.querySelectorAll('#content .page-heading .actions .button').length,
    }));
    if (appearance.cards !== 3) reportFailure(matrix, '外观子页: 应有 3 张预览卡片，实际 ' + appearance.cards);
    if (!appearance.hint) reportFailure(matrix, '外观子页: 缺少当前明暗状态提示');
    if (appearance.motionButtons !== 3) reportFailure(matrix, '外观子页: 应有 3 个界面动效分段按钮，实际 ' + appearance.motionButtons);
    if (!appearance.motionHint) reportFailure(matrix, '外观子页: 缺少当前动效状态提示');
    if (appearance.headerButtons !== 0) reportFailure(matrix, '外观子页: 页头不应有操作按钮');
  }
  if (route === 'settings/reading') {
    const reading = await page.evaluate(() => {
      const grid = document.querySelector('#content .reading-sliders-grid');
      const preview = document.querySelector('#content [data-reader-preview]');
      const previewRect = preview?.getBoundingClientRect();
      return {
        preview: Boolean(preview) && previewRect.width > 0 && previewRect.right <= innerWidth + 1,
        sliders: document.querySelectorAll('#content .reader-settings-form input[type="range"]').length,
        gridColumns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0,
        resetButton: Boolean(document.querySelector('#content .page-heading [data-command="reset-reader-preferences"]')),
        addApiButton: Boolean(document.querySelector('#content .page-heading [data-command="add-profile"]')),
      };
    });
    if (!reading.preview) reportFailure(matrix, '阅读偏好: 实时预览卡片缺失或超出视口');
    if (reading.sliders !== 7) reportFailure(matrix, '阅读偏好: 应有 7 个数值滑块，实际 ' + reading.sliders);
    if (reading.gridColumns < 1) reportFailure(matrix, '阅读偏好: 滑块网格未正确渲染');
    if (!reading.resetButton) reportFailure(matrix, '阅读偏好: 页头缺少恢复默认偏好入口');
    if (reading.addApiButton) reportFailure(matrix, '阅读偏好: 页头不应显示添加 API 按钮');
  }
  if (route === 'settings/models') {
    const models = await page.evaluate(() => ({
      rows: document.querySelectorAll('#content .api-list .row').length,
      badges: document.querySelectorAll('#content .api-list .setting-badge').length,
      addButton: Boolean(document.querySelector('#content .page-heading [data-command="add-profile"]')),
    }));
    if (!models.addButton) reportFailure(matrix, '模型接口: 页头缺少添加 API 主按钮');
    if (models.rows < 1 || models.badges < 3) {
      reportFailure(matrix, '模型接口: 未正确显示接口行与状态标签（' + JSON.stringify(models) + '）');
    }
  }
  if (route === 'settings/storage') {
    const storage = await page.evaluate(() => {
      const card = document.querySelector('#content .storage-card');
      const grid = card?.querySelector('.storage-stats');
      const stats = grid ? grid.querySelectorAll('.stat').length : 0;
      const columns = grid
        ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length
        : 0;
      return {
        card: Boolean(card),
        bar: Boolean(card?.querySelector('.storage-bar')),
        legend: card ? card.querySelectorAll('.storage-legend-item').length : 0,
        stats,
        columns,
        residue: Boolean(card?.querySelector('.storage-residue')),
      };
    });
    if (!storage.card || !storage.bar || storage.legend !== 3 || storage.stats < 4) {
      reportFailure(matrix, '本地存储: 分段占比条或统计未显示（' + JSON.stringify(storage) + '）');
    }
    const expectedStats = matrix.width >= 480 ? 2 : 1;
    if (storage.columns && storage.columns !== expectedStats) {
      reportFailure(matrix, '本地存储: 存储统计列数应为 ' + expectedStats + '，实际 ' + storage.columns);
    }
    if (storage.residue) reportFailure(matrix, '本地存储: 种子数据不应产生残留数据');
  }
  if (route === 'settings/about') {
    const about = await page.evaluate(() => ({
      card: Boolean(document.querySelector('#content .about-card')),
      text: document.querySelector('#content .about-card')?.textContent || '',
      summary: document.querySelector('#content [data-settings-summary="about"]')?.textContent || '',
      viewBtn: Boolean(document.querySelector('#content [data-command="view-licenses"]')),
      downloadLink: Boolean(document.querySelector('#content .license-card a[download]')),
    }));
    if (!about.card || !/0\.5\.2/.test(about.text)) {
      reportFailure(matrix, '关于与许可: 未显示 0.5.2 版本信息');
    }
    if (about.summary && !/0\.5\.2/.test(about.summary)) {
      reportFailure(matrix, '关于与许可: 分类摘要未显示 0.5.2 版本信息（' + about.summary + '）');
    }
    if (!about.viewBtn || !about.downloadLink) {
      reportFailure(matrix, '关于与许可: 缺少查看或下载许可证入口');
    }
  }
}

async function assertOutlineCollapse(page, matrix) {
  const name = '「第一章 行列式」';
  const collapse = page.getByRole('button', { name: '折叠' + name, expanded: true });
  const expand = page.getByRole('button', { name: '展开' + name, expanded: false });
  const chapterProgress = page.getByRole('progressbar', { name: '第一章 行列式 章节进度' });
  const value = await chapterProgress.getAttribute('aria-valuenow');
  const button = await collapse.boundingBox();
  if (!button || Math.min(button.width, button.height) < 32) {
    reportFailure(matrix, '章节折叠按钮的点击区域不足 32px');
  }
  for (const motion of ['standard', 'reduce']) {
    await page.emulateMedia({ reducedMotion: motion === 'reduce' ? 'reduce' : 'no-preference' });
    await page.waitForFunction(expected => document.documentElement.dataset.motion === expected, motion);
    await collapse.click();
    await settle(page);
    const branch = await expand.evaluate(el => {
      const section = document.getElementById(el.getAttribute('aria-controls'));
      return { height: section.getBoundingClientRect().height, inert: section.inert };
    });
    if (!branch.inert || branch.height > 1 || value !== await chapterProgress.getAttribute('aria-valuenow')) {
      reportFailure(matrix, '目录折叠(' + motion + ') 后子项仍占据空间或章节进度发生变化');
    }
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) {
      reportFailure(matrix, '目录折叠(' + motion + ') 后出现横向溢出');
    }
    await expand.click();
    await page.getByRole('button', { name: '编辑「第一节 二阶行列式」', exact: true }).waitFor();
    await settle(page);
  }
  const restoreMotion = reducedMotionMode ? 'reduce' : 'standard';
  await page.emulateMedia({ reducedMotion: reducedMotionMode ? 'reduce' : 'no-preference' });
  await page.waitForFunction(expected => document.documentElement.dataset.motion === expected, restoreMotion);
}

async function appearanceState(page) {
  return page.evaluate(async () => {
    const idbMotion = await new Promise(resolve => {
      try {
        const req = indexedDB.open('zhiyu', 5);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('settings', 'readonly');
          const getReq = tx.objectStore('settings').get('motion');
          getReq.onsuccess = () => resolve(getReq.result?.mode || null);
          getReq.onerror = () => resolve(null);
        };
        req.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
    const probe = document.createElement('span');
    probe.className = 'cover-frame is-loading';
    probe.style.position = 'fixed';
    probe.style.visibility = 'hidden';
    document.body.appendChild(probe);
    const skeletonDisplay = getComputedStyle(probe, '::after').display;
    probe.remove();
    const pageEl = document.querySelector('#content .page');
    const pageAnim = pageEl ? getComputedStyle(pageEl).animationName : '';
    return {
      mode: document.documentElement.dataset.mode || '',
      stored: (() => { try { return localStorage.getItem('zhiyu:appearance-mode'); } catch { return null; } })(),
      motion: document.documentElement.dataset.motion || '',
      motionStored: (() => { try { return localStorage.getItem('zhiyu:motion-mode'); } catch { return null; } })(),
      idbMotion,
      skeletonDisplay,
      pageAnim,
    };
  });
}

async function auditAppearance(page, spec, matrix) {
  if (spec.width !== 412) return;
  const combo = spec.ui + '-' + spec.mode;
  await page.evaluate(() => { location.hash = 'settings/appearance'; });
  await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '外观',
    null, { timeout: 15000 });
  // Remove the URL override so a reload follows the persisted local preference.
  await page.evaluate(() => {
    const url = new URL(location.href);
    url.searchParams.delete('mode');
    url.hash = 'settings/appearance';
    history.replaceState(null, '', url.pathname + '?' + url.searchParams.toString() + url.hash);
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '外观',
    null, { timeout: 15000 });

  const check = async (pref, expectedMode, phase) => {
    const button = page.locator('[data-appearance="' + pref + '"]');
    if (!(await button.count())) { reportFailure(matrix, '外观交互: 找不到 ' + pref + ' 按钮'); return; }
    await button.click();
    await page.waitForFunction(p => document.querySelector('[data-appearance="' + p + '"]')
      ?.getAttribute('aria-pressed') === 'true', pref, { timeout: 5000 }).catch(() => {});
    const pressed = await button.getAttribute('aria-pressed');
    const hint = (await page.locator('[data-appearance-hint]').textContent() || '').trim();
    const state = await appearanceState(page);
    if (state.mode !== expectedMode) {
      reportFailure(matrix, '外观交互(' + phase + '): ' + pref + ' 的 data-mode 应为 '
        + expectedMode + '，实际 ' + state.mode);
    }
    if (pressed !== 'true') {
      reportFailure(matrix, '外观交互(' + phase + '): ' + pref + ' 的 aria-pressed 应为 true，实际 ' + pressed);
    }
    if (!hint) reportFailure(matrix, '外观交互(' + phase + '): ' + pref + ' 的提示为空');
    if (state.stored !== pref) {
      reportFailure(matrix, '外观交互(' + phase + '): localStorage 应保存 ' + pref + '，实际 ' + state.stored);
    }
  };

  const reloadAndRead = async () => {
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '外观',
      null, { timeout: 15000 });
    return appearanceState(page);
  };

  await check('light', 'light', 'light');
  let state = await reloadAndRead();
  if (state.stored !== 'light' || state.mode !== 'light') {
    reportFailure(matrix, '外观交互: 刷新后 light 未保持（stored=' + state.stored + ', mode=' + state.mode + '）');
  }

  await check('dark', 'dark', 'dark');
  state = await reloadAndRead();
  if (state.stored !== 'dark' || state.mode !== 'dark') {
    reportFailure(matrix, '外观交互: 刷新后 dark 未保持（stored=' + state.stored + ', mode=' + state.mode + '）');
  }

  await page.emulateMedia({ colorScheme: 'dark' });
  await check('auto', 'dark', 'auto-dark');
  state = await reloadAndRead();
  if (state.stored !== 'auto' || state.mode !== 'dark') {
    reportFailure(matrix, '外观交互: 刷新后 auto(dark) 未保持（stored=' + state.stored + ', mode=' + state.mode + '）');
  }

  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.mode === 'light',
    null, { timeout: 5000 }).catch(() => {});
  state = await appearanceState(page);
  if (state.mode !== 'light') reportFailure(matrix, '外观交互: auto 跟随系统浅色失败，实际 ' + state.mode);

  await page.locator('[data-appearance="auto"]').click();
  state = await appearanceState(page);
  if (state.stored !== 'auto') reportFailure(matrix, '外观交互: 收尾未恢复 auto，实际 ' + state.stored);

  const checkMotion = async (pref, expectedMotion, phase) => {
    const button = page.locator('#content [data-motion-mode="' + pref + '"]');
    if (!(await button.count())) { reportFailure(matrix, '动效交互: 找不到 ' + pref + ' 按钮'); return; }
    await button.click();
    await page.waitForFunction(p => document.querySelector('#content [data-motion-mode="' + p + '"]')
      ?.getAttribute('aria-pressed') === 'true', pref, { timeout: 5000 }).catch(() => {});
    const pressed = await button.getAttribute('aria-pressed');
    const hint = (await page.locator('[data-motion-hint]').textContent() || '').trim();
    const mState = await appearanceState(page);
    if (mState.motion !== expectedMotion) {
      reportFailure(matrix, '动效交互(' + phase + '): ' + pref + ' 的 data-motion 应为 '
        + expectedMotion + '，实际 ' + mState.motion);
    }
    if (pressed !== 'true') {
      reportFailure(matrix, '动效交互(' + phase + '): ' + pref + ' 的 aria-pressed 应为 true，实际 ' + pressed);
    }
    if (!hint) reportFailure(matrix, '动效交互(' + phase + '): ' + pref + ' 的提示为空');
    if (mState.motionStored !== pref) {
      reportFailure(matrix, '动效交互(' + phase + '): localStorage 应保存 ' + pref + '，实际 ' + mState.motionStored);
    }
    if (mState.idbMotion !== pref) {
      reportFailure(matrix, '动效交互(' + phase + '): IndexedDB 应保存 ' + pref + '，实际 ' + mState.idbMotion);
    }
    if (expectedMotion === 'reduce') {
      if (mState.skeletonDisplay !== 'none') {
        reportFailure(matrix, '动效交互(' + phase + '): 减弱动效下骨架闪光应隐藏，实际 ' + mState.skeletonDisplay);
      }
      if (mState.pageAnim && mState.pageAnim !== 'none') {
        reportFailure(matrix, '动效交互(' + phase + '): 减弱动效下页面入场动画应关闭，实际 ' + mState.pageAnim);
      }
    }
  };

  await checkMotion('reduce', 'reduce', 'reduce');
  state = await reloadAndRead();
  if (state.motionStored !== 'reduce' || state.motion !== 'reduce') {
    reportFailure(matrix, '动效交互: 刷新后 reduce 未保持（stored=' + state.motionStored + ', motion=' + state.motion + '）');
  }

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await checkMotion('standard', 'standard', 'standard-over-system-reduce');
  await checkMotion('auto', 'reduce', 'auto-system-reduce');
  state = await reloadAndRead();
  if (state.motionStored !== 'auto' || state.motion !== 'reduce') {
    reportFailure(matrix, '动效交互: 刷新后 auto(reduce) 未保持（stored=' + state.motionStored + ', motion=' + state.motion + '）');
  }

  const restoreSystemMotion = reducedMotionMode ? 'reduce' : 'no-preference';
  const expectedRestoredMotion = reducedMotionMode ? 'reduce' : 'standard';
  await page.emulateMedia({ reducedMotion: restoreSystemMotion });
  await page.waitForFunction(expected => document.documentElement.dataset.motion === expected,
    expectedRestoredMotion, { timeout: 5000 }).catch(() => {});
  state = await appearanceState(page);
  if (state.motion !== expectedRestoredMotion) {
    reportFailure(matrix, '动效交互: auto 跟随系统恢复动效失败，期望 ' + expectedRestoredMotion + '，实际 ' + state.motion);
  }
  console.log('外观交互通过: ' + combo);
}

async function auditBasicMotion(page, spec, matrix) {
  await page.evaluate(() => { location.hash = 'projects'; });
  await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '项目',
    null, { timeout: 15000 });

  const createBtn = page.locator('#content .page-heading [data-command="create-project"]');
  await createBtn.waitFor({ timeout: 10000 });
  await settle(page);

  // 1. 按钮按压交互：MD3 指针点击从点击坐标扩散、键盘激活回退中心；WinUI 3 无波纹。
  await page.evaluate(() => {
    window.__zhiyuRippleLog = [];
    if (window.__zhiyuRippleObserver) window.__zhiyuRippleObserver.disconnect();
    window.__zhiyuRippleObserver = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element) || !node.classList.contains('md3-ripple')) continue;
          const parent = node.parentElement;
          if (!parent) continue;
          const left = parseFloat(node.style.left) || 0;
          const top = parseFloat(node.style.top) || 0;
          const width = parseFloat(node.style.width) || 0;
          const height = parseFloat(node.style.height) || 0;
          window.__zhiyuRippleLog.push({
            source: node.dataset.rippleSource || '',
            cx: left + width / 2,
            cy: top + height / 2,
            parentWidth: parent.getBoundingClientRect().width,
            parentHeight: parent.getBoundingClientRect().height,
          });
        }
      }
    });
    window.__zhiyuRippleObserver.observe(document.body, { childList: true, subtree: true });
  });

  const btnBox = await createBtn.boundingBox();
  if (!btnBox) {
    reportFailure(matrix, '基础动效: 找不到新建项目按钮');
  } else {
    const clickX = Math.max(4, Math.min(btnBox.width - 4, 10));
    const clickY = btnBox.height / 2;
    await page.mouse.click(btnBox.x + clickX, btnBox.y + clickY);
    await page.waitForFunction(() => document.getElementById('dialog')?.open === true, null, { timeout: 5000 });

    const pointerRipples = await page.evaluate(() => window.__zhiyuRippleLog.splice(0));
    if (spec.ui === 'md3') {
      const ripple = pointerRipples.find(item => item.source === 'pointer');
      if (!ripple) {
        reportFailure(matrix, '基础动效: MD3 指针点击按钮未触发水波纹');
      } else if (Math.abs(ripple.cx - clickX) > 4) {
        reportFailure(matrix, '基础动效: MD3 指针水波纹未从点击坐标扩散（期望 x≈'
          + clickX.toFixed(1) + '，实际 ' + ripple.cx.toFixed(1) + '）');
      }
    } else if (pointerRipples.length > 0) {
      reportFailure(matrix, '基础动效: WinUI 3 不应生成 MD3 水波纹，实际生成 ' + pointerRipples.length + ' 个');
    }

    // 2. 对话框退场：点击取消后应先播放平台对应退场动画与遮罩淡出，完成后才关闭原生模态态。
    const exitInfo = await page.evaluate(() => {
      const dialog = document.getElementById('dialog');
      const closeBtn = dialog?.querySelector('[data-close]');
      closeBtn?.click();
      const style = dialog ? getComputedStyle(dialog) : null;
      const backdropStyle = dialog ? getComputedStyle(dialog, '::backdrop') : null;
      return {
        openDuringExit: Boolean(dialog?.open),
        stateDuringExit: dialog?.dataset.dialogState || '',
        animName: style?.animationName || '',
        animDuration: style?.animationDuration || '',
        backdropAnim: backdropStyle?.animationName || '',
        backdropDuration: backdropStyle?.animationDuration || '',
      };
    });
    if (!exitInfo.openDuringExit || exitInfo.stateDuringExit !== 'closing') {
      reportFailure(matrix, '基础动效: 对话框退场期间应保持原生 open 并进入 closing 状态（'
        + JSON.stringify(exitInfo) + '）');
    }
    const expectedDialogExit = spec.ui === 'md3'
      ? (spec.width < 600 ? 'md3-sheet-out' : 'md3-dialog-out')
      : 'winui-dialog-out';
    if (!exitInfo.animName.includes(expectedDialogExit)) {
      reportFailure(matrix, '基础动效: 对话框退场动画应包含 ' + expectedDialogExit
        + '，实际 ' + exitInfo.animName);
    }
    if (!exitInfo.backdropAnim.includes('backdrop-out')) {
      reportFailure(matrix, '基础动效: 背景遮罩应同步播放 backdrop-out，实际 ' + exitInfo.backdropAnim);
    }
    if (exitInfo.backdropDuration !== exitInfo.animDuration) {
      reportFailure(matrix, '基础动效: 背景遮罩退场时长应与对话框同步（dialog='
        + exitInfo.animDuration + ', backdrop=' + exitInfo.backdropDuration + '）');
    }
    await page.waitForFunction(() => !document.getElementById('dialog')?.open, null, { timeout: 3000 })
      .catch(() => reportFailure(matrix, '基础动效: 对话框退场后未关闭'));

    // MD3 键盘激活回退中心扩散。
    if (spec.ui === 'md3') {
      await createBtn.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.getElementById('dialog')?.open === true, null, { timeout: 5000 });
      const keyRipples = await page.evaluate(() => window.__zhiyuRippleLog.splice(0));
      const keyRipple = keyRipples.find(item => item.source === 'keyboard');
      if (!keyRipple) {
        reportFailure(matrix, '基础动效: MD3 键盘激活按钮未触发中心回退水波纹');
      } else if (Math.abs(keyRipple.cx - keyRipple.parentWidth / 2) > 3
        || Math.abs(keyRipple.cy - keyRipple.parentHeight / 2) > 3) {
        reportFailure(matrix, '基础动效: MD3 键盘激活水波纹未从中心扩散（'
          + JSON.stringify(keyRipple) + '）');
      }
      await closeDialog(page, matrix, '新建项目(键盘)');
    }
  }

  // 3. 退场中断保护：退场尚未结束时立即打开新对话框，应安全中断旧退场并保留新对话框。
  await createBtn.click();
  await page.waitForFunction(() => document.getElementById('dialog')?.open === true, null, { timeout: 5000 });
  const interruptState = await page.evaluate(() => {
    const dialog = document.getElementById('dialog');
    dialog?.querySelector('[data-close]')?.click();
    const wasClosing = Boolean(dialog?.open && dialog?.dataset.dialogState === 'closing');
    document.querySelector('[data-project-action="rename"]')?.click();
    return {
      wasClosing,
      openNow: Boolean(dialog?.open),
      stateNow: dialog?.dataset.dialogState || '',
      titleNow: dialog?.querySelector('h2')?.textContent?.trim() || '',
    };
  });
  await page.waitForTimeout(280);
  const afterInterrupt = await page.evaluate(() => {
    const dialog = document.getElementById('dialog');
    return {
      open: Boolean(dialog?.open),
      state: dialog?.dataset.dialogState || '',
      title: dialog?.querySelector('h2')?.textContent?.trim() || '',
    };
  });
  if (!interruptState.wasClosing || !afterInterrupt.open || afterInterrupt.state !== 'open'
    || afterInterrupt.title !== '重命名项目') {
    reportFailure(matrix, '基础动效: 中断对话框退场打开新对话框异常 '
      + JSON.stringify({ interruptState, afterInterrupt }));
  }
  await closeDialog(page, matrix, '重命名项目(中断恢复)');

  // 4. 全局 Toast：标准动效下进场并原地更新文案，不堆叠多个提示条。
  await page.evaluate(() => { location.hash = 'project/audit-project/outline'; });
  await page.waitForFunction(() => document.querySelectorAll('.outline-chapter').length > 0,
    null, { timeout: 15000 });
  const maxDepthBtn = page.getByRole('button', { name: '在「一、定义」下新建子章节', exact: true });
  await maxDepthBtn.click();
  await page.waitForFunction(() => Boolean(document.getElementById('toast')?.textContent?.trim()),
    null, { timeout: 5000 });
  const toastFirst = await page.evaluate(() => {
    const toast = document.getElementById('toast');
    const style = toast ? getComputedStyle(toast) : null;
    return {
      count: document.querySelectorAll('#toast').length,
      state: toast?.dataset.toastState || '',
      text: toast?.textContent || '',
      animName: style?.animationName || '',
    };
  });
  await maxDepthBtn.click();
  const toastSecond = await page.evaluate(() => {
    const toast = document.getElementById('toast');
    return {
      count: document.querySelectorAll('#toast').length,
      state: toast?.dataset.toastState || '',
      text: toast?.textContent || '',
    };
  });
  if (toastFirst.count !== 1 || toastSecond.count !== 1
    || toastFirst.state !== 'open' || toastSecond.state !== 'open'
    || !toastFirst.animName.includes('toast-in')
    || !toastFirst.text.includes('最多三级')) {
    reportFailure(matrix, '基础动效: Toast 进场与原地更新异常 '
      + JSON.stringify({ toastFirst, toastSecond }));
  }
  await page.evaluate(() => {
    const toast = document.getElementById('toast');
    if (toast) toast.textContent = '';
  });

  // 5. 减弱动效模式：退场与水波纹立即落至终态。
  await page.evaluate(() => { location.hash = 'settings/appearance'; });
  await page.locator('#content [data-motion-mode="reduce"]').waitFor({ timeout: 10000 });
  await page.locator('#content [data-motion-mode="reduce"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.motion === 'reduce', null, { timeout: 5000 });
  await page.evaluate(() => { location.hash = 'projects'; });
  await createBtn.waitFor({ timeout: 10000 });
  await page.evaluate(() => { window.__zhiyuRippleLog.splice(0); });
  await createBtn.click();
  await page.waitForFunction(() => document.getElementById('dialog')?.open === true, null, { timeout: 5000 });
  await assertDialogBounds(page, matrix, '减弱动效-新建项目');
  const reducedDialogOverflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (reducedDialogOverflow > 1) {
    reportFailure(matrix, '减弱动效: 弹窗打开时横向溢出 ' + reducedDialogOverflow + 'px');
  }
  const reducedCheck = await page.evaluate(() => {
    const ripples = window.__zhiyuRippleLog.splice(0);
    const dialog = document.getElementById('dialog');
    dialog?.querySelector('[data-close]')?.click();
    return {
      ripples: ripples.length,
      openAfterSyncClose: Boolean(dialog?.open),
      stateAfterSyncClose: dialog?.dataset.dialogState || '',
    };
  });
  if (reducedCheck.ripples !== 0) {
    reportFailure(matrix, '基础动效: 减弱动效下不应播放水波纹，实际 ' + reducedCheck.ripples);
  }
  if (reducedCheck.openAfterSyncClose || reducedCheck.stateAfterSyncClose) {
    reportFailure(matrix, '基础动效: 减弱动效下对话框应立即关闭，实际 ' + JSON.stringify(reducedCheck));
  }

  await page.evaluate(() => {
    window.__zhiyuRippleObserver?.disconnect();
    delete window.__zhiyuRippleObserver;
    delete window.__zhiyuRippleLog;
    location.hash = 'settings/appearance';
  });
  await page.locator('#content [data-motion-mode="auto"]').waitFor({ timeout: 10000 });
  await page.locator('#content [data-motion-mode="auto"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.motion === 'standard', null, { timeout: 5000 });

  // 6. 路由与轻量 FLIP 容器转场：项目卡片往返、浏览器后退降级、设置宽窄屏过渡与打断清理。
  await page.evaluate(() => {
    window.__zhiyuFlipLog = [];
    window.__zhiyuFlipObserver?.disconnect();
    window.__zhiyuFlipObserver = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType === 1 && node.classList?.contains('flip-container-veil')) {
            window.__zhiyuFlipLog.push(node.style.left + ',' + node.style.top);
          }
        }
      }
    });
    window.__zhiyuFlipObserver.observe(document.body, { childList: true });
    location.hash = 'projects';
  });
  await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '项目',
    null, { timeout: 15000 });

  await page.evaluate(() => { window.__zhiyuFlipLog.splice(0); });
  await page.locator('.project-card-main').first().click();
  await page.waitForFunction(() => Boolean(document.querySelector('#content .project-page')),
    null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll('.flip-container-veil').length === 0,
    null, { timeout: 3000 });
  const flipEnter = await page.evaluate(() => {
    const p = document.querySelector('#content .page');
    return {
      veils: window.__zhiyuFlipLog.length,
      hasTransform: Boolean(p?.style.transform),
      hasWillChange: Boolean(p?.style.willChange),
    };
  });
  if (flipEnter.veils < 1 || flipEnter.hasTransform || flipEnter.hasWillChange) {
    reportFailure(matrix, '路由转场: 项目卡片进入 FLIP 异常 ' + JSON.stringify(flipEnter));
  }

  // 进入项目后打开 AI 助手面板，确认页面没有残留 transform 影响 fixed 定位。
  await page.locator('[data-command="toggle-assistant"]').click();
  await page.locator('#project-assistant').waitFor({ timeout: 5000 });
  await settle(page);
  const panelBounds = await page.evaluate(() => {
    const r = document.getElementById('project-assistant')?.getBoundingClientRect();
    return r ? { right: Math.round(r.right), bottom: Math.round(r.bottom), vw: innerWidth, vh: innerHeight } : null;
  });
  if (!panelBounds || Math.abs(panelBounds.right - panelBounds.vw) > 2 || Math.abs(panelBounds.bottom - panelBounds.vh) > 2) {
    reportFailure(matrix, '路由转场: FLIP 后 AI 助手 fixed 定位偏移 ' + JSON.stringify(panelBounds));
  }
  await page.locator('#project-assistant [data-assistant-close]').click();

  // 点击返回所有项目 -> 触发返回收起并自动清理样式。
  await page.evaluate(() => { window.__zhiyuFlipLog.splice(0); });
  await page.locator('.project-back a[href="#projects"]').click();
  await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '项目',
    null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll('.flip-container-veil').length === 0,
    null, { timeout: 3000 });
  const flipReturn = await page.evaluate(() => {
    const card = document.querySelector('.project-card');
    return {
      veils: window.__zhiyuFlipLog.length,
      cardTransform: Boolean(card?.style.transform),
      cardZIndex: Boolean(card?.style.zIndex),
    };
  });
  if (flipReturn.veils < 1 || flipReturn.cardTransform || flipReturn.cardZIndex) {
    reportFailure(matrix, '路由转场: 项目返回 FLIP 异常 ' + JSON.stringify(flipReturn));
  }

  // 浏览器后退不触发 FLIP。
  await page.evaluate(() => { window.__zhiyuFlipLog.splice(0); });
  await page.goBack();
  await page.waitForFunction(() => Boolean(document.querySelector('#content .project-page')),
    null, { timeout: 10000 });
  await page.waitForTimeout(80);
  const backVeils = await page.evaluate(() => window.__zhiyuFlipLog.length);
  if (backVeils !== 0) {
    reportFailure(matrix, '路由转场: 浏览器后退不应触发 FLIP，实际 ' + backVeils);
  }

  // 7. 项目外壳复用、分段页签滑块与 AI 助手面板进退场连续性。
  await page.evaluate(() => { location.hash = 'project/audit-project/home'; });
  await page.locator('#content .project-summary-card').waitFor({ timeout: 10000 });
  await settle(page);
  await page.locator('[data-command="toggle-assistant"]').click();
  await page.locator('#project-assistant').waitFor({ state: 'visible', timeout: 5000 });
  await settle(page);
  const beforeTabSwitch = await page.evaluate(() => {
    const pageEl = document.querySelector('#content .project-page');
    const tabsEl = document.querySelector('#content .project-tabs');
    const panelEl = document.getElementById('project-assistant');
    const indicator = tabsEl?.querySelector('.segmented-indicator');
    if (pageEl) pageEl.__zhiyuProjectShell = true;
    if (tabsEl) tabsEl.__zhiyuProjectTabs = true;
    if (panelEl) panelEl.__zhiyuAssistantPanel = true;
    return {
      indicatorTransform: indicator?.style.transform || '',
      indicatorAnimate: tabsEl?.dataset.indicatorAnimate || '',
    };
  });
  await page.evaluate(() => {
    document.querySelector('#content .project-tabs a[data-tab-key="outline"]')?.click();
  });
  await page.locator('#content .outline-board').waitFor({ timeout: 10000 });
  const afterOutline = await page.evaluate(() => {
    const pageEl = document.querySelector('#content .project-page');
    const tabsEl = document.querySelector('#content .project-tabs');
    const panelEl = document.getElementById('project-assistant');
    const indicator = tabsEl?.querySelector('.segmented-indicator');
    return {
      reusedShell: Boolean(pageEl?.__zhiyuProjectShell),
      reusedTabs: Boolean(tabsEl?.__zhiyuProjectTabs),
      reusedPanel: Boolean(panelEl?.__zhiyuAssistantPanel),
      panelVisible: Boolean(panelEl && !panelEl.hidden),
      indicatorTransform: indicator?.style.transform || '',
      indicatorAnimate: tabsEl?.dataset.indicatorAnimate || '',
    };
  });
  if (!afterOutline.reusedShell || !afterOutline.reusedTabs || !afterOutline.reusedPanel || !afterOutline.panelVisible) {
    reportFailure(matrix, '项目外壳复用: 切换页签时外壳或 AI 面板未保持复用 ' + JSON.stringify(afterOutline));
  }
  if (!afterOutline.indicatorTransform || afterOutline.indicatorTransform === beforeTabSwitch.indicatorTransform
    || afterOutline.indicatorAnimate !== 'true') {
    reportFailure(matrix, '项目页签滑块: 切换页签后激活胶囊未横向滑动 '
      + JSON.stringify({ beforeTabSwitch, afterOutline }));
  }
  await settle(page);
  await page.locator('#project-assistant [data-assistant-close]').click();
  const assistantClosing = await page.evaluate(() =>
    document.getElementById('project-assistant')?.dataset.assistantState || '');
  if (assistantClosing !== 'closing') {
    reportFailure(matrix, 'AI 助手退场: 关闭时应进入 closing 退场状态，实际 ' + assistantClosing);
  }
  await page.locator('#project-assistant').waitFor({ state: 'hidden', timeout: 5000 });
  const assistantClosed = await page.evaluate(() => ({
    hidden: Boolean(document.getElementById('project-assistant')?.hidden),
    state: document.getElementById('project-assistant')?.dataset.assistantState || '',
  }));
  if (!assistantClosed.hidden || assistantClosed.state) {
    reportFailure(matrix, 'AI 助手退场: 退场完成后应隐藏并清理状态 ' + JSON.stringify(assistantClosed));
  }

  // 设置页：窄屏验证 Hub <-> Subpage 容器转场；宽屏验证 Master-Detail 外壳复用。
  if (spec.width < 720) {
    await page.evaluate(() => { location.hash = 'settings'; });
    await page.locator('#content .settings-hub').waitFor({ timeout: 10000 });
    await page.evaluate(() => { window.__zhiyuFlipLog.splice(0); });
    await page.locator('#content .settings-hub-item[data-settings-category="reading"]').click();
    await page.locator('#content .settings-subpage[data-settings-panel="reading"]').waitFor({ timeout: 10000 });
    await page.waitForFunction(() => document.querySelectorAll('.flip-container-veil').length === 0,
      null, { timeout: 3000 });
    const settingsEnterVeils = await page.evaluate(() => window.__zhiyuFlipLog.length);
    await page.evaluate(() => { window.__zhiyuFlipLog.splice(0); });
    await page.locator('#content .settings-subpage .project-back a[href="#settings"]').click();
    await page.locator('#content .settings-hub').waitFor({ timeout: 10000 });
    await page.waitForFunction(() => document.querySelectorAll('.flip-container-veil').length === 0,
      null, { timeout: 3000 });
    const settingsBackVeils = await page.evaluate(() => window.__zhiyuFlipLog.length);
    if (settingsEnterVeils < 1 || settingsBackVeils < 1) {
      reportFailure(matrix, '路由转场: 窄屏设置往返 FLIP 未触发 '
        + JSON.stringify({ settingsEnterVeils, settingsBackVeils }));
    }
  } else {
    await page.evaluate(() => { location.hash = 'settings/appearance'; });
    await page.locator('#content [data-settings-panel="appearance"]').waitFor({ timeout: 10000 });
    await page.evaluate(() => {
      const layout = document.querySelector('.settings-layout');
      if (layout) layout.__zhiyuAuditShell = true;
    });
    await page.locator('#content .settings-nav-item[data-settings-category="reading"]').click();
    await page.locator('#content [data-settings-panel="reading"]').waitFor({ timeout: 10000 });
    const reused = await page.evaluate(() => Boolean(document.querySelector('.settings-layout')?.__zhiyuAuditShell));
    if (!reused) {
      reportFailure(matrix, '路由转场: 宽屏设置切换分类应复用双栏外壳');
    }
  }

  // 快速打断：卡片点击进入项目中途立刻跳转，旧遮罩应立即清除，新页过渡完成后不残留内联变换。
  await page.evaluate(() => { location.hash = 'projects'; });
  await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '项目',
    null, { timeout: 10000 });
  await page.locator('.project-card-main').first().click();
  await page.evaluate(() => { location.hash = 'settings'; });
  await page.waitForFunction(() => Boolean(document.querySelector('#content .settings-page')),
    null, { timeout: 3000 });
  const immediateVeils = await page.evaluate(() => document.querySelectorAll('.flip-container-veil').length);
  await page.waitForFunction(() => {
    const p = document.querySelector('#content .page');
    return document.querySelectorAll('.flip-container-veil').length === 0
      && (!p?.dataset.routeTransition || p.dataset.routeTransition === 'settled' || p.dataset.routeTransition === 'none');
  }, null, { timeout: 3000 });
  const interruptCleanup = await page.evaluate(imm => {
    const p = document.querySelector('#content .page');
    return {
      immediateVeils: imm,
      veils: document.querySelectorAll('.flip-container-veil').length,
      transform: p?.style.transform || '',
      willChange: p?.style.willChange || '',
    };
  }, immediateVeils);
  if (interruptCleanup.immediateVeils !== 0 || interruptCleanup.veils !== 0
    || interruptCleanup.transform || interruptCleanup.willChange) {
    reportFailure(matrix, '路由转场: 打断过渡后存在样式或遮罩残留 ' + JSON.stringify(interruptCleanup));
  }

  // 7. 抽认卡复习与测验作答动效闭环：翻面保稳态、切卡与进度条插值、快速离页中止、测验校验轻晃与成绩填充，以及减弱动效瞬时落位。
  await page.evaluate(() => { location.hash = 'project/audit-project/review'; });
  await page.locator('#content .flashcard').waitFor({ timeout: 10000 });
  await settle(page);
  await page.evaluate(() => {
    const card = document.querySelector('#content .flashcard');
    const question = card?.querySelector('.question');
    const progress = document.querySelector('#content .study-progress');
    if (card) card.__zhiyuAuditCard = true;
    if (question) question.__zhiyuAuditQuestion = true;
    if (progress) progress.__zhiyuAuditProgress = true;
  });
  await page.locator('#content [data-command="flip"]').click();
  await page.locator('#content .flashcard .answer').waitFor({ timeout: 5000 });
  await settle(page);
  const reviewFlipState = await page.evaluate(() => {
    const card = document.querySelector('#content .flashcard');
    const question = card?.querySelector('.question');
    const answer = card?.querySelector('.answer');
    const progress = document.querySelector('#content .study-progress');
    const buttons = [...document.querySelectorAll('#content .review-actions [data-rating]')];
    return {
      sameCard: Boolean(card?.__zhiyuAuditCard),
      sameQuestion: Boolean(question?.__zhiyuAuditQuestion),
      sameProgress: Boolean(progress?.__zhiyuAuditProgress),
      ratings: buttons.length,
      cardHeight: card?.style.height || '',
      cardOverflow: card?.style.overflow || '',
      answerStyle: (answer?.style.opacity || '') + (answer?.style.transform || ''),
      buttonOpacity: buttons.some(btn => btn.style.opacity || btn.style.transform),
    };
  });
  if (!reviewFlipState.sameCard || !reviewFlipState.sameQuestion || !reviewFlipState.sameProgress
    || reviewFlipState.ratings !== 4 || reviewFlipState.cardHeight || reviewFlipState.cardOverflow
    || reviewFlipState.answerStyle || reviewFlipState.buttonOpacity) {
    reportFailure(matrix, '复习翻面动效异常 ' + JSON.stringify(reviewFlipState));
  }

  await page.locator('#content .review-actions [data-rating="3"]').click();
  await page.waitForFunction(() =>
    document.querySelector('#content .study-progress .progress')?.getAttribute('aria-valuenow') === '50',
  null, { timeout: 5000 });
  await settle(page);
  const reviewAdvanceState = await page.evaluate(() => {
    const card = document.querySelector('#content .flashcard');
    return {
      ghosts: document.querySelectorAll('#content .study-card-ghost').length,
      question: card?.querySelector('.question')?.textContent || '',
      cardStyle: (card?.style.transform || '') + (card?.style.opacity || ''),
    };
  });
  if (reviewAdvanceState.ghosts !== 0 || !/矩阵可对角化/.test(reviewAdvanceState.question)
    || reviewAdvanceState.cardStyle) {
    reportFailure(matrix, '复习切卡动效异常 ' + JSON.stringify(reviewAdvanceState));
  }

  // 快速翻面并立即跳转离开：不应残留内联样式或幽灵卡片，且保留第 2 张卡供减弱动效校验。
  await page.locator('#content [data-command="flip"]').click();
  await page.evaluate(() => { location.hash = 'projects'; });
  await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '项目',
    null, { timeout: 10000 });
  const afterAbortGhosts = await page.evaluate(() => document.querySelectorAll('.study-card-ghost').length);
  if (afterAbortGhosts !== 0) {
    reportFailure(matrix, '复习离页打断后残留幽灵卡片 ' + afterAbortGhosts);
  }

  // 测验作答页：未答校验高亮与轻晃、选项过渡、提交后得分条填充与结果揭晓。
  await page.evaluate(() => { location.hash = 'project/audit-project/quizzes/audit-quiz1'; });
  await page.locator('#content .quiz-question').first().waitFor({ timeout: 10000 });
  await settle(page);
  await page.locator('#content [data-command="submit-quiz"]').click();
  await settle(page);
  const quizMissingState = await page.evaluate(() => ({
    missing: document.querySelectorAll('#content .quiz-question.is-missing').length,
    transforms: [...document.querySelectorAll('#content .quiz-question')].some(node => node.style.transform),
  }));
  if (quizMissingState.missing !== 3 || quizMissingState.transforms) {
    reportFailure(matrix, '测验漏答校验异常 ' + JSON.stringify(quizMissingState));
  }
  await page.locator('#content .quiz-question').nth(0).getByRole('radio').nth(0).check();
  await page.locator('#content .quiz-question').nth(1).getByRole('checkbox').nth(0).check();
  await page.locator('#content .quiz-question').nth(1).getByRole('checkbox').nth(1).check();
  await page.locator('#content .quiz-question').nth(2).getByRole('radio').nth(0).check();
  const quizSelectedState = await page.evaluate(() => ({
    missing: document.querySelectorAll('#content .quiz-question.is-missing').length,
    selected: document.querySelectorAll('#content .quiz-option.is-selected').length,
  }));
  if (quizSelectedState.missing !== 0 || quizSelectedState.selected !== 4) {
    reportFailure(matrix, '测验选项选中态同步异常 ' + JSON.stringify(quizSelectedState));
  }
  await page.locator('#content [data-command="submit-quiz"]').click();
  await page.locator('#content .quiz-score-card').waitFor({ timeout: 5000 });
  await settle(page);
  const quizResultState = await page.evaluate(() => {
    const scoreCard = document.querySelector('#content .quiz-score-card');
    const bar = scoreCard?.querySelector('.progress');
    const fill = bar?.querySelector('span');
    return {
      valuenow: bar?.getAttribute('aria-valuenow') || '',
      width: fill?.style.width || '',
      results: document.querySelectorAll('#content .quiz-result-question').length,
      residualStyle: Boolean(scoreCard?.style.opacity || scoreCard?.style.transform),
    };
  });
  if (quizResultState.valuenow !== '100' || quizResultState.width !== '100%'
    || quizResultState.results !== 3 || quizResultState.residualStyle) {
    reportFailure(matrix, '测验结果揭晓异常 ' + JSON.stringify(quizResultState));
  }

  const countRunningAnimations = () => page.evaluate(() =>
    document.getAnimations().filter(a => {
      const t = a.effect?.getComputedTiming?.();
      return t && t.iterations !== Infinity && Number(t.duration) > 1;
    }).length);

  // 减弱动效模式下复习与测验校验/提交结果均瞬时落位（不启动任何 >1ms 的动画）。
  await page.evaluate(() => { location.hash = 'settings/appearance'; });
  await page.locator('#content [data-motion-mode="reduce"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.motion === 'reduce', null, { timeout: 5000 });

  await page.evaluate(() => { location.hash = 'project/audit-project/review'; });
  await page.locator('#content .flashcard').waitFor({ timeout: 10000 });
  await page.locator('#content [data-command="flip"]').click();
  await page.locator('#content .flashcard .answer').waitFor({ timeout: 5000 });
  const reducedReviewFlip = {
    ratings: await page.locator('#content .review-actions [data-rating]').count(),
    running: await countRunningAnimations(),
  };
  if (reducedReviewFlip.ratings !== 4 || reducedReviewFlip.running !== 0) {
    reportFailure(matrix, '减弱动效下复习翻面未瞬时落位 ' + JSON.stringify(reducedReviewFlip));
  }
  await page.locator('#content .review-actions [data-rating="3"]').click();
  await page.getByText('本轮复习完成').waitFor({ timeout: 5000 });
  const reducedReviewDone = {
    ghosts: await page.locator('#content .study-card-ghost').count(),
    progress: await page.locator('#content .study-progress .progress').getAttribute('aria-valuenow') || '',
    running: await countRunningAnimations(),
  };
  if (reducedReviewDone.ghosts !== 0 || reducedReviewDone.progress !== '100' || reducedReviewDone.running !== 0) {
    reportFailure(matrix, '减弱动效下复习完成未瞬时落位 ' + JSON.stringify(reducedReviewDone));
  }

  await page.evaluate(() => { location.hash = 'project/audit-project/quizzes/audit-quiz1'; });
  await page.locator('#content .quiz-question').first().waitFor({ timeout: 10000 });
  await page.locator('#content [data-command="submit-quiz"]').click();
  const reducedQuizAnimations = {
    missing: await page.locator('#content .quiz-question.is-missing').count(),
    running: await countRunningAnimations(),
  };
  if (reducedQuizAnimations.missing !== 3 || reducedQuizAnimations.running !== 0) {
    reportFailure(matrix, '减弱动效下测验校验未瞬时落位 ' + JSON.stringify(reducedQuizAnimations));
  }
  await page.locator('#content .quiz-question').nth(0).getByRole('radio').nth(0).check();
  await page.locator('#content .quiz-question').nth(1).getByRole('checkbox').nth(0).check();
  await page.locator('#content .quiz-question').nth(1).getByRole('checkbox').nth(1).check();
  await page.locator('#content .quiz-question').nth(2).getByRole('radio').nth(0).check();
  await page.locator('#content [data-command="submit-quiz"]').click();
  await page.locator('#content .quiz-score-card').waitFor({ timeout: 5000 });
  const reducedQuizResult = {
    valuenow: await page.locator('#content .quiz-score-card .progress').getAttribute('aria-valuenow') || '',
    heading: (await page.locator('#content .page-heading p').textContent()) || '',
    running: await countRunningAnimations(),
  };
  if (reducedQuizResult.valuenow !== '100' || !/100%/.test(reducedQuizResult.heading) || reducedQuizResult.running !== 0) {
    reportFailure(matrix, '减弱动效下测验结果未瞬时落位 ' + JSON.stringify(reducedQuizResult));
  }

  // 减弱动效下验证项目卡片无 FLIP 遮罩、AI 助手固定定位无偏移、页签不滑动且无横向溢出。
  await page.evaluate(() => {
    window.__zhiyuFlipLog.splice(0);
    location.hash = 'projects';
  });
  await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '项目',
    null, { timeout: 10000 });
  await page.locator('.project-card-main').first().click();
  await page.waitForFunction(() => Boolean(document.querySelector('#content .project-page')),
    null, { timeout: 10000 });
  const reducedProjectCheck = await page.evaluate(() => {
    const p = document.querySelector('#content .page');
    return {
      veils: window.__zhiyuFlipLog.length,
      transform: p?.style.transform || '',
      willChange: p?.style.willChange || '',
      overflow: document.documentElement.scrollWidth - innerWidth,
    };
  });
  if (reducedProjectCheck.veils !== 0 || reducedProjectCheck.transform || reducedProjectCheck.willChange
    || reducedProjectCheck.overflow > 1) {
    reportFailure(matrix, '减弱动效项目进入异常 ' + JSON.stringify(reducedProjectCheck));
  }
  await page.locator('[data-command="toggle-assistant"]').click();
  await page.locator('#project-assistant').waitFor({ state: 'visible', timeout: 5000 });
  await assertAssistantPanel(page, matrix, spec);
  await page.evaluate(() => {
    document.querySelector('#content .project-tabs a[data-tab-key="outline"]')?.click();
  });
  await page.locator('#content .outline-board').waitFor({ timeout: 10000 });
  const reducedTabCheck = await page.evaluate(() => {
    const tabs = document.querySelector('#content .project-tabs');
    return {
      animate: tabs?.dataset.indicatorAnimate || '',
      overflow: document.documentElement.scrollWidth - innerWidth,
    };
  });
  if (reducedTabCheck.animate || reducedTabCheck.overflow > 1) {
    reportFailure(matrix, '减弱动效页签切换异常 ' + JSON.stringify(reducedTabCheck));
  }
  await page.locator('#project-assistant [data-assistant-close]').click();
  const reducedAssistantClosed = await page.evaluate(() => ({
    hidden: Boolean(document.getElementById('project-assistant')?.hidden),
    state: document.getElementById('project-assistant')?.dataset.assistantState || '',
  }));
  if (!reducedAssistantClosed.hidden || reducedAssistantClosed.state) {
    reportFailure(matrix, '减弱动效 AI 助手应立即隐藏 ' + JSON.stringify(reducedAssistantClosed));
  }

  await page.evaluate(() => { location.hash = 'settings/appearance'; });
  await page.locator('#content [data-motion-mode="auto"]').click();
  await page.waitForFunction(expected => document.documentElement.dataset.motion === expected,
    reducedMotionMode ? 'reduce' : 'standard', { timeout: 5000 });

  await page.evaluate(() => {
    window.__zhiyuFlipObserver?.disconnect();
    delete window.__zhiyuFlipObserver;
    delete window.__zhiyuFlipLog;
  });
}

async function closeDialog(page, matrix, name) {
  await page.keyboard.press('Escape');
  try {
    await page.waitForFunction(() => !document.getElementById('dialog')?.open, null, { timeout: 3000 });
  } catch { reportFailure(matrix, name + ' 对话框无法关闭'); }
}

async function assertDialogBounds(page, matrix, name) {
  const state = await page.evaluate(() => {
    const dialog = document.getElementById('dialog');
    const submit = dialog?.querySelector('[type="submit"], footer .button');
    const box = dialog?.getBoundingClientRect();
    const submitBox = submit?.getBoundingClientRect();
    return {
      dialog: box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom } : null,
      submit: submitBox ? { left: submitBox.left, top: submitBox.top, right: submitBox.right, bottom: submitBox.bottom } : null,
      viewport: { width: innerWidth, height: innerHeight },
    };
  });
  if (!state.dialog) { reportFailure(matrix, name + ' 对话框未打开'); return; }
  if (state.dialog.left < -1 || state.dialog.top < -1
    || state.dialog.right > state.viewport.width + 1 || state.dialog.bottom > state.viewport.height + 1) {
    reportFailure(matrix, name + ' 对话框超出视口 ' + JSON.stringify(state.dialog));
  }
  if (!state.submit || state.submit.bottom > state.viewport.height + 1 || state.submit.top < 0) {
    reportFailure(matrix, name + ' 提交按钮不可见');
  }
}

async function assertAssistantPanel(page, matrix, spec) {
  const state = await page.evaluate(() => {
    const panel = document.querySelector('[data-assistant-panel]');
    if (!panel) return null;
    const rect = panel.getBoundingClientRect();
    const composer = panel.querySelector('.assistant-composer');
    const input = panel.querySelector('.assistant-composer textarea');
    const thread = panel.querySelector('[data-assistant-thread]');
    const messages = [...panel.querySelectorAll('.assistant-message')];
    const last = messages.at(-1)?.getBoundingClientRect();
    const threadRect = thread?.getBoundingClientRect();
    return {
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      viewport: { width: innerWidth, height: innerHeight },
      overflow: document.documentElement.scrollWidth - innerWidth,
      thread: Boolean(thread),
      threadRect: threadRect
        ? { x: threadRect.x, y: threadRect.y, width: threadRect.width, height: threadRect.height }
        : null,
      lastMessage: last
        ? { top: last.top, bottom: last.bottom, right: last.right }
        : null,
      messageCount: messages.length,
      input: Boolean(input) && input.getBoundingClientRect().height > 0,
      composerBottom: composer ? composer.getBoundingClientRect().bottom : 0,
    };
  });
  if (!state) { reportFailure(matrix, 'AI 助手: 面板没有打开'); return; }
  if (state.messageCount < 2) reportFailure(matrix, 'AI 助手: 应显示已保存的对话消息');
  if (!state.thread) reportFailure(matrix, 'AI 助手: 缺少消息列表');
  if (!state.input) reportFailure(matrix, 'AI 助手: 缺少消息输入框');
  if (state.overflow > 1) reportFailure(matrix, 'AI 助手: 面板打开时横向溢出 ' + state.overflow + 'px');
  if (Math.abs(state.rect.height - state.viewport.height) > 1 || state.rect.y > 1) {
    reportFailure(matrix, 'AI 助手: 面板应占满视口高度');
  }
  if (spec.width < 720) {
    if (Math.abs(state.rect.x) > 1 || Math.abs(state.rect.width - state.viewport.width) > 1) {
      reportFailure(matrix, 'AI 助手: 窄屏应全屏显示');
    }
  } else if (state.rect.x + state.rect.width > state.viewport.width + 1
    || state.rect.x < state.viewport.width - 460) {
    reportFailure(matrix, 'AI 助手: 桌面应停靠在右侧侧栏');
  }
  if (!state.threadRect || state.threadRect.x < -1
    || state.threadRect.x + state.threadRect.width > state.viewport.width + 1) {
    reportFailure(matrix, 'AI 助手: 消息列表超出视口');
  }
  if (state.lastMessage && (!state.threadRect
    || state.lastMessage.top < state.threadRect.y - 1
    || state.lastMessage.bottom > state.threadRect.y + state.threadRect.height + 1
    || state.lastMessage.right > state.viewport.width + 1)) {
    reportFailure(matrix, 'AI 助手: 最后一条消息不在消息列表视口内');
  }
  if (state.composerBottom > state.viewport.height + 1) {
    reportFailure(matrix, 'AI 助手: 输入区超出视口');
  }
}

async function auditMatrix(browser, spec) {
  const label = [spec.ui, spec.mode, spec.width];
  const matrix = { ...spec, label: label.join('-') };
  console.log('审计矩阵: ' + matrix.label);
  const errors = [];
  const context = await browser.newContext({
    viewport: { width: spec.width, height: spec.height },
    reducedMotion: reducedMotionMode ? 'reduce' : 'no-preference',
  });
  const page = await context.newPage();
  page.on('console', message => {
    if (message.type() === 'error') errors.push('console: ' + message.text());
  });
  page.on('pageerror', error => errors.push('pageerror: ' + (error.stack || error.message)));
  try {
    await page.addInitScript(seedDatabase, seedPayload);
    const base = matrix.base;
    await page.goto(base + '/__seed', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => sessionStorage.getItem('__zhiyuAuditSeeded') === '1',
      null, { timeout: 15000 });
    await page.goto(base + '/?ui=' + spec.ui + '&mode=' + spec.mode, { waitUntil: 'load' });
    await page.locator('#content h1').waitFor({ timeout: 15000 });
    await assertLayout(page, spec, matrix);
    for (const [route, rawHeading] of routes) {
      const heading = typeof rawHeading === 'function' ? rawHeading(spec.width) : rawHeading;
      await page.evaluate(hash => { location.hash = hash; }, route);
      // 每次路由都重新渲染；等页面标题与对话框都稳定后再截图。
      await page.waitForTimeout(60);
      await page.waitForFunction(expected => {
        const title = document.querySelector('#content h1')?.textContent?.trim();
        return title === expected && !document.getElementById('dialog')?.open;
      }, heading, { timeout: 15000 });
      // 存储用量是异步读取的，截图前等统计网格或摘要稳定。
      if (route === 'settings/storage') {
        await page.locator('#content .storage-stats').waitFor({ timeout: 10000 }).catch(() => {});
      } else if (route === 'settings') {
        await page.waitForFunction(() => {
          const text = document.querySelector('#content [data-settings-summary="storage"]')?.textContent?.trim();
          return Boolean(text && text !== '正在统计…');
        }, null, { timeout: 10000 }).catch(() => {});
      }
      await capture(page, matrix, route);
      await assertHierarchy(page, matrix, route);

      if (route === 'settings/about') {
        await page.locator('#content [data-command="view-licenses"]').click();
        await page.waitForFunction(() => document.getElementById('dialog')?.open === true);
        await page.locator('#dialog .license-viewer').waitFor({ timeout: 10000 }).catch(() => {});
        await settle(page);
        await assertDialogBounds(page, matrix, '开源许可证');
        await closeDialog(page, matrix, '开源许可证');
      }

      if (route === 'projects') {
        await page.locator('#content .page-heading [data-command="create-project"]').click();
        await page.waitForFunction(() => document.getElementById('dialog')?.open === true);
        await settle(page);
        await assertDialogBounds(page, matrix, '新建项目');
        await page.screenshot({ path: join(shotsDir, matrix.label + '-projects-dialog.png') });
        shotCount += 1;
        await closeDialog(page, matrix, '新建项目');
      }
    }
    // AI 学习助手面板：桌面为右侧侧栏，窄屏为全屏，内容与输入区都在视口内。
    await page.evaluate(() => { location.hash = 'project/audit-project/outline'; });
    await page.waitForTimeout(60);
    await page.waitForFunction(() =>
      document.querySelector('#content h1')?.textContent?.trim() === '线性代数学习项目',
    null, { timeout: 15000 });
    await page.locator('[data-command="toggle-assistant"]').click();
    await page.locator('[data-assistant-panel]').waitFor({ state: 'visible' });
    await capture(page, matrix, 'project-assistant');
    await assertAssistantPanel(page, matrix, spec);
    await page.locator('[data-assistant-panel] [data-assistant-close]').click();
    await page.locator('[data-assistant-panel]').waitFor({ state: 'hidden' });
    // 项目设置：三档 AI 权限模式的对话框在视口内，默认逐次确认。
    await page.locator('#content [data-command="project-settings"]').click();
    await page.waitForFunction(() => document.getElementById('dialog')?.open === true);
    await settle(page);
    await page.screenshot({ path: join(shotsDir, matrix.label + '-project-settings-dialog.png') });
    shotCount += 1;
    await assertDialogBounds(page, matrix, '项目设置');
    if (await page.locator('#dialog input[name="permissionMode"]').count() !== 3) {
      reportFailure(matrix, '项目设置: 应提供三档权限模式');
    }
    if (await page.locator('#dialog input[name="permissionMode"]:checked').getAttribute('value') !== 'confirm') {
      reportFailure(matrix, '项目设置: 默认权限模式应为逐次确认');
    }
    if (await page.locator('#dialog .stat-grid .stat').count() < 4) {
      reportFailure(matrix, '项目设置: 应显示项目统计');
    }
    if (!(await page.locator('#dialog input[name="title"]').count())) {
      reportFailure(matrix, '项目设置: 应提供项目名称输入');
    }
    await closeDialog(page, matrix, '项目设置');

    // 删除项目：级联清单 + 二次确认，未勾选时提交按钮禁用。
    await page.locator('#content [data-command="delete-project"]').click();
    await page.waitForFunction(() => document.getElementById('dialog')?.open === true);
    await settle(page);
    await page.screenshot({ path: join(shotsDir, matrix.label + '-project-delete-dialog.png') });
    shotCount += 1;
    await assertDialogBounds(page, matrix, '删除项目');
    if (!(await page.locator('#dialog .delete-summary li').count())) {
      reportFailure(matrix, '删除项目: 应列出被级联清理的数据');
    }
    if (!(await page.locator('#dialog [type="submit"]').isDisabled())) {
      reportFailure(matrix, '删除项目: 未勾选二次确认时提交按钮应禁用');
    }
    await page.locator('#dialog input[name="acknowledge"]').check();
    if (await page.locator('#dialog [type="submit"]').isDisabled()) {
      reportFailure(matrix, '删除项目: 勾选二次确认后提交按钮应可用');
    }
    await closeDialog(page, matrix, '删除项目');
    if (!reducedMotionMode && spec.mode === 'light' && (spec.width === 412 || spec.width === 1280)) {
      await auditBasicMotion(page, spec, matrix);
    }
    await auditAppearance(page, spec, matrix);
  } catch (error) {
    reportFailure(matrix, '执行失败 ' + (error?.message || error));
    await page.screenshot({ path: join(shotsDir, matrix.label + '-failure.png') }).catch(() => {});
  } finally {
    for (const message of errors) reportFailure(matrix, message);
    await context.close();
  }
}

async function readerScreenshot(page, spec, kind) {
  await page.evaluate(() => {
    const toast = document.getElementById('toast');
    if (toast) toast.textContent = '';
  }).catch(() => {});
  await settle(page);
  const file = join(shotsDir, 'reader-' + spec.ui + '-' + spec.mode + '-' + spec.width + '-' + kind + '.png');
  await page.screenshot({ path: file });
  shotCount += 1;
}

async function waitForReaderBook(page) {
  await page.locator('.reader-screen').waitFor({ timeout: 15000 });
  await page.locator('foliate-view').waitFor({ timeout: 15000 });
  await page.waitForFunction(() => {
    const view = document.querySelector('foliate-view');
    return (view?.renderer?.getContents?.() ?? [])
      .some(({ doc }) => (doc.body?.textContent || '').trim().length > 0);
  }, null, { timeout: 20000 });
  // book-reader clears the busy status only after view.init() resolves.
  await page.waitForFunction(() => {
    const status = document.querySelector('.reader-status');
    return !status || status.hidden || !(status.textContent || '').trim();
  }, null, { timeout: 8000 }).catch(() => {});
}

async function waitForReaderPdf(page) {
  await page.locator('.reader-screen').waitFor({ timeout: 15000 });
  await page.locator('.reader-pdf-scroll').waitFor({ timeout: 20000 });
  await page.waitForFunction(() => {
    const scroll = document.querySelector('.reader-pdf-scroll');
    const canvas = document.querySelector('.pdf-page canvas');
    return Boolean(scroll && scroll.querySelectorAll('.pdf-page').length
      && canvas && canvas.width > 0 && canvas.height > 0);
  }, null, { timeout: 30000 });
  await page.waitForFunction(() => {
    const status = document.querySelector('.reader-status');
    return !status || status.hidden || !/正在/.test(status.textContent || '');
  }, null, { timeout: 8000 }).catch(() => {});
}

async function assertReaderState(page, matrix, kind, spec) {
  const state = await page.evaluate(() => {
    const screen = document.querySelector('.reader-screen');
    const rect = screen?.getBoundingClientRect();
    const sidebar = document.querySelector('.sidebar');
    const scroll = document.querySelector('.reader-pdf-scroll');
    const pageNode = document.querySelector('.pdf-page');
    const canvas = pageNode?.querySelector('canvas')
      || document.querySelector('.reader-pdf-scroll canvas');
    const view = document.querySelector('foliate-view');
    const progress = document.querySelector('[data-reader-progress]')
      || document.querySelector('.reader-progress');
    let epubBg = '';
    let epubText = '';
    for (const { doc } of view?.renderer?.getContents?.() ?? []) {
      epubText += doc.body?.textContent ?? '';
      if (!epubBg) {
        const value = getComputedStyle(doc.body).backgroundColor;
        if (value) epubBg = value;
      }
    }
    return {
      readerActive: document.body.classList.contains('reader-active'),
      hiddenSidebar: !sidebar || getComputedStyle(sidebar).display === 'none',
      rect: rect ? { width: Math.round(rect.width), height: Math.round(rect.height) } : null,
      overflow: document.documentElement.scrollWidth - innerWidth,
      topbar: Boolean(document.querySelector('.reader-topbar')),
      bottombar: Boolean(document.querySelector('.reader-bottombar')),
      chromeHooks: document.querySelectorAll('[data-reader-chrome]').length,
      fullscreenHook: Boolean(document.querySelector('.reader-fullscreen')),
      exitHook: Boolean(document.querySelector('.reader-fullscreen-exit')),
      statusHook: Boolean(document.querySelector('.reader-status')),
      turnHooks: document.querySelectorAll('[data-turn]').length,
      panels: [...document.querySelectorAll('[data-reader-panel]')]
        .map(panel => panel.dataset.readerPanel),
      actions: [...document.querySelectorAll('[data-reader-action]')]
        .map(button => button.dataset.readerAction),
      progress: progress ? {
        type: progress.getAttribute('type') || '',
        value: progress.value,
        aria: progress.getAttribute('aria-valuetext') || '',
      } : null,
      pdfScroll: Boolean(scroll),
      pdfMode: scroll?.dataset.pdfMode || '',
      pageCount: document.querySelectorAll('.pdf-page').length,
      canvas: canvas ? {
        width: canvas.width,
        height: canvas.height,
        cssWidth: Number.parseFloat(getComputedStyle(canvas).width) || 0,
        pageWidth: canvas.closest('.pdf-page')?.clientWidth || 0,
        scrollWidth: scroll?.clientWidth || 0,
      } : null,
      epubBg,
      epubText: epubText.trim(),
    };
  });
  if (!state.readerActive) reportFailure(matrix, kind + ' 阅读界面未进入 reader-active');
  if (!state.hiddenSidebar) reportFailure(matrix, kind + ' 阅读界面仍显示应用侧栏');
  if (!state.rect || Math.abs(state.rect.height - spec.height) > 2 || Math.abs(state.rect.width - spec.width) > 2) {
    reportFailure(matrix, kind + ' 阅读界面未占满视口 ' + JSON.stringify(state.rect));
  }
  if (state.overflow > 1) reportFailure(matrix, kind + ' 横向溢出 ' + state.overflow + 'px');
  if (!state.topbar || !state.bottombar) {
    reportFailure(matrix, kind + ' 缺少 .reader-topbar/.reader-bottombar');
  }
  if (state.chromeHooks < 2) {
    reportFailure(matrix, kind + ' [data-reader-chrome] 钩子数量不足（' + state.chromeHooks + '）');
  }
  if (!state.fullscreenHook) reportFailure(matrix, kind + ' 缺少 .reader-fullscreen 钩子');
  if (!state.exitHook) reportFailure(matrix, kind + ' 缺少 .reader-fullscreen-exit 钩子');
  if (!state.statusHook) reportFailure(matrix, kind + ' 缺少 .reader-status 状态区');
  if (state.turnHooks < 2) {
    reportFailure(matrix, kind + ' [data-turn] 翻页钩子数量不足（' + state.turnHooks + '）');
  }
  if (!state.panels.includes('nav') || !state.panels.includes('settings')) {
    reportFailure(matrix, kind + ' 缺少 [data-reader-panel] 导航/设置面板');
  }
  for (const action of ['back', 'nav', 'bookmark', 'fullscreen', 'settings']) {
    if (!state.actions.includes(action)) {
      reportFailure(matrix, kind + ' 缺少 [data-reader-action="' + action + '"]');
    }
  }
  if (!state.progress) {
    reportFailure(matrix, kind + ' 缺少 [data-reader-progress] 进度滑块');
  } else if (state.progress.type !== 'range') {
    reportFailure(matrix, kind + ' 进度控件应为 range，实际 ' + state.progress.type);
  }
  return state;
}

async function readerChromeState(page) {
  return page.evaluate(() => document.querySelector('.reader-screen')?.dataset.chrome || '');
}

async function waitForReaderChrome(page, value, timeout = 6000) {
  try {
    await page.waitForFunction(expected =>
      document.querySelector('.reader-screen')?.dataset.chrome === expected, value, { timeout });
    return true;
  } catch { return false; }
}

async function ensureReaderChrome(page, matrix, label) {
  // App toasts sit above the reader shell; clear any import notice before
  // measuring hit targets or taking representative screenshots.
  await page.evaluate(() => {
    const toast = document.getElementById('toast');
    if (toast) toast.textContent = '';
  }).catch(() => {});
  const box = await page.locator('.reader-screen').boundingBox().catch(() => null);
  // Touch the top edge even when the bars are already visible: this clears the
  // pending auto-hide timer and keeps the hover state stable for the capture.
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + 1);
  if (!(await waitForReaderChrome(page, 'visible', 3000))) {
    reportFailure(matrix, label + ': 阅读器顶栏/底栏未显示');
    return false;
  }
  await page.waitForTimeout(260);
  return true;
}

async function settleReaderPanel(page, name) {
  await page.evaluate(async panelName => {
    const panel = document.querySelector('[data-reader-panel="' + panelName + '"]');
    try {
      const animations = panel?.getAnimations?.({ subtree: true }) ?? [];
      await Promise.race([
        Promise.allSettled(animations.map(animation => animation.finished.catch(() => {}))),
        new Promise(resolve => setTimeout(resolve, 1500)),
      ]);
    } catch { /* ignore animation API gaps */ }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, name).catch(() => {});
}

async function openReaderPanel(page, name, tab) {
  const panel = page.locator('[data-reader-panel="' + name + '"]');
  if (!(await panel.isVisible().catch(() => false))) {
    const trigger = page.locator('.reader-actions [data-reader-action="' + name + '"]').first();
    if (!(await trigger.count())) return null;
    await trigger.click({ timeout: 5000 }).catch(() => {});
  }
  await panel.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  if (!(await panel.isVisible().catch(() => false))) return null;
  if (tab) {
    const tabButton = panel.locator('[data-reader-tab="' + tab + '"]');
    if (await tabButton.count()) {
      await tabButton.first().click({ timeout: 5000 }).catch(() => {});
    }
  }
  await settleReaderPanel(page, name);
  return panel;
}

async function closeReaderPanel(page, name, matrix, { via = 'escape' } = {}) {
  const panel = page.locator('[data-reader-panel="' + name + '"]');
  if (!(await panel.isVisible().catch(() => false))) return true;
  if (via === 'scrim') {
    const scrim = page.locator('.reader-scrim');
    if (await scrim.isVisible().catch(() => false)) {
      await scrim.click({ position: { x: 6, y: 6 }, timeout: 5000 }).catch(() => {});
    }
  } else if (via === 'button') {
    await panel.locator('.reader-panel-close').first().click({ timeout: 5000 }).catch(() => {});
  } else {
    await page.evaluate(() => {
      const active = document.activeElement;
      if (active && typeof active.blur === 'function') active.blur();
    }).catch(() => {});
    await page.keyboard.press('Escape').catch(() => {});
  }
  try {
    await page.waitForFunction(panelName =>
      document.querySelector('[data-reader-panel="' + panelName + '"]')?.hidden === true,
    name, { timeout: 4000 });
    return true;
  } catch {
    reportFailure(matrix, '面板 ' + name + ' 无法关闭');
    return false;
  }
}

async function readerPanelState(page, name) {
  return page.evaluate(panelName => {
    const panel = document.querySelector('[data-reader-panel="' + panelName + '"]');
    if (!panel) return null;
    const screen = panel.closest('.reader-screen');
    const scrim = screen?.querySelector('.reader-scrim');
    const rect = panel.getBoundingClientRect();
    const active = panel.querySelector('[data-reader-tab][aria-selected="true"]');
    return {
      hidden: panel.hidden,
      layout: screen?.dataset.panelLayout || '',
      drawerEdge: panel.dataset.drawerEdge || '',
      panelState: panel.dataset.panelState || '',
      role: panel.getAttribute('role') || '',
      modal: panel.getAttribute('aria-modal') || '',
      scrimVisible: Boolean(scrim && !scrim.hidden
        && getComputedStyle(scrim).display !== 'none'
        && getComputedStyle(scrim).visibility !== 'hidden'),
      rect: {
        top: Math.round(rect.top), left: Math.round(rect.left),
        right: Math.round(rect.right), bottom: Math.round(rect.bottom),
      },
      inside: rect.top >= -1 && rect.left >= -1
        && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1,
      activeTab: active?.dataset.readerTab || '',
      tabs: [...panel.querySelectorAll('[data-reader-tab]')].map(button => button.dataset.readerTab),
    };
  }, name);
}

async function activeReaderTab(page, name) {
  return page.evaluate(panelName =>
    document.querySelector('[data-reader-panel="' + panelName + '"] [data-reader-tab][aria-selected="true"]')
      ?.dataset.readerTab || '', name);
}

function checkReaderPanel(state, matrix, label) {
  if (!state) {
    reportFailure(matrix, label + ': 面板未渲染');
    return false;
  }
  let ok = true;
  if (!['left', 'right', 'bottom'].includes(state.drawerEdge)) {
    reportFailure(matrix, label + ': 缺少有效的停靠边标记（' + state.drawerEdge + '）');
    ok = false;
  }
  if (!state.inside) {
    reportFailure(matrix, label + ': 面板超出视口 ' + JSON.stringify(state.rect));
    ok = false;
  }
  if (state.layout === 'docked') {
    if (state.scrimVisible) {
      reportFailure(matrix, label + ': docked 面板不应显示遮罩');
      ok = false;
    }
  } else {
    if (state.role !== 'dialog' || state.modal !== 'true') {
      reportFailure(matrix, label + ': 模态/底部面板应使用 dialog + aria-modal（'
        + state.role + '/' + state.modal + '）');
      ok = false;
    }
    if (!state.scrimVisible) {
      reportFailure(matrix, label + ': 模态/底部面板缺少遮罩');
      ok = false;
    }
  }
  return ok;
}

async function assertReaderChromeStates(page, matrix, spec) {
  if (!(await ensureReaderChrome(page, matrix, '顶栏显隐'))) return;
  await readerScreenshot(page, spec, 'pdf-chrome');
  const box = await page.locator('.reader-screen').boundingBox().catch(() => null);
  if (!box) {
    reportFailure(matrix, '顶栏显隐: 无法读取阅读器尺寸');
    return;
  }
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  if (!(await waitForReaderChrome(page, 'hidden'))) {
    reportFailure(matrix, '顶栏显隐: 点击书页中央后顶栏/底栏未隐藏');
  }
  await page.waitForTimeout(260);
  await readerScreenshot(page, spec, 'pdf-chrome-hidden');
  await page.mouse.move(box.x + box.width / 2, box.y + 1);
  if (!(await waitForReaderChrome(page, 'visible'))) {
    reportFailure(matrix, '顶栏显隐: 指针移到上边缘后顶栏/底栏未显示');
  }
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  if (!(await waitForReaderChrome(page, 'hidden'))) {
    reportFailure(matrix, '顶栏显隐: 再次点击书页中央未隐藏');
  }
  await page.waitForTimeout(320);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  if (!(await waitForReaderChrome(page, 'visible'))) {
    reportFailure(matrix, '顶栏显隐: 隐藏后点击书页中央未显示');
  }
}

async function assertReaderNav(page, matrix, spec) {
  if (!(await ensureReaderChrome(page, matrix, '目录面板'))) return;
  const panel = await openReaderPanel(page, 'nav', 'toc');
  if (!panel) {
    reportFailure(matrix, '目录面板: 无法打开');
    return;
  }
  const state = await readerPanelState(page, 'nav');
  checkReaderPanel(state, matrix, '目录面板');
  if (state && state.activeTab !== 'toc') {
    reportFailure(matrix, '目录面板: 默认标签不是目录（' + state.activeTab + '）');
  }
  const content = await page.evaluate(() => {
    const panel = document.querySelector('[data-reader-panel="nav"]');
    const pane = panel?.querySelector('.reader-pane:not([hidden])');
    const items = [...(pane?.querySelectorAll('.reader-toc-item, .reader-list-item, .reader-empty') ?? [])];
    return {
      count: items.length,
      text: items.map(item => (item.textContent || '').trim()).join('|').slice(0, 200),
      toolbar: Boolean(panel?.querySelector('.reader-panel-toolbar:not([hidden])')),
    };
  });
  if (!content.count) reportFailure(matrix, '目录面板: 目录内容为空');
  if (!content.toolbar) reportFailure(matrix, '目录面板: 缺少书内搜索工具栏');
  if (content.count && !/第一章|第二章/.test(content.text)) {
    warnings.push(matrix.label + ': 目录面板未包含样例章节（' + content.text.slice(0, 80) + '）');
  }
  await readerScreenshot(page, spec, 'nav');
  await closeReaderPanel(page, 'nav', matrix, { via: 'escape' });
}

async function assertReaderSettings(page, matrix, spec) {
  if (!(await ensureReaderChrome(page, matrix, '阅读设置'))) return;
  const panel = await openReaderPanel(page, 'settings', 'more');
  if (!panel) {
    reportFailure(matrix, '阅读设置: 无法打开设置面板');
    return;
  }
  const state = await readerPanelState(page, 'settings');
  checkReaderPanel(state, matrix, '阅读设置');
  if (state && state.activeTab !== 'more') {
    reportFailure(matrix, '阅读设置: 未切换到“更多”（' + state.activeTab + '）');
  }

  const details = await page.evaluate(() => {
    const panel = document.querySelector('[data-reader-panel="settings"]');
    const pane = panel?.querySelector('.reader-pane:not([hidden])');
    const scroller = panel?.querySelector('.reader-panel-body');
    const buttons = [...(pane?.querySelectorAll('button') ?? [])]
      .filter(button => button.offsetParent !== null && !button.disabled);
    const last = buttons.at(-1) || null;
    if (last && scroller) {
      const scrollRect = scroller.getBoundingClientRect();
      const lastRect = last.getBoundingClientRect();
      if (lastRect.bottom > scrollRect.bottom) {
        scroller.scrollTop += lastRect.bottom - scrollRect.bottom + 8;
      } else if (lastRect.top < scrollRect.top) {
        scroller.scrollTop -= scrollRect.top - lastRect.top + 8;
      }
      void scroller.offsetHeight;
    }
    const lastRect = last?.getBoundingClientRect();
    const hit = lastRect
      ? document.elementFromPoint(lastRect.left + lastRect.width / 2, lastRect.top + lastRect.height / 2)
      : null;
    const trigger = document.querySelector('.reader-actions [data-reader-action="settings"]');
    const triggerRect = trigger?.getBoundingClientRect();
    const triggerHit = triggerRect
      ? document.elementFromPoint(triggerRect.left + triggerRect.width / 2, triggerRect.top + triggerRect.height / 2)
      : null;
    return {
      lastLabel: last?.textContent?.trim() || '',
      lastHit: Boolean(last && hit && (last === hit || last.contains(hit))),
      triggerHit: Boolean(trigger && triggerHit && (trigger === triggerHit || trigger.contains(triggerHit))),
      triggerRect: triggerRect ? {
        left: triggerRect.left, top: triggerRect.top,
        width: triggerRect.width, height: triggerRect.height,
      } : null,
    };
  });
  if (!details.lastLabel) reportFailure(matrix, '阅读设置: “更多”面板没有可用操作');
  if (!details.lastHit) {
    reportFailure(matrix, '阅读设置: 最后操作“' + details.lastLabel + '”被遮挡');
  }

  await readerScreenshot(page, spec, 'settings');

  // Modal/sheet closes on the scrim; docked panels close with Esc.
  if (state && state.layout === 'docked') {
    await closeReaderPanel(page, 'settings', matrix, { via: 'escape' });
  } else {
    await closeReaderPanel(page, 'settings', matrix, { via: 'scrim' });
  }
  if (await page.locator('[data-reader-panel="settings"]').isVisible().catch(() => false)) return;

  // Re-open and press the same entry again. Docked and modal panels cover the
  // topbar entry, so only the bottom sheet has a real scrim at the trigger
  // point; the other layouts dispatch the trigger's click handler.
  if (!(await ensureReaderChrome(page, matrix, '阅读设置'))) return;
  const reopened = await openReaderPanel(page, 'settings');
  if (!reopened) {
    reportFailure(matrix, '阅读设置: 无法再次打开面板');
    return;
  }
  if (state && state.layout === 'sheet' && details.triggerRect) {
    await page.mouse.click(
      details.triggerRect.left + details.triggerRect.width / 2,
      details.triggerRect.top + details.triggerRect.height / 2);
  } else {
    await page.evaluate(() => {
      document.querySelector('.reader-actions [data-reader-action="settings"]')?.click();
    }).catch(() => {});
  }
  try {
    await page.waitForFunction(() =>
      document.querySelector('[data-reader-panel="settings"]')?.hidden === true,
    null, { timeout: 4000 });
  } catch {
    reportFailure(matrix, '阅读设置: 再次点击设置入口未关闭面板');
  }
}

async function readerBookVisual(page) {
  return page.evaluate(() => {
    // Reader themes paint the book page; the shell keeps following app appearance.
    const stage = document.querySelector('.reader-book-stage') || document.querySelector('.reader-stage');
    const view = document.querySelector('foliate-view');
    let iframeBg = '';
    let iframeFont = '';
    let text = '';
    for (const { doc } of view?.renderer?.getContents?.() ?? []) {
      text += doc.body?.textContent ?? '';
      if (!iframeBg) {
        const value = getComputedStyle(doc.body).backgroundColor;
        if (value) iframeBg = value;
      }
      if (!iframeFont) iframeFont = getComputedStyle(doc.documentElement).fontSize;
    }
    return {
      stageBg: stage ? getComputedStyle(stage).backgroundColor : '',
      paperMode: stage?.dataset.mode || '',
      iframeBg,
      iframeFont,
      text: text.trim(),
    };
  });
}

async function assertBookThemePanel(page, matrix, spec) {
  if (!(await ensureReaderChrome(page, matrix, '主题设置'))) return;
  const panel = await openReaderPanel(page, 'settings', 'theme');
  if (!panel) {
    reportFailure(matrix, '主题设置: 无法打开设置面板');
    return;
  }
  if (await activeReaderTab(page, 'settings') !== 'theme') {
    reportFailure(matrix, '主题设置: 未切换到主题标签');
    await closeReaderPanel(page, 'settings', matrix, { via: 'button' });
    return;
  }
  const before = await readerBookVisual(page);
  const option = page.locator('[data-reader-panel="settings"] [data-reader-theme="sepia"]');
  if (!(await option.count())) {
    reportFailure(matrix, '主题设置: 找不到米黄主题');
    await closeReaderPanel(page, 'settings', matrix, { via: 'button' });
    return;
  }
  await option.click();
  await page.waitForFunction(previous => {
    const stage = document.querySelector('.reader-stage');
    return Boolean(stage && getComputedStyle(stage).backgroundColor !== previous);
  }, before.stageBg, { timeout: 5000 }).catch(() => {});
  await page.waitForFunction(previous => {
    const view = document.querySelector('foliate-view');
    for (const { doc } of view?.renderer?.getContents?.() ?? []) {
      const value = getComputedStyle(doc.body).backgroundColor;
      if (value) return value !== previous;
    }
    return false;
  }, before.iframeBg, { timeout: 8000 }).catch(() => {});
  const after = await readerBookVisual(page);
  if (!before.stageBg || !after.stageBg || after.stageBg === before.stageBg) {
    reportFailure(matrix, '主题设置: 阅读纸面背景未变化（' + before.stageBg + ' -> ' + after.stageBg + '）');
  }
  if (!before.iframeBg || !after.iframeBg || after.iframeBg === before.iframeBg) {
    reportFailure(matrix, '主题设置: EPUB iframe 背景未变化（' + before.iframeBg + ' -> ' + after.iframeBg + '）');
  }
  await readerScreenshot(page, spec, 'theme');

  // Return to auto so the appearance-sync assertions still see a live paper.
  const auto = page.locator('[data-reader-panel="settings"] [data-reader-theme="auto"]');
  if (await auto.count()) {
    await auto.click();
    await page.waitForFunction(previous => {
      const view = document.querySelector('foliate-view');
      for (const { doc } of view?.renderer?.getContents?.() ?? []) {
        const value = getComputedStyle(doc.body).backgroundColor;
        if (value) return value === previous;
      }
      return false;
    }, before.iframeBg, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(500);
  } else {
    reportFailure(matrix, '主题设置: 找不到跟随外观主题');
  }
  await closeReaderPanel(page, 'settings', matrix, { via: 'button' });
}

async function assertBookFontPanel(page, matrix, spec) {
  if (!(await ensureReaderChrome(page, matrix, '字体设置'))) return;
  const panel = await openReaderPanel(page, 'settings', 'font');
  if (!panel) {
    reportFailure(matrix, '字体设置: 无法打开设置面板');
    return;
  }
  if (await activeReaderTab(page, 'settings') !== 'font') {
    reportFailure(matrix, '字体设置: 未切换到字体标签');
    await closeReaderPanel(page, 'settings', matrix, { via: 'button' });
    return;
  }
  const before = await readerBookVisual(page);
  const increase = page.locator('[data-reader-panel="settings"] [aria-label="增大字号"]').first();
  if (!(await increase.count())) {
    reportFailure(matrix, '字体设置: 找不到增大字号按钮');
    await closeReaderPanel(page, 'settings', matrix, { via: 'button' });
    return;
  }
  await increase.click();
  await page.waitForFunction(previous => {
    const view = document.querySelector('foliate-view');
    for (const { doc } of view?.renderer?.getContents?.() ?? []) {
      const value = Number.parseFloat(getComputedStyle(doc.documentElement).fontSize);
      if (Number.isFinite(value)) return value !== previous;
    }
    return false;
  }, Number.parseFloat(before.iframeFont), { timeout: 8000 }).catch(() => {});
  const after = await readerBookVisual(page);
  if (!(Number.parseFloat(after.iframeFont) > Number.parseFloat(before.iframeFont))) {
    reportFailure(matrix, '字体设置: 字号未增大（' + before.iframeFont + ' -> ' + after.iframeFont + '）');
  }
  await readerScreenshot(page, spec, 'font');
  await closeReaderPanel(page, 'settings', matrix, { via: 'button' });
}

async function assertBookSearch(page, matrix, spec) {
  if (!(await ensureReaderChrome(page, matrix, '书内搜索'))) return;
  const panel = await openReaderPanel(page, 'nav', 'toc');
  if (!panel) {
    reportFailure(matrix, '书内搜索: 无法打开目录面板');
    return;
  }
  const input = page.locator('[data-reader-panel="nav"] input[type="search"]').first();
  if (!(await input.count())) {
    reportFailure(matrix, '书内搜索: 找不到搜索输入框');
    await closeReaderPanel(page, 'nav', matrix, { via: 'button' });
    return;
  }
  await input.fill('间隔');
  await input.press('Enter');
  await page.waitForFunction(() => Boolean(document.querySelector('.reader-search-pane')),
    null, { timeout: 8000 }).catch(() => {});
  await page.waitForFunction(() => {
    const status = document.querySelector('.reader-search-status');
    return Boolean(status && !/正在搜索/.test(status.textContent || ''));
  }, null, { timeout: 8000 }).catch(() => {});
  const state = await page.evaluate(() => {
    const pane = document.querySelector('.reader-search-pane');
    const status = pane?.querySelector('.reader-search-status');
    return {
      ready: Boolean(pane),
      status: status?.textContent?.trim() || '',
      items: pane?.querySelectorAll('.reader-search-item').length || 0,
    };
  });
  await readerScreenshot(page, spec, 'search');
  if (!state.ready) {
    warnings.push(matrix.label + ': 书内搜索未渲染结果面板');
  } else if (!state.items) {
    warnings.push(matrix.label + ': 书内搜索未返回结果（' + state.status + '）');
  }
  await closeReaderPanel(page, 'nav', matrix, { via: 'button' });
}

async function assertPdfSingle(page, matrix, spec) {
  if (!(await ensureReaderChrome(page, matrix, 'PDF 单页'))) return;
  const panel = await openReaderPanel(page, 'settings', 'page');
  if (!panel) {
    reportFailure(matrix, 'PDF 单页: 无法打开页面设置');
    return;
  }
  if (await activeReaderTab(page, 'settings') !== 'page') {
    reportFailure(matrix, 'PDF 单页: 未切换到页面标签');
    await closeReaderPanel(page, 'settings', matrix, { via: 'button' });
    return;
  }
  const single = page.locator('[data-reader-panel="settings"] [data-pdf-mode="single"]').first();
  if (!(await single.count())) {
    reportFailure(matrix, 'PDF 单页: 找不到单页模式按钮');
    await closeReaderPanel(page, 'settings', matrix, { via: 'button' });
    return;
  }
  await single.click();
  await page.waitForFunction(() => {
    const scroll = document.querySelector('.reader-pdf-scroll');
    return scroll?.dataset.pdfMode === 'single'
      && document.querySelectorAll('.pdf-page').length === 1
      && Boolean(document.querySelector('.pdf-pages-single'))
      && Boolean(document.querySelector('.pdf-page canvas'));
  }, null, { timeout: 15000 }).catch(() => {});
  await closeReaderPanel(page, 'settings', matrix, { via: 'button' });
  const state = await page.evaluate(() => {
    const scroll = document.querySelector('.reader-pdf-scroll');
    const pages = [...document.querySelectorAll('.pdf-page')];
    const canvas = pages[0]?.querySelector('canvas') || null;
    return {
      mode: scroll?.dataset.pdfMode || '',
      pages: pages.length,
      single: Boolean(document.querySelector('.pdf-pages-single')),
      current: document.querySelectorAll('.pdf-page-current').length,
      canvas: canvas ? {
        width: canvas.width,
        height: canvas.height,
        cssWidth: Number.parseFloat(getComputedStyle(canvas).width) || 0,
        pageWidth: canvas.closest('.pdf-page')?.clientWidth || 0,
        scrollWidth: scroll?.clientWidth || 0,
      } : null,
    };
  });
  if (state.mode !== 'single') reportFailure(matrix, 'PDF 单页: 模式未切换（' + state.mode + '）');
  if (state.pages !== 1) reportFailure(matrix, 'PDF 单页: 应只渲染 1 个页面占位，实际 ' + state.pages);
  if (!state.single) reportFailure(matrix, 'PDF 单页: 缺少 .pdf-pages-single');
  if (state.current !== 1) reportFailure(matrix, 'PDF 单页: 应只有一个当前页，实际 ' + state.current);
  if (!state.canvas || state.canvas.width <= 0 || state.canvas.height <= 0) {
    reportFailure(matrix, 'PDF 单页: 画布尺寸无效 ' + JSON.stringify(state.canvas));
  } else if (state.canvas.cssWidth > state.canvas.pageWidth + 1
    || state.canvas.cssWidth > state.canvas.scrollWidth + 1) {
    reportFailure(matrix, 'PDF 单页: 画布宽度超出容器（' + state.canvas.cssWidth + ' / '
      + state.canvas.pageWidth + ' / ' + state.canvas.scrollWidth + '）');
  }
  await readerScreenshot(page, spec, 'pdf-single');
  const pageTurnCount = await page.locator('.pdf-page').count();
  if (pageTurnCount === 1) {
    await page.locator('.reader-bottombar [data-turn="1"]').click().catch(() => {});
    await page.waitForFunction(() =>
      (document.querySelector('[data-reader-page]')?.textContent || '').includes('第 2 / 2 页'),
    null, { timeout: 8000 }).catch(() => {});
    await settle(page);
    const turnResidual = await page.evaluate(() => ({
      pages: document.querySelectorAll('.pdf-page').length,
      turning: Boolean(document.querySelector('.reader-pdf-scroll')?.hasAttribute('data-pdf-turning')),
      transform: document.querySelector('.pdf-page')?.style.transform || '',
    }));
    if (turnResidual.pages !== 1 || turnResidual.turning || turnResidual.transform) {
      reportFailure(matrix, 'PDF 单页翻页后状态残留: ' + JSON.stringify(turnResidual));
    }
    await page.locator('.reader-bottombar [data-turn="-1"]').click().catch(() => {});
    await page.waitForFunction(() =>
      (document.querySelector('[data-reader-page]')?.textContent || '').includes('第 1 / 2 页'),
    null, { timeout: 8000 }).catch(() => {});
    await settle(page);
  }
}

async function assertFullscreen(page, matrix, spec) {
  if (!(await ensureReaderChrome(page, matrix, '全屏'))) return;
  const button = page.locator('.reader-actions [data-reader-action="fullscreen"]').first();
  if (!(await button.count())) {
    reportFailure(matrix, '全屏: 找不到全屏按钮');
    return;
  }
  await button.click();
  await page.waitForFunction(() => {
    const screen = document.querySelector('.reader-screen');
    return Boolean(screen && (screen.classList.contains('is-pseudo-fullscreen')
      || document.fullscreenElement === screen));
  }, null, { timeout: 5000 }).catch(() => {});
  const entered = await page.evaluate(() => {
    const screen = document.querySelector('.reader-screen');
    return {
      pseudo: Boolean(screen?.classList.contains('is-pseudo-fullscreen')),
      native: Boolean(screen && document.fullscreenElement === screen),
      pressed: screen?.querySelector('[data-reader-action="fullscreen"]')?.getAttribute('aria-pressed') || '',
    };
  });
  if (!entered.pseudo && !entered.native) reportFailure(matrix, '全屏: 未进入伪全屏或原生全屏');
  if (entered.pressed !== 'true') reportFailure(matrix, '全屏: 按钮 aria-pressed 应为 true，实际 ' + entered.pressed);
  await readerScreenshot(page, spec, 'fullscreen');

  if (entered.native) {
    await page.evaluate(async () => {
      try { await document.exitFullscreen?.(); } catch { /* ignored */ }
    }).catch(() => {});
  }
  if (entered.pseudo) {
    const exitVisible = await page.locator('.reader-fullscreen-exit').isVisible().catch(() => false);
    if (exitVisible) await page.locator('.reader-fullscreen-exit').click().catch(() => {});
    else await button.click().catch(() => {});
  }
  await page.waitForFunction(() => {
    const screen = document.querySelector('.reader-screen');
    return !screen?.classList.contains('is-pseudo-fullscreen')
      && document.fullscreenElement !== screen;
  }, null, { timeout: 5000 }).catch(() => {});
  // Let queued fullscreenchange handlers settle before forcing the fallback.
  await page.waitForTimeout(250);

  // Pseudo-fullscreen fallback. Hide chrome through the real tap path first so
  // the shell's internal state agrees with data-chrome=hidden.
  if (!(await ensureReaderChrome(page, matrix, '伪全屏'))) return;
  const box = await page.locator('.reader-screen').boundingBox().catch(() => null);
  if (box) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await waitForReaderChrome(page, 'hidden');
    await page.waitForTimeout(260);
  }
  const pseudo = await page.evaluate(async () => {
    const screen = document.querySelector('.reader-screen');
    if (!screen) return null;
    screen.classList.add('is-pseudo-fullscreen');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    // Re-assert after any delayed fullscreenchange handler ran.
    screen.classList.add('is-pseudo-fullscreen');
    const exit = screen.querySelector('.reader-fullscreen-exit');
    if (exit) exit.hidden = false;
    void screen.offsetHeight;
    const topbar = screen.querySelector('.reader-topbar');
    const topStyle = getComputedStyle(topbar);
    const exitStyle = exit ? getComputedStyle(exit) : null;
    const exitRect = exit?.getBoundingClientRect();
    const exitHit = exitRect
      ? document.elementFromPoint(exitRect.left + exitRect.width / 2, exitRect.top + exitRect.height / 2)
      : null;
    return {
      screenClass: screen.classList.contains('is-pseudo-fullscreen'),
      chrome: screen.dataset.chrome || '',
      topbarHidden: topStyle.display === 'none' || topStyle.visibility === 'hidden'
        || topStyle.opacity === '0' || topStyle.pointerEvents === 'none',
      exitVisible: Boolean(exit && exitStyle && exitStyle.display !== 'none'
        && exitStyle.visibility !== 'hidden' && !exit.hidden
        && exitRect && exitRect.width > 0 && exitRect.height > 0),
      exitHit: Boolean(exit && exitHit && (exit === exitHit || exit.contains(exitHit))),
      exitRect: exitRect ? {
        top: Math.round(exitRect.top), bottom: Math.round(exitRect.bottom),
        left: Math.round(exitRect.left), right: Math.round(exitRect.right),
      } : null,
    };
  }).catch(() => null);
  if (!pseudo) reportFailure(matrix, '伪全屏: 无法进入兜底布局');
  else {
    if (!pseudo.screenClass) reportFailure(matrix, '伪全屏: 未设置 is-pseudo-fullscreen');
    if (pseudo.chrome !== 'hidden') reportFailure(matrix, '伪全屏: 顶栏/底栏应处于隐藏态，实际 ' + pseudo.chrome);
    if (!pseudo.topbarHidden) reportFailure(matrix, '伪全屏: 顶栏未隐藏');
    if (!pseudo.exitVisible) reportFailure(matrix, '伪全屏: 退出全屏按钮不可见');
    if (!pseudo.exitHit) reportFailure(matrix, '伪全屏: 退出全屏按钮被遮挡 ' + JSON.stringify(pseudo.exitRect));
  }
  await readerScreenshot(page, spec, 'pseudo');

  // Reveal chrome from the bottom edge; the bottom bar turn button must be usable.
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height - 6);
  if (!(await waitForReaderChrome(page, 'visible'))) {
    reportFailure(matrix, '伪全屏: 指针移到下边缘后顶栏/底栏未显示');
  }
  const turn = await page.evaluate(() => {
    const turnButton = document.querySelector('[data-turn="1"]');
    if (!turnButton) return { present: false, visible: false, hit: false };
    const rect = turnButton.getBoundingClientRect();
    const style = getComputedStyle(turnButton);
    const hit = rect.width && rect.height
      ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      : null;
    return {
      present: true,
      visible: style.display !== 'none' && style.visibility !== 'hidden'
        && rect.width > 0 && rect.height > 0,
      hit: Boolean(hit && (turnButton === hit || turnButton.contains(hit))),
    };
  });
  if (!turn.present) reportFailure(matrix, '伪全屏: 找不到 [data-turn="1"]');
  else if (!turn.visible) reportFailure(matrix, '伪全屏: 显示底栏后“下一页”按钮仍不可见');
  else if (!turn.hit) reportFailure(matrix, '伪全屏: “下一页”按钮中心被其他控件遮挡');

  await page.evaluate(() => {
    const screen = document.querySelector('.reader-screen');
    if (screen) {
      screen.classList.remove('is-pseudo-fullscreen');
      screen.dataset.chrome = 'visible';
    }
    const exit = document.querySelector('.reader-fullscreen-exit');
    if (exit) exit.hidden = true;
  }).catch(() => {});
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2).catch(() => {});
}

async function epubBackground(page) {
  return page.evaluate(() => {
    const view = document.querySelector('foliate-view');
    for (const { doc } of view?.renderer?.getContents?.() ?? []) {
      const value = getComputedStyle(doc.body).backgroundColor;
      if (value) return value;
    }
    return '';
  });
}

async function assertLiveThemeSync(page, context, spec, matrix, epubId) {
  const beforeMode = await page.evaluate(() => document.documentElement.dataset.mode || '');
  const beforeBg = await epubBackground(page);
  const other = beforeMode === 'dark' ? 'light' : 'dark';
  // Page A carries ?mode= so appearance intentionally ignores storage; the live reader loads without it.
  await page.evaluate(mode => {
    try { localStorage.setItem('zhiyu:appearance-mode', mode); } catch { /* ignored */ }
  }, beforeMode || spec.mode);
  const liveReader = await context.newPage();
  try {
    liveReader.on('pageerror', error => reportFailure(matrix, '实时主题页面错误: ' + (error.message || error)));
    await liveReader.goto(spec.base + '/?ui=' + spec.ui + '#reader/' + encodeURIComponent(epubId),
      { waitUntil: 'load' });
    await waitForReaderBook(liveReader);
    await liveReader.waitForFunction(mode => document.documentElement.dataset.mode === mode, beforeMode,
      { timeout: 10000 }).catch(() => {});
    const liveBefore = await liveReader.evaluate(() => document.documentElement.dataset.mode || '');
    const liveAnimBefore = await liveReader.evaluate(() =>
      Boolean(document.querySelector('foliate-view')?.renderer?.hasAttribute('animated')));
    const liveBeforeBg = await epubBackground(liveReader);
    await page.evaluate(() => { location.hash = 'settings/appearance'; });
    await page.locator('#content [data-appearance]').first().waitFor({ timeout: 15000 });
    await page.locator('[data-appearance="' + other + '"]').click();
    await page.locator('#content [data-motion-mode="reduce"]').click();
    await liveReader.waitForFunction(mode => document.documentElement.dataset.mode === mode, other,
      { timeout: 8000 }).catch(() => {});
    await liveReader.waitForFunction(() => document.documentElement.dataset.motion === 'reduce',
      null, { timeout: 8000 }).catch(() => {});
    await liveReader.waitForFunction(() =>
      !document.querySelector('foliate-view')?.renderer?.hasAttribute('animated'),
    null, { timeout: 8000 }).catch(() => {});
    await liveReader.waitForFunction(previous => {
      const view = document.querySelector('foliate-view');
      for (const { doc } of view?.renderer?.getContents?.() ?? []) {
        const value = getComputedStyle(doc.body).backgroundColor;
        if (value) return value !== previous;
      }
      return false;
    }, liveBeforeBg, { timeout: 8000 }).catch(() => {});
    const liveAfter = await liveReader.evaluate(() => document.documentElement.dataset.mode || '');
    const liveMotionAfter = await liveReader.evaluate(() => document.documentElement.dataset.motion || '');
    const liveAnimAfter = await liveReader.evaluate(() =>
      Boolean(document.querySelector('foliate-view')?.renderer?.hasAttribute('animated')));
    const liveAfterBg = await epubBackground(liveReader);
    if (liveBefore !== beforeMode) {
      reportFailure(matrix, '实时主题: 阅读页初始模式异常（' + liveBefore + '）');
    }
    if (reducedMotionMode) {
      if (liveAnimBefore) {
        reportFailure(matrix, '实时动效: 系统减弱动效下阅读页初始不应启用翻页动画');
      }
    } else if (!liveAnimBefore) {
      reportFailure(matrix, '实时动效: 阅读页初始应启用翻页动画');
    }
    if (liveAfter !== other) {
      reportFailure(matrix, '实时主题: 阅读页 data-mode 未同步（' + liveBefore + ' -> ' + liveAfter + '）');
    }
    if (liveMotionAfter !== 'reduce') {
      reportFailure(matrix, '实时动效: 阅读页 data-motion 未同步（实际 ' + liveMotionAfter + '）');
    }
    if (liveAnimAfter) {
      reportFailure(matrix, '实时动效: 减弱动效模式下电子书翻页动画未关闭');
    }
    if (await ensureReaderChrome(liveReader, matrix, '减弱动效阅读面板')) {
      const reducedReaderPanel = await openReaderPanel(liveReader, 'nav', 'toc');
      if (!reducedReaderPanel) {
        reportFailure(matrix, '实时动效: 减弱动效模式下无法打开阅读导航面板');
      } else {
        const reducedNavState = await readerPanelState(liveReader, 'nav');
        checkReaderPanel(reducedNavState, matrix, '减弱动效阅读面板');
        const reducedReaderOverflow = await liveReader.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        if (reducedReaderOverflow > 1) {
          reportFailure(matrix, '实时动效: 减弱动效阅读面板打开时横向溢出 ' + reducedReaderOverflow + 'px');
        }
        await closeReaderPanel(liveReader, 'nav', matrix, { via: 'button' });
      }
    }
    if (!liveBeforeBg || !liveAfterBg || liveAfterBg === liveBeforeBg) {
      reportFailure(matrix, '实时主题: EPUB iframe 背景未刷新（' + liveBeforeBg + ' -> ' + liveAfterBg + '）');
    } else {
      console.log('实时主题同步通过: ' + matrix.label + '（' + beforeMode + ' -> ' + other + '，动效已同步）');
    }
  } finally {
    await liveReader.close().catch(() => {});
    // Restore the original mode for later assertions in this matrix.
    await page.evaluate(() => { location.hash = 'settings/appearance'; });
    await page.locator('#content [data-appearance]').first().waitFor({ timeout: 15000 }).catch(() => {});
    await page.locator('[data-appearance="' + spec.mode + '"]').click().catch(() => {});
    await page.locator('#content [data-motion-mode="auto"]').click().catch(() => {});
  }
}

async function assertReaderError(page, matrix, spec, corruptId) {
  await page.goto(spec.base + '/?ui=' + spec.ui + '&mode=' + spec.mode
    + '#reader/' + encodeURIComponent(corruptId), { waitUntil: 'load' });
  await page.locator('.reader-screen').waitFor({ timeout: 15000 });
  await page.locator('.reader-status.error-text').waitFor({ timeout: 20000 });
  const state = await page.evaluate(() => {
    const status = document.querySelector('.reader-status.error-text');
    if (!status) return null;
    const rect = status.getBoundingClientRect();
    const style = getComputedStyle(status);
    return {
      text: status.textContent.trim(),
      visible: style.display !== 'none' && style.visibility !== 'hidden'
        && rect.width > 0 && rect.height > 0,
      inside: rect.top >= -1 && rect.left >= -1
        && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1,
      rect: { top: Math.round(rect.top), left: Math.round(rect.left), right: Math.round(rect.right), bottom: Math.round(rect.bottom) },
    };
  });
  if (!state) reportFailure(matrix, '错误路径: 未找到 .reader-status.error-text');
  else {
    if (!state.text) reportFailure(matrix, '错误路径: 错误提示为空');
    if (!state.visible) reportFailure(matrix, '错误路径: 错误提示不可见');
    if (!state.inside) reportFailure(matrix, '错误路径: 错误提示超出视口 ' + JSON.stringify(state.rect));
  }
  await readerScreenshot(page, spec, 'error');
}

async function auditReaderMatrix(browser, spec) {
  const matrix = { ...spec, label: [spec.ui, spec.mode, spec.width, 'reader'].join('-') };
  const errors = [];
  let expectingReaderError = false;
  const context = await browser.newContext({
    viewport: { width: spec.width, height: spec.height },
    reducedMotion: reducedMotionMode ? 'reduce' : 'no-preference',
  });
  const page = await context.newPage();
  page.on('console', message => {
    if (message.type() === 'error' && !expectingReaderError) errors.push('console: ' + message.text());
  });
  page.on('pageerror', error => errors.push('pageerror: ' + (error.stack || error.message)));
  try {
    await page.addInitScript(seedDatabase, seedPayload);
    await page.goto(spec.base + '/__seed', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => sessionStorage.getItem('__zhiyuAuditSeeded') === '1',
      null, { timeout: 15000 });
    await page.goto(spec.base + '/?ui=' + spec.ui + '&mode=' + spec.mode, { waitUntil: 'load' });
    await page.locator('#content h1').waitFor({ timeout: 15000 });

    // 0.5.0 起资料只存在于项目内：先进入项目资料页，再把阅读器样本上传为项目资料。
    await page.evaluate(() => { location.hash = 'project/audit-project/sources'; });
    await page.waitForFunction(() =>
      document.querySelector('#content h1')?.textContent?.trim() === '线性代数学习项目',
    null, { timeout: 15000 });
    await page.setInputFiles('#import-file', readerFixtures);
    await page.waitForFunction(() => /已导入/.test(document.getElementById('toast')?.textContent || ''),
      null, { timeout: 20000 });
    const ids = await page.evaluate(() => new Promise((resolveIds, rejectIds) => {
      const req = indexedDB.open('zhiyu', 5);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('sources', 'readonly');
        const getAll = tx.objectStore('sources').getAll();
        getAll.onsuccess = () => {
          const found = {};
          for (const item of getAll.result || []) {
            const title = item?.title || '';
            if (/阅读测试/.test(title)) found.pdf = item.id;
            if (/电子书测试/.test(title)) found.epub = item.id;
            if (/损坏测试/.test(title)) found.corrupt = item.id;
          }
          db.close();
          resolveIds(found);
        };
        getAll.onerror = () => { db.close(); rejectIds(getAll.error); };
      };
      req.onerror = () => rejectIds(req.error);
    }));
    if (!ids.pdf || !ids.epub) throw new Error('未找到导入的 PDF 或 EPUB 资料');

    const readerUrl = id => spec.base + '/?ui=' + spec.ui + '&mode=' + spec.mode
      + '#reader/' + encodeURIComponent(id);
    const extended = isExtendedReader(spec);

    // PDF: direct hash route, continuous scrolling by default.
    await page.goto(readerUrl(ids.pdf), { waitUntil: 'load' });
    await waitForReaderPdf(page);
    const pdf = await assertReaderState(page, matrix, 'PDF', spec);
    if (!pdf.pdfScroll) reportFailure(matrix, 'PDF: 缺少 .reader-pdf-scroll');
    if (pdf.pdfMode !== 'continuous') {
      reportFailure(matrix, 'PDF: 默认应为连续滚动，实际 ' + (pdf.pdfMode || '未设置'));
    }
    if (pdf.pageCount < 1) reportFailure(matrix, 'PDF: 缺少 .pdf-page 页面占位');
    if (!pdf.canvas || pdf.canvas.width <= 0 || pdf.canvas.height <= 0) {
      reportFailure(matrix, 'PDF 画布尺寸无效 ' + JSON.stringify(pdf.canvas));
    } else {
      if (!(pdf.canvas.cssWidth > 0)) reportFailure(matrix, 'PDF 画布 CSS 宽度无效');
      if (pdf.canvas.cssWidth > pdf.canvas.pageWidth + 1) {
        reportFailure(matrix, 'PDF 画布宽度超出页面容器（' + pdf.canvas.cssWidth + ' / '
          + pdf.canvas.pageWidth + '）');
      }
      if (pdf.canvas.cssWidth > pdf.canvas.scrollWidth + 1) {
        reportFailure(matrix, 'PDF 画布宽度超出滚动容器（' + pdf.canvas.cssWidth + ' / '
          + pdf.canvas.scrollWidth + '）');
      }
    }
    await ensureReaderChrome(page, matrix, 'PDF');
    await readerScreenshot(page, spec, 'pdf');
    if (extended) {
      await assertReaderChromeStates(page, matrix, spec);
      await assertPdfSingle(page, matrix, spec);
    }

    // EPUB: direct hash route, wait for rendered text.
    await page.goto(readerUrl(ids.epub), { waitUntil: 'load' });
    await waitForReaderBook(page);
    const epub = await assertReaderState(page, matrix, 'EPUB', spec);
    if (!epub.epubText) reportFailure(matrix, 'EPUB 未渲染出文字');
    await ensureReaderChrome(page, matrix, 'EPUB');
    await readerScreenshot(page, spec, 'epub');
    if (extended) {
      await assertReaderNav(page, matrix, spec);
      await assertReaderSettings(page, matrix, spec);
      await assertBookThemePanel(page, matrix, spec);
      await assertBookFontPanel(page, matrix, spec);
      await assertBookSearch(page, matrix, spec);
      await assertFullscreen(page, matrix, spec);
    }

    const key = spec.ui + '-' + spec.width;
    const samples = readerPaperSamples.get(key) || {};
    samples[spec.mode] = epub.epubBg;
    readerPaperSamples.set(key, samples);

    // Switch theme from Settings and confirm the EPUB iframe styles re-apply.
    const other = spec.mode === 'dark' ? 'light' : 'dark';
    await page.evaluate(() => { location.hash = 'settings/appearance'; });
    await page.locator('#content [data-appearance]').first().waitFor({ timeout: 15000 });
    const toggle = page.locator('[data-appearance="' + other + '"]');
    if (!(await toggle.count())) {
      reportFailure(matrix, '主题切换: 找不到 ' + other + ' 外观按钮');
    } else {
      await toggle.click();
      await page.waitForFunction(mode => document.documentElement.dataset.mode === mode, other,
        { timeout: 5000 }).catch(() => {});
      await page.evaluate(id => { location.hash = 'reader/' + id; }, ids.epub);
      await waitForReaderBook(page);
      const switched = await epubBackground(page);
      if (!epub.epubBg || !switched) {
        reportFailure(matrix, '主题切换: EPUB 纸面背景不可读');
      } else if (switched === epub.epubBg) {
        reportFailure(matrix, '主题切换: EPUB iframe 样式未随设置更新（仍为 ' + epub.epubBg + '）');
      }
    }

    // One live-sync probe: a second page changes appearance while the reader stays mounted.
    if (!liveThemeDone) {
      liveThemeDone = true;
      await assertLiveThemeSync(page, context, spec, matrix, ids.epub);
    }

    // One corrupt-PDF error-path shot. The PDF library logs the expected open
    // failure, so ignore console errors only for this deliberate window.
    if (!errorShotDone && ids.corrupt) {
      errorShotDone = true;
      expectingReaderError = true;
      try {
        await assertReaderError(page, matrix, spec, ids.corrupt);
      } finally {
        expectingReaderError = false;
      }
    }
  } catch (error) {
    reportFailure(matrix, '阅读矩阵执行失败 ' + (error?.message || error));
    await page.screenshot({ path: join(shotsDir, matrix.label + '-failure.png') }).catch(() => {});
  } finally {
    for (const message of errors) reportFailure(matrix, message);
    await context.close();
  }
}

let browser;
try {
  await mkdir(shotsDir, { recursive: true });
  for (const name of await readdir(shotsDir)) {
    if (name.toLowerCase().endsWith('.png')) await rm(join(shotsDir, name), { force: true });
  }
  await new Promise(listen => server.listen(0, '127.0.0.1', listen));
  const base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({
    channel: process.env.ZHIYU_BROWSER_CHANNEL || 'msedge',
    headless: true,
  });
  for (const spec of matrices) await auditMatrix(browser, { ...spec, base });
  for (const spec of readerMatrices) await auditReaderMatrix(browser, { ...spec, base });
  for (const [key, sample] of readerPaperSamples) {
    if (!sample.light || !sample.dark) {
      failures.push('reader paper ' + key + ': 缺少浅色或深色样本');
    } else if (sample.light === sample.dark) {
      failures.push('reader paper ' + key + ': 浅色与深色纸面背景相同（' + sample.light + '）');
    }
  }
} catch (error) {
  failures.push('致命错误: ' + (error?.stack || error));
  console.error(error);
} finally {
  await browser?.close().catch(() => {});
  await new Promise(done => server.close(done));
}

console.log('截图目录: ' + shotsDir);
console.log('截图数量: ' + shotCount + ' / '
  + (matrices.length * (routes.length + 2) + expectedReaderShots));
console.log('矩阵: ' + matrices.map(spec => spec.ui + '-' + spec.mode + '-' + spec.width).join(', '));
console.log('阅读矩阵: ' + readerMatrices.map(spec => spec.ui + '-' + spec.mode + '-' + spec.width + 'x' + spec.height).join(', '));
console.log('扩展阅读矩阵: ' + readerMatrices.filter(isExtendedReader)
  .map(spec => spec.ui + '-' + spec.mode + '-' + spec.width + 'x' + spec.height).join(', '));
console.log('外观交互: md3-light, md3-dark, winui-light, winui-dark');
console.log('断言: 空提示隐藏、导航布局（<600 底部栏 / ≥600 80px 导轨）、横向溢出、'
  + '页面/章节/卡片字号层级、卡片圆角与背景分层、页头操作在视口内、项目列表与项目壳页签/进度/下一个任务/最近活动/更多网格、目录页已完成任务点标记、测验页题目列表与作答页答案隐藏、'
  + '设置表单列数、对话框视口边界');
console.log('阅读断言: 侧栏隐藏、铺满视口、无横向溢出、PDF 连续/单页占位与画布宽度、EPUB 文字、深浅纸面、'
  + '设置切换与跨页实时同步、顶栏显隐（点击/边缘）、目录与设置面板（视口/模态或 docked/最后操作/再次关闭）、'
  + '主题与字号即时生效、书内搜索、原生/伪全屏（顶栏隐藏、退出按钮命中、翻页可点）、损坏 PDF 错误提示');
for (const warning of warnings) console.warn('WARN ' + warning);
if (failures.length) {
  console.error('结果: 失败（' + failures.length + ' 项）');
  for (const failure of failures) console.error('- ' + failure);
  process.exitCode = 1;
} else {
  console.log('结果: 通过（' + (matrices.length + readerMatrices.length) + ' 个矩阵）');
}
