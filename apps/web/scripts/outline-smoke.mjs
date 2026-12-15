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
    delayMs: 0,
    failOnce: null,
    failMessage: '模拟保存失败',
    counts: {},
    before(operation) {
      hooks.counts[operation] = (hooks.counts[operation] || 0) + 1;
      if (hooks.failOnce === operation) {
        hooks.failOnce = null;
        throw new Error(hooks.failMessage);
      }
      if (hooks.delayMs > 0) {
        return new Promise((resolve) => setTimeout(resolve, hooks.delayMs));
      }
      return undefined;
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
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf);
}

const appearance = (style, theme, motion) =>
  JSON.stringify({ version: 2, style, theme, motion });

let failure;
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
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
    page.evaluate((value) => Object.assign(window.__zhiyuRepositoryHooks, value), patch);

  async function createChapter(name, trigger = button('新建章节'), dialogName = '新建章节') {
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: dialogName });
    await dialog.getByLabel('章节名称').fill(name);
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.querySelector('dialog[open]') === null);
    await page.getByRole('heading', { name, exact: true }).waitFor();
  }

  function nodeFor(title, depth) {
    return page
      .locator(`.outline-node[data-depth="${depth}"]`)
      .filter({ has: page.getByRole('heading', { name: title, exact: true }) })
      .first();
  }

  async function createTask(chapterNode, kind, title, range) {
    await chapterNode
      .locator(':scope > .outline-chapter-row')
      .getByRole('button', { name: '添加任务点', exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: '新建任务点' });
    if (kind !== 'material') {
      await dialog.getByRole('radio', { name: new RegExp(`${kind === 'deck' ? '牌组' : '测验'}任务点`) }).check();
    }
    await dialog
      .getByLabel(kind === 'material' ? '资料任务名称' : kind === 'deck' ? '牌组名称' : '测验名称')
      .fill(title);
    if (kind === 'material') await dialog.getByLabel('学习范围').fill(range);
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
  }

  // Empty outline: all three paths are real, with AI gated on imported material.
  await page.goto(origin);
  await page.getByText('暂无项目', { exact: true }).waitFor();
  await button('新建项目').click();
  const projectDialog = page.getByRole('dialog', { name: '新建项目' });
  await projectDialog.getByLabel('项目名称').fill('学习目录验收');
  await projectDialog.getByRole('button', { name: '创建', exact: true }).click();
  await projectDialog.waitFor({ state: 'hidden' });
  await button('学习目录验收').click();
  await page.waitForURL(/\/project\/[^/]+$/);
  const projectId = decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);
  await tab('目录').click();
  await page.waitForURL(new RegExp(`/project/${projectId}/outline$`));
  await page.getByRole('heading', { name: '学习目录还是空的', exact: true }).waitFor();
  assert.equal(await button('创建第一个章节').count(), 1);
  assert.equal(await button('先导入资料').count(), 1);
  assert.equal(await button('请 AI 按资料生成目录').isDisabled(), true);
  assert.equal(await page.locator('.outline-panel button.ui-button-primary:visible').count(), 1);

  await button('先导入资料').click();
  await page.waitForURL(new RegExp(`/project/${projectId}/sources$`));
  await page.locator('input[type=file]').setInputFiles({
    name: '线性代数讲义.pdf',
    mimeType: 'application/pdf',
    buffer: buildPdf(['向量', '空间', '基', '维数', '矩阵', '秩', '概率', '统计']),
  });
  await page.getByText('8 页', { exact: true }).waitFor();
  await tab('目录').click();
  await page.getByRole('heading', { name: '学习目录还是空的', exact: true }).waitFor();
  assert.equal(await button('请 AI 按资料生成目录').isEnabled(), true);
  assert.equal(await button('继续导入资料').count(), 1);

  // Chapter dialog: validation and save failure preserve the draft; only success changes the tree.
  await button('新建章节').click();
  let editor = page.getByRole('dialog', { name: '新建章节' });
  await editor.getByRole('button', { name: '创建', exact: true }).click();
  await editor.getByRole('alert').filter({ hasText: '请填写章节名称' }).waitFor();
  await editor.getByLabel('章节名称').fill('第一章 向量');
  await setHooks({ failOnce: 'chapter', failMessage: '模拟目录保存失败' });
  await editor.getByRole('button', { name: '创建', exact: true }).click();
  await editor.getByRole('alert').filter({ hasText: '模拟目录保存失败' }).waitFor();
  assert.equal(await editor.isVisible(), true);
  assert.equal(await editor.getByLabel('章节名称').inputValue(), '第一章 向量');
  assert.equal(await page.getByRole('heading', { name: '第一章 向量', exact: true }).count(), 0);
  await editor.getByRole('button', { name: '创建', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: '第一章 向量', exact: true }).waitFor();
  assert.equal(await page.locator('.outline-number').filter({ hasText: /^1$/ }).count(), 1);
  assert.match(await page.locator('.outline-chapter-progress').first().innerText(), /已完成 0 \/ 0/);

  // Real nested chapters receive 1.1 and 1.1.1 without flat margin cards.
  await nodeFor('第一章 向量', 1).getByRole('button', { name: '添加子章节', exact: true }).click();
  editor = page.getByRole('dialog', { name: '新建子章节' });
  await editor.getByLabel('章节名称').fill('线性空间');
  await editor.getByRole('button', { name: '创建', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });
  await nodeFor('线性空间', 2).getByRole('button', { name: '添加子章节', exact: true }).click();
  editor = page.getByRole('dialog', { name: '新建子章节' });
  await editor.getByLabel('章节名称').fill('基与维数');
  await editor.getByRole('button', { name: '创建', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.outline-node[data-depth="1"] .outline-node[data-depth="2"] .outline-node[data-depth="3"]').count(), 1);
  assert.match(await nodeFor('线性空间', 2).locator(':scope > .outline-chapter-row .outline-number').innerText(), /^1\.1$/);
  assert.match(await nodeFor('基与维数', 3).locator(':scope > .outline-chapter-row .outline-number').innerText(), /^1\.1\.1$/);

  // Type-specific dialogs and summaries.
  const space = nodeFor('线性空间', 2);
  await createTask(space, 'material', '理解子空间', '2-5');
  const materialRow = page.locator('.outline-task').filter({ hasText: '理解子空间' });
  const materialText = await materialRow.innerText();
  for (const expected of ['资料', '待学习', '线性代数讲义.pdf', '第 2–5 页']) {
    assert.ok(materialText.includes(expected), `资料任务摘要缺少「${expected}」`);
  }
  await createTask(space, 'deck', '分布牌组');
  const deckRow = page.locator('.outline-task').filter({ hasText: '分布牌组' });
  const deckText = await deckRow.innerText();
  for (const expected of ['牌组', '待添加卡片', '0 张卡片', '0 张待复习', '0 张已复习']) {
    assert.ok(deckText.includes(expected), `牌组任务摘要缺少「${expected}」`);
  }
  await createTask(space, 'quiz', '期望测验');
  const quizRow = page.locator('.outline-task').filter({ hasText: '期望测验' });
  const quizText = await quizRow.innerText();
  for (const expected of ['测验', '待添加题目', '0 道题']) {
    assert.ok(quizText.includes(expected), `测验任务摘要缺少「${expected}」`);
  }

  // Editing keeps fields on failure, supports cross-parent moves, and writes only on success.
  await materialRow.getByRole('button', { name: '编辑', exact: true }).click();
  editor = page.getByRole('dialog', { name: '编辑资料任务' });
  const editName = editor.getByLabel('资料任务名称');
  await editName.fill('理解子空间与基');
  await setHooks({ failOnce: 'saveTask', failMessage: '模拟任务保存失败' });
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await editor.getByRole('alert').filter({ hasText: '模拟任务保存失败' }).waitFor();
  assert.equal(await editName.inputValue(), '理解子空间与基');
  assert.equal(await page.getByRole('heading', { name: '理解子空间与基', exact: true }).count(), 0);
  await editor.getByLabel('所属章节（必填）').selectOption({ index: 1 });
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });
  await nodeFor('第一章 向量', 1)
    .locator('.outline-task')
    .filter({ hasText: '理解子空间与基' })
    .waitFor();
  assert.equal(await page.getByText('资料任务已保存', { exact: true }).count() > 0, true);

  // Four roots make rapid queued moves observable without hitting a boundary.
  await createChapter('第二章 矩阵');
  await createChapter('第三章 概率');
  await createChapter('第四章 统计');
  const firstRoot = nodeFor('第一章 向量', 1);
  const rapidDown = firstRoot.getByRole('button', { name: '下移章节「第一章 向量」', exact: true });
  await rapidDown.focus();
  await rapidDown.evaluate((element) => {
    element.click();
    element.click();
  });
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('.outline-panel > .outline-tree > .outline-node > .outline-chapter-row .outline-chapter-title'))
      .slice(0, 4)
      .map((node) => node.textContent)
      .join('|') === '第二章 矩阵|第三章 概率|第一章 向量|第四章 统计',
  );
  await page.waitForFunction(
    () =>
      document.activeElement?.getAttribute('aria-label') ===
        '下移章节「第一章 向量」' &&
      document.querySelector('.outline-node[data-flash="true"] .outline-chapter-title')
        ?.textContent === '第一章 向量',
  );
  const moveFocus = await page.evaluate(() => ({
    tag: document.activeElement?.tagName ?? null,
    label: document.activeElement?.getAttribute('aria-label') ?? null,
    className: document.activeElement?.className ?? null,
    flashing: Array.from(document.querySelectorAll('[data-flash="true"]')).length,
    toast: document.querySelector('.ui-toast')?.textContent?.trim() ?? '',
    down: Array.from(
      document.querySelectorAll('.outline-node[data-depth="1"] > .outline-chapter-row [data-outline-move="down"]'),
    ).map((button) => ({
      label: button.getAttribute('aria-label'),
      disabled: button.disabled,
    })),
  }));
  assert.equal(
    moveFocus.label,
    '下移章节「第一章 向量」',
    `连续移动后保留操作按钮焦点：${JSON.stringify(moveFocus)}`,
  );
  assert.equal(await firstRoot.getAttribute('data-flash'), 'true');
  assert.ok(await firstRoot.evaluate((node) => node.getAnimations().length > 0));

  // Collapsing hides an inert branch, leaves focus on its parent control, and lasts only this SPA session.
  const collapse = nodeFor('第一章 向量', 1).getByRole('button', { name: '收起章节「第一章 向量」', exact: true });
  await collapse.focus();
  await collapse.click();
  const branch = nodeFor('第一章 向量', 1).locator(':scope > .outline-branch');
  assert.equal(await branch.getAttribute('data-collapsed'), 'true');
  assert.equal(await branch.getAttribute('inert'), '');
  assert.match(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''), /^展开章节/);
  await tab('首页').click();
  await tab('目录').click();
  assert.equal(await nodeFor('第一章 向量', 1).locator(':scope > .outline-branch').getAttribute('data-collapsed'), 'true');
  await page.reload();
  await page.getByRole('heading', { name: '按章节组织学习路径', exact: true }).waitFor();
  assert.equal(await page.locator('.outline-branch[data-collapsed="true"]').count(), 0);

  // Reduced motion moves immediately, still highlights and announces, and does not animate collapse.
  await page.evaluate((value) => localStorage.setItem('zhiyu:appearance', value), appearance('md3', 'light', 'reduced'));
  await page.reload();
  await page.getByRole('heading', { name: '按章节组织学习路径', exact: true }).waitFor();
  const reducedUp = nodeFor('第三章 概率', 1).getByRole('button', { name: '上移章节「第三章 概率」', exact: true });
  await reducedUp.focus();
  await reducedUp.click();
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('.outline-panel > .outline-tree > .outline-node > .outline-chapter-row .outline-chapter-title'))
      .slice(0, 4)
      .map((node) => node.textContent)
      .join('|') === '第三章 概率|第二章 矩阵|第一章 向量|第四章 统计',
  );
  const reducedRoot = nodeFor('第三章 概率', 1);
  assert.equal(await reducedRoot.getAttribute('data-flash'), 'true');
  assert.equal(await reducedRoot.evaluate((node) => node.getAnimations().length), 0);
  assert.equal(await reducedRoot.evaluate((node) => getComputedStyle(node).animationName), 'none');
  await nodeFor('第一章 向量', 1).getByRole('button', { name: '收起章节「第一章 向量」', exact: true }).click();
  assert.equal(
    await nodeFor('第一章 向量', 1).locator(':scope > .outline-branch').evaluate((node) => getComputedStyle(node).transitionDuration),
    '0s',
  );

  // Danger confirmation lists descendants, retains failure, and retries in place.
  await nodeFor('第一章 向量', 1).getByRole('button', { name: '展开章节「第一章 向量」', exact: true }).click();
  await nodeFor('第一章 向量', 1)
    .getByRole('button', { name: '章节「第一章 向量」的更多操作', exact: true })
    .click();
  await page.getByRole('menuitem', { name: '删除章节…', exact: true }).click();
  const deleteDialog = page.getByRole('dialog', { name: '删除章节「第一章 向量」？' });
  const consequence = await deleteDialog.innerText();
  for (const expected of ['线性空间', '基与维数', '期望测验', '作答记录']) {
    assert.ok(consequence.includes(expected), `删除后果缺少「${expected}」`);
  }
  await setHooks({ failOnce: 'removeNode', failMessage: '模拟删除失败' });
  await deleteDialog.getByRole('button', { name: '确认删除', exact: true }).click();
  await deleteDialog.getByRole('alert').filter({ hasText: '模拟删除失败' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: '第一章 向量', exact: true }).count(), 1);
  await deleteDialog.getByRole('button', { name: '确认删除', exact: true }).click();
  await deleteDialog.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: '第一章 向量', exact: true }).waitFor({ state: 'detached' });
  assert.equal(nativeConfirmSeen, false, '目录删除不使用浏览器原生 confirm');

  // Refresh restores only route and project; an open stale draft disappears.
  await button('新建章节').click();
  editor = page.getByRole('dialog', { name: '新建章节' });
  await editor.getByLabel('章节名称').fill('刷新后不应恢复的草稿');
  await page.reload();
  await page.getByRole('heading', { name: '按章节组织学习路径', exact: true }).waitFor();
  assert.ok(new URL(page.url()).pathname.endsWith('/outline'));
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(
    await page
      .locator('input')
      .evaluateAll((inputs) => inputs.some((input) => input.value === '刷新后不应恢复的草稿')),
    false,
  );

  // A committed write is never reported as a failed save when only the follow-up read fails.
  await button('新建章节').click();
  editor = page.getByRole('dialog', { name: '新建章节' });
  await editor.getByLabel('章节名称').fill('已写入但刷新失败');
  await setHooks({ failOnce: 'workspace', failMessage: '模拟目录刷新失败' });
  await editor.getByRole('button', { name: '创建', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });
  await page
    .getByRole('alert')
    .filter({ hasText: '章节已创建，但刷新目录失败' })
    .waitFor();
  await page.locator('.ui-toast').filter({ hasText: '章节已创建' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: '已写入但刷新失败', exact: true }).count(), 0);
  await page.reload();
  await page.getByRole('heading', { name: '已写入但刷新失败', exact: true }).waitFor();

  await tab('首页').click();
  await page.waitForURL(new RegExp(`/project/${projectId}$`));
  await page.goBack();
  await page.waitForURL(new RegExp(`/project/${projectId}/outline$`));
  await page.getByRole('heading', { name: '按章节组织学习路径', exact: true }).waitFor();

  // Full appearance matrix and 200% text zoom.
  for (const style of ['md3', 'winui']) {
    for (const theme of ['light', 'dark']) {
      for (const motion of ['standard', 'reduced']) {
        await page.evaluate(
          ({ value }) => localStorage.setItem('zhiyu:appearance', value),
          { value: appearance(style, theme, motion) },
        );
        await page.reload();
        await page.getByRole('heading', { name: '按章节组织学习路径', exact: true }).waitFor();
        for (const width of [390, 600, 900, 1440]) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          const layout = await page.evaluate(() => {
            const visible = (node) => node.getClientRects().length > 0;
            const clipped = [
              ...document.querySelectorAll(
                '.outline-chapter-title, .outline-task-title, .outline-panel .ui-button, .outline-panel .ui-badge',
              ),
            ]
              .filter(visible)
              .filter((node) => node.scrollWidth > node.clientWidth + 1)
              .map((node) => `${node.tagName}:${node.textContent?.trim()}`);
            const tiny = [...document.querySelectorAll('.outline-panel .ui-button')]
              .filter(visible)
              .map((node) => node.getBoundingClientRect())
              .filter((rect) => rect.width < 44 || rect.height < 44).length;
            const primary = [
              ...document.querySelectorAll('.outline-panel .ui-button-primary'),
            ].filter(visible).length;
            return {
              overflow: document.documentElement.scrollWidth - window.innerWidth,
              clipped,
              tiny,
              primary,
            };
          });
          assert.ok(layout.overflow <= 1, `${style}/${theme}/${motion}@${width} 溢出 ${layout.overflow}px`);
          assert.deepEqual(layout.clipped, [], `${style}/${theme}/${motion}@${width} 文字或按钮被截断`);
          assert.equal(layout.tiny, 0, `${style}/${theme}/${motion}@${width} 命中区不足 44`);
          assert.equal(layout.primary, 1, `${style}/${theme}/${motion}@${width} 主操作不唯一`);
        }
      }
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate((value) => localStorage.setItem('zhiyu:appearance', value), appearance('md3', 'light', 'standard'));
  await page.reload();
  await page.getByRole('heading', { name: '按章节组织学习路径', exact: true }).waitFor();
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.id = 'outline-text-zoom';
    style.textContent =
      ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;--font-size-page-title:48px;--line-height-page-title:64px;--font-size-section:40px;--line-height-section:56px;}';
    document.head.append(style);
  });
  const zoomed = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    clipped: [
      ...document.querySelectorAll(
        '.outline-chapter-title, .outline-task-title, .outline-panel .ui-button, .outline-panel .ui-badge',
      ),
    ]
      .filter((node) => node.getClientRects().length > 0)
      .filter((node) => node.scrollWidth > node.clientWidth + 1)
      .map((node) => node.textContent?.trim()),
  }));
  assert.ok(zoomed.overflow <= 1, `200% 文本放大溢出 ${zoomed.overflow}px`);
  assert.deepEqual(zoomed.clipped, [], `200% 文本放大内容截断：${zoomed.clipped}`);

  assert.deepEqual(errors, [], `页面运行错误：${errors.join('\n')}`);
  console.log('学习目录三级树、折叠、重排、对话框、危险确认、地址恢复与外观矩阵冒烟全部通过');
} catch (error) {
  failure = error;
}
if (failure) {
  await Promise.race([browser.close(), new Promise((resolve) => setTimeout(resolve, 2000))]);
  throw failure;
}
void browser.close().catch(() => {});
process.exit(0);
