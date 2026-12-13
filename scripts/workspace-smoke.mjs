import { chromium } from 'playwright-core';
import { epubFixture } from './epub-fixture.mjs';
import assert from 'node:assert/strict';

function buildTextPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const line of ['Eigenvalue Linear Algebra', 'Vector Basis Orthogonal']) {
    const stream = `BT /F1 14 Tf 24 300 Td (${line}) Tj ET`;
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, idx) => {
    offsets.push(pdf.length);
    pdf += `${idx + 1} 0 obj\n${body}\nendobj\n`;
  });
  const start = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return Buffer.from(pdf);
}

async function auditReaderVisual(page, label) {
  const report = await page.evaluate(() => {
    const root = document.querySelector('.reading');
    if (!root) return { ok: false, reason: 'missing .reading' };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = root.getBoundingClientRect();
    const overflowX = document.documentElement.scrollWidth > vw + 1 || root.scrollWidth > root.clientWidth + 1;
    const topbar = root.querySelector('.reader-topbar')?.getBoundingClientRect();
    const bottombar = root.querySelector('.reader-bottombar')?.getBoundingClientRect();
    const openPanel = [...root.querySelectorAll('.reader-panel')].find((p) => !p.hasAttribute('hidden'));
    const panelRect = openPanel?.getBoundingClientRect();
    const buttons = [...root.querySelectorAll('button:not([hidden])')]
      .filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && !b.closest('[hidden]');
      })
      .map((b) => b.getBoundingClientRect());
    const minBtnHeight = buttons.length ? Math.min(...buttons.map((b) => b.height)) : 0;
    const cs = getComputedStyle(root);
    return {
      ok: true,
      theme: root.getAttribute('data-theme'),
      layout: root.getAttribute('data-panel-layout'),
      overflowX,
      vw,
      vh,
      rootRect: { width: rect.width, height: rect.height },
      topbarInBounds: topbar ? topbar.left >= -1 && topbar.right <= vw + 1 : false,
      bottombarInBounds: bottombar ? bottombar.left >= -1 && bottombar.right <= vw + 1 : false,
      panelInBounds: panelRect ? panelRect.left >= -1 && panelRect.right <= vw + 1 && panelRect.bottom <= vh + 1 : true,
      minBtnHeight,
      bg: cs.backgroundColor,
      fg: cs.color,
    };
  });
  assert.equal(report.ok, true, `${label}: ${report.reason || ''}`);
  assert.equal(report.overflowX, false, `${label}: horizontal overflow detected`);
  assert.equal(report.topbarInBounds, true, `${label}: topbar out of bounds`);
  assert.equal(report.bottombarInBounds, true, `${label}: bottombar out of bounds`);
  assert.equal(report.panelInBounds, true, `${label}: open panel out of bounds`);
  assert.ok(report.minBtnHeight >= 34, `${label}: button height too small (${report.minBtnHeight})`);
  assert.notEqual(report.bg, report.fg, `${label}: background and foreground color must differ`);
}

