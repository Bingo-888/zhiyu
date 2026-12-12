import { chromium } from 'playwright-core';
import { epubFixture } from './epub-fixture.mjs';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ channel: process.env.ZHIYU_BROWSER_CHANNEL || 'msedge' });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', console.error);
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  await page.goto(process.env.ZHIYU_URL || 'http://127.0.0.1:3219');
  await click('新建项目');
  await page.getByRole('textbox').fill('代数');
  await click('创建');
  await click('代数');
  await click('更多');
  await click('资料');
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  for (const body of [
    '/Type /Catalog /Pages 2 0 R',
    '/Type /Pages /Kids [3 0 R 4 0 R] /Count 2',
    '/Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << >>',
    '/Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << >>',
  ]) {
    offsets.push(pdf.length);
    pdf += offsets.length + ' 0 obj\n<< ' + body + ' >>\nendobj\n';
  }
  const start = pdf.length;
  pdf +=
    'xref\n0 5\n0000000000 65535 f \n' +
    offsets.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n' +
    start +
    '\n%%EOF';
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: '教材.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf) });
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
    .setInputFiles({ name: '教材.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf) });
  await page.getByText('2 页', { exact: true }).waitFor();
  assert.deepEqual(await counts(), [2, 2]);
  await click('返回项目');
  await click('删除 几何');
  await page.getByRole('checkbox').check();
  await click('确认删除');
  await page.getByText('已删除项目', { exact: true }).waitFor();
  assert.deepEqual(await counts(), [1, 1]);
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
  await click('下一页');
  await page.getByText('第 2 / 2 页').waitFor();
  await click('退出阅读');
  await click('首页');
  await page.getByText('已完成 1 / 1').waitFor();
  await click('更多');
  await click('资料');
  await click('阅读');
  await page.getByText('第 2 / 2 页').waitFor();
  await click('退出阅读');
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
  await click('更多');
  await click('资料');
  await page.locator('input[type=file]').setInputFiles({
    name: '读本.epub', mimeType: 'application/epub+zip', buffer: epubFixture(),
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
  await page.getByLabel('阅读目录').selectOption({ label: '第一章' });
  await page.getByText(/第 1 \/ 2 章/).waitFor();
  await click('退出阅读');
  console.log('项目资料与目录冒烟通过');
} finally {
  await browser.close();
}
