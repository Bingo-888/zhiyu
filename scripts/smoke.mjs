import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium, _android, _electron } from 'playwright-core';
import { strToU8, zipSync } from 'fflate';

const pdfText = 'A test for PDF.js';
const appVersion = JSON.parse(readFileSync(resolve('package.json'), 'utf8')).version;
const reducedMotionMode = process.argv.includes('--reduced-motion');
const packageName = process.platform === 'win32' ? '知屿.exe' : 'electron';
const scratch = await mkdtemp(join(tmpdir(), 'zhiyu-smoke-'));
console.log('Evidence directory: ' + scratch);
const mimeTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.wasm': 'application/wasm', '.pdf': 'application/pdf',
};
// 冒烟用的假模型：每次请求弹出一条脚本回复，脚本用完后返回空操作结束循环。
const mockAi = { replies: [], requests: [] };
const server = createServer(async (request, response) => {
  if (request.url === '/favicon.ico') { response.writeHead(204).end(); return; }
  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    }).end();
    return;
  }
  try {
    const path = new URL(request.url, 'http://127.0.0.1').pathname;
    if (request.method === 'POST' && path === '/v1/chat/completions') {
      let body = '';
      for await (const chunk of request) body += chunk;
      mockAi.requests.push(JSON.parse(body || '{}'));
      const content = mockAi.replies.shift()
        ?? JSON.stringify({ reply: '没有更多要调整的内容。', operations: [] });
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content } }] }));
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

function buildPdf(objects) {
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

function pdfFixture() {
  // Two pages so the reader can prove continuous placeholders, page jumps,
  // per-page bookmarks and full-text search results across pages.
  const streams = [
    'BT /F1 20 Tf 72 690 Td (' + pdfText + ') Tj ET',
    'BT /F1 20 Tf 72 690 Td (A test for PDF.js second page) Tj ET',
  ];
  return buildPdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + streams[0].length + ' >>\nstream\n' + streams[0] + '\nendstream',
    '<< /Length ' + streams[1].length + ' >>\nstream\n' + streams[1] + '\nendstream',
  ]);
}

