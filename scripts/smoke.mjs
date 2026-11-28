import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium, _android, _electron } from 'playwright-core';
import { strToU8, zipSync } from 'fflate';
import initSqlJs from 'sql.js';
import { importApkg } from '../src/anki.js';

const reviewText = '浏览器测试卡片';
const pdfText = 'A test for PDF.js';
const packageName = process.platform === 'win32' ? '知屿.exe' : 'electron';
const scratch = await mkdtemp(join(tmpdir(), 'zhiyu-smoke-'));
const requests = [];
const transcriptions = [];
console.log('Evidence directory: ' + scratch);
const mimeTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.wasm': 'application/wasm', '.pdf': 'application/pdf',
};
const server = createServer(async (request, response) => {
  if (request.url === '/favicon.ico') { response.writeHead(204).end(); return; }
  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    }).end();
    return;
  }
  if (request.url === '/v1/chat/completions') {
    let body = '';
    for await (const chunk of request) body += chunk;
    const json = JSON.parse(body);
    requests.push(json);
    const instruction = json.messages.at(-1).content;
    const content = instruction.includes('JSON')
      ? '[{"front":"关键概念？","back":"间隔复习"}]'
      : '章节总结：间隔复习可以帮助记忆。';
    response.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    response.end(JSON.stringify({ choices: [{ message: { content } }] }));
    return;
  }
  if (request.url === '/v1/audio/transcriptions') {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    transcriptions.push(Buffer.concat(chunks).toString('latin1'));
    response.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    response.end(JSON.stringify({ text: '语音接口返回的视频逐字稿' }));
    return;
  }
  try {
    const path = new URL(request.url, 'http://127.0.0.1').pathname;
    const root = resolve('dist');
    const target = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    if (!target.startsWith(root) || !path.startsWith('/')) throw new Error('Invalid path');
    const data = await readFile(target);
    response.writeHead(200, { 'Content-Type': mimeTypes[extname(target)] || 'application/octet-stream' });
    response.end(data);
  } catch { response.writeHead(404).end(); }
});

function pdfFixture() {
  // Two pages so the reader can prove continuous placeholders, page jumps,
  // per-page bookmarks and full-text search results across pages.
  const streams = [
    'BT /F1 20 Tf 72 690 Td (' + pdfText + ') Tj ET',
    'BT /F1 20 Tf 72 690 Td (A test for PDF.js second page) Tj ET',
  ];
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + streams[0].length + ' >>\nstream\n' + streams[0] + '\nendstream',
    '<< /Length ' + streams[1].length + ' >>\nstream\n' + streams[1] + '\nendstream',
  ];
  let file = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = file.length;
    file += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  const xref = file.length;
  file += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' + offsets.join('')
    + 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(file);
}

function epubFixture() {
  const chapter = text => '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>测试</title></head><body><h1>' + text
    + '</h1><p>间隔复习可以帮助记忆。</p></body></html>';
  const entries = {
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'book.opf': '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:zhiyu-smoke</dc:identifier><dc:title>学习样本</dc:title><dc:creator>测试作者</dc:creator><dc:language>zh-CN</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="cover" href="cover.svg" media-type="image/svg+xml" properties="cover-image"/><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
    'nav.xhtml': '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><ol><li><a href="a.xhtml">第一章</a></li><li><a href="b.xhtml">第二章</a></li></ol></nav></body></html>',
    'cover.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="#6750a4"/><text x="150" y="230" fill="#fff" font-size="28" text-anchor="middle">学习样本</text></svg>',
    'a.xhtml': chapter('第一章正文'),
    'b.xhtml': chapter('第二章正文'),
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(entries).map(([key, body]) => [key, strToU8(body)]))));
}

function sampleVideo(extension) {
  try {
    const output = join(scratch, 'video.' + extension);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i',
      'color=c=green:s=320x180:r=15:d=8', '-c:v',
      extension === 'mp4' ? 'libx264' : 'libvpx-vp9', output], { windowsHide: true });
    return readFileSync(output);
  } catch {
    if (!process.env.ZHIYU_SKIP_VIDEO) throw new Error('此检查需要 PATH 中的 FFmpeg');
    return null;
  }
}

async function upload(page, destination, trigger, input, files) {
  if (destination === 'android') {
    await page.locator(input).evaluate((element, entries) => {
      const transfer = new DataTransfer();
      for (const entry of entries) {
        const bytes = Uint8Array.from(atob(entry.bytes), char => char.charCodeAt(0));
        transfer.items.add(new File([bytes], entry.name, { type: entry.type }));
      }
      element.files = transfer.files;
      element.dispatchEvent(new Event('change', { bubbles: true }));
    }, files.map(file => ({ name: file.name, type: file.mimeType, bytes: file.buffer.toString('base64') })));
    return;
  }
  const chooser = page.waitForEvent('filechooser');
  await trigger.click();
  await (await chooser).setFiles(files);
}

