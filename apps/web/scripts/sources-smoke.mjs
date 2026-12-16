import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const origin =
  process.env.ZHIYU_WEB_ORIGIN ??
  process.env.ZHIYU_URL ??
  'http://127.0.0.1:3000';
const browser = await chromium.launch({
  channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium',
});

function installHooks() {
  const hooks = {
    delayOnce: {},
    failures: {},
    messages: {},
    counts: {},
    omitSourceOnce: null,
    before(operation) {
      hooks.counts[operation] = (hooks.counts[operation] || 0) + 1;
      if (hooks.failures[operation] > 0) {
        hooks.failures[operation] -= 1;
        throw new Error(hooks.messages[operation] || `模拟 ${operation} 失败`);
      }
      if (hooks.delayOnce[operation] > 0) {
        const delay = hooks.delayOnce[operation];
        delete hooks.delayOnce[operation];
        return new Promise((resolve) => setTimeout(resolve, delay));
      }
      return undefined;
    },
    after(operation, _args, result) {
      if (operation !== 'workspace' || !hooks.omitSourceOnce) return;
      const sourceId = hooks.omitSourceOnce;
      hooks.omitSourceOnce = null;
      if (result && typeof result === 'object' && Array.isArray(result.sources)) {
        result.sources = result.sources.filter((source) => source.id !== sourceId);
        result.tasks = result.tasks.filter((task) => task.source_id !== sourceId);
      }
    },
  };
  window.__zhiyuRepositoryHooks = hooks;
}