// 没有文字层的扫描版：AI 读取应明确拒绝，并在生成目录时跳过这份资料。
function scannedPdfFixture() {
  return buildPdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Contents 4 0 R >>',
    '<< /Length 0 >>\nstream\n\nendstream',
  ]);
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
  console.log('Verifying ' + destination + (reducedMotionMode ? ' (reduced-motion)' : ''));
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
  const projectName = '线性代数学习项目';
  const renamedProjectName = '线性代数学习项目（改）';
  const secondProjectName = '第二个项目';
  async function createProject(name) {
    await page.getByRole('navigation').getByRole('link', { name: '项目' }).click();
    await heading('项目').waitFor();
    await page.getByRole('button', { name: '新建项目', exact: true }).first().click();
    await page.getByLabel('项目名称').fill(name);
    await page.getByRole('dialog').getByRole('button', { name: '创建', exact: true }).click();
    await page.getByRole('link', { name: new RegExp(name) }).first().waitFor();
    await page.getByRole('link', { name: new RegExp(name) }).first().click();
    await heading(name).waitFor();
  }
  async function openProjectSources(project = projectName) {
    await page.getByRole('navigation').getByRole('link', { name: '项目' }).click();
    await heading('项目').waitFor();
    await page.getByRole('link', { name: new RegExp(project) }).first().click();
    await heading(project).waitFor();
    await page.getByRole('link', { name: '更多', exact: true }).click();
    await page.locator('.more-card[href$="/sources"]').click();
    await page.locator('.project-sources').waitFor();
  }
  // 读取项目集合的原始记录，用于断言级联删除与残留清理写入了 IndexedDB。
  async function readProjectStores() {
    return page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('zhiyu', 5);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const names = ['projects', 'chapters', 'taskPoints', 'sources', 'decks', 'cards',
        'quizzes', 'conversations', 'messages', 'annotations', 'files'];
      const readAll = store => new Promise((resolve, reject) => {
        const request = db.transaction(store).objectStore(store).getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error);
      });
      const entries = await Promise.all(names.map(async name => [name, await readAll(name)]));
      db.close();
      return Object.fromEntries(entries);
    });
  }
  async function openSourceReader(name, kind, project = projectName) {
    await openProjectSources(project);
    const link = page.getByRole('link', { name }).first();
    await link.waitFor();
    const separateWindow = destination !== 'android'
      && await page.evaluate(() => !matchMedia('(max-width: 700px)').matches);
    let readerPage = page;
    if (separateWindow) {
      const opened = destination === 'electron'
        ? app.waitForEvent('window')
        : page.waitForEvent('popup');
      await link.click();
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
      await link.click();
      assert.match(await page.evaluate(() => location.hash), /^#resource\//,
        '窄屏应在项目资料页内打开阅读器');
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
  async function exitReader(readerPage) {
    if (readerPage !== page) return readerPage.close();
    await revealChrome(page);
    await page.getByRole('button', { name: /退出阅读/ }).click();
    await page.locator('.project-sources').waitFor();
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
  // 让 book-reader.js 生成 CFI 并显示选区菜单。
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
  await heading('项目').waitFor();
  const isSystemReduced = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (destination === 'browser') {
    for (const [width, height] of [[1280, 800], [768, 900], [375, 812]]) {
      await page.setViewportSize({ width, height });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '横向溢出 ' + width);
      await page.screenshot({ path: join(scratch, 'projects-' + width + '.png') });
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  const extension = destination === 'android' ? 'mp4' : 'webm';
  const video = sampleVideo(extension);
  const files = [
    { name: '阅读测试.pdf', mimeType: 'application/pdf', buffer: pdfFixture() },
    { name: '扫描讲义.pdf', mimeType: 'application/pdf', buffer: scannedPdfFixture() },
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
  );
  await createProject(projectName);
  await page.getByRole('link', { name: '更多', exact: true }).click();
  await page.locator('.more-card[href$="/sources"]').click();
  await page.locator('.project-sources').waitFor();
  await upload(page, destination, page.getByRole('button', { name: '上传资料' }).first(), '#import-file', files);
  await page.locator('.source-row').first().waitFor();
  assert.equal(await page.locator('.source-row').count(), files.length, '资料页应列出全部导入资料');
  const sourceTexts = await page.locator('.source-row').allTextContents();
  assert.ok(sourceTexts.some(text => /阅读测试/.test(text) && /PDF/.test(text)), '资料行应显示标题与类型');
  assert.ok(sourceTexts.some(text => /电子书测试/.test(text) && /电子书/.test(text)), '资料行应显示电子书类型');
  assert.ok(sourceTexts.every(text => /未开始/.test(text)), '新导入资料进度应为未开始');
  for (const kind of ['pdf', 'book', ...(video ? ['video'] : [])]) {
    await page.waitForFunction(coverKind => {
      const image = document.querySelector('.source-row .cover-frame[data-kind="' + coverKind + '"] .cover-img');
      return image && image.naturalWidth > 0;
    }, kind, { timeout: 30000 });
  }
  // 刷新后资料仍在：项目资料写入 sources 存储。
  await page.reload();
  await page.locator('.source-row').first().waitFor();
  assert.equal(await page.locator('.source-row').count(), files.length, '刷新后资料应仍然存在');
  // 手动目录：三级章节、资料任务点、第四级拒绝、改名、删除与刷新持久化。
  await page.getByRole('link', { name: '目录', exact: true }).click();
  await page.getByText('学习目录为空').waitFor();
  async function createChapter(title, parent = '') {
    if (parent) {
      await page.getByRole('button', { name: '在「' + parent + '」下新建子章节', exact: true }).click();
    } else {
      await page.getByRole('button', { name: '新建章节', exact: true }).click();
    }
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('章节名称').fill(title);
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('.outline-title', { hasText: title }).first().waitFor();
  }
  await createChapter('第一章 行列式');
  await createChapter('第一节 定义', '第一章 行列式');
  await createChapter('一、二阶行列式', '第一节 定义');
  const nested = await page.locator('.outline-children .outline-children .outline-chapter').count();
  assert.equal(nested, 1, '目录应渲染三级章节');
  await page.getByRole('button', { name: '在「一、二阶行列式」下新建子章节', exact: true }).click();
  await page.locator('#toast').filter({ hasText: '最多三级' }).waitFor();
  assert.match(await page.locator('#toast').textContent(), /三级/);
  assert.equal(await page.getByRole('dialog').count(), 0, '第四级章节不应打开创建对话框');

  await page.getByRole('button', { name: '在「第一节 定义」下新建任务点', exact: true }).click();
  const taskDialog = page.getByRole('dialog');
  await taskDialog.getByLabel('任务点名称').fill('阅读讲义前两页');
  await taskDialog.getByLabel('引用资料').selectOption({ label: '阅读测试（PDF）' });
  await taskDialog.getByLabel('起始页').fill('1');
  await taskDialog.getByLabel('结束页').fill('2');
  await taskDialog.getByRole('button', { name: '创建', exact: true }).click();
  await taskDialog.waitFor({ state: 'hidden' });
  const taskRow = page.locator('.outline-task-point', { hasText: '阅读讲义前两页' });
  await taskRow.waitFor();
  const taskText = await taskRow.textContent();
  assert.match(taskText, /资料/, '任务点应显示类型');
  assert.match(taskText, /阅读第 1–2 页/, '任务点应显示学习目标');

  // 电子书任务点使用章节范围，验证引用资料切换后的表单字段。
  await page.getByRole('button', { name: '在「第一章 行列式」下新建任务点', exact: true }).click();
  const bookDialog = page.getByRole('dialog');
  await bookDialog.getByLabel('任务点名称').fill('阅读电子书第二章');
  await bookDialog.getByLabel('引用资料').selectOption({ label: '电子书测试（电子书）' });
  await bookDialog.getByLabel('电子书章节').fill('第二章');
  await bookDialog.getByRole('button', { name: '创建', exact: true }).click();
  await bookDialog.waitFor({ state: 'hidden' });
  const bookRow = page.locator('.outline-task-point', { hasText: '阅读电子书第二章' });
  await bookRow.waitFor();
  assert.match(await bookRow.textContent(), /阅读「第二章」/, '电子书任务点应显示章节范围');

  const chapterTitle = '第一章 行列式';
  const toggleChapter = expanded => page.getByRole('button', {
    name: (expanded ? '折叠' : '展开') + '「' + chapterTitle + '」',
    expanded,
    exact: true,
  });
  await toggleChapter(true).click({ timeout: 5000 });
  await toggleChapter(false).waitFor();
  await bookRow.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '编辑「第一节 定义」', exact: true })
    .waitFor({ state: 'hidden' });
  await page.getByRole('link', { name: '首页', exact: true }).click();
  await page.getByRole('link', { name: '目录', exact: true }).click();
  await toggleChapter(false).waitFor();
  await toggleChapter(false).click();
  await bookRow.waitFor();

  const temporaryChapter = '临时排序章节';
  const temporaryTask = '临时排序任务';
  await createChapter(temporaryChapter);
  await page.getByRole('button', { name: '在「第一章 行列式」下新建任务点', exact: true }).click();
  await taskDialog.getByLabel('任务点名称').fill(temporaryTask);
  await taskDialog.getByLabel('引用资料').selectOption({ label: '阅读测试（PDF）' });
  await taskDialog.getByLabel('结束页').fill('2');
  await taskDialog.getByRole('button', { name: '创建', exact: true }).click();
  await taskDialog.waitFor({ state: 'hidden' });
  await page.getByText(temporaryTask, { exact: true }).waitFor();

  async function checkOutlineOrder() {
    const header = await heading(projectName).elementHandle();
    const tabs = await page.getByRole('navigation', { name: '项目页签' }).elementHandle();
    async function move(name, first, second) {
      const button = page.getByRole('button', { name, exact: true });
      await button.focus();
      await button.press('Enter');
      await page.waitForFunction(([firstLabel, secondLabel]) => {
        const firstButton = document.querySelector('button[aria-label="' + CSS.escape(firstLabel) + '"]');
        const secondButton = document.querySelector('button[aria-label="' + CSS.escape(secondLabel) + '"]');
        return Boolean(firstButton && secondButton
          && firstButton.compareDocumentPosition(secondButton) & Node.DOCUMENT_POSITION_FOLLOWING);
      }, [first, second]);
      assert.equal(await button.evaluate(el => el === document.activeElement), true, '移动后应保留焦点');
    }
    await toggleChapter(true).click();
    await toggleChapter(false).waitFor();
    await move('上移「' + temporaryChapter + '」', '编辑「' + temporaryChapter + '」', '编辑「' + chapterTitle + '」');
    await toggleChapter(false).waitFor();
    await move('下移「' + temporaryChapter + '」', '编辑「' + chapterTitle + '」', '编辑「' + temporaryChapter + '」');
    await toggleChapter(false).click();
    const editTemporaryTask = '编辑任务点「' + temporaryTask + '」';
    const editBookTask = '编辑任务点「阅读电子书第二章」';
    await move('上移任务点「' + temporaryTask + '」', editTemporaryTask, editBookTask);
    await move('下移任务点「' + temporaryTask + '」', editBookTask, editTemporaryTask);
    assert.equal(await header.evaluate(el => el.isConnected), true, '移动时应保留项目页头');
    assert.equal(await tabs.evaluate(el => el.isConnected), true, '移动时应保留项目页签');
    await header.dispose();
    await tabs.dispose();
  }

  const outlineHash = await page.evaluate(() => location.hash);
  async function setOutlineMotion(mode) {
    const systemReduced = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    await page.evaluate(() => { location.hash = 'settings/appearance'; });
    await page.locator('#content [data-motion-mode="' + mode + '"]').click();
    const expected = mode === 'reduce' || (mode === 'auto' && systemReduced) ? 'reduce' : 'standard';
    await page.waitForFunction(motion => document.documentElement.dataset.motion === motion, expected);
    await page.evaluate(hash => { location.hash = hash; }, outlineHash);
    await toggleChapter(true).waitFor();
  }
  await setOutlineMotion('standard');
  await checkOutlineOrder();
  await setOutlineMotion('reduce');
  await checkOutlineOrder();
  await setOutlineMotion('auto');
  for (const name of ['删除任务点「' + temporaryTask + '」', '删除「' + temporaryChapter + '」']) {
    const remove = page.getByRole('button', { name, exact: true });
    await remove.click();
    await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click();
    await remove.waitFor({ state: 'detached' });
  }

  await page.getByRole('button', { name: '编辑「第一节 定义」', exact: true }).click();
  const chapterDialog = page.getByRole('dialog');
  await chapterDialog.getByLabel('章节名称').fill('第一节 定义（改）');
  await chapterDialog.getByRole('button', { name: '保存', exact: true }).click();
  await chapterDialog.waitFor({ state: 'hidden' });
  await page.locator('.outline-title', { hasText: '第一节 定义（改）' }).waitFor();

  const readOutline = () => page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('zhiyu', 5);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const readAll = store => new Promise((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
    const [chapters, taskPoints] = await Promise.all([readAll('chapters'), readAll('taskPoints')]);
    db.close();
    return {
      chapters: chapters.map(item => item.title),
      taskPoints: taskPoints.map(item => item.title),
    };
  });
  await toggleChapter(true).click();
  await bookRow.waitFor({ state: 'hidden' });
  await page.reload();
  await page.getByRole('link', { name: '目录', exact: true }).click();
  await toggleChapter(true).waitFor();
  await bookRow.waitFor();
  await page.locator('.outline-chapter').first().waitFor();
  const outlineTitles = await page.locator('.outline-chapter > .outline-row .outline-title').allTextContents();
  assert.deepEqual(
    outlineTitles,
    ['第一章 行列式', '第一节 定义（改）', '一、二阶行列式'],
    '刷新后目录结构应与创建顺序一致',
  );
  const storedOutline = await readOutline();
  assert.equal(storedOutline.chapters.length, 3, '刷新后应保存三个章节');
  assert.deepEqual(
    storedOutline.taskPoints.slice().sort(),
    ['阅读电子书第二章', '阅读讲义前两页'],
    '刷新后任务点应仍然存在',
  );

  await page.getByRole('button', { name: '删除任务点「阅读讲义前两页」', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click();
  await page.locator('.outline-task-point', { hasText: '阅读讲义前两页' }).waitFor({ state: 'detached' });
  assert.deepEqual((await readOutline()).taskPoints, ['阅读电子书第二章'], '删除后只应保留另一个任务点');
  await page.getByRole('button', { name: '删除任务点「阅读电子书第二章」', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click();
  await page.locator('.outline-task-point').waitFor({ state: 'detached' });
  assert.deepEqual((await readOutline()).taskPoints, [], '删除后任务点应从存储中移除');
  await page.getByRole('button', { name: '删除「一、二阶行列式」', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click();
  await page.locator('.outline-title', { hasText: '一、二阶行列式' }).waitFor({ state: 'detached' });
  assert.equal((await readOutline()).chapters.length, 2, '删除章节后目录应少一级');

  // 牌组任务点：创建时自动生成牌组，卡片页可以加卡片并在刷新后保留。
  await page.getByRole('button', { name: '在「第一章 行列式」下新建任务点', exact: true }).click();
  const deckDialog = page.getByRole('dialog');
  await deckDialog.getByLabel('任务点类型').selectOption({ label: '牌组' });
  await deckDialog.getByLabel('任务点名称').fill('第一章词汇');
  await deckDialog.getByRole('button', { name: '创建', exact: true }).click();
  await deckDialog.waitFor({ state: 'hidden' });
  const deckRow = page.locator('.outline-task-point', { hasText: '第一章词汇' });
  await deckRow.waitFor();
  const deckRowText = await deckRow.textContent();
  assert.match(deckRowText, /牌组/, '牌组任务点应显示类型');
  assert.match(deckRowText, /共 0 张卡片/, '新牌组应显示卡片数量占位');
  assert.match(deckRowText, /待添加卡片/, '空牌组任务点应提示先添加卡片');

  await page.getByRole('link', { name: '首页', exact: true }).click();
  const nextTaskCard = page.locator('.project-next');
  await nextTaskCard.waitFor();
  assert.match(await nextTaskCard.textContent(), /牌组 · 共 0 张卡片/, '下一个任务应显示牌组占位');
  assert.equal(await nextTaskCard.getByRole('link', { name: '前往卡片', exact: true }).count(), 1,
    '牌组任务点的下一个任务应进入卡片页');

  await page.getByRole('link', { name: '更多', exact: true }).click();
  await page.locator('.more-card[href$="/cards"]').click();
  const deckGroup = page.locator('.deck-group', { hasText: '第一章词汇' });
  await deckGroup.waitFor();
  assert.match(await deckGroup.textContent(), /共 0 张卡片/);
  await deckGroup.getByRole('button', { name: '在「第一章词汇」中新增卡片', exact: true }).click();
  const cardDialog = page.getByRole('dialog');
  await cardDialog.getByLabel('正面').fill('什么是行列式？');
  await cardDialog.getByLabel('背面').fill('按一定顺序排列的数表');
  await cardDialog.getByRole('button', { name: '新增', exact: true }).click();
  await cardDialog.waitFor({ state: 'hidden' });
  const cardRow = page.locator('.card-row', { hasText: '什么是行列式？' });
  await cardRow.waitFor();
  const cardText = await cardRow.textContent();
  assert.match(cardText, /按一定顺序排列的数表/, '卡片应显示背面');
  assert.match(cardText, /新卡片/, '新卡片应显示到期状态占位');

  await page.reload();
  await page.locator('.card-row', { hasText: '什么是行列式？' }).waitFor();
  const cards = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('zhiyu', 5);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const readAll = store => new Promise((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
    const [decks, cards] = await Promise.all([readAll('decks'), readAll('cards')]);
    db.close();
    return { decks: decks.map(item => item.title), cards: cards.map(item => item.front) };
  });
  assert.deepEqual(cards.decks, ['第一章词汇'], '刷新后牌组应仍然存在');
  assert.deepEqual(cards.cards, ['什么是行列式？'], '刷新后卡片应仍然存在');

  // 项目内复习：四档评分写入复习历史，牌组内全部卡片复习后完成任务点。
  await page.getByRole('link', { name: '复习 1 张', exact: true }).click();
  await page.locator('.flashcard').waitFor();
  assert.match(await page.locator('.flashcard .question').textContent(), /什么是行列式？/);
  assert.equal(await page.locator('.flashcard .answer').count(), 0, '答案应在评分前隐藏');
  await page.evaluate(() => {
    const card = document.querySelector('.flashcard');
    const question = card?.querySelector('.question');
    if (card) card.__zhiyuSmokeCard = true;
    if (question) question.__zhiyuSmokeQuestion = true;
  });
  await page.getByRole('button', { name: '显示答案', exact: true }).click();
  assert.match(await page.locator('.flashcard .answer').textContent(), /按一定顺序排列的数表/);
  assert.deepEqual(await page.evaluate(() => ({
    sameCard: Boolean(document.querySelector('.flashcard')?.__zhiyuSmokeCard),
    sameQuestion: Boolean(document.querySelector('.flashcard .question')?.__zhiyuSmokeQuestion),
  })), { sameCard: true, sameQuestion: true }, '点击显示答案应保留卡片与正面题面稳态，不整页重绘');
  await page.getByRole('button', { name: /^良好/ }).click();
  await page.getByText('本轮复习完成').waitFor();
  assert.equal(await page.locator('.study-progress .progress').getAttribute('aria-valuenow'), '100',
    '完成本轮全部卡片后进度条应达到 100%');
  assert.match(await page.locator('#toast').textContent(), /任务点已完成/, '复习完成后应提示牌组任务点完成');
  await page.locator('.page-heading').getByRole('link', { name: '返回卡片', exact: true }).click();
  const reviewedRow = page.locator('.card-row', { hasText: '什么是行列式？' });
  await reviewedRow.waitFor();
  assert.match(await reviewedRow.textContent(), /未到期/, '复习后卡片应按 FSRS 安排到未来');

  await page.getByRole('link', { name: '目录', exact: true }).click();
  const updatedDeckRow = page.locator('.outline-task-point', { hasText: '第一章词汇' });
  await updatedDeckRow.waitFor();
  assert.match(await updatedDeckRow.textContent(), /共 1 张卡片/, '牌组任务点应显示卡片数量');
  assert.match(await updatedDeckRow.textContent(), /已完成/, '复习后牌组任务点应完成');

  await page.getByRole('link', { name: '首页', exact: true }).click();
  await page.locator('.project-summary-card').waitFor();
  assert.match(await page.locator('.project-summary-card').textContent(), /已完成 1 \/ 1 个任务点/,
    '项目进度应包含 deck 任务点');
  assert.match(await page.locator('.project-next').textContent(), /全部任务已完成/);
  await page.getByRole('link', { name: '目录', exact: true }).click();
  await page.locator('.outline-task-point', { hasText: '第一章词汇' }).waitFor();
  await page.getByRole('button', { name: '删除任务点「第一章词汇」', exact: true }).click();
  const deleteDeckDialog = page.getByRole('dialog');
  assert.match(await deleteDeckDialog.textContent(), /1 张卡片/, '删除牌组任务点前应提示会同时删除卡片');
  await deleteDeckDialog.getByRole('button', { name: '删除', exact: true }).click();
  await page.locator('.outline-task-point', { hasText: '第一章词汇' }).waitFor({ state: 'detached' });

  // 任务完成与项目首页：建一个覆盖 PDF 两页的任务点，读到第 2 页后应自动完成。
  await page.getByRole('button', { name: '在「第一节 定义（改）」下新建任务点', exact: true }).click();
  const autoDialog = page.getByRole('dialog');
  await autoDialog.getByLabel('任务点名称').fill('阅读讲义全部');
  await autoDialog.getByLabel('引用资料').selectOption({ label: '阅读测试（PDF）' });
  await autoDialog.getByLabel('起始页').fill('1');
  await autoDialog.getByLabel('结束页').fill('2');
  await autoDialog.getByRole('button', { name: '创建', exact: true }).click();
  await autoDialog.waitFor({ state: 'hidden' });
  await page.locator('.outline-task-point', { hasText: '阅读讲义全部' }).waitFor();
  async function watchProgressWidth(label) {
    if (isSystemReduced) {
      return () => page.getByRole('progressbar', { name: label, exact: true }).waitFor();
    }
    await page.evaluate(label => {
      const onTransition = event => {
        const bar = event.target.parentElement;
        if (event.propertyName !== 'width' || bar?.getAttribute('aria-label') !== label) return;
        bar.dataset.smokeWidthTransition = 'true';
        document.removeEventListener('transitionrun', onTransition);
      };
      document.addEventListener('transitionrun', onTransition);
    }, label);
    return () => page.getByRole('progressbar', { name: label, exact: true })
      .and(page.locator('[data-smoke-width-transition]')).waitFor();
  }
  let waitForHomeProgress;
  let readerPage = await openSourceReader(/阅读测试/, 'pdf');
  if (destination === 'browser' && readerPage !== page) {
    await page.getByRole('link', { name: '首页', exact: true }).click();
    const label = projectName + ' 总体进度';
    await page.getByRole('progressbar', { name: label }).waitFor();
    waitForHomeProgress = await watchProgressWidth(label);
  }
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
  // PDF 单页翻页过渡：默认启用平滑滑动，切页后仍保持单页占位且无残留变换。
  await readerTab(readerPage, 'settings', 'page');
  assert.equal(
    await layoutSettings.locator('[data-pdf-page-animation="slide"]').getAttribute('aria-pressed'),
    'true',
    'PDF 阅读设置默认应启用翻页平滑滑动',
  );
  await layoutSettings.locator('[data-pdf-page-animation="none"]').click();
  await waitForIdb(readerPage, id => new Promise(resolve => {
    const open = indexedDB.open('zhiyu');
    open.onsuccess = () => {
      const db = open.result;
      const req = db.transaction('settings').objectStore('settings').get('reader');
      req.onsuccess = () => {
        resolve(req.result?.global?.pageAnimation === 'none' && !req.result?.perResource?.[id]);
        db.close();
      };
      req.onerror = () => { resolve(false); db.close(); };
    };
    open.onerror = () => resolve(false);
  }), await readerResourceId(readerPage), '等待 PDF 翻页动画写入全局偏好超时');
  await layoutSettings.locator('[data-pdf-page-animation="slide"]').click();
  await waitForIdb(readerPage, () => new Promise(resolve => {
    const open = indexedDB.open('zhiyu');
    open.onsuccess = () => {
      const db = open.result;
      const req = db.transaction('settings').objectStore('settings').get('reader');
      req.onsuccess = () => {
        resolve(req.result?.global?.pageAnimation === 'slide');
        db.close();
      };
      req.onerror = () => { resolve(false); db.close(); };
    };
    open.onerror = () => resolve(false);
  }), undefined, '等待 PDF 翻页动画恢复平滑滑动超时');
  await closeReaderPanel(readerPage, 'settings');
  await revealChrome(readerPage);
  await readerPage.locator('.reader-bottombar [data-turn="1"]').click();
  await readerPage.waitForFunction(() =>
    (document.querySelector('[data-reader-page]')?.textContent || '').includes('第 2 / 2 页'));
  await readerPage.locator('.pdf-page[data-page="2"] canvas').waitFor();
  await readerPage.waitForFunction(() => {
    const scroll = document.querySelector('.reader-pdf-scroll');
    const pageNode = document.querySelector('.pdf-page[data-page="2"]');
    return !scroll?.hasAttribute('data-pdf-turning') && !pageNode?.style.transform;
  });
  await revealChrome(readerPage);
  await readerPage.locator('.reader-bottombar [data-turn="-1"]').click();
  await readerPage.waitForFunction(() =>
    (document.querySelector('[data-reader-page]')?.textContent || '').includes('第 1 / 2 页'));
  await readerPage.locator('.pdf-page[data-page="1"] canvas').waitFor();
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
  // 读到任务点范围末尾：资料进度写入后，引用它的任务点由项目操作层自动完成。
  await waitForIdb(readerPage, () => new Promise(resolve => {
    const open = indexedDB.open('zhiyu');
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction('taskPoints').objectStore('taskPoints').getAll();
      request.onsuccess = () => {
        const record = (request.result || []).find(item => item.title === '阅读讲义全部');
        resolve(Boolean(record?.completedAt));
        db.close();
      };
      request.onerror = () => { resolve(false); db.close(); };
    };
    open.onerror = () => resolve(false);
  }), undefined, '等待阅读完成任务点超时');
  await waitForHomeProgress?.();
  // 全文搜索：结果分页列出，点击第一条跳回第 1 页。
  readerNav = await readerTab(readerPage, 'nav', 'toc');
  await readerNav.getByLabel('搜索 PDF 全文').fill('A test');
  await readerNav.getByLabel('搜索 PDF 全文').press('Enter');
  await readerNav.locator('.pdf-search-summary').waitFor();
  assert.match(await readerNav.locator('.pdf-search-summary').textContent(), /共 2 处/);
  await readerNav.locator('.pdf-search-match').first().click();
  await readerPage.waitForFunction(() =>
    (document.querySelector('[data-reader-page]')?.textContent || '').includes('第 1 / 2 页'));
  // 先确认第 1 页已写入项目资料的 position，避免 reload 时恢复成第 2 页。
  const pdfResourceId = await readerResourceId(readerPage);
  await waitForIdb(readerPage, id => new Promise(resolve => {
    const open = indexedDB.open('zhiyu');
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction('sources').objectStore('sources').get(id);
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
  await closeReader(readerPage);
  await openProjectSources();
  const pdfRow = page.locator('.source-row', { hasText: '阅读测试' });
  await pdfRow.waitFor();
  assert.match(await pdfRow.textContent(), /第 1 页/, '返回项目后应显示最新阅读进度');

  // 完成后的项目首页：进度 100%、没有待办任务、最近活动记录完成，刷新后保持。
  await page.getByRole('link', { name: '首页', exact: true }).click();
  await page.locator('.project-summary-card').waitFor();
  await page.waitForFunction(() => (document.querySelector('.project-percent')?.textContent || '').trim() === '100%');
  assert.equal(await page.locator('.project-next.is-complete').count(), 1, '读完后首页应显示全部任务已完成');
  await page.locator('.activity-item', { hasText: '完成「阅读讲义全部」' }).waitFor();
  await page.reload();
  await page.locator('.project-percent').waitFor();
  assert.equal((await page.locator('.project-percent').textContent()).trim(), '100%', '刷新后项目进度应保持');
  await page.getByRole('link', { name: '目录', exact: true }).click();
  await page.locator('.outline-task-point.is-complete', { hasText: '阅读讲义全部' }).waitFor();
  assert.equal(await page.locator('.outline-task-point.is-complete').count(), 1, '目录页应显示已完成的任务点');

  // 错题转卡需要一个目标牌组：先建一个牌组任务点，答错后把错题加入它。
  await page.getByRole('button', { name: '在「第一章 行列式」下新建任务点', exact: true }).click();
  const wrongDeckDialog = page.getByRole('dialog');
  await wrongDeckDialog.getByLabel('任务点类型').selectOption({ label: '牌组' });
  await wrongDeckDialog.getByLabel('任务点名称').fill('错题牌组');
  const waitForChapterProgress = destination === 'browser'
    ? await watchProgressWidth('第一章 行列式 章节进度') : null;
  await wrongDeckDialog.getByRole('button', { name: '创建', exact: true }).click();
  await wrongDeckDialog.waitFor({ state: 'hidden' });
  await waitForChapterProgress?.();
  await page.locator('.outline-task-point', { hasText: '错题牌组' }).waitFor();

  // 测验任务点：创建时自动生成测验，添加三种题型后作答、提交判分并记录成绩。
  await page.getByRole('button', { name: '在「第一章 行列式」下新建任务点', exact: true }).click();
  const quizTaskDialog = page.getByRole('dialog');
  await quizTaskDialog.getByLabel('任务点类型').selectOption({ label: '测验' });
  await quizTaskDialog.getByLabel('任务点名称').fill('第一章测验');
  await quizTaskDialog.getByRole('button', { name: '创建', exact: true }).click();
  await quizTaskDialog.waitFor({ state: 'hidden' });
  const quizTaskRow = page.locator('.outline-task-point', { hasText: '第一章测验' });
  await quizTaskRow.waitFor();
  let quizTaskText = await quizTaskRow.textContent();
  assert.match(quizTaskText, /测验/, '测验任务点应显示类型');
  assert.match(quizTaskText, /共 0 道题/, '新测验应显示题目数量占位');
  assert.match(quizTaskText, /待添加题目/, '空测验应提示先添加题目');

  await page.getByRole('link', { name: '更多', exact: true }).click();
  await page.locator('.more-card[href$="/quizzes"]').click();
  const quizGroup = page.locator('.quiz-group', { hasText: '第一章测验' });
  await quizGroup.waitFor();
  assert.match(await quizGroup.textContent(), /还没有题目/, '空测验应提示添加题目');
  const questionDialog = () => page.getByRole('dialog');
  async function openQuestionDialog() {
    await quizGroup.getByRole('button', { name: '在「第一章测验」中添加题目', exact: true }).click();
    return questionDialog();
  }
  async function submitQuestion(dialog) {
    await dialog.getByRole('button', { name: '新增', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
  }

  let qDialog = await openQuestionDialog();
  await qDialog.locator('textarea[name="prompt"]').fill('行列式的定义是什么？');
  await qDialog.locator('[name="option0"]').fill('数表');
  await qDialog.locator('[name="option1"]').fill('方程');
  await qDialog.locator('[name="option2"]').fill('矩阵');
  await qDialog.getByLabel('把选项 A 设为正确答案').check();
  await qDialog.locator('textarea[name="explanation"]').fill('行列式是按一定顺序排列的数表。');
  await submitQuestion(qDialog);

  qDialog = await openQuestionDialog();
  await qDialog.getByLabel('题型').selectOption({ label: '多选题' });
  await qDialog.locator('textarea[name="prompt"]').fill('哪些是矩阵运算？');
  await qDialog.locator('[name="option0"]').fill('加法');
  await qDialog.locator('[name="option1"]').fill('乘法');
  await qDialog.locator('[name="option2"]').fill('取对数');
  await qDialog.locator('[name="option3"]').fill('开方');
  await qDialog.getByLabel('把选项 A 设为正确答案').check();
  await qDialog.getByLabel('把选项 B 设为正确答案').check();
  await qDialog.locator('textarea[name="explanation"]').fill('矩阵支持加法和乘法。');
  await submitQuestion(qDialog);

  qDialog = await openQuestionDialog();
  await qDialog.getByLabel('题型').selectOption({ label: '判断题' });
  await qDialog.locator('textarea[name="prompt"]').fill('行列式可以按行展开。');
  await qDialog.getByLabel('把「正确」设为正确答案').check();
  await qDialog.locator('textarea[name="explanation"]').fill('拉普拉斯展开定理。');
  await submitQuestion(qDialog);

  await quizGroup.locator('.quiz-question-row').first().waitFor();
  assert.equal(await quizGroup.locator('.quiz-question-row').count(), 3, '测验应保存三道题目');
  assert.match(await quizGroup.textContent(), /单选题 1 · 多选题 1 · 判断题 1/, '测验应显示各题型数量');
  await quizGroup.getByRole('link', { name: '开始测验', exact: true }).click();

  const quizQuestions = page.locator('.quiz-question');
  await quizQuestions.first().waitFor();
  assert.equal(await quizQuestions.count(), 3, '作答页应显示全部题目');
  assert.equal(await page.locator('.quiz-answer').count(), 0, '作答过程中不应显示正确答案');
  assert.equal(await page.locator('.quiz-explanation').count(), 0, '作答过程中不应显示解析');
  await page.getByRole('button', { name: '提交测验', exact: true }).click();
  await page.locator('#toast').filter({ hasText: '未作答' }).waitFor();
  assert.match(await page.locator('#toast').textContent(), /还有 3 道题未作答/);
  assert.equal(await page.locator('.quiz-question.is-missing').count(), 3, '未作答提交应高亮全部未答题目');

  // 第一题故意答错，第二题和第三题答对：得分 2 / 3。
  await quizQuestions.nth(0).getByRole('radio').nth(1).check();
  assert.equal(await page.locator('.quiz-question.is-missing').count(), 2, '作答后应清除对应题目的缺失高亮');
  assert.equal(await quizQuestions.nth(0).locator('.quiz-option.is-selected').count(), 1,
    '勾选选项后应切换选中状态样式');
  await quizQuestions.nth(1).getByRole('checkbox').nth(0).check();
  await quizQuestions.nth(1).getByRole('checkbox').nth(1).check();
  await quizQuestions.nth(2).getByRole('radio').nth(0).check();
  await page.getByRole('button', { name: '提交测验', exact: true }).click();
  await page.locator('.quiz-score').waitFor();
  assert.equal(await page.locator('.quiz-score-card .progress').getAttribute('aria-valuenow'), '67',
    '结果页得分进度条应呈现目标百分比');
  assert.match(await page.locator('.page-heading p').textContent(), /得分 2 \/ 3 分（67%）/,
    '提交后测验页头副标题应更新为得分摘要');
  assert.match(await page.locator('.quiz-score').textContent(), /2 \/ 3 分/, '提交后应显示总分');
  assert.match(await page.locator('.quiz-score').textContent(), /67%/, '提交后应显示得分百分比');
  assert.equal(await page.locator('.quiz-result-question.is-wrong').count(), 1, '应逐题标记错误');
  assert.equal(await page.locator('.quiz-result-question.is-correct').count(), 2, '应逐题标记正确');
  assert.equal(await page.locator('.quiz-answer').count(), 3, '提交后应显示正确答案');
  assert.equal(await page.locator('.quiz-explanation').count(), 3, '提交后应显示解析');
  assert.match(await page.locator('.quiz-answer').first().textContent(), /数表/, '应显示第一题的正确答案');
  assert.match(await page.locator('.quiz-explanation').first().textContent(), /按一定顺序排列的数表/);
  assert.match(await page.locator('#toast').textContent(), /任务点已完成/, '提交后应提示测验任务点完成');

  // 错题转卡：本次答错第 1 题，加入「错题牌组」后生成一张抽认卡。
  assert.match(await page.locator('.quiz-score-meta').textContent(), /第 1 次作答/, '结果页应显示作答次数');
  const wrongBlock = page.locator('.quiz-wrong-block');
  assert.match(await wrongBlock.textContent(), /本次答错 1 道题/, '结果页应显示本次错题数量');
  await wrongBlock.getByLabel('目标牌组').selectOption({ label: '错题牌组' });
  await wrongBlock.getByRole('button', { name: '错题加入牌组', exact: true }).click();
  await page.locator('#toast').filter({ hasText: '已将 1 道错题加入' }).waitFor();
  assert.match(await page.locator('#toast').textContent(), /错题牌组/);

  await page.locator('.page-heading').getByRole('link', { name: '返回测验', exact: true }).click();
  await page.getByRole('navigation', { name: '项目页签' }).getByRole('link', { name: '更多', exact: true }).click();
  await page.locator('.more-card[href$="/cards"]').click();
  const wrongCardRow = page.locator('.card-row', { hasText: '行列式的定义是什么？' });
  await wrongCardRow.waitFor();
  assert.match(await wrongCardRow.textContent(), /正确答案：A\. 数表/, '错题卡片背面应带正确答案');
  assert.match(await wrongCardRow.textContent(), /行列式是按一定顺序排列的数表/, '错题卡片背面应带解析');
  assert.match(await page.locator('.deck-group', { hasText: '错题牌组' }).textContent(),
    /共 1 张卡片/, '错题应写入指定牌组');

  // 重做测验：历史保留第一次成绩，可查看作答时间、分数和题目数量。
  await page.getByRole('navigation', { name: '项目页签' }).getByRole('link', { name: '更多', exact: true }).click();
  await page.locator('.more-card[href$="/quizzes"]').click();
  const firstAttemptGroup = page.locator('.quiz-group', { hasText: '第一章测验' });
  await firstAttemptGroup.waitFor();
  assert.match(await firstAttemptGroup.textContent(), /最近成绩 2 \/ 3 分/, '测验列表应显示最近成绩');
  const firstAttemptRow = firstAttemptGroup.locator('.quiz-attempt').first();
  await firstAttemptRow.waitFor();
  assert.equal(await firstAttemptGroup.locator('.quiz-attempt').count(), 1, '首次作答后历史应只有一条记录');
  assert.match(await firstAttemptRow.textContent(), /\d{4}年\d{1,2}月\d{1,2}日 \d{2}:\d{2}/, '历史记录应显示作答时间');
  assert.match(await firstAttemptRow.textContent(), /2 \/ 3 分/, '历史记录应显示分数');
  assert.match(await firstAttemptRow.textContent(), /共 3 题/, '历史记录应显示题目数量');
  assert.match(await firstAttemptRow.textContent(), /答错 1 题/, '历史记录应显示错题数量');

  await firstAttemptGroup.getByRole('link', { name: '重做测验', exact: true }).click();
  const retakeQuestions = page.locator('.quiz-question');
  await retakeQuestions.first().waitFor();
  await retakeQuestions.nth(0).getByRole('radio').nth(0).check();
  await retakeQuestions.nth(1).getByRole('checkbox').nth(0).check();
  await retakeQuestions.nth(1).getByRole('checkbox').nth(1).check();
  await retakeQuestions.nth(2).getByRole('radio').nth(0).check();
  await page.getByRole('button', { name: '提交测验', exact: true }).click();
  await page.locator('.quiz-score').waitFor();
  assert.match(await page.locator('.quiz-score').textContent(), /3 \/ 3 分/, '重做后应显示新成绩');
  assert.match(await page.locator('.quiz-score-meta').textContent(), /第 2 次作答/, '重做后应显示作答次数');
  assert.match(await page.locator('.quiz-score-meta').textContent(), /最高分 3 \/ 3 分/, '结果页应显示最高分');
  assert.match(await page.locator('.quiz-score-meta').textContent(), /最近成绩 3 \/ 3 分/, '结果页应显示最近成绩');
  assert.match(await page.locator('#toast').textContent(), /刷新最高分/, '超过最高分时应提示');

  await page.locator('.page-heading').getByRole('link', { name: '返回测验', exact: true }).click();
  const retakenQuizGroup = page.locator('.quiz-group', { hasText: '第一章测验' });
  await retakenQuizGroup.waitFor();
  assert.match(await retakenQuizGroup.textContent(), /最高分 3 \/ 3 分/, '测验列表应保留最高分');
  assert.match(await retakenQuizGroup.textContent(), /最近成绩 3 \/ 3 分/, '测验列表应显示最近成绩');
  assert.equal(await retakenQuizGroup.locator('.quiz-attempt').count(), 2, '重做后历史应保留两次作答');
  assert.equal(await retakenQuizGroup.locator('.quiz-attempt.is-best').count(), 1, '历史应标记最高分');
  assert.equal(await retakenQuizGroup.locator('.quiz-attempt-badge.is-latest').count(), 1, '历史应标记最近一次');

  // 历史里的错题转卡入口：指定牌组后重复加入会跳过已有卡片。
  const wrongHistoryButton = retakenQuizGroup.getByRole('button', { name: /错题加入牌组/ });
  assert.equal(await wrongHistoryButton.count(), 1, '只有有错题的作答提供转卡入口');
  await wrongHistoryButton.click();
  const wrongHistoryDialog = page.getByRole('dialog');
  await wrongHistoryDialog.getByLabel('目标牌组').selectOption({ label: '错题牌组' });
  await wrongHistoryDialog.getByRole('button', { name: '加入牌组', exact: true }).click();
  await wrongHistoryDialog.waitFor({ state: 'hidden' });
  await page.locator('#toast').filter({ hasText: '这些错题已经在' }).waitFor();

  // 刷新后成绩与完成状态保持。
  await page.reload();
  const reloadedQuizGroup = page.locator('.quiz-group', { hasText: '第一章测验' });
  await reloadedQuizGroup.waitFor();
  assert.match(await reloadedQuizGroup.textContent(), /最高分 3 \/ 3 分/, '刷新后最高分应保持');
  assert.match(await reloadedQuizGroup.textContent(), /最近成绩 3 \/ 3 分/, '刷新后最近成绩应保持');
  assert.match(await reloadedQuizGroup.textContent(), /任务点已完成/, '刷新后任务点应保持完成');
  const storedQuizzes = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('zhiyu');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const readAll = store => new Promise((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
    const [quizzes, taskPoints] = await Promise.all([readAll('quizzes'), readAll('taskPoints')]);
    db.close();
    return {
      quizzes: quizzes.map(quiz => ({
        title: quiz.title,
        questions: (quiz.questions || []).map(question => question.type),
        scores: (quiz.submissions || []).map(item => item.score + '/' + item.total),
      })),
      completed: taskPoints.filter(item => item.title === '第一章测验')
        .map(item => Boolean(item.completedAt)),
    };
  });
  assert.deepEqual(storedQuizzes.quizzes, [{
    title: '第一章测验',
    questions: ['single', 'multiple', 'boolean'],
    scores: ['2/3', '3/3'],
  }], '刷新后测验、题目与两次成绩应写入存储');
  assert.deepEqual(storedQuizzes.completed, [true], '提交一次后 quiz 任务点应写入完成时间');

  await page.getByRole('link', { name: '目录', exact: true }).click();
  const completedQuizRow = page.locator('.outline-task-point', { hasText: '第一章测验' });
  await completedQuizRow.waitFor();
  quizTaskText = await completedQuizRow.textContent();
  assert.match(quizTaskText, /共 3 道题/, '目录页应显示测验题目数量');
  assert.match(quizTaskText, /最近成绩 3 \/ 3 分/, '目录页应显示最近成绩');
  assert.match(quizTaskText, /已完成/, '提交后目录页应显示测验任务点完成');

  // 清理错题转卡用的牌组，再删除测验任务点。
  await page.getByRole('button', { name: '删除任务点「错题牌组」', exact: true }).click();
  const deleteWrongDeckDialog = page.getByRole('dialog');
  assert.match(await deleteWrongDeckDialog.textContent(), /1 张卡片/, '删除错题牌组前应提示会同时删除卡片');
  await deleteWrongDeckDialog.getByRole('button', { name: '删除', exact: true }).click();
  await page.locator('.outline-task-point', { hasText: '错题牌组' }).waitFor({ state: 'detached' });
  await page.getByRole('button', { name: '删除任务点「第一章测验」', exact: true }).click();
  const deleteQuizDialog = page.getByRole('dialog');
  assert.match(await deleteQuizDialog.textContent(), /3 道题目/, '删除测验任务点前应提示会同时删除题目');
  await deleteQuizDialog.getByRole('button', { name: '删除', exact: true }).click();
  await page.locator('.outline-task-point', { hasText: '第一章测验' }).waitFor({ state: 'detached' });

  // 电子书任务点：进入下一章即视为读完本章，回到首页验证第二个任务点也自动完成。
  await page.getByRole('button', { name: '在「第一章 行列式」下新建任务点', exact: true }).click();
  const bookAutoDialog = page.getByRole('dialog');
  await bookAutoDialog.getByLabel('任务点名称').fill('阅读电子书第一章');
  await bookAutoDialog.getByLabel('引用资料').selectOption({ label: '电子书测试（电子书）' });
  await bookAutoDialog.getByLabel('电子书章节').fill('第一章');
  await bookAutoDialog.getByRole('button', { name: '创建', exact: true }).click();
  await bookAutoDialog.waitFor({ state: 'hidden' });
  await page.locator('.outline-task-point', { hasText: '阅读电子书第一章' }).waitFor();

  readerPage = await openSourceReader(/电子书测试/, 'book');
  await waitReaderReady(readerPage);
  await waitBookText(readerPage, '第一章正文');
  assert.equal(
    await readerPage.evaluate(() => Boolean(document.querySelector('foliate-view')?.renderer?.hasAttribute('animated'))),
    !isSystemReduced,
    isSystemReduced
      ? '系统减弱动效下电子书默认应关闭翻页动画'
      : '标准动效与默认偏好下电子书应启用内置平滑滑动翻页',
  );
  if (readerPage !== page) {
    // 跨窗口同步：设置页切换「翻页动画」与「界面动效」实时同步到已打开的电子书阅读器。
    const returnHash = await page.evaluate(() => location.hash);
    await page.evaluate(() => { location.hash = 'settings/reading'; });
    await page.locator('.reader-settings-form [data-reading-page-animation="none"]').click();
    await page.waitForFunction(() =>
      document.querySelector('[data-reader-save-status]')?.textContent?.trim() === '已自动保存');
    await readerPage.waitForFunction(() =>
      !document.querySelector('foliate-view')?.renderer?.hasAttribute('animated'));
    const expectedAutoAnim = !isSystemReduced;
    await page.locator('.reader-settings-form [data-reading-page-animation="slide"]').click();
    await page.waitForFunction(() =>
      document.querySelector('[data-reader-save-status]')?.textContent?.trim() === '已自动保存');
    await readerPage.waitForFunction(expected =>
      Boolean(document.querySelector('foliate-view')?.renderer?.hasAttribute('animated')) === expected,
    expectedAutoAnim);

    await page.evaluate(() => { location.hash = 'settings/appearance'; });
    await page.locator('#content [data-motion-mode="standard"]').click();
    await readerPage.waitForFunction(() =>
      document.documentElement.dataset.motion === 'standard'
      && Boolean(document.querySelector('foliate-view')?.renderer?.hasAttribute('animated')));
    await page.locator('#content [data-motion-mode="reduce"]').click();
    await readerPage.waitForFunction(() =>
      document.documentElement.dataset.motion === 'reduce'
      && !document.querySelector('foliate-view')?.renderer?.hasAttribute('animated'));
    await page.locator('#content [data-motion-mode="auto"]').click();
    await readerPage.waitForFunction(expected =>
      document.documentElement.dataset.motion === (expected ? 'standard' : 'reduce')
      && Boolean(document.querySelector('foliate-view')?.renderer?.hasAttribute('animated')) === expected,
    expectedAutoAnim);
    await page.evaluate(hash => { location.hash = hash; }, returnHash);
    await page.locator('.source-row', { hasText: '电子书测试' }).waitFor();
  }
  if (destination === 'android') {
    await readerPage.waitForFunction(() => document.querySelector('.reader-screen')?.dataset.chrome !== 'visible');
    await checkAndroidBookTap(readerPage);
  }
  // 翻页：底栏下一页进入第二章（等待 Foliate #turnPage 的 100ms 防连击锁释放后再点目录跳转）。
  await revealChrome(readerPage);
  await readerPage.locator('.reader-bottombar [data-turn="1"]').click();
  await waitBookText(readerPage, '第二章正文');
  await waitBookChapter(readerPage, '第二章');
  await readerPage.waitForTimeout(150);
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
  await bookSettings.locator('[aria-label="翻页动画"]')
    .getByRole('button', { name: '无动画', exact: true }).click();
  await readerPage.waitForFunction(() =>
    !document.querySelector('foliate-view')?.renderer?.hasAttribute('animated'));
  await bookSettings.locator('[aria-label="翻页动画"]')
    .getByRole('button', { name: '平滑滑动', exact: true }).click();
  await readerPage.waitForFunction(expected =>
    Boolean(document.querySelector('foliate-view')?.renderer?.hasAttribute('animated')) === expected,
  !isSystemReduced);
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
  await waitForIdb(readerPage, id => new Promise(resolve => {
    const open = indexedDB.open('zhiyu');
    open.onsuccess = () => {
      const db = open.result;
      const req = db.transaction('sources').objectStore('sources').get(id);
      req.onsuccess = () => {
        resolve(Boolean(req.result?.position) && req.result?.chapter === '第二章');
        db.close();
      };
      req.onerror = () => { resolve(false); db.close(); };
    };
    open.onerror = () => resolve(false);
  }), resourceId, '等待电子书第二章阅读进度写入超时');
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
  // 电子书目录边界写回资料，任务点据此判断“读到章节末尾”。
  await waitForIdb(readerPage, id => new Promise(resolve => {
    const open = indexedDB.open('zhiyu');
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction('sources').objectStore('sources').get(id);
      request.onsuccess = () => {
        const outline = request.result?.outline || [];
        const labels = outline.map(item => item.chapter);
        resolve(labels.includes('第一章') && labels.includes('第二章')
          && outline.every(item => item.start === null
            || (Number.isFinite(item.start) && item.start >= 0 && item.start <= 100)));
        db.close();
      };
      request.onerror = () => { resolve(false); db.close(); };
    };
    open.onerror = () => resolve(false);
  }), resourceId, '等待电子书目录边界写入超时');
  await waitHighlightOverlay(readerPage);
  bookNav = await readerTab(readerPage, 'nav', 'highlights');
  visiblePane = bookNav.locator('.reader-pane:not([hidden])');
  await visiblePane.locator('.reader-annotation-row').first().waitFor();
  assert.match(await visiblePane.locator('.reader-annotation-text').first().textContent(), /间隔复习/);
  await readerTab(readerPage, 'nav', 'bookmarks');
  visiblePane = bookNav.locator('.reader-pane:not([hidden])');
  await visiblePane.locator('.reader-annotation-row').first().waitFor();
  assert.equal(await visiblePane.locator('.reader-annotation-row').count(), 1, '重载后书签应仍然存在');
  // 阅读器抽屉双向滑入滑出与快速打断恢复：退场期间重新打开不丢失状态，关闭后完全隐藏并归还焦点。
  await closeReaderPanel(readerPage, 'nav');
  await closeReaderPanel(readerPage, 'settings');
  await revealChrome(readerPage);
  await navTrigger(readerPage).click();
  await readerPage.locator('[data-reader-panel="nav"]').waitFor({ state: 'visible' });
  const rapidDrawer = await readerPage.evaluate(() => {
    const panel = document.querySelector('[data-reader-panel="nav"]');
    const edge = panel?.dataset.drawerEdge || '';
    panel?.querySelector('.reader-panel-close')?.click();
    const closingState = panel?.dataset.panelState || '';
    document.querySelector('.reader-actions [data-reader-action="nav"]')?.click();
    return {
      edge,
      closingState,
      reopenedState: panel?.dataset.panelState || '',
      hidden: Boolean(panel?.hidden),
    };
  });
  assert.ok(['left', 'right', 'bottom'].includes(rapidDrawer.edge), '阅读器面板应记录停靠边');
  if (isSystemReduced) {
    assert.equal(rapidDrawer.closingState, '', '减弱动效下关闭面板应立即完成而不停留 closing 态');
  } else {
    assert.equal(rapidDrawer.closingState, 'closing', '标准动效下关闭面板应先进入 closing 退场态');
  }
  assert.equal(rapidDrawer.reopenedState, 'open', '退场中断重新打开后应恢复为 open 状态');
  assert.equal(rapidDrawer.hidden, false);
  await readerPage.waitForTimeout(260);
  assert.equal(await readerPage.locator('[data-reader-panel="nav"]').isVisible(), true,
    '退场中断后面板应保持打开不被旧定时器关闭');
  await closeReaderPanel(readerPage, 'nav');
  await readerTab(readerPage, 'settings', 'more');
  await bookSettings.getByRole('button', { name: '设为全局默认' }).click();
  await readerPage.getByText('本书跟随全局阅读设置。', { exact: true }).waitFor();
  await closeReader(readerPage);
  // 电子书读到下一章后，首页进度应覆盖两个任务点并记录完成活动。
  await page.getByRole('link', { name: '首页', exact: true }).click();
  await page.locator('.project-summary-card').waitFor();
  await page.waitForFunction(() => (document.querySelector('.project-percent')?.textContent || '').trim() === '100%');
  assert.equal(await page.locator('.project-next.is-complete').count(), 1, '读完电子书章节后首页应显示全部任务已完成');
  await page.locator('.activity-item', { hasText: '完成「阅读电子书第一章」' }).waitFor();
  await page.getByRole('link', { name: '目录', exact: true }).click();
  assert.equal(await page.locator('.outline-task-point.is-complete').count(), 2, '目录页应显示两个已完成任务点');
  await page.getByRole('navigation').getByRole('link', { name: '设置' }).click();
  await page.locator('[data-settings-category="reading"]').click();
  await page.locator('[data-settings-panel="reading"]').waitFor();
  assert.equal(await page.locator('.reader-settings-form [name=fontFamily]').inputValue(), 'kai');
  assert.equal(await page.locator('.reader-settings-form [name=fontSize]').inputValue(), String(fontSize));
  assert.equal(await page.locator('.reader-settings-form [name=layout]').inputValue(), 'scroll');
  assert.equal(await page.locator('.reader-settings-form [name=pageAnimation]').inputValue(), 'slide');
  // 新控件交互并自动保存：切换对齐方式、翻页动画与拖动行高滑块，等待自动保存完成并验证 IndexedDB 落盘。
  await page.locator('.reader-settings-form [data-reading-align="start"]').click();
  await page.waitForFunction(() =>
    document.querySelector('[data-reader-save-status]')?.textContent?.trim() === '已自动保存');
  await page.locator('.reader-settings-form [data-reading-page-animation="none"]').click();
  await page.waitForFunction(() =>
    document.querySelector('[data-reader-save-status]')?.textContent?.trim() === '已自动保存');
  await page.locator('.reader-settings-form [name=lineHeight]').evaluate(input => {
    input.value = '1.9';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForFunction(() =>
    document.querySelector('[data-reader-save-status]')?.textContent?.trim() === '已自动保存');
  const savedReader = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('zhiyu', 5);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const value = await new Promise((resolve, reject) => {
      const request = db.transaction('settings').objectStore('settings').get('reader');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return value;
  });
  assert.equal(savedReader?.global?.textAlign, 'start', '分段控件应立即自动保存对齐方式');
  assert.equal(savedReader?.global?.pageAnimation, 'none', '分段控件应立即自动保存翻页动画');
  assert.equal(savedReader?.global?.lineHeight, 1.9, '滑块防抖后应自动保存行高');
  if (destination === 'browser') {
    // 跨断点缩放：从宽屏切到窄屏再切回宽屏，保留当前分类且状态不回退。
    await page.setViewportSize({ width: 700, height: 800 });
    await page.locator('.settings-subpage[data-settings-panel="reading"]').waitFor();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('.settings-layout [data-settings-panel="reading"]').waitFor();
    // 恢复默认偏好：二次确认后重置全局电子书与 PDF 默认值。
    await page.getByRole('button', { name: '恢复默认偏好', exact: true }).click();
    const resetDialog = page.getByRole('dialog');
    await resetDialog.getByRole('button', { name: '恢复默认', exact: true }).click();
    await resetDialog.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.reader-settings-form [name=fontFamily]').inputValue(), 'serif');
    assert.equal(await page.locator('.reader-settings-form [name=fontSize]').inputValue(), '18');
    assert.equal(await page.locator('.reader-settings-form [name=lineHeight]').inputValue(), '1.75');
    assert.equal(await page.locator('.reader-settings-form [name=textAlign]').inputValue(), 'justify');
    assert.equal(await page.locator('.reader-settings-form [name=pageAnimation]').inputValue(), 'slide');
  }
  if (destination === 'browser') {
    await page.setViewportSize({ width: 375, height: 812 });
    readerPage = await openSourceReader(/电子书测试/, 'book');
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
    await exitReader(page);
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  if (kindle) {
    for (const extension of ['mobi', 'azw3']) {
      readerPage = await openSourceReader(new RegExp(extension + '-alice'), 'book');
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
      await closeReader(readerPage);
      console.log('Kindle chapter text read from ' + extension);
    }
  }
  if (video) {
    await openProjectSources();
    await page.getByRole('link', { name: /视频测试/ }).click();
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
        const request = db.transaction('sources').objectStore('sources').get(location.hash.split('/')[1]);
        request.onsuccess = () => { resolve(request.result?.position >= 3.9); db.close(); };
        request.onerror = () => { resolve(false); db.close(); };
      };
      open.onerror = () => resolve(false);
    }));
    await page.reload();
    await page.waitForFunction(() => document.querySelector('video')?.currentTime >= 3.9);
    await openProjectSources();
    const videoRow = page.locator('.source-row', { hasText: '视频测试' });
    await videoRow.waitFor();
    assert.ok(!/未开始/.test(await videoRow.textContent()), '返回项目后视频应显示最新播放进度');
  }
  if (destination === 'electron') {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(390, 844));
    readerPage = await openSourceReader(/电子书测试/, 'book');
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
    await exitReader(page);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1320, 880));
  }
  // 同一本地文件导入第二个项目：独立拷贝，进度与标注互不影响。
  await createProject(secondProjectName);
  await page.getByRole('link', { name: '更多', exact: true }).click();
  await page.locator('.more-card[href$="/sources"]').click();
  await page.locator('.project-sources').waitFor();
  await upload(page, destination, page.getByRole('button', { name: '上传资料' }).first(), '#import-file', [files[0]]);
  await page.locator('.source-row').first().waitFor();
  let secondReader = await openSourceReader(/阅读测试/, 'pdf', secondProjectName);
  await waitReaderReady(secondReader);
  const secondPdfId = await readerResourceId(secondReader);
  const secondSettings = await readerTab(secondReader, 'settings', 'page');
  await secondSettings.getByLabel('跳转到 PDF 页码').fill('2');
  await secondSettings.getByRole('button', { name: '跳转', exact: true }).click();
  await secondReader.waitForFunction(() =>
    (document.querySelector('[data-reader-page]')?.textContent || '').includes('第 2 / 2 页'));
  await revealChrome(secondReader);
  await secondReader.locator('.reader-actions [data-reader-action="bookmark"]').click();
  await secondReader.waitForFunction(() =>
    document.querySelector('.reader-bookmark')?.getAttribute('aria-pressed') === 'true');
  await waitForIdb(secondReader, id => new Promise(resolve => {
    const open = indexedDB.open('zhiyu');
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction('sources').objectStore('sources').get(id);
      request.onsuccess = () => { resolve(Number(request.result?.position) === 2); db.close(); };
      request.onerror = () => { resolve(false); db.close(); };
    };
    open.onerror = () => resolve(false);
  }), secondPdfId, '等待第二个项目的 PDF 进度写入超时');
  await closeReader(secondReader);

  const copies = await page.evaluate(async names => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('zhiyu', 5);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const readAll = store => new Promise((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
    const [sources, projects] = await Promise.all([readAll('sources'), readAll('projects')]);
    db.close();
    const pdfCopyOf = title => {
      const project = projects.find(item => item.title === title);
      const source = sources.find(item => item.projectId === project?.id && item.filename === '阅读测试.pdf');
      return source ? { id: source.id, projectId: source.projectId, position: source.position } : null;
    };
    return { first: pdfCopyOf(names.first), second: pdfCopyOf(names.second) };
  }, { first: projectName, second: secondProjectName });
  assert.ok(copies.first && copies.second, '两个项目应各自保存一份 PDF 拷贝');
  assert.notEqual(copies.first.id, copies.second.id, '同一文件导入不同项目应生成独立资料');
  assert.equal(copies.first.position, 1, '第二个项目的阅读不应改变第一个项目的进度');
  assert.equal(copies.second.position, 2);

  const annotations = await page.evaluate(async ({ firstId, secondId }) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('zhiyu', 5);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const all = await new Promise((resolve, reject) => {
      const request = db.transaction('annotations').objectStore('annotations').getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return {
      first: all.filter(record => record.resourceId === firstId).length,
      second: all.filter(record => record.resourceId === secondId).length,
    };
  }, { firstId: copies.first.id, secondId: copies.second.id });
  assert.deepEqual(annotations, { first: 1, second: 1 }, '两个项目的资料标注应各自独立');

  // 移除第二个项目里的拷贝：文件、封面、标注和进度一并清理，第一个项目不受影响。
  await openProjectSources(secondProjectName);
  await page.getByRole('button', { name: '移除 阅读测试', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '移除', exact: true }).click();
  await page.getByText('项目内还没有资料').waitFor();
  const cleared = await page.evaluate(async sourceId => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('zhiyu', 5);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const read = (store, key) => new Promise((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const annotations = await new Promise((resolve, reject) => {
      const request = db.transaction('annotations').objectStore('annotations')
        .index('resourceId').getAll(sourceId);
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
    const [record, file, thumb] = await Promise.all([
      read('sources', sourceId), read('files', sourceId), read('files', 'thumb:' + sourceId),
    ]);
    db.close();
    return {
      record: record === undefined, file: file === undefined, thumb: thumb === undefined,
      annotations: annotations.length === 0,
    };
  }, copies.second.id);
  assert.deepEqual(cleared,
    { record: true, file: true, thumb: true, annotations: true },
    '移除资料后应清理记录、文件、封面与标注');
  await page.reload();
  await page.getByText('项目内还没有资料').waitFor();
  await openProjectSources(projectName);
  await page.locator('.source-row', { hasText: '阅读测试' }).waitFor();
  assert.equal(await page.locator('.source-row').count(), files.length, '第一个项目的资料不应受第二个项目移除影响');

  // 项目 AI 助手：配置假模型 → 对话创建章节 → 刷新后对话与目录仍在 → 新建/改名/切换/删除对话。
  await page.getByRole('navigation').getByRole('link', { name: '设置' }).click();
  await page.locator('[data-settings-category="models"]').click();
  await page.locator('[data-settings-panel="models"]').waitFor();
  await page.getByRole('button', { name: '添加 API', exact: true }).click();
  const apiDialog = page.getByRole('dialog');
  await apiDialog.getByLabel('名称', { exact: true }).fill('冒烟模型');
  await apiDialog.getByLabel('API 基础地址', { exact: true }).fill(base + '/v1');
  await apiDialog.getByLabel('模型名称', { exact: true }).fill('mock-model');
  await apiDialog.getByRole('button', { name: '保存接口', exact: true }).click();
  await apiDialog.waitFor({ state: 'hidden' });
  await page.getByText('冒烟模型').waitFor();

  await page.getByRole('navigation').getByRole('link', { name: '项目' }).click();
  await heading('项目').waitFor();
  await page.getByRole('link', { name: new RegExp(projectName) }).first().click();
  await heading(projectName).waitFor();
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  const assistant = page.locator('[data-assistant-panel]');
  await assistant.waitFor({ state: 'visible' });
  await page.evaluate(() => Promise.all(
    (document.getElementById('project-assistant')?.getAnimations?.() || [])
      .map(animation => animation.finished.catch(() => {}))));
  const assistantThread = assistant.getByRole('log', { name: '对话消息' });
  assert.equal(await assistant.getByRole('button', { name: '按资料生成目录' }).count(), 1,
    '空对话只显示一个按资料生成目录入口');
  const viewportWidth = await page.evaluate(() => innerWidth);
  const panelBox = await assistant.boundingBox();
  assert.ok(panelBox && panelBox.x + panelBox.width <= viewportWidth + 1, '桌面 AI 面板应停靠在右侧');
  mockAi.replies.push(JSON.stringify({
    reply: '先把目录拆成两章。',
    operations: [
      { type: 'chapter.create', id: 'ai-ch-1', title: '第三章 向量空间' },
      { type: 'chapter.create', id: 'ai-ch-2', title: '第一节 线性相关', parentId: 'ai-ch-1' },
    ],
  }));
  await assistant.getByLabel('向 AI 学习助手发送消息').fill('按讲义把目录拆成两章');
  await assistant.getByRole('button', { name: '发送', exact: true }).click();
  await assistant.locator('.assistant-operation.is-ok').nth(1).waitFor();
  assert.equal(await assistant.locator('.assistant-operation.is-ok').count(), 2,
    '假模型返回的两个创建章节操作都应执行');
  assert.equal(mockAi.requests.length, 2, '执行完操作后应把结果回填给模型继续一轮');
  assert.match(JSON.stringify(mockAi.requests[1].messages), /创建章节成功/, '模型应看到执行结果');
  await assistantThread.getByText('先把目录拆成两章。').waitFor();

  // AI 读取资料：PDF 按页、EPUB 按章节、视频按时间段；读取到的文字回填给模型。
  const projectSources = await page.evaluate(async title => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('zhiyu', 5);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const readAll = store => new Promise((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
    const [sources, projects] = await Promise.all([readAll('sources'), readAll('projects')]);
    db.close();
    const project = projects.find(item => item.title === title);
    return sources.filter(item => item.projectId === project?.id)
      .map(item => ({ id: item.id, kind: item.kind, title: item.title }));
  }, projectName);
  const pdfSource = projectSources.find(item => item.kind === 'pdf' && /阅读测试/.test(item.title));
  const scannedSource = projectSources.find(item => item.kind === 'pdf' && /扫描讲义/.test(item.title));
  const bookSource = projectSources.find(item => item.kind === 'book' && /电子书测试/.test(item.title));
  assert.ok(pdfSource && scannedSource && bookSource, '读取资料前应能在项目里找到 PDF、扫描版 PDF 和电子书');

  mockAi.replies.push(JSON.stringify({
    reply: '先读讲义第 1–2 页。',
    operations: [{
      type: 'source.read', sourceId: pdfSource.id, locator: { kind: 'pages', start: 1, end: 2 },
    }],
  }));
  mockAi.replies.push(JSON.stringify({ reply: 'PDF 第 1 页写的是 A test for PDF.js。', operations: [] }));
  await assistant.getByLabel('向 AI 学习助手发送消息').fill('读一下讲义前两页');
  await assistant.getByRole('button', { name: '发送', exact: true }).click();
  await assistantThread.getByText('PDF 第 1 页写的是 A test for PDF.js。').waitFor();
  let readRequest = JSON.stringify(mockAi.requests.at(-1).messages);
  assert.match(readRequest, /A test for PDF\.js/, '模型应收到 PDF 页面文字');
  assert.match(readRequest, /第 1–2 页/, '读取结果应带页码范围');
  await assistant.locator('.assistant-operation', { hasText: '读取资料' }).waitFor();

  mockAi.replies.push(JSON.stringify({
    reply: '再读电子书第一章。',
    operations: [{
      type: 'source.read', sourceId: bookSource.id, locator: { kind: 'chapter', chapter: '第一章' },
    }],
  }));
  mockAi.replies.push(JSON.stringify({ reply: '「第一章」提到间隔复习可以帮助记忆。', operations: [] }));
  await assistant.getByLabel('向 AI 学习助手发送消息').fill('读一下电子书第一章');
  await assistant.getByRole('button', { name: '发送', exact: true }).click();
  await assistantThread.getByText('「第一章」提到间隔复习可以帮助记忆。').waitFor();
  readRequest = JSON.stringify(mockAi.requests.at(-1).messages);
  assert.match(readRequest, /间隔复习可以帮助记忆/, '模型应收到电子书章节文字');
  assert.match(readRequest, /「第一章」/, '读取结果应带章节定位');

  if (video) {
    const videoSource = projectSources.find(item => item.kind === 'video' && /视频测试/.test(item.title));
    assert.ok(videoSource, '读取视频字幕前应能找到视频资料');
    mockAi.replies.push(JSON.stringify({
      reply: '再读视频前 10 秒的字幕。',
      operations: [{
        type: 'source.read', sourceId: videoSource.id, locator: { kind: 'time', start: 0, end: 8 },
      }],
    }));
    mockAi.replies.push(JSON.stringify({ reply: '视频 00:04 提到视频复习样本。', operations: [] }));
    await assistant.getByLabel('向 AI 学习助手发送消息').fill('读一下视频开头的字幕');
    await assistant.getByRole('button', { name: '发送', exact: true }).click();
    await assistantThread.getByText('视频 00:04 提到视频复习样本。').waitFor();
    readRequest = JSON.stringify(mockAi.requests.at(-1).messages);
    assert.match(readRequest, /视频复习样本/, '模型应收到视频字幕文字');
    assert.match(readRequest, /00:04/, '读取结果应带时间定位');
  }

  // 按资料生成目录：勾选两份 PDF；模型先读有文字的讲义，再读扫描版并跳过，最后创建章节与任务点。
  mockAi.replies.push(JSON.stringify({
    reply: '先读讲义第 1–2 页。',
    operations: [{
      type: 'source.read', sourceId: pdfSource.id, locator: { kind: 'pages', start: 1, end: 2 },
    }],
  }));
  mockAi.replies.push(JSON.stringify({
    reply: '再读扫描讲义。',
    operations: [{
      type: 'source.read', sourceId: scannedSource.id, locator: { kind: 'pages', start: 1, end: 1 },
    }],
  }));
  mockAi.replies.push(JSON.stringify({
    reply: '已按《阅读测试》生成「第四章 线性变换」和阅读任务；《扫描讲义》没有文字层，已跳过。',
    operations: [
      { type: 'chapter.create', id: 'ai-outline-1', title: '第四章 线性变换' },
      {
        type: 'taskPoint.create',
        chapterId: 'ai-outline-1',
        title: '阅读讲义第 1–2 页',
        material: {
          sourceId: pdfSource.id,
          locator: { kind: 'pages', start: 1, end: 2 },
          target: { percent: 100 },
        },
      },
    ],
  }));
  mockAi.replies.push(JSON.stringify({ reply: '目录生成完成。', operations: [] }));
  const beforeOutline = mockAi.requests.length;
  await assistant.getByRole('button', { name: '按资料生成目录' }).click();
  const outlineDialog = page.getByRole('dialog');
  await outlineDialog.getByRole('checkbox').first().waitFor();
  const outlineCheckboxes = outlineDialog.getByRole('checkbox');
  for (let index = 0; index < await outlineCheckboxes.count(); index += 1) {
    if (await outlineCheckboxes.nth(index).isChecked()) await outlineCheckboxes.nth(index).uncheck();
  }
  await outlineDialog.getByRole('checkbox', { name: /阅读测试/ }).check();
  await outlineDialog.getByRole('checkbox', { name: /扫描讲义/ }).check();
  await outlineDialog.getByLabel('补充要求（可选）').fill('每章一个任务点');
  await outlineDialog.getByRole('button', { name: /^(生成目录|重新生成)$/ }).click();
  await outlineDialog.waitFor({ state: 'hidden' });
  await assistantThread.getByText(/已跳过/).waitFor();
  await assistantThread.getByText('目录生成完成。').waitFor();
  const outlineRequests = mockAi.requests.slice(beforeOutline);
  const outlinePrompt = outlineRequests[0].messages.filter(message => message.role === 'user').at(-1).content;
  assert.match(outlinePrompt, /根据下面的资料/,
    '快捷入口应把选中的资料转成目录请求');
  assert.match(outlinePrompt, /阅读测试/, '目录请求应包含勾选的讲义');
  assert.match(outlinePrompt, /扫描讲义/, '目录请求应包含勾选的扫描版');
  assert.match(outlinePrompt, /每章一个任务点/, '目录请求应包含补充要求');
  assert.doesNotMatch(outlinePrompt, /电子书测试/, '未勾选的资料不应出现在目录请求里');
  assert.match(JSON.stringify(outlineRequests.at(-1).messages), /没有文字层/,
    '扫描版读取失败的结果应回填给模型');
  await assistant.locator('.assistant-operation', { hasText: '创建章节' }).last().waitFor();
  assert.equal(await assistant.locator('.assistant-operation.is-ok', { hasText: '第四章 线性变换' }).count(), 1,
    'AI 生成的章节应显示在对话里');

  // AI 生成牌组与卡片：为一个还没有资料的章节建牌组任务点，再批量写入带依据的卡片；
  // 重复卡片被跳过，生成的卡片可以在卡片页继续编辑依据和删除。
  mockAi.replies.push(JSON.stringify({
    reply: '先建「第五章 特征值」和它的词汇牌组。',
    operations: [
      { type: 'chapter.create', id: 'ai-cards-ch', title: '第五章 特征值' },
      {
        type: 'taskPoint.create',
        chapterId: 'ai-cards-ch',
        id: 'ai-deck-tp',
        taskType: 'deck',
        title: '第五章词汇',
      },
    ],
  }));
  mockAi.replies.push(JSON.stringify({
    reply: '为这个牌组生成了 2 张卡片，另有 1 张重复卡片已跳过；'
      + '「第五章 特征值」还没有资料，卡片依据是章节标题。',
    operations: [{
      type: 'card.createMany',
      taskPointId: 'ai-deck-tp',
      cards: [
        { front: '什么是特征值？', back: '使 Av = λv 成立的标量 λ。', basis: '章节标题：第五章 特征值' },
        { front: '特征值的几何意义？', back: '变换后方向不变的向量对应的缩放倍数。', basis: '章节标题：第五章 特征值' },
        { front: '什么是特征值？', back: '使 Av = λv 成立的标量 λ。', basis: '章节标题：第五章 特征值' },
      ],
    }],
  }));
  mockAi.replies.push(JSON.stringify({ reply: '牌组和卡片已经写入项目。', operations: [] }));
  await assistant.getByLabel('向 AI 学习助手发送消息').fill('为第五章生成词汇卡片');
  await assistant.getByRole('button', { name: '发送', exact: true }).click();
  await assistantThread.getByText('牌组和卡片已经写入项目。').waitFor();
  const generateResult = assistant.locator('.assistant-operation.is-ok', { hasText: '生成卡片' });
  await generateResult.waitFor();
  const generateText = await generateResult.textContent();
  assert.match(generateText, /第五章词汇/, '对话里应显示牌组名称');
  assert.match(generateText, /新增 2 张卡片/, '对话里应显示新增卡片数量');
  assert.match(generateText, /跳过 1 张重复卡片/, '重复卡片应被跳过');
  assert.equal(await assistant.locator('.assistant-confirm').count(), 0,
    '逐次确认模式下新增牌组和卡片直接执行，不需要确认');

  // AI 生成测验：为新建章节建测验任务点，再批量写入单选、多选和判断题；
  // 题目直接入库，对话里显示题目数量与题型分布。
  mockAi.replies.push(JSON.stringify({
    reply: '先建「第六章 二次型」和它的测验。',
    operations: [
      { type: 'chapter.create', id: 'ai-quiz-ch', title: '第六章 二次型' },
      {
        type: 'taskPoint.create',
        chapterId: 'ai-quiz-ch',
        id: 'ai-quiz-tp',
        taskType: 'quiz',
        title: '第六章测验',
      },
    ],
  }));
  mockAi.replies.push(JSON.stringify({
    reply: '为「第六章测验」生成了 4 道题（单选 2、多选 1、判断 1）。',
    operations: [{
      type: 'quiz.createMany',
      taskPointId: 'ai-quiz-tp',
      questions: [
        {
          type: 'single',
          prompt: '二次型的标准形是什么？',
          options: ['只含平方项的二次型', '含交叉项的二次型', '一次多项式'],
          answer: [0],
          explanation: '标准形只含平方项。',
        },
        {
          type: 'multiple',
          prompt: '下列哪些是二次型的矩阵？',
          options: ['对称矩阵', '对角矩阵', '上三角矩阵'],
          answer: [0, 1],
          explanation: '二次型的矩阵是对称矩阵，对角矩阵是对称矩阵的特例。',
        },
        {
          type: 'boolean',
          prompt: '二次型的矩阵一定是对称矩阵。',
          answer: true,
          explanation: '二次型总可以写成对称矩阵的形式。',
        },
        {
          type: 'single',
          prompt: '二次型矩阵的秩与什么有关？',
          options: ['非零特征值的个数', '零元素的个数', '行数'],
          answer: [0],
          explanation: '二次型矩阵的秩等于非零特征值的个数。',
        },
      ],
    }],
  }));
  mockAi.replies.push(JSON.stringify({ reply: '测验已经写入项目。', operations: [] }));
  await assistant.getByLabel('向 AI 学习助手发送消息').fill('为第六章生成一个小测验');
  await assistant.getByRole('button', { name: '发送', exact: true }).click();
  await assistantThread.getByText('测验已经写入项目。').waitFor();
  const quizGenerateResult = assistant.locator('.assistant-operation.is-ok', { hasText: '生成测验题目' });
  await quizGenerateResult.waitFor();
  const quizGenerateText = await quizGenerateResult.textContent();
  assert.match(quizGenerateText, /第六章测验/, '对话里应显示测验名称');
  assert.match(quizGenerateText, /新增 4 道题/, '对话里应显示新增题目数量');
  assert.match(quizGenerateText, /单选 2 道/, '对话里应显示单选题数量');
  assert.match(quizGenerateText, /多选 1 道/, '对话里应显示多选题数量');
  assert.match(quizGenerateText, /判断 1 道/, '对话里应显示判断题数量');
  assert.equal(await assistant.locator('.assistant-confirm').count(), 0,
    '逐次确认模式下新增测验和题目直接执行，不需要确认');

  await assistant.getByRole('button', { name: '关闭 AI 学习助手' }).click();
  await assistant.waitFor({ state: 'hidden' });

  // 卡片页：AI 生成的卡片直接入库，并显示生成依据。
  await page.getByRole('link', { name: '更多', exact: true }).click();
  await page.locator('.more-card[href$="/cards"]').click();
  const aiDeckGroup = page.locator('.deck-group', { hasText: '第五章词汇' });
  await aiDeckGroup.waitFor();
  assert.match(await aiDeckGroup.textContent(), /共 2 张卡片/, 'AI 生成的卡片应写入牌组');
  const aiCardRow = aiDeckGroup.locator('.card-row', { hasText: '什么是特征值？' });
  await aiCardRow.waitFor();
  assert.match(await aiCardRow.textContent(), /依据：章节标题：第五章 特征值/, '卡片应显示生成依据');

  // 生成的卡片可以编辑：修正依据后卡片页立即更新。
  await aiCardRow.getByRole('button', { name: /编辑卡片/ }).click();
  const editCardDialog = page.getByRole('dialog');
  await editCardDialog.getByLabel('依据').fill('章节标题：第五章 特征值（已核对）');
  await editCardDialog.getByRole('button', { name: '保存', exact: true }).click();
  await editCardDialog.waitFor({ state: 'hidden' });
  await aiDeckGroup.locator('.card-row', { hasText: '依据：章节标题：第五章 特征值（已核对）' }).waitFor();

  // 生成的卡片可以删除：删除后牌组数量同步更新。
  const secondCardRow = aiDeckGroup.locator('.card-row', { hasText: '特征值的几何意义？' });
  await secondCardRow.getByRole('button', { name: /删除卡片/ }).click();
  const deleteCardDialog = page.getByRole('dialog');
  await deleteCardDialog.getByRole('button', { name: '删除', exact: true }).click();
  await deleteCardDialog.waitFor({ state: 'hidden' });
  await secondCardRow.waitFor({ state: 'detached' });
  assert.match(await aiDeckGroup.textContent(), /共 1 张卡片/, '删除后牌组卡片数量应减少');

  // 测验页：AI 生成的题目直接入库，三种题型齐全，可以作答并提交判分。
  await page.getByRole('navigation', { name: '项目页签' })
    .getByRole('link', { name: '更多', exact: true }).click();
  await page.locator('.more-card[href$="/quizzes"]').click();
  const aiQuizGroup = page.locator('.quiz-group', { hasText: '第六章测验' });
  await aiQuizGroup.waitFor();
  assert.match(await aiQuizGroup.textContent(), /单选题 2 · 多选题 1 · 判断题 1/,
    'AI 生成的 4 道题应写入测验，且三种题型齐全');

  // 生成的题目可以编辑：修正题干后列表立即更新。
  const aiQuizRows = aiQuizGroup.locator('.quiz-question-row');
  assert.equal(await aiQuizRows.count(), 4, 'AI 生成的 4 道题应直接入库');
  await aiQuizGroup.getByRole('button', { name: '编辑第 4 题', exact: true }).click();
  const editQuestionDialog = page.getByRole('dialog');
  await editQuestionDialog.locator('textarea[name="prompt"]').fill('二次型矩阵的秩由什么决定？');
  await editQuestionDialog.getByRole('button', { name: '保存', exact: true }).click();
  await editQuestionDialog.waitFor({ state: 'hidden' });
  await aiQuizGroup.locator('.quiz-question-row', { hasText: '二次型矩阵的秩由什么决定？' }).waitFor();

  // 生成的题目可以删除：删除第 4 题后剩 3 道，题型分布同步更新。
  await aiQuizGroup.getByRole('button', { name: '删除第 4 题', exact: true }).click();
  const deleteQuestionDialog = page.getByRole('dialog');
  await deleteQuestionDialog.getByRole('button', { name: '删除', exact: true }).click();
  await deleteQuestionDialog.waitFor({ state: 'hidden' });
  await aiQuizGroup.locator('.quiz-question-row', { hasText: '二次型矩阵的秩由什么决定？' })
    .waitFor({ state: 'detached' });
  assert.equal(await aiQuizRows.count(), 3, '删除后应剩 3 道题');
  assert.match(await aiQuizGroup.textContent(), /单选题 1 · 多选题 1 · 判断题 1/,
    '删除后题型分布应同步更新');

  await aiQuizGroup.getByRole('link', { name: '开始测验', exact: true }).click();
  const aiQuizQuestions = page.locator('.quiz-question');
  await aiQuizQuestions.first().waitFor();
  assert.equal(await aiQuizQuestions.count(), 3, '作答页应显示 AI 生成的 3 道题');
  assert.equal(await page.locator('.quiz-answer').count(), 0, '作答过程中不应显示 AI 生成的正确答案');
  assert.equal(await page.locator('.quiz-explanation').count(), 0, '作答过程中不应显示 AI 生成的解析');
  await aiQuizQuestions.nth(0).getByRole('radio').nth(0).check();
  await aiQuizQuestions.nth(1).getByRole('checkbox').nth(0).check();
  await aiQuizQuestions.nth(1).getByRole('checkbox').nth(1).check();
  await aiQuizQuestions.nth(2).getByRole('radio').nth(0).check();
  await page.getByRole('button', { name: '提交测验', exact: true }).click();
  await page.locator('.quiz-score').waitFor();
  assert.match(await page.locator('.quiz-score').textContent(), /3 \/ 3 分/,
    '提交 AI 生成的测验后应判分');
  assert.match(await page.locator('#toast').textContent(), /任务点已完成/, '提交后测验任务点应完成');
  await page.locator('.page-heading').getByRole('link', { name: '返回测验', exact: true }).click();
  const finishedAiQuizGroup = page.locator('.quiz-group', { hasText: '第六章测验' });
  await finishedAiQuizGroup.waitFor();
  assert.match(await finishedAiQuizGroup.textContent(), /最近成绩 3 \/ 3 分/,
    '完成的 AI 测验应显示最近成绩');

  await page.getByRole('link', { name: '目录', exact: true }).click();
  await page.locator('.outline-title', { hasText: '第三章 向量空间' }).waitFor();
  await page.locator('.outline-children .outline-title', { hasText: '第一节 线性相关' }).waitFor();
  await page.locator('.outline-title', { hasText: '第四章 线性变换' }).waitFor();
  const generatedTask = page.locator('.outline-task-point', { hasText: '阅读讲义第 1–2 页' });
  await generatedTask.waitFor();
  assert.match(await generatedTask.textContent(), /阅读第 1–2 页/, 'AI 创建的任务点应带资料范围');
  assert.match(await generatedTask.textContent(), /读到范围末尾/, 'AI 创建的任务点应带完成标准');
  const generatedQuizTask = page.locator('.outline-task-point', { hasText: '第六章测验' });
  await generatedQuizTask.waitFor();
  assert.match(await generatedQuizTask.textContent(), /共 3 道题/, '目录页应显示 AI 生成测验的题目数量');
  assert.match(await generatedQuizTask.textContent(), /已完成/, '提交后 AI 生成的测验任务点应完成');

  // 刷新后对话、消息和 AI 创建的目录都还在。
  await page.reload();
  await heading(projectName).waitFor();
  // AI 生成的卡片与依据也持久化在 IndexedDB 里。
  const storedAiCards = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('zhiyu', 5);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const cards = await new Promise((resolve, reject) => {
      const request = db.transaction('cards').objectStore('cards').getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return cards.map(card => ({ front: card.front, basis: card.basis }));
  });
  const generatedCards = storedAiCards.filter(card => /特征值/.test(card.front));
  assert.equal(generatedCards.length, 1, '刷新后 AI 生成且保留下来的卡片应仍在存储里');
  assert.equal(generatedCards[0].basis, '章节标题：第五章 特征值（已核对）',
    '刷新后卡片被修正过的依据应仍然保留');
  // AI 生成的测验题目与成绩也持久化在 IndexedDB 里。
  const storedAiQuiz = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('zhiyu', 5);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const quizzes = await new Promise((resolve, reject) => {
      const request = db.transaction('quizzes').objectStore('quizzes').getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return quizzes.map(quiz => ({
      title: quiz.title,
      types: (quiz.questions || []).map(question => question.type),
      explanations: (quiz.questions || []).map(question => question.explanation),
      scores: (quiz.submissions || []).map(item => item.score + '/' + item.total),
    }));
  });
  const generatedQuiz = storedAiQuiz.find(quiz => quiz.title === '第六章测验');
  assert.deepEqual(generatedQuiz?.types, ['single', 'multiple', 'boolean'],
    '刷新后 AI 生成的三种题型应仍在存储里');
  assert.ok(generatedQuiz.explanations.every(Boolean), 'AI 生成的题目应保存解析');
  assert.deepEqual(generatedQuiz.scores, ['3/3'], 'AI 生成的测验提交后应保存成绩');
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  await assistant.waitFor({ state: 'visible' });
  await page.evaluate(() => Promise.all(
    (document.getElementById('project-assistant')?.getAnimations?.() || [])
      .map(animation => animation.finished.catch(() => {}))));
  await assistantThread.getByText('按讲义把目录拆成两章').waitFor();
  await assistantThread.getByText('先把目录拆成两章。').waitFor();
  if (destination === 'browser') {
    await page.setViewportSize({ width: 375, height: 812 });
    const narrow = await assistant.boundingBox();
    assert.ok(narrow && narrow.x <= 1 && narrow.width >= 374, '窄屏 AI 面板应占满宽度');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'AI 面板不应造成横向溢出');
    await page.setViewportSize({ width: 1280, height: 800 });
  }

  // 多条对话：新建、改名、切换、删除。
  await assistant.getByRole('button', { name: '新建对话' }).click();
  await assistant.getByRole('button', { name: '重命名对话' }).click();
  const renameDialog = page.getByRole('dialog');
  await renameDialog.getByLabel('对话名称').fill('向量空间讨论');
  await renameDialog.getByRole('button', { name: '保存', exact: true }).click();
  await renameDialog.waitFor({ state: 'hidden' });
  assert.equal(await assistant.getByLabel('当前对话').locator('option:checked').textContent(),
    '向量空间讨论', '改名后应选中新的对话名称');
  await assistant.getByLabel('当前对话').selectOption({ label: '按讲义把目录拆成两章' });
  await assistantThread.getByText('先把目录拆成两章。').waitFor();
  await assistant.getByLabel('当前对话').selectOption({ label: '向量空间讨论' });
  await assistant.getByRole('button', { name: '删除对话' }).click();
  const deleteDialog = page.getByRole('dialog');
  await deleteDialog.getByRole('button', { name: '删除', exact: true }).click();
  await deleteDialog.waitFor({ state: 'hidden' });
  const conversationLabels = await assistant.getByLabel('当前对话').locator('option').allTextContents();
  assert.ok(!conversationLabels.includes('向量空间讨论'), '删除的对话不应再出现在列表里');
  assert.ok(conversationLabels.includes('按讲义把目录拆成两章'), '删除后应切回剩余对话');

  // 权限模式：默认逐次确认，切换后随项目保存；刷新后仍然生效。
  await assistant.getByRole('button', { name: '关闭 AI 学习助手' }).click();
  await assistant.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '项目设置', exact: true }).click();
  const permissionDialog = page.getByRole('dialog');
  await permissionDialog.getByRole('radio').first().waitFor();
  assert.equal(await permissionDialog.getByRole('radio', { name: /逐次确认/ }).isChecked(), true,
    '项目默认权限模式是逐次确认');
  await permissionDialog.getByRole('radio', { name: /完全信任/ }).check();
  await permissionDialog.getByRole('button', { name: '保存', exact: true }).click();
  await permissionDialog.waitFor({ state: 'hidden' });
  await page.reload();
  await heading(projectName).waitFor();
  await page.getByRole('button', { name: '项目设置', exact: true }).click();
  const reopenedPermissions = page.getByRole('dialog');
  assert.equal(await reopenedPermissions.getByRole('radio', { name: /完全信任/ }).isChecked(), true,
    '刷新后权限模式仍随项目保存');
  await reopenedPermissions.getByRole('radio', { name: /逐次确认/ }).check();
  await reopenedPermissions.getByRole('button', { name: '保存', exact: true }).click();
  await reopenedPermissions.waitFor({ state: 'hidden' });

  // 删除确认：危险操作先出确认卡；取消不执行，确认后才删除。
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  await assistant.waitFor({ state: 'visible' });
  mockAi.replies.push(JSON.stringify({
    reply: '要删除「第四章 线性变换」。',
    operations: [{ type: 'chapter.delete', chapterId: 'ai-outline-1' }],
  }));
  await assistant.getByLabel('向 AI 学习助手发送消息').fill('删除第四章');
  await assistant.getByRole('button', { name: '发送', exact: true }).click();
  await assistant.locator('.assistant-confirm').waitFor();
  assert.equal(await assistant.getByRole('button', { name: '撤销上一次操作' }).count(), 0,
    '待确认的删除还没有执行，不能撤销');
  await assistant.locator('.assistant-confirm').getByRole('button', { name: '取消', exact: true }).click();
  await assistant.getByText('已取消：删除章节').waitFor();
  await assistant.getByRole('button', { name: '关闭 AI 学习助手' }).click();
  await page.locator('.outline-title', { hasText: '第四章 线性变换' }).waitFor();

  // 再次发起删除并确认：章节从目录消失，随后一步撤销恢复。
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  await assistant.waitFor({ state: 'visible' });
  mockAi.replies.push(JSON.stringify({
    reply: '要删除「第四章 线性变换」。',
    operations: [{ type: 'chapter.delete', chapterId: 'ai-outline-1' }],
  }));
  mockAi.replies.push(JSON.stringify({ reply: '第四章已删除。', operations: [] }));
  await assistant.getByLabel('向 AI 学习助手发送消息').fill('删除第四章');
  await assistant.getByRole('button', { name: '发送', exact: true }).click();
  await assistant.locator('.assistant-confirm').waitFor();
  await page.evaluate(() => {
    const msg = document.querySelector('.assistant-confirm')?.closest('.assistant-message');
    if (msg) msg.__zhiyuPendingMessage = true;
  });
  await assistant.locator('.assistant-confirm').getByRole('button', { name: '确认执行', exact: true }).click();
  await assistantThread.getByText('第四章已删除。').waitFor();
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-message]') && [...document.querySelectorAll('.assistant-message')].some(node => node.__zhiyuPendingMessage))), true,
    '确认危险操作后原消息气泡应原地替换结果而非整块重建');
  assert.equal(await page.locator('.outline-title', { hasText: '第四章 线性变换' }).count(), 0,
    '确认后危险操作才执行');

  await assistant.getByRole('button', { name: '撤销上一次操作' }).click();
  await assistant.getByText(/已撤销这次操作/).waitFor();
  assert.equal(await page.locator('.outline-title', { hasText: '第四章 线性变换' }).count(), 1,
    '撤销后章节回到目录');
  assert.equal(await assistant.getByRole('button', { name: '撤销上一次操作' }).count(), 0,
    '只支持一步撤销，撤销后不再提供更早批次');

  // 撤销写入存储：刷新后目录仍是撤销后的状态。
  await page.reload();
  await heading(projectName).waitFor();
  await page.locator('.outline-title', { hasText: '第四章 线性变换' }).waitFor();

  // 项目设置：改名并查看统计；删除前需要勾选二次确认，删除后列表、刷新和存储用量一致。
  await page.getByRole('button', { name: '项目设置', exact: true }).click();
  const projectSettings = page.getByRole('dialog');
  await projectSettings.locator('.stat-grid').waitFor();
  const statsText = await projectSettings.locator('.stat-grid').textContent();
  assert.match(statsText, /份资料/, '项目设置应显示资料统计');
  assert.match(statsText, /个任务点/, '项目设置应显示任务点统计');
  await projectSettings.getByLabel('项目名称', { exact: true }).fill(renamedProjectName);
  await projectSettings.getByRole('button', { name: '保存', exact: true }).click();
  await projectSettings.waitFor({ state: 'hidden' });
  await heading(renamedProjectName).waitFor();

  await page.getByRole('button', { name: '删除项目', exact: true }).click();
  const deleteProjectDialog = page.getByRole('dialog');
  const confirmDelete = deleteProjectDialog.getByRole('button', { name: '确认删除', exact: true });
  await confirmDelete.waitFor();
  assert.equal(await confirmDelete.isDisabled(), true, '未勾选二次确认时不能删除项目');
  assert.match(await deleteProjectDialog.textContent(), /资料/,
    '删除确认应列出会被级联清理的数据');
  await deleteProjectDialog.locator('input[name="acknowledge"]').check();
  await confirmDelete.click();
  await deleteProjectDialog.waitFor({ state: 'hidden' });
  await heading('项目').waitFor();
  assert.equal(await page.getByRole('link', { name: new RegExp(renamedProjectName) }).count(), 0,
    '删除后项目列表不应再有该项目');
  assert.equal(await page.getByRole('link', { name: new RegExp(secondProjectName) }).count(), 1,
    '删除一个项目不应影响其他项目');

  const afterDelete = await readProjectStores();
  assert.equal(afterDelete.projects.length, 1, '删除后应只剩另一个项目');
  for (const name of ['chapters', 'taskPoints', 'sources', 'decks', 'cards', 'quizzes',
    'conversations', 'messages', 'annotations', 'files']) {
    assert.equal(afterDelete[name].length, 0, '删除项目后 ' + name + ' 不应有残留');
  }
  await page.reload();
  await heading('项目').waitFor();
  assert.equal(await page.getByRole('link', { name: new RegExp(renamedProjectName) }).count(), 0,
    '刷新后已删除的项目不应回来');

  // 基础交互双向动效：弹窗退场（取消 / 关闭 / Escape）、退场中断恢复、Toast 原地更新与自动退场、减弱动效降级。
  await page.getByRole('button', { name: '新建项目', exact: true }).first().click();
  await page.getByRole('dialog').waitFor();
  const cancelCloseState = await page.evaluate(() => {
    const dialog = document.getElementById('dialog');
    dialog?.querySelector('[data-close].button')?.click();
    return { open: Boolean(dialog?.open), state: dialog?.dataset.dialogState || '' };
  });
  if (isSystemReduced) {
    assert.equal(cancelCloseState.open, false, '系统减弱动效下点击取消应立即关闭弹窗');
    assert.equal(cancelCloseState.state, '', '系统减弱动效下关闭后不应残留状态');
  } else {
    assert.equal(cancelCloseState.open, true, '标准动效下点击取消应先播放退场再关闭原生弹窗');
    assert.equal(cancelCloseState.state, 'closing', '点击取消后应进入 closing 退场状态');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
  }

  await page.getByRole('button', { name: '新建项目', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });

  await page.getByRole('button', { name: '新建项目', exact: true }).first().click();
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });

  if (!isSystemReduced) {
    // 退场中断：旧弹窗退场期间立即打开重命名弹窗，不应被旧定时器关闭。
    await page.getByRole('button', { name: '新建项目', exact: true }).first().click();
    await page.getByRole('dialog').waitFor();
    const interrupted = await page.evaluate(() => {
      const dialog = document.getElementById('dialog');
      dialog?.querySelector('[data-close]')?.click();
      const wasClosing = dialog?.dataset.dialogState === 'closing';
      document.querySelector('[data-project-action="rename"]')?.click();
      return { wasClosing, open: Boolean(dialog?.open), state: dialog?.dataset.dialogState || '' };
    });
    assert.equal(interrupted.wasClosing, true, '中断前弹窗应处于退场态');
    assert.equal(interrupted.open, true, '中断后新弹窗应保持打开');
    assert.equal(interrupted.state, 'open', '中断后新弹窗应重置为 open 状态');
    await page.waitForTimeout(260);
    assert.equal(await page.evaluate(() => Boolean(document.getElementById('dialog')?.open)), true,
      '旧退场动画结束时不应误关新弹窗');
  } else {
    await page.locator('[data-project-action="rename"]').first().click();
    await page.getByRole('dialog').waitFor();
  }

  // 提交重命名触发 Toast，再立即改回原名验证原地更新不堆叠并自动退场隐藏。
  const renameProjectDialog = page.getByRole('dialog');
  await renameProjectDialog.getByLabel('项目名称', { exact: true }).fill(secondProjectName + '（动效）');
  await renameProjectDialog.getByRole('button', { name: '保存', exact: true }).click();
  await renameProjectDialog.waitFor({ state: 'hidden' });
  await page.locator('#toast').filter({ hasText: '已重命名项目' }).waitFor();
  await page.locator('[data-project-action="rename"]').first().click();
  const restoreProjectDialog = page.getByRole('dialog');
  await restoreProjectDialog.getByLabel('项目名称', { exact: true }).fill(secondProjectName);
  await restoreProjectDialog.getByRole('button', { name: '保存', exact: true }).click();
  await restoreProjectDialog.waitFor({ state: 'hidden' });
  const toastState = await page.evaluate(() => ({
    count: document.querySelectorAll('#toast').length,
    state: document.getElementById('toast')?.dataset.toastState || '',
    text: document.getElementById('toast')?.textContent || '',
  }));
  assert.equal(toastState.count, 1, 'Toast 原地更新不应堆叠多个提示条');
  assert.equal(toastState.state, 'open', 'Toast 更新后应保持 open 状态');
  assert.match(toastState.text, /已重命名项目/);
  await page.waitForFunction(() => {
    const toast = document.getElementById('toast');
    return Boolean(toast && !toast.textContent && getComputedStyle(toast).display === 'none');
  }, null, { timeout: 6000 });

  // 减弱动效模式：弹窗、FLIP 降级、AI 助手固定定位与页签即时切换验证，之后恢复跟随系统。
  await page.evaluate(() => { location.hash = 'settings/appearance'; });
  await page.locator('#content [data-motion-mode="reduce"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.motion === 'reduce');
  await page.evaluate(() => { location.hash = 'projects'; });
  await page.getByRole('button', { name: '新建项目', exact: true }).first().click();
  await page.getByRole('dialog').waitFor();
  const syncClose = await page.evaluate(() => {
    const dialog = document.getElementById('dialog');
    dialog?.querySelector('[data-close]')?.click();
    return { open: Boolean(dialog?.open), state: dialog?.dataset.dialogState || '' };
  });
  assert.equal(syncClose.open, false, '减弱动效模式下弹窗退场应立即关闭');
  assert.equal(syncClose.state, '', '减弱动效模式下关闭后不应残留状态属性');

  await page.locator('.project-card-main').first().click();
  await heading(secondProjectName).waitFor();
  assert.equal(await page.evaluate(() => document.querySelectorAll('.flip-container-veil').length), 0,
    '减弱动效模式下进入项目不应生成 FLIP 遮罩');
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  await page.locator('#project-assistant').waitFor({ state: 'visible' });
  const reducedAssistantBounds = await page.evaluate(() => {
    const r = document.getElementById('project-assistant')?.getBoundingClientRect();
    return r ? {
      right: Math.round(r.right), bottom: Math.round(r.bottom),
      vw: innerWidth, vh: innerHeight,
      overflow: document.documentElement.scrollWidth - innerWidth,
    } : null;
  });
  assert.ok(reducedAssistantBounds
    && Math.abs(reducedAssistantBounds.right - reducedAssistantBounds.vw) <= 2
    && Math.abs(reducedAssistantBounds.bottom - reducedAssistantBounds.vh) <= 2
    && reducedAssistantBounds.overflow <= 1,
  '减弱动效模式下 AI 助手面板应固定贴合视口且无横向溢出');
  await page.evaluate(() => {
    document.querySelector('#content .project-tabs a[data-tab-key="outline"]')?.click();
  });
  await page.locator('#content [data-project-tab="outline"]').waitFor();
  assert.equal(await page.evaluate(() => document.querySelector('#content .project-tabs')?.dataset.indicatorAnimate || ''), '',
    '减弱动效模式下页签胶囊不应启用滑动动画');
  await page.getByRole('button', { name: '关闭 AI 学习助手', exact: true }).click();
  const reducedAssistantHidden = await page.evaluate(() => ({
    hidden: Boolean(document.getElementById('project-assistant')?.hidden),
    state: document.getElementById('project-assistant')?.dataset.assistantState || '',
  }));
  assert.equal(reducedAssistantHidden.hidden, true, '减弱动效模式下关闭 AI 助手应立即隐藏');
  assert.equal(reducedAssistantHidden.state, '', '减弱动效模式下关闭 AI 助手不应残留状态');

  await page.evaluate(() => { location.hash = 'settings/appearance'; });
  await page.locator('#content [data-motion-mode="auto"]').click();
  await page.waitForFunction(expected => document.documentElement.dataset.motion === expected,
    isSystemReduced ? 'reduce' : 'standard');

  // 容器 FLIP 转场、浏览器后退降级、快速打断清理与宽屏设置外壳复用。
  await page.evaluate(() => {
    window.__zhiyuFlipVeilCount = 0;
    window.__zhiyuFlipObserver?.disconnect();
    window.__zhiyuFlipObserver = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType === 1 && node.classList?.contains('flip-container-veil')) {
            window.__zhiyuFlipVeilCount += 1;
          }
        }
      }
    });
    window.__zhiyuFlipObserver.observe(document.body, { childList: true });
    location.hash = 'projects';
  });
  await heading('项目').waitFor();
  await page.evaluate(() => { window.__zhiyuFlipVeilCount = 0; });
  await page.locator('.project-card-main').first().click();
  await heading(secondProjectName).waitFor();
  await page.waitForFunction(() =>
    document.querySelectorAll('.flip-container-veil').length === 0
    && !document.querySelector('#content .page')?.style.transform,
  null, { timeout: 3000 });
  const enterFlipCount = await page.evaluate(() => window.__zhiyuFlipVeilCount);
  if (isSystemReduced) {
    assert.equal(enterFlipCount, 0, '系统减弱动效下进入项目不应触发 FLIP 遮罩');
  } else {
    assert.ok(enterFlipCount >= 1, '从项目列表点击卡片进入项目应触发 FLIP 容器过渡');
  }

  // 确认 FLIP 落定后打开 AI 助手面板仍贴合视口（无残留 transform 影响 fixed 定位）。
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
  await page.locator('#project-assistant').waitFor({ state: 'visible' });
  const assistantRect = await page.evaluate(() => {
    const panel = document.getElementById('project-assistant');
    const r = panel?.getBoundingClientRect();
    return r ? { right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width) } : null;
  });
  assert.ok(assistantRect && assistantRect.width > 0, 'FLIP 后打开 AI 助手面板应正常显示');

  // 项目外壳复用、分段页签滑块与 AI 面板在切换页签时的连续性。
  const beforeProjectTab = await page.evaluate(() => {
    const shell = document.querySelector('#content .project-page');
    const tabs = document.querySelector('#content .project-tabs');
    const panel = document.getElementById('project-assistant');
    const indicator = tabs?.querySelector('.segmented-indicator');
    if (shell) shell.__zhiyuSmokeProjectShell = true;
    if (tabs) tabs.__zhiyuSmokeProjectTabs = true;
    if (panel) panel.__zhiyuSmokeAssistant = true;
    return { transform: indicator?.style.transform || '' };
  });
  await page.evaluate(() => {
    document.querySelector('#content .project-tabs a[data-tab-key="outline"]')?.click();
  });
  await page.locator('#content [data-project-tab="outline"]').waitFor();
  const afterProjectTab = await page.evaluate(() => {
    const shell = document.querySelector('#content .project-page');
    const tabs = document.querySelector('#content .project-tabs');
    const panel = document.getElementById('project-assistant');
    const indicator = tabs?.querySelector('.segmented-indicator');
    return {
      reusedShell: Boolean(shell?.__zhiyuSmokeProjectShell),
      reusedTabs: Boolean(tabs?.__zhiyuSmokeProjectTabs),
      reusedPanel: Boolean(panel?.__zhiyuSmokeAssistant),
      panelVisible: Boolean(panel && !panel.hidden),
      transform: indicator?.style.transform || '',
      animate: tabs?.dataset.indicatorAnimate || '',
    };
  });
  assert.equal(afterProjectTab.reusedShell, true, '项目内切换页签应复用外层项目壳');
  assert.equal(afterProjectTab.reusedTabs, true, '项目内切换页签应复用分段页签栏');
  assert.equal(afterProjectTab.reusedPanel, true, '项目内切换页签应保持 AI 助手面板连续展开');
  assert.equal(afterProjectTab.panelVisible, true, '切换页签后 AI 助手面板应保持可见');
  assert.ok(afterProjectTab.transform && afterProjectTab.transform !== beforeProjectTab.transform,
    '切换项目页签后激活胶囊应横向移动');
  assert.equal(afterProjectTab.animate, isSystemReduced ? '' : 'true',
    isSystemReduced ? '减弱动效下项目页签胶囊不应启用滑动过渡' : '标准动效下项目页签胶囊应启用滑动过渡');

  await page.getByRole('button', { name: '关闭 AI 学习助手', exact: true }).click();
  await page.locator('#project-assistant').waitFor({ state: 'hidden' });

  // 点击返回所有项目应触发收起 FLIP 并清理残留样式。
  await page.evaluate(() => { window.__zhiyuFlipVeilCount = 0; });
  await page.locator('.project-back a[href="#projects"]').click();
  await heading('项目').waitFor();
  await page.waitForFunction(() =>
    document.querySelectorAll('.flip-container-veil').length === 0
    && !document.querySelector('.project-card')?.style.transform,
  null, { timeout: 3000 });

  // 浏览器前进/后退应降级为标准转场，不出现 FLIP 飞跃遮罩。
  await page.evaluate(() => { window.__zhiyuFlipVeilCount = 0; });
  await page.goBack();
  await heading(secondProjectName).waitFor();
  await page.waitForTimeout(80);
  assert.equal(await page.evaluate(() => window.__zhiyuFlipVeilCount), 0,
    '浏览器后退不应触发 FLIP 容器飞跃');

  // 快速打断：进入项目中途立即跳转设置页，应立即清理 FLIP 遮罩与内联变换。
  await page.evaluate(() => { location.hash = 'projects'; });
  await heading('项目').waitFor();
  await page.locator('.project-card-main').first().click();
  await page.evaluate(() => { location.hash = 'settings'; });
  await page.waitForFunction(() => {
    const p = document.querySelector('#content .page');
    return document.querySelectorAll('.flip-container-veil').length === 0
      && (!p?.dataset.routeTransition || p.dataset.routeTransition === 'settled' || p.dataset.routeTransition === 'none')
      && !p?.style.transform
      && !p?.style.willChange;
  }, null, { timeout: 3000 });

  // 宽屏设置切换分类应复用 .settings-layout 外壳；窄屏下验证 hub <-> subpage 往返。
  const isWideSettings = await page.evaluate(() => matchMedia('(min-width: 720px)').matches);
  if (isWideSettings) {
    await page.evaluate(() => { location.hash = 'settings/appearance'; });
    await page.locator('[data-settings-panel="appearance"]').waitFor();
    await page.evaluate(() => {
      const layout = document.querySelector('.settings-layout');
      if (layout) layout.__zhiyuReusedLayout = true;
    });
    await page.locator('.settings-nav-item[data-settings-category="reading"]').click();
    await page.locator('[data-settings-panel="reading"]').waitFor();
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('.settings-layout')?.__zhiyuReusedLayout)), true,
      '宽屏设置切换分类应复用外层双栏外壳');
  } else {
    await page.evaluate(() => { location.hash = 'settings'; });
    await page.locator('.settings-hub').waitFor();
    await page.evaluate(() => { window.__zhiyuFlipVeilCount = 0; });
    await page.locator('.settings-hub-item[data-settings-category="reading"]').click();
    await page.locator('.settings-subpage[data-settings-panel="reading"]').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('.flip-container-veil').length === 0, null, { timeout: 3000 });
    if (isSystemReduced) {
      assert.equal(await page.evaluate(() => window.__zhiyuFlipVeilCount), 0, '减弱动效下窄屏设置不应生成 FLIP 遮罩');
    } else {
      assert.ok(await page.evaluate(() => window.__zhiyuFlipVeilCount) >= 1, '窄屏设置进入子页应触发容器转场');
    }
    await page.locator('.settings-subpage .project-back a[href="#settings"]').click();
    await page.locator('.settings-hub').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('.flip-container-veil').length === 0, null, { timeout: 3000 });
  }
  await page.evaluate(() => {
    window.__zhiyuFlipObserver?.disconnect();
    delete window.__zhiyuFlipObserver;
    delete window.__zhiyuFlipVeilCount;
  });

  // 设置页存储用量与删除结果一致，并能清理已删除项目遗留的残留数据。
  await page.getByRole('navigation').getByRole('link', { name: '设置' }).click();
  await page.locator('[data-settings-category="storage"]').click();
  await page.locator('[data-settings-panel="storage"] .storage-stats').waitFor();
  const storageText = await page.locator('.storage-card').textContent();
  assert.match(storageText, /1 个项目 · 0 个章节 · 0 个任务点/, '存储用量应反映删除结果');
  assert.match(storageText, /没有发现已删除项目遗留的数据/, '正常删除后不应有残留数据');

  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('zhiyu', 5);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(
        ['sources', 'files', 'annotations', 'chapters', 'conversations', 'messages'], 'readwrite');
      transaction.objectStore('sources').put({
        id: 'ghost-source', projectId: 'ghost-project', title: '幽灵资料', kind: 'pdf',
        filename: 'ghost.pdf', size: 1024, created: 1, updatedAt: 1,
      }, 'ghost-source');
      transaction.objectStore('files').put(new Blob(['ghost']), 'ghost-source');
      transaction.objectStore('files').put(new Blob(['thumb']), 'thumb:ghost-source');
      transaction.objectStore('annotations').put({
        id: 'ghost-annotation', resourceId: 'ghost-source', type: 'bookmark',
      }, 'ghost-annotation');
      transaction.objectStore('chapters').put({
        id: 'ghost-chapter', projectId: 'ghost-project', title: '幽灵章节',
      }, 'ghost-chapter');
      transaction.objectStore('conversations').put({
        id: 'ghost-conversation', projectId: 'ghost-project', title: '幽灵对话',
      }, 'ghost-conversation');
      transaction.objectStore('messages').put({
        id: 'ghost-message', projectId: 'ghost-project', conversationId: 'ghost-conversation',
        role: 'user', text: '旧项目的消息', seq: 1,
      }, 'ghost-message');
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
  });
  await page.reload();
  await page.locator('[data-settings-panel="storage"] .storage-residue').waitFor();
  assert.match(await page.locator('.storage-residue').textContent(), /7 项残留数据/,
    '设置页应统计已删除项目遗留的残留数据');
  await page.getByRole('button', { name: '清理残留', exact: true }).click();
  const cleanupDialog = page.getByRole('dialog');
  await cleanupDialog.getByRole('button', { name: '清理', exact: true }).click();
  await cleanupDialog.waitFor({ state: 'hidden' });
  await page.getByText('没有发现已删除项目遗留的数据').waitFor();
  const cleaned = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('zhiyu', 5);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const read = (store, key) => new Promise((resolve, reject) => {
      const request = db.transaction(store).objectStore(store).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = {
      source: await read('sources', 'ghost-source'),
      file: await read('files', 'ghost-source'),
      thumb: await read('files', 'thumb:ghost-source'),
      annotation: await read('annotations', 'ghost-annotation'),
      chapter: await read('chapters', 'ghost-chapter'),
      conversation: await read('conversations', 'ghost-conversation'),
      message: await read('messages', 'ghost-message'),
    };
    db.close();
    return Object.fromEntries(Object.entries(result).map(([key, value]) => [key, value === undefined]));
  });
  assert.deepEqual(cleaned, {
    source: true, file: true, thumb: true, annotation: true,
    chapter: true, conversation: true, message: true,
  }, '清理残留应删除记录、文件、标注、章节、对话与消息');

  // 关于与许可：先回到设置分类入口以兼容窄屏分组，再校验版本号展示与许可证弹窗加载。
  await page.getByRole('navigation').getByRole('link', { name: '设置' }).click();
  await page.locator('[data-settings-category="about"]').click();
  await page.locator('[data-settings-panel="about"] .about-card').waitFor();
  assert.match(await page.locator('[data-settings-panel="about"] .about-card').textContent(),
    new RegExp('v' + appVersion.replace(/\./g, '\\.')),
    '设置关于页应展示与包配置一致的版本号 v' + appVersion);
  await page.getByRole('button', { name: '查看许可证', exact: true }).click();
  const licenseDialog = page.getByRole('dialog');
  await licenseDialog.locator('.license-viewer').waitFor();
  assert.match(await licenseDialog.locator('.license-viewer').textContent(), /MIT|知屿/,
    '开源许可证弹窗应显示许可证正文');
  await licenseDialog.getByRole('button', { name: '关闭', exact: true }).first().click();
  await licenseDialog.waitFor({ state: 'hidden' });

  assert.deepEqual(errors, []);
  console.log(destination + ': project sources upload/open/refresh/independent copies/removal, '
    + 'manual outline create/reject/rename/delete/refresh, '
    + 'AI conversation creating chapters, reading PDF pages/EPUB chapters/video subtitles, '
    + 'generating an outline from selected sources with skipped scanned PDF and conversation management, '
    + 'AI generating a deck with deduplicated, cited cards that can be edited and deleted, '
    + 'AI generating a quiz with single/multiple/boolean questions that can be edited, deleted and answered, '
    + 'project settings rename/stats, delete confirm/cascade/refresh, storage usage/cleanup, one-step undo, '
    + 'PDF, EPUB and ' + (video ? 'video/subtitles' : 'video skipped') + ' passed');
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
    const context = await browser.newContext({
      reducedMotion: reducedMotionMode ? 'reduce' : 'no-preference',
    });
    page = await context.newPage();
    await browse(page, 'browser');
  }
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