async function browse(page, destination) {
  console.log('Verifying ' + destination);
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', error => {
    errors.push(error.message);
    console.error('Page error:', error.stack || error.message);
  });
  page.on('console', message => {
    if (message.type() === 'error') console.error('Console:', message.text());
  });
  const heading = label => page.getByRole('heading', { name: label, exact: true });
  const headingOn = (target, label) => target.getByRole('heading', { name: label, exact: true });
  async function openResourceReader(name, kind) {
    await page.getByRole('navigation').getByRole('link', { name: '资料库' }).click();
    const link = page.getByRole('link', { name });
    await link.waitFor();
    await link.click();
    await page.locator('.detail-page').waitFor();
    const cta = page.locator('.detail-actions [data-command="open"]');
    await cta.waitFor();
    const separateWindow = destination !== 'android'
      && await page.evaluate(() => !matchMedia('(max-width: 700px)').matches);
    let readerPage = page;
    if (separateWindow) {
      const opened = destination === 'electron'
        ? app.waitForEvent('window')
        : page.waitForEvent('popup');
      await cta.click();
      readerPage = await opened;
      readerPage.on('pageerror', error => {
        errors.push(error.message);
        console.error('Reader page error:', error.stack || error.message);
      });
      readerPage.on('console', message => {
        if (message.type() === 'error') console.error('Reader console:', message.text());
      });
      await readerPage.waitForLoadState('domcontentloaded');
    } else {
      await cta.click();
    }
    await readerPage.locator('.reader-screen').waitFor();
    if (kind === 'book') await readerPage.locator('foliate-view').waitFor();
    if (kind === 'pdf') await readerPage.locator('.pdf-pages').waitFor();
    if (separateWindow) {
      assert.match(await readerPage.evaluate(() => location.hash), /^#reader\//,
        '桌面阅读器应打开独立的 #reader 窗口');
    }
    return readerPage;
  }
  async function closeReader(readerPage) {
    if (readerPage !== page) await readerPage.close();
  }
  // 阅读器外壳默认自动隐藏上下栏；鼠标移到上边缘（或手机点书页中央）唤出。
  async function revealChrome(target, { tap = false } = {}) {
    if (tap) {
      const hidden = await target.evaluate(() =>
        document.querySelector('.reader-screen')?.dataset.chrome !== 'visible');
      if (hidden) {
        const box = await target.locator('.reader-stage').boundingBox();
        if (box) await target.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      }
    }
    const width = await target.evaluate(() => innerWidth);
    await target.mouse.move(Math.round(width / 2), 12);
    await target.waitForFunction(() =>
      document.querySelector('.reader-screen')?.dataset.chrome === 'visible');
  }
  function navTrigger(target) {
    return target.locator('.reader-actions [data-reader-action="nav"]');
  }
  async function readerPanel(target, name) {
    const panel = target.locator('[data-reader-panel="' + name + '"]');
    if (await panel.isVisible()) return panel;
    // 模态/手机 sheet 打开时遮罩会盖住顶栏按钮，先关掉另一个面板。
    for (const other of ['nav', 'settings']) {
      if (other === name) continue;
      if (await target.locator('[data-reader-panel="' + other + '"]').isVisible()) {
        await closeReaderPanel(target, other);
      }
    }
    await revealChrome(target);
    if (name === 'nav') await navTrigger(target).click();
    else await target.locator('[data-reader-action="settings"]').click();
    await panel.waitFor({ state: 'visible' });
    return panel;
  }
  async function readerTab(target, name, tab) {
    const panel = await readerPanel(target, name);
    const button = panel.locator('[data-reader-tab="' + tab + '"]');
    if (await button.getAttribute('aria-selected') !== 'true') await button.click();
    await panel.locator('[data-reader-tab="' + tab + '"][aria-selected="true"]').waitFor();
    return panel;
  }
  async function closeReaderPanel(target, name) {
    const panel = target.locator('[data-reader-panel="' + name + '"]');
    if (!(await panel.isVisible())) return;
    await panel.locator('.reader-panel-close').click();
    await panel.waitFor({ state: 'hidden' });
  }
  async function waitReaderReady(target) {
    await target.waitForFunction(() => Boolean(document.querySelector('.reader-status')?.hidden));
  }
  async function waitBookText(target, text) {
    await target.waitForFunction(needle => document.querySelector('foliate-view')?.renderer?.getContents()
      .some(({ doc }) => doc.body?.textContent?.includes(needle)), text);
  }
  async function checkAndroidBookTap(target) {
    const states = await target.evaluate(() => {
      const { doc } = document.querySelector('foliate-view').renderer.getContents()[0];
      const screen = document.querySelector('.reader-screen');
      const frame = doc.defaultView.frameElement;
      const x = Math.round(frame.clientWidth / 2);
      const y = Math.round(frame.clientHeight / 2);
      const states = [screen.dataset.chrome === 'visible'];
      for (let index = 0; index < 2; index++) {
        const touch = new Touch({ identifier: index, target: doc.body, clientX: x, clientY: y });
        doc.body.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [touch], changedTouches: [touch] }));
        doc.body.dispatchEvent(new TouchEvent('touchend', { bubbles: true, changedTouches: [touch] }));
        states.push(screen.dataset.chrome === 'visible');
        doc.body.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y, detail: 1 }));
        states.push(screen.dataset.chrome === 'visible');
      }
      const start = new Touch({ identifier: 2, target: doc.body, clientX: 1, clientY: y });
      const end = new Touch({ identifier: 2, target: doc.body, clientX: x, clientY: y });
      doc.body.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [start], changedTouches: [start] }));
      doc.body.dispatchEvent(new TouchEvent('touchend', { bubbles: true, changedTouches: [end] }));
      states.push(screen.dataset.chrome === 'visible');
      doc.body.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y, detail: 1 }));
      states.push(screen.dataset.chrome === 'visible');
      doc.body.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y, detail: 1 }));
      return states;
    });
    const [initial] = states;
    assert.deepEqual(states, [initial, !initial, !initial, initial, initial, initial, !initial],
      '电子书应为已处理的轻点去重，并保留未处理触摸的点击回退');
  }
  async function waitBookChapter(target, chapter) {
    await target.waitForFunction(label =>
      (document.querySelector('[data-reader-chapter]')?.textContent || '').includes(label), chapter);
  }
  // 高亮 overlay：Foliate 的 Overlayer.highlight 给 <g> 设置 fill=rgba(250, 204, 21, …)，
  // 高亮+笔记时会包一层无 fill 的 <g>，因此同时检查后代 <g> 的属性/内联/计算样式。
  async function waitHighlightOverlay(target) {
    await target.waitForFunction(() => {
      const view = document.querySelector('foliate-view');
      const contents = view?.renderer?.getContents?.() || [];
      const isYellow = value => {
        const text = String(value || '');
        return /250[\s,]+204[\s,]+21/.test(text) || /rgba\(\s*250\b/.test(text);
      };
      return contents.some(({ overlayer }) => {
        const svg = overlayer?.element;
        if (!svg) return false;
        return [...svg.querySelectorAll('g')].some(group => {
          if (isYellow(group.getAttribute('fill')) || isYellow(group.style?.fill)) return true;
          try { return isYellow(getComputedStyle(group).fill); } catch { return false; }
        });
      });
    });
  }
  // waitForFunction 会在 Promise resolve（即使值为 false）时直接返回，
  // 因此 IndexedDB 这类异步断言必须自己在 Node 侧轮询。
  async function waitForIdb(target, probe, arg, message) {
    const deadline = Date.now() + 15000;
    for (;;) {
      if (await target.evaluate(probe, arg)) return;
      if (Date.now() > deadline) throw new Error(message);
      await target.waitForTimeout(100);
    }
  }
  const readerResourceId = target =>
    target.evaluate(() => decodeURIComponent(location.hash.split('/').at(-1)));
  // 在 foliate-view 当前 iframe 内用 Range 选中一段正文并触发 selectionchange，
  // 让 book-selection.js 生成 CFI 并显示选区菜单。
  async function selectBookParagraph(target, sectionText, paragraphText) {
    await target.evaluate(({ section, paragraph }) => {
      const view = document.querySelector('foliate-view');
      const contents = view?.renderer?.getContents?.() || [];
      const content = contents.find(item => item?.doc?.body?.textContent?.includes(section)) || contents[0];
      const doc = content?.doc;
      if (!doc) throw new Error('书页选区测试找不到当前 iframe');
      const blocks = [...doc.querySelectorAll('p, h1, h2, li, blockquote')];
      const node = blocks.find(element => element.textContent.includes(paragraph))
        || blocks.find(element => (element.textContent || '').trim().length > 4)
        || doc.body;
      const range = doc.createRange();
      range.selectNodeContents(node);
      const selection = doc.getSelection();
      if (!selection) throw new Error('书页选区测试无法访问 Selection');
      selection.removeAllRanges();
      selection.addRange(range);
      const SelectionEvent = doc.defaultView?.Event || Event;
      doc.dispatchEvent(new SelectionEvent('selectionchange'));
    }, { section: sectionText, paragraph: paragraphText });
    const menu = target.locator('.reader-selection-menu');
    await menu.waitFor({ state: 'visible' });
    return menu;
  }
  // 等 annotations store 里出现指定类型的记录（DB v2 resourceId 索引）。
  async function waitAnnotations(target, resourceId, types) {
    await waitForIdb(target, ({ resourceId: id, wanted }) => new Promise(resolve => {
      const open = indexedDB.open('zhiyu');
      open.onsuccess = () => {
        const db = open.result;
        let request;
        try {
          request = db.transaction('annotations').objectStore('annotations')
            .index('resourceId').getAll(id);
        } catch { db.close(); resolve(false); return; }
        request.onsuccess = () => {
          const records = Array.isArray(request.result) ? request.result : [];
          resolve(wanted.every(type => records.some(record => record.type === type)));
          db.close();
        };
        request.onerror = () => { resolve(false); db.close(); };
      };
      open.onerror = () => resolve(false);
    }), { resourceId, wanted: types }, '等待标注写入 IndexedDB 超时');
  }
  if (destination === 'browser') await page.goto(base);
  await heading('学习总览').waitFor();
  if (destination === 'browser') {
    for (const [width, height] of [[1280, 800], [768, 900], [375, 812]]) {
      await page.setViewportSize({ width, height });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '横向溢出 ' + width);
      await page.screenshot({ path: join(scratch, 'home-' + width + '.png') });
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  const extension = destination === 'android' ? 'mp4' : 'webm';
  const video = sampleVideo(extension);
  const files = [
    { name: '阅读测试.pdf', mimeType: 'application/pdf', buffer: pdfFixture() },
    { name: '电子书测试.epub', mimeType: 'application/epub+zip', buffer: epubFixture() },
  ];
  const kindle = process.env.ZHIYU_KINDLE_FIXTURES;
  if (kindle) {
    for (const extension of ['mobi', 'azw3']) {
      files.push({
        name: extension + '-alice.' + extension,
        mimeType: 'application/octet-stream',
        buffer: await readFile(join(kindle, 'alice.' + extension)),
      });
    }
  }
  if (video) files.push(
    { name: '视频测试.' + extension, mimeType: 'video/' + extension, buffer: video },
    { name: '语音转写测试.' + extension, mimeType: 'video/' + extension, buffer: video },
  );
  await upload(page, destination, page.getByRole('button', { name: '导入资料', exact: true }), '#import-file', files);
  await page.locator('.hero [data-detail]').waitFor();
  await page.locator('.hero [data-detail]').click();
  await page.locator('.detail-page').waitFor();
  await page.locator('.detail-top [data-command="back"]').click();
  await heading('学习总览').waitFor();
  await page.getByRole('navigation').getByRole('link', { name: '资料库' }).click();
  await page.getByRole('link', { name: /阅读测试/ }).waitFor();
  await page.waitForFunction(() => {
    const image = document.querySelector('.cover-frame[data-kind="pdf"] .cover-img');
    return image && image.naturalWidth > 0;
  }, null, { timeout: 30000 });
  await page.waitForFunction(() => {
    const image = document.querySelector('.cover-frame[data-kind="book"] .cover-img');
    return image && image.naturalWidth > 0;
  }, null, { timeout: 30000 });
  if (video) {
    await page.waitForFunction(() => {
      const image = document.querySelector('.cover-frame[data-kind="video"] .cover-img');
      return image && image.naturalWidth > 0;
    }, null, { timeout: 30000 });
  }
  await page.getByRole('link', { name: /阅读测试/ }).click();
  await page.locator('.detail-page').waitFor();
  assert.match(await page.locator('.detail-info h1').textContent(), /阅读测试/);
  await page.locator('.detail-top [data-command="back"]').click();
  await heading('资料库').waitFor();
  await page.getByRole('button', { name: '列表视图' }).click();
  await page.locator('#resource-list.is-list').waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('zhiyu:library-view')).mode), 'list');
  await page.getByRole('button', { name: '网格视图' }).click();
  await page.locator('#resource-list.cover-grid:not(.is-list)').waitFor();
  await page.getByLabel('排序方式').selectOption('title');
  const sortedTitles = await page.locator('.cover-title').allTextContents();
  assert.deepEqual(sortedTitles, [...sortedTitles].sort((a, b) => a.localeCompare(b, 'zh-CN')));
  await page.getByLabel('排序方式').selectOption('recent');
  await page.getByRole('link', { name: /电子书测试/ }).click();
  await page.locator('.detail-page').waitFor();
  assert.equal((await page.locator('.detail-author').textContent()).trim(), '测试作者');
  await page.locator('.detail-top [data-command="back"]').click();
  await heading('资料库').waitFor();
  let readerPage = await openResourceReader(/阅读测试/, 'pdf');
  await waitReaderReady(readerPage);
  await readerPage.waitForFunction(() => /第 \d+ \/ 2 页/.test(
    document.querySelector('[data-reader-page]')?.textContent || ''));
  assert.equal(await readerPage.locator('.pdf-page').count(), 2, 'PDF 连续模式应有两页占位');
  await readerPage.locator('.pdf-page[data-page="1"] canvas').waitFor();
  async function checkPdfZoom() {
    const pdfWidth = () => readerPage.locator('.pdf-page[data-page="1"]').evaluate(node => node.offsetWidth);
    const initialPdfWidth = await pdfWidth();
    const waitPdfWidth = (operator, width) => readerPage.waitForFunction(({ operator, width }) => {
      const actual = document.querySelector('.pdf-page[data-page="1"]')?.offsetWidth;
      return operator === 'greater' ? actual > width : actual === width;
    }, { operator, width });
    if (destination === 'android') {
      const continuation = await readerPage.locator('.reader-pdf-scroll').evaluate(scroll => {
        const rect = scroll.getBoundingClientRect();
        const touch = (identifier, dx) => new Touch({
          identifier, target: scroll, clientX: rect.left + rect.width / 2 + dx,
          clientY: rect.top + rect.height / 2,
        });
        const dispatch = (type, touches) => scroll.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches }));
        const first = touch(0, -40);
        dispatch('touchstart', [first, touch(1, 40)]);
        dispatch('touchend', [first]);
        const singleFingerAllowed = dispatch('touchmove', [first]);
        dispatch('touchstart', [first, touch(2, 40)]);
        dispatch('touchmove', [first, touch(2, 60)]);
        const pinchRestarted = Boolean(scroll.querySelector('.pdf-pages').style.transform);
        dispatch('touchcancel', []);
        return { singleFingerAllowed, pinchRestarted };
      });
      assert.deepEqual(continuation, { singleFingerAllowed: true, pinchRestarted: true });
      const cdp = await readerPage.context().newCDPSession(readerPage);
      const box = await readerPage.locator('.reader-pdf-scroll').boundingBox();
      const points = distance => [-1, 1].map((direction, id) => ({
        id, x: Math.round(box.x + box.width / 2),
        y: Math.round(box.y + box.height / 2) + direction * distance / 2,
      }));
      const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      try {
        for (const [from, to] of [[80, 120], [120, 80]]) {
          await touch('touchStart', points(from));
          for (const distance of [(from + to) / 2, to]) {
            await touch('touchMove', points(distance));
            await readerPage.waitForFunction(scale => {
              const transform = document.querySelector('.pdf-pages')?.style.transform;
              return Boolean(transform) && Math.abs(new DOMMatrix(transform).a - scale) < 0.001;
            }, distance / from);
          }
          const beforeCommit = await pdfWidth();
          await touch('touchEnd', []);
          await waitPdfWidth(to > from ? 'greater' : 'equal', initialPdfWidth);
          await readerPage.waitForFunction(() => !document.querySelector('.pdf-pages')?.style.transform);
          if (to > from) assert.equal(beforeCommit, initialPdfWidth, '预览期间不应重排页面');
        }
      } finally {
        await cdp.detach();
      }
    } else {
      const box = await readerPage.locator('.reader-pdf-scroll').boundingBox();
      const firstPage = readerPage.locator('.pdf-page[data-page="1"]');
      const canvas = firstPage.locator('canvas');
      await canvas.waitFor();
      const bitmapWidth = await canvas.evaluate(node => node.width);
      await readerPage.evaluate(() => {
        const pages = document.querySelector('.pdf-pages');
        window.pdfZoomBlankFrames = 0;
        const check = () => {
          const canvas = pages.querySelector('.pdf-page[data-page="1"] canvas');
          if (!canvas?.width || !canvas.height) window.pdfZoomBlankFrames++;
        };
        const observer = new MutationObserver(check);
        observer.observe(pages, { childList: true, subtree: true });
        window.stopPdfZoomCheck = () => {
          observer.disconnect();
          return window.pdfZoomBlankFrames;
        };
      });
      const waitBitmap = (operator, width) => readerPage.waitForFunction(({ operator, width }) => {
        const actual = document.querySelector('.pdf-page[data-page="1"] canvas')?.width;
        return operator === 'greater' ? actual > width : actual === width;
      }, { operator, width });
      const unchanged = await firstPage.evaluate(page => {
        const scroll = page.closest('.reader-pdf-scroll');
        const rect = scroll.getBoundingClientRect();
        const before = page.querySelector('canvas');
        const initialWidth = page.offsetWidth;
        for (const deltaY of [-100, -100]) {
          scroll.dispatchEvent(new WheelEvent('wheel', {
            ctrlKey: true, deltaY, cancelable: true,
            clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
          }));
        }
        return page.offsetWidth === initialWidth && page.querySelector('canvas') === before;
      });
      assert.ok(unchanged, '同批滚轮输入应保留原布局和画布');
      await waitPdfWidth('greater', initialPdfWidth);
      await waitBitmap('greater', bitmapWidth);
      assert.ok(Math.abs(await pdfWidth() - initialPdfWidth * 1.2) <= 2,
        '同批两次滚轮放大应都计入最终尺寸');
      await readerPage.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await readerPage.keyboard.down('Control');
      try {
        await readerPage.mouse.wheel(0, 100);
        await readerPage.mouse.wheel(0, 100);
        await waitPdfWidth('equal', initialPdfWidth);
        await waitBitmap('equal', bitmapWidth);
      } finally {
        await readerPage.keyboard.up('Control');
      }
      assert.equal(await readerPage.evaluate(() => window.stopPdfZoomCheck()), 0,
        'PDF 放大和缩小期间应持续显示页面画布');
    }
  }
  await checkPdfZoom();
  const layoutSettings = await readerTab(readerPage, 'settings', 'page');
  await layoutSettings.getByRole('button', { name: '单页', exact: true }).click();
  await closeReaderPanel(readerPage, 'settings');
  await readerPage.locator('.reader-pdf-scroll[data-pdf-mode="single"] .pdf-page canvas').waitFor();
  assert.equal(await readerPage.locator('.pdf-page').count(), 1);
  await checkPdfZoom();
  await readerTab(readerPage, 'settings', 'page');
  if (destination === 'browser') {
    await readerPage.evaluate(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (...args) {
        const page = document.querySelector('.pdf-page[data-page="2"]');
        if (this.getAttribute('aria-label') === '第 2 页'
          && page?.offsetWidth === (window.pdfPageFailureWidth ??= page?.offsetWidth)) {
          window.pdfPageRenderFailed = true;
          throw new Error('PDF 第二页渲染失败测试');
        }
        return getContext.apply(this, args);
      };
      window.restorePdfCanvasContext = () => { HTMLCanvasElement.prototype.getContext = getContext; };
    });
  }
  await layoutSettings.getByRole('button', { name: '连续滚动', exact: true }).click();
  if (destination === 'browser') {
    await readerPage.waitForFunction(() => window.pdfPageRenderFailed);
    const secondPage = readerPage.locator('.pdf-page[data-page="2"]');
    assert.equal(await secondPage.locator('canvas').count(), 0);
    const initialWidth = await secondPage.evaluate(node => node.offsetWidth);
    const wheel = deltaY => readerPage.locator('.reader-pdf-scroll').dispatchEvent('wheel', {
      bubbles: true, cancelable: true, ctrlKey: true, deltaY,
    });
    try {
      await wheel(-100);
      await secondPage.locator('canvas').waitFor({ timeout: 5000 });
    } finally {
      await readerPage.evaluate(() => window.restorePdfCanvasContext());
    }
    await wheel(100);
    await readerPage.waitForFunction(width =>
      document.querySelector('.pdf-page[data-page="2"]')?.offsetWidth === width, initialWidth);
  }
  await closeReaderPanel(readerPage, 'settings');
  assert.ok(await readerPage.evaluate(() => {
    const screen = document.querySelector('.reader-screen')?.getBoundingClientRect();
    return screen && Math.abs(screen.width - innerWidth) < 2 && Math.abs(screen.height - innerHeight) < 2
      && getComputedStyle(document.querySelector('.sidebar')).display === 'none';
  }), '阅读界面未占满窗口或仍显示应用侧栏');
  // 书签：顶栏按钮 -> 导航面板书签 tab。
  await revealChrome(readerPage);
  await readerPage.locator('.reader-actions [data-reader-action="bookmark"]').click();
  await readerPage.waitForFunction(() =>
    document.querySelector('.reader-bookmark')?.getAttribute('aria-pressed') === 'true');
  let readerNav = await readerTab(readerPage, 'nav', 'bookmarks');
  await readerNav.locator('.pdf-bookmark-row').first().waitFor();
  assert.match(await readerNav.locator('.pdf-bookmark-row').first().textContent(), /第 1 页/);
  // 页码跳转：设置面板 -> 页面 tab -> 跳到第 2 页。
  let readerSettings = await readerTab(readerPage, 'settings', 'page');
  await readerSettings.getByLabel('跳转到 PDF 页码').fill('2');
  const jumpButton = readerSettings.getByRole('button', { name: '跳转', exact: true });
  if (destination === 'android') await jumpButton.click();
  else {
    const committedBeforeJump = await jumpButton.evaluate(button => {
      const scroll = document.querySelector('.reader-pdf-scroll');
      const page = scroll.querySelector('.pdf-page[data-page="1"]');
      const initialWidth = page.offsetWidth;
      const rect = scroll.getBoundingClientRect();
      scroll.dispatchEvent(new WheelEvent('wheel', {
        ctrlKey: true, deltaY: -100, cancelable: true,
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
      }));
      button.click();
      return page.offsetWidth > initialWidth;
    });
    assert.ok(committedBeforeJump, '跳页前应提交尚未结束的滚轮缩放');
  }
  await readerPage.waitForFunction(() =>
    (document.querySelector('[data-reader-page]')?.textContent || '').includes('第 2 / 2 页'));
  await readerPage.locator('.pdf-page[data-page="2"] canvas').waitFor();
  assert.equal((await readerPage.locator('[data-reader-percent]').textContent()).trim(), '100%');
  // 全文搜索：结果分页列出，点击第一条跳回第 1 页。
  readerNav = await readerTab(readerPage, 'nav', 'toc');
  await readerNav.getByLabel('搜索 PDF 全文').fill('A test');
  await readerNav.getByLabel('搜索 PDF 全文').press('Enter');
  await readerNav.locator('.pdf-search-summary').waitFor();
  assert.match(await readerNav.locator('.pdf-search-summary').textContent(), /共 2 处/);
  await readerNav.locator('.pdf-search-match').first().click();
  await readerPage.waitForFunction(() =>
    (document.querySelector('[data-reader-page]')?.textContent || '').includes('第 1 / 2 页'));
  // 先确认第 1 页已写入 resources.position，避免 reload 时恢复成第 2 页。
  const pdfResourceId = await readerResourceId(readerPage);
  await waitForIdb(readerPage, id => new Promise(resolve => {
    const open = indexedDB.open('zhiyu');
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction('resources').objectStore('resources').get(id);
      request.onsuccess = () => { resolve(Number(request.result?.position) === 1); db.close(); };
      request.onerror = () => { resolve(false); db.close(); };
    };
    open.onerror = () => resolve(false);
  }), pdfResourceId, '等待 PDF 阅读进度写入超时');
  // 重载后按页书签仍存在。
  await readerPage.reload();
  await readerPage.locator('.reader-screen').waitFor();
  await readerPage.locator('.pdf-pages').waitFor();
  await waitReaderReady(readerPage);
  await readerPage.waitForFunction(() =>
    (document.querySelector('[data-reader-page]')?.textContent || '').includes('第 1 / 2 页'));
  await readerPage.waitForFunction(() =>
    document.querySelector('.reader-bookmark')?.getAttribute('aria-pressed') === 'true');
  readerNav = await readerTab(readerPage, 'nav', 'bookmarks');
  await readerNav.locator('.pdf-bookmark-row').first().waitFor();
  // 「用 AI 学习本页」在设置面板「更多」中。
  readerSettings = await readerTab(readerPage, 'settings', 'more');
  await readerSettings.getByRole('button', { name: '用 AI 学习本页', exact: true }).click();
  await headingOn(readerPage, 'AI 工作台').waitFor();
  assert.match(await readerPage.getByLabel('章节、逐字稿或笔记').inputValue(), /A test for PDF\.js/);
  await closeReader(readerPage);

  readerPage = await openResourceReader(/电子书测试/, 'book');
  await waitReaderReady(readerPage);
  await waitBookText(readerPage, '第一章正文');
  if (destination === 'android') {
    await readerPage.waitForFunction(() => document.querySelector('.reader-screen')?.dataset.chrome !== 'visible');
    await checkAndroidBookTap(readerPage);
  }
  // 翻页：底栏下一页进入第二章。
  await revealChrome(readerPage);
  await readerPage.locator('.reader-bottombar [data-turn="1"]').click();
  await waitBookText(readerPage, '第二章正文');
  await waitBookChapter(readerPage, '第二章');
  // 目录：导航面板 -> 章节目录树，点第二章再回第一章。
  let bookNav = await readerTab(readerPage, 'nav', 'toc');
  const toc = bookNav.locator('[aria-label="章节目录"]');
  await toc.waitFor();
  await toc.getByRole('button', { name: '第二章', exact: true }).click();
  await waitBookText(readerPage, '第二章正文');
  await waitBookChapter(readerPage, '第二章');
  // 模态/底部面板在跳转后会关闭，重开目录再点第一章（docked 时幂等）。
  await readerTab(readerPage, 'nav', 'toc');
  await toc.getByRole('button', { name: '第一章', exact: true }).click();
  await waitBookText(readerPage, '第一章正文');
  await waitBookChapter(readerPage, '第一章');
  // 搜索：输入「第二章」-> 共 N 处 -> 点击搜索结果跳回第二章。
  await readerTab(readerPage, 'nav', 'toc');
  const searchInput = bookNav.getByLabel('在书中搜索');
  await searchInput.fill('第二章');
  await searchInput.press('Enter');
  await readerPage.waitForFunction(() => {
    const status = document.querySelector('[data-reader-panel="nav"] .reader-search-status');
    return /共 [1-9]\d* 处/.test(status?.textContent || '');
  });
  const searchHit = bookNav.locator('.reader-search-item').first();
  await searchHit.waitFor();
  await searchHit.click();
  await waitBookText(readerPage, '第二章正文');
  await waitBookChapter(readerPage, '第二章');
  await closeReaderPanel(readerPage, 'nav');
  // 高亮：在 foliate-view 当前 iframe 内选中段落 -> 选区菜单 -> 黄色高亮。
  const menu = await selectBookParagraph(readerPage, '第二章正文', '间隔复习可以帮助记忆。');
  await menu.locator('[data-selection-action="highlight-yellow"]').click();
  await menu.waitFor({ state: 'hidden' });
  // 黄色高亮必须真的画到书页上，而不只是写库/列表面板。
  await waitHighlightOverlay(readerPage);
  bookNav = await readerTab(readerPage, 'nav', 'highlights');
  let visiblePane = bookNav.locator('.reader-pane:not([hidden])');
  await visiblePane.locator('.reader-annotation-row').first().waitFor();
  assert.match(await visiblePane.locator('.reader-annotation-text').first().textContent(), /间隔复习/);
  // 书签：先关掉导航面板（手机/模态下遮罩会挡住顶栏），再点顶栏按钮。
  await closeReaderPanel(readerPage, 'nav');
  await revealChrome(readerPage);
  await readerPage.locator('.reader-actions [data-reader-action="bookmark"]').click();
  await readerPage.waitForFunction(() =>
    document.querySelector('.reader-bookmark')?.getAttribute('aria-pressed') === 'true');
  await readerTab(readerPage, 'nav', 'bookmarks');
  visiblePane = bookNav.locator('.reader-pane:not([hidden])');
  await visiblePane.locator('.reader-annotation-row').first().waitFor();
  assert.equal(await visiblePane.locator('.reader-annotation-row').count(), 1, '书签列表应只有一条记录');
  const resourceId = await readerResourceId(readerPage);
  await waitAnnotations(readerPage, resourceId, ['bookmark', 'highlight']);
  // 选区菜单点的是黄色，确认写入的高亮颜色与摘录。
  await waitForIdb(readerPage, id => new Promise(resolve => {
    const open = indexedDB.open('zhiyu');
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction('annotations').objectStore('annotations')
        .index('resourceId').getAll(id);
      request.onsuccess = () => {
        const highlight = (request.result || []).find(record => record.type === 'highlight');
        resolve(highlight?.color === 'yellow' && String(highlight?.excerpt || '').includes('间隔复习'));
        db.close();
      };
      request.onerror = () => { resolve(false); db.close(); };
    };
    open.onerror = () => resolve(false);
  }), resourceId, '等待黄色高亮写入超时');
  // 字体 + 布局：设置面板即时应用，并写入单文件覆盖（layout 而不是旧 mode）。
  let bookSettings = await readerTab(readerPage, 'settings', 'font');
  await bookSettings.getByLabel('阅读字体').selectOption('kai');
  await bookSettings.getByRole('button', { name: '增大字号' }).click();
  const fontLabel = await bookSettings.locator('[aria-label="当前字号"]').textContent();
  const fontSize = Number(fontLabel.match(/\d+/)?.[0]);
  assert.ok(Number.isFinite(fontSize) && fontSize >= 15 && fontSize <= 32, '字号未在有效范围内：' + fontLabel);
  await readerPage.waitForFunction(size => document.querySelector('foliate-view')?.renderer?.getContents()
    .some(({ doc }) => getComputedStyle(doc.documentElement).fontSize === size + 'px'
      && /Kaiti|KaiTi/.test(getComputedStyle(doc.body).fontFamily)), fontSize);
  await readerTab(readerPage, 'settings', 'layout');
  await bookSettings.locator('[aria-label="阅读布局"]')
    .getByRole('button', { name: '滚动', exact: true }).click();
  await readerPage.waitForFunction(() =>
    document.querySelector('foliate-view')?.renderer?.getAttribute('flow') === 'scrolled');
  if (destination === 'android') {
    await closeReaderPanel(readerPage, 'settings');
    await checkAndroidBookTap(readerPage);
  }
  await readerPage.screenshot({ path: join(scratch, 'reader-desktop.png') });
  await waitForIdb(readerPage, ({ id, size }) => new Promise(resolve => {
    const open = indexedDB.open('zhiyu');
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction('settings').objectStore('settings').get('reader');
      request.onsuccess = () => {
        const saved = request.result?.perResource?.[id];
        resolve(saved?.fontFamily === 'kai' && saved?.fontSize === size && saved?.layout === 'scroll');
        db.close();
      };
      request.onerror = () => { resolve(false); db.close(); };
    };
    open.onerror = () => resolve(false);
  }), { id: resourceId, size: fontSize }, '等待单文件阅读设置写入超时');
  // 重载后单文件排版、标注与书签都还在（annotations store 持久化）。
  await readerPage.reload();
  await readerPage.locator('.reader-screen').waitFor();
  await readerPage.locator('foliate-view').waitFor();
  await readerPage.waitForFunction(size => document.querySelector('foliate-view')?.renderer?.getAttribute('flow')
    === 'scrolled' && document.querySelector('foliate-view')?.renderer?.getContents()
    .some(({ doc }) => getComputedStyle(doc.documentElement).fontSize === size + 'px'
      && /Kaiti|KaiTi/.test(getComputedStyle(doc.body).fontFamily)), fontSize);
  await waitReaderReady(readerPage);
  await waitAnnotations(readerPage, resourceId, ['bookmark', 'highlight']);
  // 确认恢复到第二章（高亮所在 section），且 overlay 已在页内重建。
  await waitBookText(readerPage, '第二章正文');
  await waitBookChapter(readerPage, '第二章');
  await waitHighlightOverlay(readerPage);
  bookNav = await readerTab(readerPage, 'nav', 'highlights');
  visiblePane = bookNav.locator('.reader-pane:not([hidden])');
  await visiblePane.locator('.reader-annotation-row').first().waitFor();
  assert.match(await visiblePane.locator('.reader-annotation-text').first().textContent(), /间隔复习/);
  await readerTab(readerPage, 'nav', 'bookmarks');
  visiblePane = bookNav.locator('.reader-pane:not([hidden])');
  await visiblePane.locator('.reader-annotation-row').first().waitFor();
  assert.equal(await visiblePane.locator('.reader-annotation-row').count(), 1, '重载后书签应仍然存在');
  // 更多：设为全局默认 -> 用 AI 学习本章。
  bookSettings = await readerTab(readerPage, 'settings', 'more');
  await bookSettings.getByRole('button', { name: '设为全局默认' }).click();
  await readerPage.getByText('本书跟随全局阅读设置。', { exact: true }).waitFor();
  await bookSettings.getByRole('button', { name: '用 AI 学习本章' }).click();
  await headingOn(readerPage, 'AI 工作台').waitFor();
  assert.match(await readerPage.getByLabel('章节、逐字稿或笔记').inputValue(), /第二章正文/);
  await closeReader(readerPage);
  await page.getByRole('navigation').getByRole('link', { name: '设置' }).click();
  assert.equal(await page.locator('.reader-settings-form [name=fontFamily]').inputValue(), 'kai');
  assert.equal(await page.locator('.reader-settings-form [name=fontSize]').inputValue(), String(fontSize));
  assert.equal(await page.locator('.reader-settings-form [name=layout]').inputValue(), 'scroll');
  if (destination === 'browser') {
    await page.setViewportSize({ width: 375, height: 812 });
    readerPage = await openResourceReader(/电子书测试/, 'book');
    assert.equal(readerPage, page);
    assert.match(await page.evaluate(() => location.hash), /^#resource\//,
      '窄屏应在资料页内沉浸阅读');
    await waitReaderReady(page);
    await page.waitForFunction(() => document.querySelector('foliate-view')?.renderer?.getContents()
      .some(({ doc }) => /第[一二]章正文/.test(doc.body?.textContent || '')));
    assert.ok(await page.evaluate(() => {
      const screen = document.querySelector('.reader-screen')?.getBoundingClientRect();
      return document.body.classList.contains('reader-active')
        && screen.height <= innerHeight && screen.height >= innerHeight - 1
        && document.documentElement.scrollWidth <= innerWidth;
    }), '手机阅读没有占满视口或出现横向溢出');
    // 手机：点书页中央唤出工具栏，再打开目录 sheet，从目录跳到第二章。
    await revealChrome(page, { tap: true });
    await navTrigger(page).click();
    const mobileNav = page.locator('[data-reader-panel="nav"]');
    await mobileNav.waitFor({ state: 'visible' });
    await mobileNav.locator('[data-reader-tab="toc"]').click();
    await mobileNav.locator('[aria-label="章节目录"]').waitFor();
    await page.waitForTimeout(350);
    const sheet = await mobileNav.boundingBox();
    assert.ok(sheet && sheet.x >= 0 && sheet.y >= 0
      && sheet.x + sheet.width <= 376 && sheet.y + sheet.height <= 813,
    '手机阅读面板超出视口');
    await page.screenshot({ path: join(scratch, 'reader-mobile.png') });
    await mobileNav.getByRole('button', { name: '第二章', exact: true }).click();
    await waitBookText(page, '第二章正文');
    await revealChrome(page);
    await page.getByRole('button', { name: /退出阅读/ }).click();
    await page.locator('.detail-page').waitFor();
    await page.getByRole('navigation').getByRole('link', { name: '资料库' }).click();
    await heading('资料库').waitFor();
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  if (kindle) {
    for (const extension of ['mobi', 'azw3']) {
      readerPage = await openResourceReader(new RegExp(extension + '-alice'), 'book');
      await waitReaderReady(readerPage);
      const kindleNav = await readerTab(readerPage, 'nav', 'toc');
      const kindleToc = kindleNav.locator('[aria-label="章节目录"]');
      await kindleToc.waitFor();
      const headings = await kindleToc.getByRole('button').allTextContents();
      const rabbitChapter = headings.find(title => /rabbit.hole|chapter i\b/i.test(title));
      if (rabbitChapter) {
        await kindleToc.getByRole('button', { name: rabbitChapter, exact: true }).click();
      }
      await readerPage.waitForFunction(() => document.querySelector('foliate-view')?.renderer?.getContents()
        .some(({ doc }) => /alice|rabbit/i.test(doc.body?.textContent || '')));
      assert.ok(await readerPage.evaluate(() => document.documentElement.scrollWidth <= Math.ceil(visualViewport.width)),
        '阅读界面超出可见宽度 ' + extension);
      const kindleSettings = await readerTab(readerPage, 'settings', 'more');
      await kindleSettings.getByRole('button', { name: '用 AI 学习本章', exact: true }).click();
      await headingOn(readerPage, 'AI 工作台').waitFor();
      assert.match(await readerPage.getByLabel('章节、逐字稿或笔记').inputValue(), /alice|rabbit/i);
      await closeReader(readerPage);
      console.log('Kindle chapter text read from ' + extension);
    }
  }
  if (video) {
    await page.getByRole('navigation').getByRole('link', { name: '资料库' }).click();
    await page.getByRole('link', { name: /视频测试/ }).click();
    await page.locator('.detail-page').waitFor();
    await page.locator('.detail-actions [data-command="open"]').click();
    await page.waitForFunction(() => Number.isFinite(document.querySelector('video')?.duration));
    await page.locator('video').evaluate(video => video.play());
    await page.waitForFunction(() => document.querySelector('video').currentTime > 0.1);
    await page.locator('video').evaluate(video => video.pause());
    await upload(page, destination, page.getByRole('button', { name: '导入字幕' }), 'input[accept=".srt,.vtt"]', [{
      name: 'test.srt', mimeType: 'text/plain',
      buffer: Buffer.from('1\n00:00:04,000 --> 00:00:07,000\n视频复习样本'),
    }]);
    await page.getByRole('button', { name: /视频复习样本/ }).click();
    await page.waitForFunction(() => {
      const video = document.querySelector('video');
      return video.currentTime >= 3.9 && !video.seeking;
    });
    await page.waitForFunction(() => new Promise(resolve => {
      const open = indexedDB.open('zhiyu');
      open.onsuccess = () => {
        const db = open.result;
        const request = db.transaction('resources').objectStore('resources').get(location.hash.split('/')[1]);
        request.onsuccess = () => { resolve(request.result?.position >= 3.9); db.close(); };
        request.onerror = () => { resolve(false); db.close(); };
      };
      open.onerror = () => resolve(false);
    }));
    await page.reload();
    await page.waitForFunction(() => document.querySelector('video')?.currentTime >= 3.9);
    await page.getByRole('button', { name: '用 AI 学习', exact: true }).click();
    await heading('AI 工作台').waitFor();
    assert.match(await page.getByLabel('章节、逐字稿或笔记').inputValue(), /\[00:04\] 视频复习样本/);
  }
  await page.getByRole('link', { name: 'API 设置' }).click();
  await page.getByRole('button', { name: '添加 API' }).click();
  await page.getByLabel('名称', { exact: true }).fill('本地测试服务');
  
  await page.getByLabel('API 基础地址', { exact: true }).fill(base + '/v1');
  await page.getByLabel('模型名称', { exact: true }).fill('test-model');
  await page.getByText('视频转写接口', { exact: true }).click();
  await page.getByLabel('转写模型名称', { exact: true }).fill('test-speech');
  await page.getByRole('button', { name: '保存接口' }).click();
  await page.getByText('本地测试服务', { exact: true }).waitFor();
  await page.getByRole('navigation').getByRole('link', { name: 'AI 工作台' }).click();
  await page.getByRole('button', { name: '生成总结', exact: true }).click();
  await page.getByText('章节总结：间隔复习可以帮助记忆。').waitFor();
  await page.getByRole('button', { name: '保存总结' }).click();
  await page.getByRole('button', { name: '已保存', exact: true }).waitFor();
  await page.getByRole('button', { name: '生成卡片', exact: true }).click();
  await page.getByText('已生成 1 张卡片，可以编辑后保存。', { exact: true }).waitFor();
  await page.getByRole('textbox', { name: /^正面/ }).fill(reviewText);
  await page.getByRole('button', { name: '保存选中的卡片' }).click();
  await page.getByRole('button', { name: '已保存 1 张卡片' }).waitFor();
  await page.getByRole('navigation').getByRole('link', { name: '抽认卡' }).click();
  await page.getByRole('link', { name: '复习到期卡片' }).click();
  await page.getByText(reviewText, { exact: true }).waitFor();
  await page.getByRole('button', { name: '显示答案' }).click();
  await page.getByText('间隔复习', { exact: true }).waitFor();
  await page.getByRole('button', { name: /^良好/ }).click();
  await heading('本轮复习完成').waitFor();
  await page.reload();
  await heading('没有到期的卡片').waitFor();
  if (video) {
    await page.getByRole('navigation').getByRole('link', { name: '资料库' }).click();
    await page.getByRole('link', { name: /语音转写测试/ }).click();
    await page.locator('.detail-page').waitFor();
    await page.locator('.detail-actions [data-command="open"]').click();
    await page.getByRole('button', { name: '用 AI 学习', exact: true }).click();
    await page.getByRole('button', { name: '准备学习材料' }).click();
    await heading('AI 工作台').waitFor();
    assert.equal(await page.getByLabel('章节、逐字稿或笔记').inputValue(), '语音接口返回的视频逐字稿');
    assert.equal(transcriptions.length, 1);
    assert.ok(transcriptions[0].includes('zhiyu-video.' + extension));
    assert.match(transcriptions[0], /test-speech/);
  }
  await page.getByRole('navigation').getByRole('link', { name: '抽认卡' }).click();
  await upload(page, destination, page.getByRole('button', { name: '导入 Anki' }), '#anki-file', [{
    name: 'Anki 交换测试.tsv', mimeType: 'text/tab-separated-values',
    buffer: Buffer.from('#separator:tab\nAnki 导入测试\t答案'),
  }]);
  await heading('Anki 交换测试').waitFor();
  if (destination !== 'android') {
    const downloadPath = join(scratch, 'export.apkg');
    if (destination === 'electron') {
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, downloadPath);
    }
    await page.getByRole('button', { name: '导出', exact: true }).click();
    const dialog = page.getByRole('dialog');
    const download = destination === 'browser' ? page.waitForEvent('download') : null;
    await dialog.getByRole('button', { name: '导出', exact: true }).click();
    if (download) await (await download).saveAs(downloadPath);
    await dialog.waitFor({ state: 'hidden' });
    const exchanged = importApkg(await initSqlJs(), new Uint8Array(await readFile(downloadPath)));
    assert.equal(exchanged.length, 2);
    assert.ok(exchanged.some(card => card.front === 'Anki 导入测试'));
    assert.ok(exchanged.some(card => card.front === reviewText && card.schedule.reps === 1));
  }
  if (destination === 'electron') {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(390, 844));
    readerPage = await openResourceReader(/电子书测试/, 'book');
    assert.equal(readerPage, page);
    assert.match(await page.evaluate(() => location.hash), /^#resource\//,
      '窄窗口应在资料页内沉浸阅读');
    await waitReaderReady(page);
    await waitBookText(page, '第二章正文');
    assert.ok(await page.evaluate(() => {
      const screen = document.querySelector('.reader-screen')?.getBoundingClientRect();
      return document.body.classList.contains('reader-active')
        && screen.height <= innerHeight && screen.height >= innerHeight - 1
        && getComputedStyle(document.querySelector('.sidebar')).display === 'none'
        && document.documentElement.scrollWidth <= innerWidth;
    }), '窄屏阅读没有占满视口或仍显示应用侧栏');
    await revealChrome(page);
    await page.screenshot({ path: join(scratch, 'reader-mobile.png') });
    await page.getByRole('button', { name: /退出阅读/ }).click();
    await page.locator('.detail-page').waitFor();
    await page.getByRole('navigation').getByRole('link', { name: '资料库' }).click();
    await heading('资料库').waitFor();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1320, 880));
  }
  await page.getByRole('navigation').getByRole('link', { name: '资料库' }).click();
  await heading('资料库').waitFor();
  await page.getByRole('link', { name: /阅读测试/ }).click();
  await page.locator('.detail-page').waitFor();
  const removedId = await page.evaluate(() => decodeURIComponent(location.hash.slice('#detail/'.length)));
  await page.getByRole('button', { name: '移出资料库', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '移除', exact: true }).click();
  await heading('资料库').waitFor();
  const cleared = await page.evaluate(async id => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('zhiyu', 2);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const read = (store, key) => new Promise((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const thumb = await read('files', 'thumb:' + id);
    const record = await read('resources', id);
    db.close();
    return { thumb: thumb === undefined, record: record === undefined };
  }, removedId);
  assert.deepEqual(cleared, { thumb: true, record: true }, '移除资料后应清理缩略图与记录');
  assert.deepEqual(errors, []);
  console.log(destination + ': PDF, EPUB, ' + (video ? 'video/subtitles, video transcription, ' : '')
    + 'AI summary/cards, FSRS persistence and Anki import' + (destination !== 'android' ? '/export' : '') + ' passed');
}