const browser = await chromium.launch({ channel: process.env.ZHIYU_BROWSER_CHANNEL || 'msedge' });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(15000);
  page.on('pageerror', console.error);
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  await page.goto(process.env.ZHIYU_URL || 'http://127.0.0.1:3219');

  // 0. 设置页：全局阅读偏好与减弱动效降级验证
  await page.getByRole('link', { name: '设置', exact: true }).click();
  await page.getByRole('heading', { name: '阅读偏好', exact: true }).waitFor();
  await page.getByLabel('默认字体').selectOption('sans');
  await page.getByText('已保存全局阅读偏好', { exact: true }).waitFor();
  await page.getByRole('radio', { name: '减弱动效', exact: true }).check();
  await page.getByText('已开启全局减弱动效，翻页动画自动降级为无动画。').waitFor();
  await page.reload();
  await page.locator('select[aria-label="默认字体"]:not([disabled])').waitFor();
  assert.equal(await page.getByLabel('默认字体').inputValue(), 'sans');
  await page.getByRole('radio', { name: '标准动效', exact: true }).check();
  page.once('dialog', async (d) => {
    await d.accept();
  });
  await page.getByRole('button', { name: '恢复默认偏好', exact: true }).click();
  await page.getByText('已恢复默认阅读偏好', { exact: true }).waitFor();
  await page.getByRole('link', { name: '项目', exact: true }).click();

  // 1. 项目创建、跨项目独立导入与级联删除
  await page.getByRole('button', { name: '新建项目', exact: true }).first().click();
  await page.getByRole('textbox').fill('代数');
  await click('创建');
  await click('代数');
  await click('更多');
  await click('资料');
  const pdf = buildTextPdf();
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '教材.pdf', mimeType: 'application/pdf', buffer: pdf });
  await page.getByText('2 页', { exact: true }).waitFor();

  const counts = () =>
    page.evaluate(async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('zhiyu-files');
      return Promise.all(
        ['sources', 'covers'].map(
          async (name) => (await Array.fromAsync((await root.getDirectoryHandle(name)).keys())).length,
        ),
      );
    });
  assert.deepEqual(await counts(), [1, 1]);
  const cover = page.locator('.workspace img');
  await cover.waitFor();
  await cover.evaluate((img) => img.decode());
  assert.equal(await cover.evaluate((img) => img.naturalWidth / img.naturalHeight), 2 / 3);

  await click('返回项目');
  await click('新建项目');
  await page.getByRole('textbox').fill('几何');
  await click('创建');
  await click('几何');
  await click('更多');
  await click('资料');
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '教材.pdf', mimeType: 'application/pdf', buffer: pdf });
  await page.getByText('2 页', { exact: true }).waitFor();
  assert.deepEqual(await counts(), [2, 2]);
  await click('返回项目');
  await click('删除 几何');
  await page.getByRole('checkbox').check();
  await click('确认删除');
  await page.getByText('已删除项目', { exact: true }).waitFor();
  assert.deepEqual(await counts(), [1, 1]);

  // 2. 目录任务点与 PDF 阅读器闭环（标注、搜索、单文件偏好、工具栏隐藏、面板与双主题视觉审计）
  await click('代数');
  await click('目录');
  await page.getByLabel('章节名称').fill('第一章');
  await click('添加章节');
  await page.getByLabel('任务名称').fill('读第一页');
  await page.getByLabel('学习范围').fill('1-2');
  await click('添加任务');
  await page.getByText('读第一页', { exact: true }).waitFor();
  await page.reload();
  await click('代数');
  await page.getByText(/下一项.*读第一页/).waitFor();
  await click('更多');
  await click('资料');
  await click('阅读');
  await page.getByText('第 1 / 2 页').waitFor();

  // 工具栏自动隐藏与点击切换
  await page.waitForFunction(() => document.querySelector('.reading')?.getAttribute('data-chrome') === 'hidden');
  await page.locator('.reading .reader-stage').click({ position: { x: 20, y: 200 } });
  await page.waitForFunction(() => document.querySelector('.reading')?.getAttribute('data-chrome') === 'visible');

  // PDF 书签
  await page.getByRole('button', { name: '添加书签', exact: true }).click();
  await page.getByText('已添加书签', { exact: true }).waitFor();

  // PDF TextLayer 文本选区 -> 高亮 & 笔记
  await page.locator('.textLayer span').first().waitFor();
  await page.evaluate(() => {
    const span = document.querySelector('.pdf-page[data-page="1"] .textLayer span');
    if (!span) throw new Error('missing PDF textLayer span');
    const range = document.createRange();
    range.selectNodeContents(span);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    span.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.getByRole('button', { name: '高亮黄色', exact: true }).click();
  await page.getByText('已添加高亮', { exact: true }).waitFor();

  await page.evaluate(() => {
    const span = document.querySelector('.pdf-page[data-page="1"] .textLayer span');
    const range = document.createRange();
    range.selectNodeContents(span);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    span.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.getByRole('button', { name: '添加笔记', exact: true }).click();
  await page.getByLabel('笔记内容').fill('PDF核心笔记');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByText('已保存笔记', { exact: true }).waitFor();

  // 面板切换（阅读导航 <-> 阅读设置）与高亮/笔记编辑
  await page.getByRole('button', { name: '阅读导航', exact: true }).click();
  await auditReaderVisual(page, 'PDF 浅色宽屏导航面板');
  await page.getByRole('tab', { name: /高亮/ }).click();
  await page.getByLabel('修改高亮颜色').selectOption('green');
  await page.getByText('已更新颜色', { exact: true }).waitFor();
  await page.getByRole('tab', { name: /笔记/ }).click();
  await page.getByText('PDF核心笔记', { exact: true }).waitFor();
  await page.getByRole('button', { name: /编辑笔记/ }).click();
  await page.getByLabel('笔记内容').fill('PDF修订笔记');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByText('已更新笔记', { exact: true }).waitFor();

  // PDF 全文搜索定位
  await page.getByLabel('全文搜索输入框').fill('Basis');
  await page.getByRole('button', { name: '执行搜索', exact: true }).click();
  await page.getByText(/第 2 页 \(1\)/).waitFor();
  await page.locator('.reader-search-item').first().click();
  await page.getByText('第 2 / 2 页').waitFor();

  // PDF 设置面板切换（单页 + 适页）+ 窄屏底部抽屉 + 暗色模式视觉审计
  await page.getByRole('button', { name: '阅读设置', exact: true }).click();
  await page.getByRole('button', { name: '单页', exact: true }).click();
  await page.getByRole('button', { name: '适页', exact: true }).click();
  await auditReaderVisual(page, 'PDF 浅色宽屏设置面板');
  await page.getByRole('button', { name: '关闭阅读设置', exact: true }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '阅读设置', exact: true }).click();
  await auditReaderVisual(page, 'PDF 窄屏底部抽屉');
  await page.getByRole('button', { name: '关闭阅读设置', exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.getByRole('button', { name: '阅读设置', exact: true }).click();
  await page.getByRole('button', { name: '主题 深色', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.reader-pdf-scroll')?.getAttribute('data-pdf-theme') === 'dark');
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  await auditReaderVisual(page, 'PDF 暗色主题面板');
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'light';
  });

  await click('退出阅读');
  await click('首页');
  await page.getByText('已完成 1 / 1').waitFor();

  // 刷新后重开 PDF 验证标注、页码与单文件设置持久化
  await page.reload();
  await click('代数');
  await click('更多');
  await click('资料');
  await click('阅读');
  await page.getByText('第 2 / 2 页').waitFor();
  await page.getByRole('button', { name: '阅读导航', exact: true }).click();
  await page.getByRole('tab', { name: /笔记/ }).click();
  await page.getByText('PDF修订笔记', { exact: true }).waitFor();
  await page.getByRole('tab', { name: /高亮/ }).click();
  assert.equal(await page.getByLabel('修改高亮颜色').inputValue(), 'green');
  await click('退出阅读');

  // 移除 PDF 资料并确认级联清理任务点与文件
  let message;
  page.once('dialog', async (d) => {
    message = d.message();
    await d.accept();
  });
  await click('移除');
  await page.getByText('暂无资料').waitFor();
  assert.match(message, /读第一页/);
  assert.deepEqual(await counts(), [0, 0]);
  await click('首页');
  await page.getByText('已完成 0 / 0').waitFor();

  // 3. 电子书阅读器闭环（书签、高亮、笔记、全书搜索、单文件偏好与级联清理）
  await click('更多');
  await click('资料');
  await page.locator('input[type=file]').setInputFiles({
    name: '读本.epub',
    mimeType: 'application/epub+zip',
    buffer: epubFixture(),
  });
  await page.getByText('测试作者').waitFor();
  await click('目录');
  await page.getByLabel('任务名称').fill('读第二章');
  await page.getByLabel('学习范围').fill('2');
  await click('添加任务');
  await page.getByText('读第二章', { exact: true }).waitFor();
  await click('首页');
  await click('阅读');
  await page.getByText(/第 1 \/ 2 章/).waitFor();

  // 电子书书签、高亮与笔记
  await page.getByRole('button', { name: '添加书签', exact: true }).click();
  await page.getByText('已添加书签', { exact: true }).waitFor();
  await page.evaluate(() => {
    const view = document.querySelector('foliate-view');
    const content = view?.renderer?.getContents?.()?.[0];
    const p = content?.doc?.querySelector('p');
    if (!p) throw new Error('missing epub paragraph');
    const range = content.doc.createRange();
    range.selectNodeContents(p);
    const sel = content.doc.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    content.doc.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.getByRole('button', { name: '高亮蓝色', exact: true }).click();
  await page.getByText('已添加高亮', { exact: true }).waitFor();

  await page.evaluate(() => {
    const view = document.querySelector('foliate-view');
    const content = view?.renderer?.getContents?.()?.[0];
    const p = content?.doc?.querySelector('p');
    const range = content.doc.createRange();
    range.selectNodeContents(p);
    const sel = content.doc.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    content.doc.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.getByRole('button', { name: '添加笔记', exact: true }).click();
  await page.getByLabel('笔记内容').fill('电子书笔记');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByText('已保存笔记', { exact: true }).waitFor();

  // 电子书全书搜索
  await page.getByRole('button', { name: '全文搜索', exact: true }).click();
  await page.getByLabel('全文搜索输入框').fill('间隔复习');
  await page.getByRole('button', { name: '执行搜索', exact: true }).click();
  await page.locator('.reader-search-item').first().waitFor();
  await page.locator('.reader-search-item').first().click();

  // 电子书主题与双栏偏好 + 暗色视觉审计
  await page.getByRole('button', { name: '阅读设置', exact: true }).click();
  await page.getByRole('button', { name: '主题 米黄', exact: true }).click();
  await page.getByRole('tab', { name: '布局' }).click();
  await page.getByRole('button', { name: '双栏', exact: true }).click();
  await auditReaderVisual(page, 'EPUB 米黄双栏设置面板');
  await page.getByRole('button', { name: '关闭阅读设置', exact: true }).click();

  await click('下一页');
  await page.getByText(/第 2 \/ 2 章/).waitFor();
  await click('退出阅读');
  await page.getByText('已完成 1 / 1').waitFor();
  await page.reload();
  await click('代数');
  await page.getByText('已完成 1 / 1').waitFor();
  await click('更多');
  await click('资料');
  await click('阅读');
  await page.getByText(/第 2 \/ 2 章/).waitFor();
  await page.getByRole('button', { name: '阅读导航', exact: true }).click();
  await page.getByRole('tab', { name: /笔记/ }).click();
  await page.getByText('电子书笔记', { exact: true }).waitFor();
  await page.getByRole('button', { name: '关闭阅读导航', exact: true }).click();
  await page.getByLabel('阅读目录').selectOption({ label: '第一章' });
  await page.getByText(/第 1 \/ 2 章/).waitFor();
  await click('退出阅读');

  // 移除电子书并确认设置页统计中标注归零
  page.once('dialog', async (d) => {
    await d.accept();
  });
  await click('移除');
  await page.getByText('暂无资料').waitFor();
  await page.getByRole('link', { name: '设置', exact: true }).click();
  await page.getByText(/0 条标注/).waitFor();
  console.log('项目资料、目录、标注、全文搜索、偏好设置与视觉审计冒烟全部通过');
} finally {
  await browser.close();
}
