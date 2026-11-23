import { mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { strToU8, zipSync } from 'fflate';
import { createCard } from '../src/cards.js';

const shotsDir = resolve('.slim/deepwork/ui-refresh-0.2.0/shots');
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
const resources = [
  {
    id: 'audit-video', kind: 'video', title: '线性代数第 3 讲：特征值与特征向量',
    filename: 'linear-algebra-03.mp4', size: 48234496, collection: '学习',
    created: now - 40 * day, lastOpened: now - 2 * hour,
    duration: 2712, position: 1180, rate: 1,
  },
  {
    id: 'audit-pdf', kind: 'pdf', title: '深度学习实践指南',
    filename: 'deep-learning-practice.pdf', size: 15728640, collection: '阅读',
    created: now - 25 * day, lastOpened: now - 1 * day,
    position: 12, percent: 18, pageCount: 64,
  },
  {
    id: 'audit-book', kind: 'book', title: '人类简史：从动物到上帝',
    filename: 'sapiens.epub', size: 3145728, collection: '阅读',
    created: now - 12 * day, lastOpened: now - 5 * hour,
    percent: 37, position: 'epubcfi(/6/14!/4/2/2)', pageCount: 420,
  },
];

const cards = [
  createCard('什么是特征值？', '使 Av = λv 成立的标量 λ，其中 v 是非零向量。', '线性代数'),
  createCard('矩阵可对角化的充分条件是什么？', 'n 阶矩阵有 n 个线性无关的特征向量。', '线性代数'),
  createCard('间隔复习的核心原理是什么？', '在即将遗忘时复习，以延长记忆保持时间。', '学习科学'),
  createCard('主动回忆为何有效？', '从记忆中提取信息比重复阅读更能强化记忆痕迹。', '学习科学'),
];
cards[0].schedule.due = new Date(now - 2 * day).toISOString();
cards[1].schedule.due = new Date(now - 3 * hour).toISOString();
cards[2].schedule.due = new Date(now + 2 * day).toISOString();
cards[3].schedule.due = new Date(now + 6 * day).toISOString();

const seedPayload = {
  stores: ['resources', 'files', 'cards', 'settings'],
  data: {
    resources: resources.map(resource => [resource.id, resource]),
    files: [],
    cards: cards.map(card => [card.id, card]),
    settings: [],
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
  const request = indexedDB.open('zhiyu', 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    for (const name of payload.stores) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
  };
  request.onerror = () => { /* leave seed marker unset so the harness fails loudly */ };
  request.onsuccess = () => {
    const db = request.result;
    try {
      const transaction = db.transaction(payload.stores, 'readwrite');
      for (const [name, entries] of Object.entries(payload.data)) {
        const store = transaction.objectStore(name);
        for (const [id, value] of entries) store.put(value, id);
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

function readerShotsFor(spec) {
  const compact = spec.width <= 700 || spec.height < spec.width;
  return 4 + (compact ? 1 : 0); // pdf, epub, fullscreen, pseudo, optional more
}
const expectedReaderShots = readerMatrices.reduce((total, spec) => total + readerShotsFor(spec), 0) + 1;

const routes = [
  ['home', '学习总览'], ['library', '资料库'], ['cards', '抽认卡'],
  ['studio', 'AI 工作台'], ['settings', '设置'],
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
}

async function capture(page, matrix, route) {
  const overflow = await page.evaluate(() =>
    document.documentElement.scrollWidth - innerWidth);
  if (overflow > 1) reportFailure(matrix, route + ' 横向溢出 ' + overflow + 'px');
  await settle(page);
  const file = join(shotsDir, matrix.label + '-' + route + '.png');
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

async function appearanceState(page) {
  return page.evaluate(() => ({
    mode: document.documentElement.dataset.mode || '',
    stored: (() => { try { return localStorage.getItem('zhiyu:appearance-mode'); } catch { return null; } })(),
  }));
}

async function auditAppearance(page, spec, matrix) {
  if (spec.width !== 412) return;
  const combo = spec.ui + '-' + spec.mode;
  await page.evaluate(() => { location.hash = 'settings'; });
  await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '设置',
    null, { timeout: 15000 });
  // Remove the URL override so a reload follows the persisted local preference.
  await page.evaluate(() => {
    const url = new URL(location.href);
    url.searchParams.delete('mode');
    url.hash = 'settings';
    history.replaceState(null, '', url.pathname + '?' + url.searchParams.toString() + url.hash);
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '设置',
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
    await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '设置',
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
  console.log('外观交互通过: ' + combo);
}

async function closeDialog(page, matrix, name) {
  await page.keyboard.press('Escape');
  try {
    await page.waitForFunction(() => !document.getElementById('dialog')?.open, null, { timeout: 3000 });
  } catch { reportFailure(matrix, name + ' 对话框无法关闭'); }
}

async function auditMatrix(browser, spec) {
  const label = [spec.ui, spec.mode, spec.width];
  const matrix = { ...spec, label: label.join('-') };
  const errors = [];
  const context = await browser.newContext({ viewport: { width: spec.width, height: spec.height } });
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
    for (const [route, heading] of routes) {
      await page.evaluate(hash => { location.hash = hash; }, route);
      await page.waitForFunction(expected => {
        const title = document.querySelector('#content h1')?.textContent?.trim();
        return title === expected && !document.getElementById('dialog')?.open;
      }, heading, { timeout: 15000 });
      await capture(page, matrix, route);

      if (route === 'cards') {
        await page.getByRole('button', { name: '新建卡片', exact: true }).click();
        await page.waitForFunction(() => document.getElementById('dialog')?.open === true);
        await settle(page);
        await page.screenshot({ path: join(shotsDir, matrix.label + '-cards-dialog.png') });
        shotCount += 1;
        await closeDialog(page, matrix, '新建抽认卡');
      }

      if (route === 'library') {
        const manage = page.locator('#content button[data-resource]').first();
        if (await manage.count()) {
          await manage.click();
          await page.waitForFunction(() => document.getElementById('dialog')?.open === true);
          await settle(page);
          await page.screenshot({ path: join(shotsDir, matrix.label + '-library-manage.png') });
          shotCount += 1;
          await closeDialog(page, matrix, '管理资料');
        } else {
          warnings.push(matrix.label + ': 资料行未找到“管理”按钮，已跳过对话框截图');
        }
      }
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
}

async function assertReaderState(page, matrix, kind, spec) {
  const state = await page.evaluate(() => {
    const screen = document.querySelector('.reader-screen');
    const rect = screen?.getBoundingClientRect();
    const sidebar = document.querySelector('.sidebar');
    const canvas = document.querySelector('.reader canvas');
    const view = document.querySelector('foliate-view');
    let epubBg = '';
    let epubText = '';
    for (const { doc } of view?.renderer?.getContents?.() ?? []) {
      epubText += doc.body?.textContent ?? '';
      if (!epubBg) epubBg = getComputedStyle(doc.body).backgroundColor;
    }
    return {
      hiddenSidebar: !sidebar || getComputedStyle(sidebar).display === 'none',
      rect: rect ? { width: Math.round(rect.width), height: Math.round(rect.height) } : null,
      overflow: document.documentElement.scrollWidth - innerWidth,
      canvas: canvas ? {
        width: canvas.width,
        height: canvas.height,
        cssWidth: Number.parseFloat(getComputedStyle(canvas).width) || 0,
        readerWidth: canvas.closest('.reader')?.clientWidth || 0,
      } : null,
      epubBg,
      epubText: epubText.trim(),
    };
  });
  if (!state.hiddenSidebar) reportFailure(matrix, kind + ' 阅读界面仍显示应用侧栏');
  if (!state.rect || Math.abs(state.rect.height - spec.height) > 2 || Math.abs(state.rect.width - spec.width) > 2) {
    reportFailure(matrix, kind + ' 阅读界面未占满视口 ' + JSON.stringify(state.rect));
  }
  if (state.overflow > 1) reportFailure(matrix, kind + ' 横向溢出 ' + state.overflow + 'px');
  return state;
}

async function assertMorePanel(page, matrix, spec) {
  const summary = page.locator('.reader-more > summary');
  if (!(await summary.count())) {
    reportFailure(matrix, '更多面板: 找不到“更多”入口');
    return;
  }
  await summary.click();
  await page.locator('.reader-more[open]').waitFor({ timeout: 5000 }).catch(() => {});
  // MD3 opens as a bottom sheet; measuring mid-transition reports a translated rect.
  await page.evaluate(async () => {
    try {
      const panel = document.querySelector('.reader-more-panel');
      const animations = panel?.getAnimations?.({ subtree: true }) ?? [];
      await Promise.race([
        Promise.allSettled(animations.map(animation => animation.finished.catch(() => {}))),
        new Promise(resolve => setTimeout(resolve, 1500)),
      ]);
    } catch { /* ignore animation API gaps */ }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }).catch(() => {});
  const state = await page.evaluate(() => {
    const panel = document.querySelector('.reader-more-panel');
    if (!panel) return null;
    const buttons = [...panel.querySelectorAll('button')].filter(button => button.offsetParent !== null);
    const last = buttons.at(-1);
    // Reveal the last action inside the panel's own scroll area only.
    if (last) {
      const panelRect = panel.getBoundingClientRect();
      const lastRect = last.getBoundingClientRect();
      const scrollable = /(auto|scroll)/.test(getComputedStyle(panel).overflowY);
      if (scrollable && lastRect.top < panelRect.top) {
        panel.scrollTop = Math.max(0, panel.scrollTop - (panelRect.top - lastRect.top) - 8);
      } else if (scrollable && lastRect.bottom > panelRect.bottom) {
        panel.scrollTop += (lastRect.bottom - panelRect.bottom) + 8;
      }
    }
    const rect = panel.getBoundingClientRect();
    const lastRect = last?.getBoundingClientRect();
    const hit = lastRect
      ? document.elementFromPoint(lastRect.left + lastRect.width / 2, lastRect.top + lastRect.height / 2)
      : null;
    const summary = document.querySelector('.reader-more > summary');
    const summaryRect = summary?.getBoundingClientRect();
    const summaryHit = summaryRect
      ? document.elementFromPoint(summaryRect.left + summaryRect.width / 2, summaryRect.top + summaryRect.height / 2)
      : null;
    return {
      inside: rect.top >= -1 && rect.left >= -1
        && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1,
      rect: { top: Math.round(rect.top), left: Math.round(rect.left), right: Math.round(rect.right), bottom: Math.round(rect.bottom) },
      lastAction: last?.textContent?.trim() || '',
      lastHit: Boolean(last && hit && (last === hit || last.contains(hit))),
      summaryUsable: Boolean(summary && summaryHit && (summary === summaryHit || summary.contains(summaryHit))),
      summaryRect: summaryRect ? {
        top: Math.round(summaryRect.top), bottom: Math.round(summaryRect.bottom),
      } : null,
    };
  });
  if (!state) reportFailure(matrix, '更多面板: 面板未渲染');
  else {
    if (!state.inside) reportFailure(matrix, '更多面板超出视口 ' + JSON.stringify(state.rect));
    if (!state.lastHit) reportFailure(matrix, '更多面板最后一个操作按钮被遮挡（' + state.lastAction + '）');
    if (!state.summaryUsable) {
      reportFailure(matrix, '更多面板: 面板遮挡“更多”触发按钮 ' + JSON.stringify(state.summaryRect));
    }
  }
  await readerScreenshot(page, spec, 'more');
  // Short-wide sheets must not sit on top of their own trigger: close with a real pointer first.
  if (spec.height < 560 && spec.width > 700) {
    try {
      await summary.click({ timeout: 3000 });
    } catch (error) {
      reportFailure(matrix, '更多面板: 指针无法点击“更多”触发按钮（' + (error?.message || error) + '）');
    }
    const closed = await page.evaluate(() => document.querySelector('.reader-more')?.open === false);
    if (!closed) reportFailure(matrix, '更多面板: 指针点击“更多”后未关闭');
  }
  // DOM close fallback (also cleanup after the pointer path).
  await page.evaluate(() => {
    const details = document.querySelector('.reader-more');
    if (details) details.open = false;
  }).catch(() => {});
  await page.waitForFunction(() => document.querySelector('.reader-more')?.open === false,
    null, { timeout: 3000 }).catch(() => {});
}

async function assertFullscreen(page, matrix, spec) {
  const button = page.locator('.reader-fullscreen');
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
  const state = await page.evaluate(() => {
    const screen = document.querySelector('.reader-screen');
    const turn = document.querySelector('[data-turn="1"]');
    const active = Boolean(screen && (screen.classList.contains('is-pseudo-fullscreen')
      || document.fullscreenElement === screen));
    const rect = turn?.getBoundingClientRect();
    const hit = rect ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) : null;
    return {
      active,
      turnHit: Boolean(turn && hit && (turn === hit || turn.contains(hit))),
    };
  });
  if (!state.active) reportFailure(matrix, '全屏: 未进入伪全屏或原生全屏');
  if (!state.turnHit) reportFailure(matrix, '全屏: “下一页”按钮中心被其他控件遮挡');
  await readerScreenshot(page, spec, 'fullscreen');
  const exitVisible = await page.locator('.reader-fullscreen-exit').isVisible().catch(() => false);
  if (exitVisible) await page.locator('.reader-fullscreen-exit').click().catch(() => {});
  else {
    await page.keyboard.press('Escape').catch(() => {});
    await page.evaluate(async () => {
      try { await document.exitFullscreen?.(); } catch { /* ignored */ }
    }).catch(() => {});
  }
  await page.waitForFunction(() => {
    const screen = document.querySelector('.reader-screen');
    return !screen?.classList.contains('is-pseudo-fullscreen') && !document.fullscreenElement;
  }, null, { timeout: 5000 }).catch(() => {});
  // Let any queued fullscreenchange handler settle so it cannot strip the forced class.
  await page.waitForTimeout(250);

  // Force the JS fallback layout even when the native API succeeded above.
  const pseudo = await page.evaluate(async () => {
    const screen = document.querySelector('.reader-screen');
    if (!screen) return null;
    screen.classList.add('is-pseudo-fullscreen');
    const exit = document.querySelector('.reader-fullscreen-exit');
    if (exit) exit.hidden = false;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    // Re-assert synchronously in case a delayed fullscreenchange handler ran during the frames.
    screen.classList.add('is-pseudo-fullscreen');
    if (exit) exit.hidden = false;
    void screen.offsetHeight;
    const titlebar = document.querySelector('.reader-titlebar');
    const turn = document.querySelector('[data-turn="1"]');
    const toolbar = document.querySelector('.reader-control-row') || document.querySelector('.player-bar');
    const titleStyle = titlebar ? getComputedStyle(titlebar) : null;
    const titleRect = titlebar?.getBoundingClientRect();
    const exitStyle = exit ? getComputedStyle(exit) : null;
    const exitRect = exit?.getBoundingClientRect();
    const turnRect = turn?.getBoundingClientRect();
    const toolbarRect = toolbar?.getBoundingClientRect();
    const hit = turnRect
      ? document.elementFromPoint(turnRect.left + turnRect.width / 2, turnRect.top + turnRect.height / 2)
      : null;
    return {
      screenClass: screen.classList.contains('is-pseudo-fullscreen'),
      titleHidden: !titlebar || !titleStyle || titleStyle.display === 'none'
        || !titleRect || titleRect.width <= 0 || titleRect.height <= 0,
      exitVisible: Boolean(exit && exitStyle && exitStyle.display !== 'none'
        && exitStyle.visibility !== 'hidden' && !exit.hidden
        && exitRect && exitRect.width > 0 && exitRect.height > 0),
      exitRect: exitRect ? {
        top: Math.round(exitRect.top), bottom: Math.round(exitRect.bottom),
        left: Math.round(exitRect.left), right: Math.round(exitRect.right),
      } : null,
      toolbarTop: toolbarRect ? Math.round(toolbarRect.top) : null,
      turnHit: Boolean(turn && hit && (turn === hit || turn.contains(hit))),
    };
  }).catch(() => null);
  if (!pseudo) reportFailure(matrix, '伪全屏: 无法进入兜底布局');
  else {
    if (!pseudo.screenClass) reportFailure(matrix, '伪全屏: 未设置 is-pseudo-fullscreen');
    if (!pseudo.titleHidden) reportFailure(matrix, '伪全屏: 标题栏未隐藏');
    if (!pseudo.exitVisible) reportFailure(matrix, '伪全屏: 退出全屏按钮不可见');
    if (!pseudo.turnHit) reportFailure(matrix, '伪全屏: “下一页”按钮中心被其他控件遮挡');
    if (spec.width === 375 || spec.width === 812) {
      if (pseudo.exitRect && pseudo.toolbarTop != null && pseudo.exitRect.bottom > pseudo.toolbarTop) {
        reportFailure(matrix, '伪全屏: 退出全屏按钮压住工具栏（exit bottom '
          + pseudo.exitRect.bottom + ' > toolbar top ' + pseudo.toolbarTop + '）');
      }
    }
  }
  await readerScreenshot(page, spec, 'pseudo');
  await page.evaluate(() => {
    const screen = document.querySelector('.reader-screen');
    if (screen) screen.classList.remove('is-pseudo-fullscreen');
    const exit = document.querySelector('.reader-fullscreen-exit');
    if (exit) exit.hidden = true;
  }).catch(() => {});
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
    const liveBeforeBg = await epubBackground(liveReader);
    await page.evaluate(() => { location.hash = 'settings'; });
    await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '设置',
      null, { timeout: 15000 });
    await page.locator('[data-appearance="' + other + '"]').click();
    await liveReader.waitForFunction(mode => document.documentElement.dataset.mode === mode, other,
      { timeout: 8000 }).catch(() => {});
    await liveReader.waitForFunction(previous => {
      const view = document.querySelector('foliate-view');
      for (const { doc } of view?.renderer?.getContents?.() ?? []) {
        const value = getComputedStyle(doc.body).backgroundColor;
        if (value) return value !== previous;
      }
      return false;
    }, liveBeforeBg, { timeout: 8000 }).catch(() => {});
    const liveAfter = await liveReader.evaluate(() => document.documentElement.dataset.mode || '');
    const liveAfterBg = await epubBackground(liveReader);
    if (liveBefore !== beforeMode) {
      reportFailure(matrix, '实时主题: 阅读页初始模式异常（' + liveBefore + '）');
    }
    if (liveAfter !== other) {
      reportFailure(matrix, '实时主题: 阅读页 data-mode 未同步（' + liveBefore + ' -> ' + liveAfter + '）');
    }
    if (!liveBeforeBg || !liveAfterBg || liveAfterBg === liveBeforeBg) {
      reportFailure(matrix, '实时主题: EPUB iframe 背景未刷新（' + liveBeforeBg + ' -> ' + liveAfterBg + '）');
    } else {
      console.log('实时主题同步通过: ' + matrix.label + '（' + beforeMode + ' -> ' + other + '）');
    }
  } finally {
    await liveReader.close().catch(() => {});
    // Restore the original mode for later assertions in this matrix.
    await page.evaluate(() => { location.hash = 'settings'; });
    await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '设置',
      null, { timeout: 15000 }).catch(() => {});
    await page.locator('[data-appearance="' + spec.mode + '"]').click().catch(() => {});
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
  const context = await browser.newContext({ viewport: { width: spec.width, height: spec.height } });
  const page = await context.newPage();
  page.on('console', message => {
    if (message.type() === 'error') errors.push('console: ' + message.text());
  });
  page.on('pageerror', error => errors.push('pageerror: ' + (error.stack || error.message)));
  try {
    await page.addInitScript(seedDatabase, seedPayload);
    await page.goto(spec.base + '/__seed', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => sessionStorage.getItem('__zhiyuAuditSeeded') === '1',
      null, { timeout: 15000 });
    await page.goto(spec.base + '/?ui=' + spec.ui + '&mode=' + spec.mode, { waitUntil: 'load' });
    await page.locator('#content h1').waitFor({ timeout: 15000 });

    await page.setInputFiles('#import-file', readerFixtures);
    await page.waitForFunction(() => /已导入/.test(document.getElementById('toast')?.textContent || ''),
      null, { timeout: 20000 });
    await page.evaluate(() => { location.hash = 'library'; });
    await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '资料库',
      null, { timeout: 15000 });
    const ids = await page.evaluate(() => {
      const found = {};
      for (const anchor of document.querySelectorAll('#content a[href^="#resource/"]')) {
        const id = decodeURIComponent(anchor.getAttribute('href').slice('#resource/'.length));
        const title = anchor.textContent || '';
        if (/阅读测试/.test(title)) found.pdf = id;
        if (/电子书测试/.test(title)) found.epub = id;
        if (/损坏测试/.test(title)) found.corrupt = id;
      }
      return found;
    });
    if (!ids.pdf || !ids.epub) throw new Error('未找到导入的 PDF 或 EPUB 资料');

    const readerUrl = id => spec.base + '/?ui=' + spec.ui + '&mode=' + spec.mode
      + '#reader/' + encodeURIComponent(id);

    // PDF: direct hash route, no popup.
    await page.goto(readerUrl(ids.pdf), { waitUntil: 'load' });
    await page.locator('.reader-screen').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => {
      const canvas = document.querySelector('.reader canvas');
      return canvas && canvas.width > 0 && canvas.height > 0;
    }, null, { timeout: 30000 });
    const pdf = await assertReaderState(page, matrix, 'PDF', spec);
    if (!pdf.canvas || pdf.canvas.width <= 0 || pdf.canvas.height <= 0) {
      reportFailure(matrix, 'PDF 画布尺寸无效 ' + JSON.stringify(pdf.canvas));
    } else if (!(pdf.canvas.cssWidth > 0 && pdf.canvas.cssWidth <= pdf.canvas.readerWidth + 1)) {
      reportFailure(matrix, 'PDF 画布 CSS 宽度超出阅读区（' + pdf.canvas.cssWidth + ' / '
        + pdf.canvas.readerWidth + '）');
    }
    await readerScreenshot(page, spec, 'pdf');

    // EPUB: direct hash route, wait for rendered text.
    await page.goto(readerUrl(ids.epub), { waitUntil: 'load' });
    await waitForReaderBook(page);
    const epub = await assertReaderState(page, matrix, 'EPUB', spec);
    if (!epub.epubText) reportFailure(matrix, 'EPUB 未渲染出文字');
    await readerScreenshot(page, spec, 'epub');

    if (spec.width <= 700 || spec.height < spec.width) {
      await assertMorePanel(page, matrix, spec);
    }
    await assertFullscreen(page, matrix, spec);

    const key = spec.ui + '-' + spec.width;
    const samples = readerPaperSamples.get(key) || {};
    samples[spec.mode] = epub.epubBg;
    readerPaperSamples.set(key, samples);

    // Switch theme from Settings and confirm the EPUB iframe styles re-apply.
    const other = spec.mode === 'dark' ? 'light' : 'dark';
    await page.evaluate(() => { location.hash = 'settings'; });
    await page.waitForFunction(() => document.querySelector('#content h1')?.textContent?.trim() === '设置',
      null, { timeout: 15000 });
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

    // One corrupt-PDF error-path shot.
    if (!errorShotDone && ids.corrupt) {
      errorShotDone = true;
      await assertReaderError(page, matrix, spec, ids.corrupt);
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
console.log('外观交互: md3-light, md3-dark, winui-light, winui-dark');
console.log('断言: 空提示隐藏、导航布局（<600 底部栏 / ≥600 80px 导轨）、横向溢出');
console.log('阅读断言: 侧栏隐藏、铺满视口、无横向溢出、PDF 画布尺寸/CSS 宽度、EPUB 文字、深浅纸面、'
  + '设置切换与跨页实时同步、原生/伪全屏命中与退出按钮层级、更多面板（触发命中/短宽指针关闭）、损坏 PDF 错误提示');
for (const warning of warnings) console.warn('WARN ' + warning);
if (failures.length) {
  console.error('结果: 失败（' + failures.length + ' 项）');
  for (const failure of failures) console.error('- ' + failure);
  process.exitCode = 1;
} else {
  console.log('结果: 通过（' + (matrices.length + readerMatrices.length) + ' 个矩阵）');
}