function escapePdfText(value) {
  return value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildPdf(pages) {
  const pageIds = pages.map((_, index) => 4 + index * 2);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  pages.forEach((text, index) => {
    const contentId = 5 + index * 2;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    const stream = `BT /F1 12 Tf 72 720 Td (${escapePdfText(text)}) Tj ET`;
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  });
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

const appearance = (style, theme, motion) =>
  JSON.stringify({ version: 2, style, theme, motion });

let failure;
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  });
  await context.addInitScript(installHooks);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  let nativeConfirmSeen = false;
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => {
    nativeConfirmSeen = true;
    void dialog.dismiss();
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const setHooks = (patch) =>
    page.evaluate((value) => {
      for (const key of Object.keys(value)) {
        const current = window.__zhiyuRepositoryHooks[key];
        if (current && typeof current === 'object' && value[key] && typeof value[key] === 'object') {
          Object.assign(current, value[key]);
        } else {
          window.__zhiyuRepositoryHooks[key] = value[key];
        }
      }
    }, patch);
  const rowFor = (title) =>
    page.locator('.source-row').filter({ has: page.getByText(title, { exact: true }) });
  const changeCoverFile = (sourceId, action) =>
    page.evaluate(
      async ({ id, operation }) => {
        const root = await navigator.storage.getDirectory();
        const files = await root.getDirectoryHandle('zhiyu-files');
        const covers = await files.getDirectoryHandle('covers');
        if (operation === 'remove') {
          await covers.removeEntry(id);
          return;
        }
        const file = await covers.getFileHandle(id, { create: true });
        const output = await file.createWritable();
        await output.write(new Blob([new Uint8Array([1, 2, 3, 4])]));
        await output.close();
      },
      { id: sourceId, operation: action },
    );

  await page.goto(origin);
  await page.getByText('暂无项目', { exact: true }).waitFor();
  await button('新建项目').click();
  const projectDialog = page.getByRole('dialog', { name: '新建项目' });
  await projectDialog.getByLabel('项目名称').fill('资料清单验收');
  await projectDialog.getByRole('button', { name: '创建', exact: true }).click();
  await projectDialog.waitFor({ state: 'hidden' });
  await button('资料清单验收').click();
  await page.waitForURL(/\/project\/[^/]+$/);
  const projectId = decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);
  await button('导入资料').click();
  await page.waitForURL(new RegExp(`/project/${projectId}/sources$`));

  // Empty state and file picker capabilities.
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
  await page.getByRole('heading', { name: '还没有学习资料', exact: true }).waitFor();
  assert.equal(await page.locator('.sources-panel button.ui-button-primary:visible').count(), 1);
  assert.equal(await button('导入资料').count(), 1);
  assert.equal(await button('导入第一份资料').count(), 1);
  const input = page.locator('#source-import-input');
  assert.equal(await input.getAttribute('multiple'), '');
  const accept = await input.getAttribute('accept');
  for (const extension of ['.pdf', '.epub', '.mobi', '.azw3', '.mp4', '.mkv']) {
    assert.ok(accept?.includes(extension), `格式选择缺少 ${extension}`);
  }

  const lecture = {
    name: '学习笔记.pdf',
    mimeType: 'application/pdf',
    buffer: buildPdf(['向量', '子空间', '基', '维数', '矩阵']),
  };
  const longTitle =
    '这是一个非常非常长的中文学习资料标题用于验证两百百分比文本放大时仍然完整重排并且所有操作依然可见.pdf';
  const longBook = { name: longTitle, mimeType: 'application/pdf', buffer: buildPdf(['长标题']) };
  const broken = { name: '坏文件.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') };

  // A failed import keeps existing data (empty here) and retries the same file.
  await setHooks({
    failures: { importSource: 1 },
    messages: { importSource: '模拟磁盘空间不足' },
  });
  await input.setInputFiles(lecture);
  const importAlert = page.getByRole('alert').filter({ hasText: '模拟磁盘空间不足' });
  await importAlert.waitFor();
  assert.match(await importAlert.innerText(), /1 份资料未导入/);
  assert.equal(await page.locator('.source-row').count(), 0);
  await button('重试失败项').click();
  await rowFor('学习笔记.pdf').waitFor();
  await page.getByText(/5 页/).waitFor();

  // Multiple selection exposes busy progress, blocks a second submission and
  // lets covers arrive asynchronously with a matching skeleton.
  await setHooks({ delayOnce: { importSource: 450, cover: 500 } });
  const fileInput = input;
  await fileInput.setInputFiles([longBook, broken]);
  const importButton = button('导入资料');
  await page.waitForFunction(
    () => document.querySelector('button.ui-button-primary')?.getAttribute('aria-busy') === 'true',
  );
  assert.equal(await importButton.isDisabled(), true);
  assert.equal(await page.locator('input#source-import-input').isDisabled(), true);
  await page.getByRole('progressbar', { name: '资料导入进度' }).waitFor();
  await page.waitForFunction(
    () => document.querySelectorAll('.source-row').length === 3,
    null,
    { timeout: 20000 },
  );
  assert.equal(await button('导入资料').isDisabled(), false);
  assert.equal(await page.locator('.sources-panel button.ui-button-primary:visible').count(), 1);
  await rowFor(longTitle).waitFor();
  await rowFor(longTitle).getByLabel(`打开《${longTitle}》`).waitFor();
  await rowFor(longTitle).getByText(/1 页/).waitFor();

  // Failed cover keeps the row readable and retries in place. Reduced motion
  // removes the skeleton shimmer.
  const brokenRow = rowFor('坏文件.pdf');
  await brokenRow.getByText('封面生成失败', { exact: true }).waitFor();
  assert.equal(await brokenRow.getByRole('button', { name: '阅读《坏文件.pdf》' }).isEnabled(), true);
  await page.evaluate(
    ({ value }) => localStorage.setItem('zhiyu:appearance', value),
    { value: appearance('md3', 'light', 'reduced') },
  );
  await page.reload();
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
  const brokenAgain = rowFor('坏文件.pdf');
  await brokenAgain.getByText('封面生成失败', { exact: true }).waitFor();
  await setHooks({ delayOnce: { cover: 450 } });
  await brokenAgain.getByRole('button', { name: '重试生成《坏文件.pdf》' }).click();
  const skeleton = brokenAgain.locator('.source-cover-skeleton');
  await skeleton.waitFor();
  assert.equal(
    await skeleton.locator('.ui-skeleton').evaluate((node) => getComputedStyle(node, '::after').display),
    'none',
  );
  await brokenAgain.getByText('封面生成失败', { exact: true }).waitFor();

  // Missing stored cover and undecodable image bytes are separate states.
  // Retrying regenerates new bytes instead of reopening the same broken file;
  // a failed generation keeps the row usable and can be retried in place.
  const lectureCoverRow = rowFor('学习笔记.pdf');
  await lectureCoverRow.locator('.source-cover-ready img').waitFor({ timeout: 20000 });
  const lectureCoverId = await lectureCoverRow.getAttribute('data-source-id');
  await changeCoverFile(lectureCoverId, 'remove');
  await page.reload();
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
  await lectureCoverRow.getByText('封面加载失败', { exact: false }).waitFor();
  await setHooks({
    delayOnce: { cover: 350 },
    failures: { cover: 1 },
    messages: { cover: '模拟封面写入失败' },
  });
  await lectureCoverRow.getByRole('button', { name: '重新生成封面《学习笔记.pdf》' }).click();
  await lectureCoverRow.locator('.source-cover-skeleton').waitFor();
  await lectureCoverRow.getByText(/重新生成封面失败：模拟封面写入失败/).waitFor();
  await lectureCoverRow.getByRole('button', { name: '重新生成封面《学习笔记.pdf》' }).click();
  await lectureCoverRow.locator('.source-cover-ready img').waitFor({ timeout: 20000 });

  const longCoverRow = rowFor(longTitle);
  await longCoverRow.locator('.source-cover-ready img').waitFor({ timeout: 20000 });
  const longCoverId = await longCoverRow.getAttribute('data-source-id');
  await changeCoverFile(longCoverId, 'corrupt');
  await page.reload();
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
  await longCoverRow.getByText('封面无法显示', { exact: false }).waitFor();
  await longCoverRow.getByRole('button', { name: `重新生成封面《${longTitle}》` }).click();
  await longCoverRow.locator('.source-cover-ready img').waitFor({ timeout: 20000 });

  // Restore standard motion for the remaining interaction checks.
  await page.evaluate(
    ({ value }) => localStorage.setItem('zhiyu:appearance', value),
    { value: appearance('md3', 'light', 'standard') },
  );
  await page.reload();
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
  await page.setViewportSize({ width: 1280, height: 480 });
  const lectureRow = rowFor('学习笔记.pdf');
  await lectureRow.scrollIntoViewIfNeeded();
  const beforeScroll = await page.evaluate(() => window.scrollY);
  const lectureId = await lectureRow.getAttribute('data-source-id');

  // Cancelling an in-flight open removes the host and never mounts a reader.
  await setHooks({ delayOnce: { listAnnotations: 600 } });
  await lectureRow.getByRole('button', { name: '阅读《学习笔记.pdf》' }).click();
  const loadingDialog = page.locator('.reader-host-dialog[open]');
  await loadingDialog.getByRole('heading', { name: '《学习笔记.pdf》', exact: true }).waitFor();
  // Loading copy advances through four steps; any of them is a valid named loading state.
  assert.match(
    await loadingDialog.innerText(),
    /正在(准备阅读器组件|读取本地资料文件|恢复标注与阅读偏好|打开资料内容)/,
  );
  await loadingDialog.getByRole('button', { name: '返回项目', exact: true }).click();
  await page.locator('.reader-host-dialog[open]').waitFor({ state: 'hidden' });
  await page.waitForTimeout(750);
  assert.equal(await page.locator('.reading').count(), 0, '取消后不应留下阅读器');
  await page.waitForFunction(
    (id) => document.activeElement?.dataset.focusKey === `source-open-${id}`,
    lectureId,
  );
  assert.ok(Math.abs((await page.evaluate(() => window.scrollY)) - beforeScroll) <= 2);

  // Successful open, exit, scroll restoration and focus return.
  const rowBox = await lectureRow.boundingBox();
  await lectureRow.evaluate((row) => row.scrollIntoView({ block: 'center' }));
  const savedScroll = await page.evaluate(() => window.scrollY);
  await setHooks({ delayOnce: { listAnnotations: 350 } });
  await lectureRow.getByRole('button', { name: '阅读《学习笔记.pdf》' }).click();
  await loadingDialog.getByRole('heading', { name: '《学习笔记.pdf》', exact: true }).waitFor();
  await page.locator('.reading').waitFor({ timeout: 20000 });
  await button('退出阅读').click();
  await page.locator('.reading').waitFor({ state: 'detached', timeout: 20000 });
  await page.waitForFunction(
    (id) => document.activeElement?.dataset.focusKey === `source-open-${id}`,
    lectureId,
  );
  assert.ok(Math.abs((await page.evaluate(() => window.scrollY)) - savedScroll) <= 2);
  assert.ok(rowBox);

  // If the source disappeared while the reader was open, the return path
  // falls back to the list heading and announces the missing row.
  await setHooks({ omitSourceOnce: lectureId });
  await lectureRow.getByRole('button', { name: '阅读《学习笔记.pdf》' }).click();
  await page.locator('.reading').waitFor({ timeout: 20000 });
  await button('退出阅读').click();
  await page.locator('.reading').waitFor({ state: 'detached', timeout: 20000 });
  await lectureRow.waitFor({ state: 'detached' });
  await page.waitForFunction(
    () => document.activeElement?.id === 'sources-page-title',
  );
  await page
    .locator('.workspace [role="status"]')
    .filter({ hasText: '资料《学习笔记.pdf》已不存在，已返回资料列表' })
    .waitFor();
  await page.reload();
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
  await rowFor('学习笔记.pdf').waitFor();

  // Invalid content reaches the host error view with reason, retry and return.
  await rowFor('坏文件.pdf').getByRole('button', { name: '阅读《坏文件.pdf》' }).click();
  const errorDialog = page.locator('.reader-host-dialog[open]');
  await errorDialog.getByRole('heading', { name: '无法打开《坏文件.pdf》', exact: true }).waitFor({
    timeout: 20000,
  });
  assert.match(
    await errorDialog.getByRole('alert').innerText(),
    /无法阅读|Invalid PDF|文件/,
  );
  assert.equal(await errorDialog.getByRole('button', { name: '返回项目', exact: true }).count(), 1);
  assert.equal(await errorDialog.getByRole('button', { name: '重试', exact: true }).count(), 1);
  await setHooks({ delayOnce: { listAnnotations: 300 } });
  await errorDialog.getByRole('button', { name: '重试', exact: true }).click();
  await loadingDialog.getByRole('heading', { name: '《坏文件.pdf》', exact: true }).waitFor();
  await errorDialog.getByRole('heading', { name: '无法打开《坏文件.pdf》', exact: true }).waitFor({
    timeout: 20000,
  });
  await errorDialog.getByRole('button', { name: '返回项目', exact: true }).click();
  await rowFor('坏文件.pdf').waitFor();

  // Create a real task point so the remove confirmation derives its cascade.
  await tab('目录').click();
  await button('新建章节').click();
  let dialog = page.getByRole('dialog', { name: '新建章节' });
  await dialog.getByLabel('章节名称').fill('第一章');
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await button('添加任务点').click();
  dialog = page.getByRole('dialog', { name: '新建任务点' });
  await dialog.getByLabel('资料任务名称').fill('理解向量');
  await dialog.getByLabel('引用资料（必填）').selectOption({ label: '学习笔记.pdf' });
  await dialog.getByLabel('学习范围').fill('1-1');
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.goto(`${origin}/project/${projectId}/sources`);
  await page.getByText('关联 1 个任务点', { exact: true }).waitFor();

  // Cancel does not write; failure keeps the row and dialog; retry succeeds.
  const removeCountBefore = await page.evaluate(
    () => window.__zhiyuRepositoryHooks.counts.removeSource || 0,
  );
  await lectureRow.getByRole('button', { name: '移除《学习笔记.pdf》' }).click();
  dialog = page.getByRole('dialog', { name: '移除资料' });
  assert.equal(await dialog.getByRole('button', { name: '确认移除', exact: true }).isDisabled(), true);
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(
    await page.evaluate(() => window.__zhiyuRepositoryHooks.counts.removeSource || 0),
    removeCountBefore,
  );

  await lectureRow.getByRole('button', { name: '移除《学习笔记.pdf》' }).click();
  dialog = page.getByRole('dialog', { name: '移除资料' });
  await dialog.getByRole('list', { name: '受影响的任务点' }).getByText('理解向量', { exact: true }).waitFor();
  await dialog.getByLabel('我已了解，移除后无法恢复').check();
  await setHooks({
    failures: { removeSource: 1 },
    messages: { removeSource: '模拟文件占用' },
  });
  await dialog.getByRole('button', { name: '确认移除', exact: true }).click();
  await dialog.getByRole('alert').filter({ hasText: '模拟文件占用' }).waitFor();
  assert.equal(await lectureRow.count(), 1, '失败时资料必须保留');
  await dialog.getByRole('button', { name: '确认移除', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await lectureRow.waitFor({ state: 'detached' });
  await page.goto(`${origin}/project/${projectId}/outline`);
  assert.equal(await page.getByText('理解向量', { exact: true }).count(), 0);

  // Four widths, both styles, both themes and both motions stay inside the viewport.
  await page.goto(`${origin}/project/${projectId}/sources`);
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
  for (const style of ['md3', 'winui']) {
    for (const theme of ['light', 'dark']) {
      for (const motion of ['standard', 'reduced']) {
        await page.evaluate(
          ({ value }) => localStorage.setItem('zhiyu:appearance', value),
          { value: appearance(style, theme, motion) },
        );
        await page.reload();
        await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
        for (const width of [390, 720, 1008, 1440]) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          const layout = await page.evaluate(() => {
            const overflow = document.documentElement.scrollWidth - window.innerWidth;
            const rows = [...document.querySelectorAll('.source-row')].map((row) => {
              const rect = row.getBoundingClientRect();
              return { left: rect.left, right: rect.right };
            });
            const actions = [...document.querySelectorAll('.source-actions .ui-button, .source-cover-feedback .ui-button')]
              .filter((node) => node.getClientRects().length > 0)
              .map((node) => {
                const rect = node.getBoundingClientRect();
                return {
                  width: rect.width,
                  height: rect.height,
                  left: rect.left,
                  right: rect.right,
                  clipped: node.scrollWidth > node.clientWidth + 1,
                };
              });
            const primary = [...document.querySelectorAll('.sources-panel button.ui-button-primary')]
              .filter((node) => node.getClientRects().length > 0).length;
            return { overflow, rows, actions, primary };
          });
          assert.ok(layout.overflow <= 1, `${style}/${theme}/${motion}@${width} 横向溢出`);
          assert.ok(layout.rows.every((row) => row.left >= -1 && row.right <= width + 1));
          assert.ok(layout.actions.every((action) => action.width >= 44 && action.height >= 44));
          assert.ok(layout.actions.every((action) => action.left >= -1 && action.right <= width + 1));
          assert.equal(layout.actions.some((action) => action.clipped), false);
          assert.equal(layout.primary, 1);
          if (motion === 'reduced') {
            const skeletonAnimation = await page.evaluate(() => {
              const cover = document.querySelector('.ui-skeleton');
              return cover ? getComputedStyle(cover, '::after').display : 'none';
            });
            assert.equal(skeletonAnimation, 'none');
          }
        }
      }
    }
  }

  // 200% text zoom reflows rows without losing actions or overflowing.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(
    ({ value }) => localStorage.setItem('zhiyu:appearance', value),
    { value: appearance('md3', 'light', 'standard') },
  );
  await page.reload();
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.id = 'sources-text-zoom';
    style.textContent =
      ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;--font-size-page-title:48px;--line-height-page-title:64px;--font-size-section:40px;--line-height-section:56px;}';
    document.head.append(style);
  });
  const zoomed = await page.evaluate(() => {
    const actions = [...document.querySelectorAll('.source-actions .ui-button, .source-cover-feedback .ui-button')]
      .filter((node) => node.getClientRects().length > 0)
      .map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          width: rect.width,
          height: rect.height,
          right: rect.right,
          clipped: node.scrollWidth > node.clientWidth + 1,
        };
      });
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      actions,
    };
  });
  assert.ok(zoomed.overflow <= 1, `200% 文本放大横向溢出 ${zoomed.overflow}px`);
  assert.ok(zoomed.actions.every((action) => action.width >= 44 && action.height >= 44));
  assert.ok(zoomed.actions.every((action) => action.right <= 391));
  assert.equal(zoomed.actions.some((action) => action.clipped), false);

  assert.equal(nativeConfirmSeen, false, '移除资料不能使用浏览器原生 confirm');
  assert.deepEqual(errors, [], `页面运行错误：${errors.join('\n')}`);
  console.log('资料清单、导入、封面、阅读宿主、安全移除、返回恢复与响应式冒烟全部通过');
} catch (error) {
  failure = error;
}
if (failure) {
  await Promise.race([
    browser.close(),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
  throw failure;
}
void browser.close().catch(() => {});
process.exit(0);