const isElectron = process.argv.includes('--electron');
const isAndroid = process.argv.includes('--android');
await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
const base = 'http://127.0.0.1:' + server.address().port;
let app, browser, page, device;
let reverse;
try {
  if (isElectron) {
    const executablePath = process.env.ZHIYU_ELECTRON_PATH || resolve('release/win-unpacked', packageName);
    app = await _electron.launch({ executablePath, args: ['--user-data-dir=' + join(scratch, 'userdata')] });
    page = await app.firstWindow();
    await browse(page, 'electron');
  } else if (isAndroid) {
    const adb = process.env.ZHIYU_ADB || 'adb';
    const port = 'tcp:' + server.address().port;
    const serial = process.env.ZHIYU_ANDROID_SERIAL || 'emulator-5584';
    device = (await _android.devices({ omitDriverInstall: true })).find(item => item.serial() === serial);
    if (!device) throw new Error('未找到指定 Android 模拟器 ' + serial);
    execFileSync(adb, ['-s', serial, 'reverse', port, port], { windowsHide: true });
    reverse = () => execFileSync(adb, ['-s', serial, 'reverse', '--remove', port], { windowsHide: true });
    const webView = await device.webView({ pkg: 'org.zhiyu.study' });
    page = await webView.page();
    await browse(page, 'android');
    await page.screenshot({ path: join(scratch, 'android.png') });
  } else {
    browser = await chromium.launch({ channel: process.env.ZHIYU_BROWSER_CHANNEL || 'msedge', headless: true });
    page = await browser.newPage();
    await browse(page, 'browser');
  }
  assert.equal(requests.length, 2);
  console.log('Evidence directory: ' + scratch);
} catch (error) {
  if (page) {
    await page.screenshot({ path: join(scratch, 'failure.png'), timeout: 5000 }).catch(() => {});
    const messages = await page.locator('main [role=alert], main [role=status]').allTextContents().catch(() => []);
    if (messages.some(Boolean)) console.error('UI messages:', messages.filter(Boolean));
  }
  throw error;
} finally {
  await app?.close();
  await browser?.close();
  await device?.close();
  try { reverse?.(); }
  catch (error) { console.warn('Could not remove temporary ADB reverse port:', error.message); }
  server.close();
}


