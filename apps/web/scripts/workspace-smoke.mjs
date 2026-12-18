import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const origin = process.env.ZHIYU_WEB_ORIGIN ?? process.env.ZHIYU_URL ?? 'http://127.0.0.1:3000';
const browser = await chromium.launch({ channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium' });

function installHooks() {
  const hooks = {
    delayMs: 0,
    delayFor: {},
    failOnce: null,
    failMessage: '模拟保存失败',
    counts: {},
    before(operation) {
      hooks.counts[operation] = (hooks.counts[operation] || 0) + 1;
      if (hooks.failOnce === operation) {
        hooks.failOnce = null;
        throw new Error(hooks.failMessage);
      }
      if (hooks.delayFor[operation] > 0) {
        const ms = hooks.delayFor[operation];
        delete hooks.delayFor[operation];
        return new Promise((resolve) => setTimeout(resolve, ms));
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
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  });
  await context.addInitScript(installHooks);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const heading = (name) => page.getByRole('heading', { name, exact: true });
  const setHooks = (patch) => page.evaluate((value) => Object.assign(window.__zhiyuRepositoryHooks, value), patch);

  // 1. The actual project URL, stable header and empty home state.
  await page.goto(origin);
  await page.getByText('暂无项目', { exact: true }).waitFor();
  await button('新建项目').click();
  const createDialog = page.getByRole('dialog', { name: '新建项目' });
  await createDialog.getByLabel('项目名称').fill('学习工作区');
  await createDialog.getByRole('button', { name: '创建', exact: true }).click();
  await createDialog.waitFor({ state: 'hidden' });
  await button('学习工作区').click();
  await page.waitForURL(/\/project\/[^/]+$/);
  const projectId = decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);
  await heading('学习工作区').waitFor();
  assert.equal(await page.locator('.workspace-header h1').count(), 1, '项目壳只有一个项目标题');
  assert.equal(await page.getByRole('tablist', { name: '项目页面' }).count(), 1);
  assert.equal(await page.getByRole('tabpanel').count(), 1);
  assert.equal(await page.locator('.next-task-card').count(), 0);
  assert.ok((await page.locator('.home-state-card').innerText()).includes('从第一步开始搭建学习路径'));
  for (const action of ['新建章节', '导入资料', '请 AI 按资料生成目录']) {
    assert.equal(await button(action).count(), 1, `空态缺少「${action}」`);
  }
  assert.equal(await page.locator('button.ui-button-primary:visible').count(), 1, '首页只有一个主操作');

  await page.locator('.workspace-header').evaluate((node) => {
    window.__workspaceHeader = node;
  });
  await tab('更多').click();
  await page.waitForURL(new RegExp(`/project/${projectId}/more$`));
  assert.equal(
    await page.evaluate(() => document.querySelector('.workspace-header') === window.__workspaceHeader),
    true,
    '切换页签不重建项目页头',
  );
  assert.equal(await page.locator('.more-entry-card').count(), 4, '更多页有四张真实入口卡');
  const moreText = await page.locator('.project-more').innerText();
  for (const expected of ['资料', '卡片', '测验', '摘录本', '导入 PDF', '抽认卡属于任务点的牌组', '创建测验任务点']) {
    assert.ok(moreText.includes(expected), `更多页缺少「${expected}」`);
  }

  // 2. Seed real data through the public UI and verify the next task.
  await button('导入资料').click();
  await page.waitForURL(new RegExp(`/project/${projectId}/sources$`));
  const fileInput = page.locator('input[type=file]');
  await fileInput.setInputFiles({
    name: '线性代数讲义.pdf',
    mimeType: 'application/pdf',
    buffer: buildPdf(['向量', '子空间', '线性相关', '基', '维数']),
  });
  await page.getByText(/5 页/).waitFor();

  await tab('目录').click();
  await page.waitForURL(new RegExp(`/project/${projectId}/outline$`));
  await button('新建章节').click();
  const chapterDialog = page.getByRole('dialog', { name: '新建章节' });
  await chapterDialog.getByLabel('章节名称').fill('第一章 向量');
  await chapterDialog.getByRole('button', { name: '创建', exact: true }).click();
  await chapterDialog.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: '第一章 向量', exact: true }).waitFor();

  await button('添加任务点').click();
  const materialDialog = page.getByRole('dialog', { name: '新建任务点' });
  await materialDialog.getByLabel('资料任务名称').fill('理解子空间');
  await materialDialog.getByLabel('学习范围').fill('2-5');
  await materialDialog.getByRole('button', { name: '创建', exact: true }).click();
  await materialDialog.waitFor({ state: 'hidden' });
  await page.getByText('理解子空间', { exact: true }).waitFor();

  await button('添加任务点').click();
  const deckDialog = page.getByRole('dialog', { name: '新建任务点' });
  await deckDialog.getByRole('radio', { name: /牌组任务点/ }).check();
  await deckDialog.getByLabel('牌组名称').fill('分布牌组');
  await deckDialog.getByRole('button', { name: '创建', exact: true }).click();
  await deckDialog.waitFor({ state: 'hidden' });
  await page.getByText('分布牌组', { exact: true }).waitFor();

  await button('添加任务点').click();
  const quizDialog = page.getByRole('dialog', { name: '新建任务点' });
  await quizDialog.getByRole('radio', { name: /测验任务点/ }).check();
  await quizDialog.getByLabel('测验名称').fill('期望测验');
  await quizDialog.getByRole('button', { name: '创建', exact: true }).click();
  await quizDialog.waitFor({ state: 'hidden' });
  await page.getByText('期望测验', { exact: true }).waitFor();

  await tab('首页').click();
  await page.waitForURL(new RegExp(`/project/${projectId}$`));
  const nextTask = page.locator('.next-task-card');
  await nextTask.waitFor();
  const nextText = await nextTask.innerText();
  for (const expected of ['下一项任务', '第一章 向量', '理解子空间', '资料', '阅读《线性代数讲义.pdf》第 2–5 页']) {
    assert.ok(nextText.includes(expected), `下一项任务缺少「${expected}」：${nextText}`);
  }
  assert.equal(await button('开始阅读').count(), 1);
  assert.equal(await page.locator('button.ui-button-primary:visible').count(), 1, '下一项任务是唯一主操作');
  assert.equal(
    await page.getByRole('progressbar').getAttribute('aria-valuetext'),
    '已完成 0 / 3 个任务点，0%',
  );
  const progressText = await page.locator('.home-progress-card').innerText();
  for (const expected of ['项目进度', '章节', '1', '资料', '到期抽认卡']) {
    assert.ok(progressText.includes(expected), `总体进度缺少「${expected}」`);
  }
  const activityText = await page.locator('.home-activity').innerText();
  assert.ok(activityText.includes('资料') && activityText.includes('刚刚'), '最近活动说明类型与中文时间');

  const assistantToggle = button('AI 助手');
  await assistantToggle.click();
  const assistantPanel = page.getByRole('dialog', { name: 'AI 助手面板' });
  await assistantPanel.waitFor();
  assert.equal(await assistantToggle.getAttribute('aria-expanded'), 'true');
  assert.equal(await assistantToggle.getAttribute('aria-controls'), 'project-assistant');
  await page.getByLabel('给 AI 助手发消息').fill('尚未发送的项目草稿');
  await button('关闭 AI 助手').click();
  await assistantPanel.waitFor({ state: 'hidden' });
  assert.equal(await assistantToggle.getAttribute('aria-expanded'), 'false');
  await tab('更多').click();
  await assistantToggle.click();
  await assistantPanel.waitFor();
  assert.equal(
    await page.getByLabel('给 AI 助手发消息').inputValue(),
    '尚未发送的项目草稿',
    '切页签与重开保留 AI 草稿',
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForFunction(
    () => document.getElementById('project-assistant')?.dataset.surface === 'docked',
  );
  assert.equal(await assistantPanel.getAttribute('aria-modal'), null, '停靠栏不能伪装成模态');
  await tab('首页').click();
  assert.equal(
    await page.getByLabel('给 AI 助手发消息').inputValue(),
    '尚未发送的项目草稿',
    '停靠时切换页签保留 AI 草稿',
  );
  await tab('更多').click();
  await page.setViewportSize({ width: 1280, height: 800 });
  await button('关闭 AI 助手').click();
  await assistantPanel.waitFor({ state: 'hidden' });
  const populatedMore = await page.locator('.project-more').innerText();
  for (const expected of ['1 份', '0 张到期', '1 个待完成']) {
    assert.ok(populatedMore.includes(expected), `更多摘要缺少「${expected}」`);
  }

  // 3. Settings: validation/failure keep input and dialog; success is the only UI update.
  await button('项目设置').click();
  const settings = page.getByRole('dialog', { name: '项目设置' });
  await settings.waitFor();
  assert.equal(await settings.getByRole('radio').count(), 3);
  for (const description of [
    '删除或跨父章节移动需要确认；其他操作直接执行。',
    '由模型独立审核，未通过时不执行。',
    '通过校验的操作直接执行，不再确认或审核。',
  ]) {
    assert.ok((await settings.innerText()).includes(description), `项目设置缺少权限说明：${description}`);
  }
  assert.equal(
    await settings.getByRole('button', { name: '删除项目…', exact: true }).count(),
    1,
    '删除是设置内的次级入口',
  );
  const nameInput = settings.getByLabel('项目名称');
  await nameInput.fill('改名后的工作区');
  await setHooks({ failOnce: 'renameProject', failMessage: '模拟名称保存失败' });
  await settings.getByRole('button', { name: '保存名称', exact: true }).click();
  await settings.getByRole('alert').filter({ hasText: '模拟名称保存失败' }).waitFor();
  assert.equal(await settings.isVisible(), true, '保存名称失败不关闭设置');
  assert.equal(await nameInput.inputValue(), '改名后的工作区', '失败保留用户输入');
  assert.equal(await heading('学习工作区').count(), 1, '失败不提前更新项目标题');
  assert.equal(await page.locator('.ui-toast').filter({ hasText: '项目名称已保存' }).count(), 0);

  await setHooks({ delayMs: 300, counts: {} });
  await settings.getByRole('button', { name: '保存名称', exact: true }).click();
  await page.waitForTimeout(50);
  const busySave = settings.getByRole('button', { name: '保存名称', exact: true });
  assert.equal(await busySave.isDisabled(), true);
  assert.equal(await busySave.getAttribute('aria-busy'), 'true');
  assert.ok((await settings.innerText()).includes('正在保存…'));
  await settings.getByText('项目名称已保存', { exact: true }).waitFor();
  await page.locator('.ui-toast').filter({ hasText: '项目名称已保存' }).waitFor();
  await setHooks({ delayMs: 0 });

  const reviewPermission = settings.getByRole('radio', { name: '自动审核', exact: true });
  await setHooks({ failOnce: 'setProjectPermissionMode', failMessage: '模拟权限保存失败' });
  await reviewPermission.click();
  await settings.getByRole('alert').filter({ hasText: '模拟权限保存失败' }).waitFor();
  assert.equal(await reviewPermission.isChecked(), false, '失败的权限选择不更新界面');
  assert.equal(await settings.isVisible(), true);
  await setHooks({ delayMs: 250 });
  await reviewPermission.click();
  await settings.locator('fieldset').waitFor();
  await page.waitForFunction(
    () => document.querySelector('dialog[open] fieldset')?.getAttribute('aria-busy') === 'true',
  );
  await settings.getByText('AI 权限模式已保存', { exact: true }).waitFor();
  await setHooks({ delayMs: 0 });
  await settings.getByRole('button', { name: '完成', exact: true }).click();
  await settings.waitFor({ state: 'hidden' });
  await heading('改名后的工作区').waitFor();

  // 4. Browser history, scroll and focus restoration, and missing deep targets.
  await tab('更多').click();
  await page.setViewportSize({ width: 390, height: 420 });
  const cardsEntry = button('查看牌组');
  await cardsEntry.scrollIntoViewIfNeeded();
  await cardsEntry.focus();
  const savedScroll = await page.evaluate(() => window.scrollY);
  await cardsEntry.click();
  await page.waitForURL(new RegExp(`/project/${projectId}/cards$`));
  await page.goBack();
  await page.waitForURL(new RegExp(`/project/${projectId}/more$`));
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('data-focus-key') === 'more:cards',
    null,
    { timeout: 3000 },
  );
  const restoredScroll = await page.evaluate(() => window.scrollY);
  assert.ok(Math.abs(restoredScroll - savedScroll) <= 2, `返回后滚动位置 ${restoredScroll} / ${savedScroll}`);

  await page.setViewportSize({ width: 1280, height: 800 });
  await tab('首页').focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForURL(new RegExp(`/project/${projectId}/outline$`));
  assert.equal(await tab('目录').getAttribute('aria-selected'), 'true');
  assert.equal(await page.getByRole('tabpanel').getAttribute('aria-labelledby'), 'workspace-tab-outline');
  const standardTabMotion = await page.evaluate(() => ({
    indicator: getComputedStyle(document.querySelector('.workspace-tab-indicator')).transitionDuration,
    panel: getComputedStyle(document.querySelector('.workspace-route-panel')).animationName,
  }));
  assert.notEqual(standardTabMotion.indicator, '0s', '标准动效页签指示器应移动');
  assert.match(standardTabMotion.panel, /^workspace-/, '标准动效路由面板应播放过渡');

  await tab('更多').click();
  await tab('目录').click();
  await tab('首页').click();
  await tab('更多').click();
  assert.equal(await page.locator('.workspace-route-panel').count(), 1, '快速切换不留旧内容');
  assert.equal(await page.locator('.assistant-scrim, [data-motion-mask]').count(), 0);
  await page.reload();
  await heading('改名后的工作区').waitFor();
  assert.equal(new URL(page.url()).pathname, `/project/${projectId}/more`, '刷新恢复地址对应页面');

  await page.goto(`${origin}/project/${projectId}/quizzes/not-a-quiz`);
  await heading('找不到这个测验').waitFor();
  assert.ok((await page.locator('.quiz-focus-empty-body').innerText()).includes('测验可能已被删除'));
  assert.equal(await page.locator('.workspace-tabs, .workspace-header').count(), 0);
  await button('返回测验列表').click();
  await page.waitForURL(new RegExp(`/project/${projectId}/quizzes$`));
  await page.goto(`${origin}/project/missing-project`);
  await heading('找不到这个项目').waitFor();
  assert.equal(await button('返回项目列表').count(), 1);

  // 5. Responsive/style/theme/motion matrix on the real home and shell.
  await page.goto(`${origin}/project/${projectId}`);
  await heading('改名后的工作区').waitFor();
  for (const style of ['md3', 'winui']) {
    for (const theme of ['light', 'dark']) {
      for (const motion of ['standard', 'reduced']) {
        await page.evaluate(
          ({ value }) => localStorage.setItem('zhiyu:appearance', value),
          { value: appearance(style, theme, motion) },
        );
        await page.reload();
        await heading('改名后的工作区').waitFor();
        await page.locator('.project-home').waitFor();
        const root = await page.locator('html').evaluate((node) => ({
          style: node.dataset.style,
          theme: node.dataset.theme,
          motion: node.dataset.motion,
        }));
        assert.deepEqual(root, { style, theme, motion });
        for (const width of [390, 720, 1008, 1440]) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          const layout = await page.evaluate(() => {
            const overflow = document.documentElement.scrollWidth - window.innerWidth;
            const clipped = [
              ...document.querySelectorAll('.workspace h1, .workspace h2, .workspace-tab, .ui-button, .ui-badge'),
            ]
              .filter((node) => node.getClientRects().length > 0)
              .filter((node) => node.scrollWidth > node.clientWidth + 1)
              .map((node) => node.className);
            const tiny = [
              ...document.querySelectorAll('.workspace .ui-button, .workspace .workspace-tab'),
            ]
              .filter((node) => node.getClientRects().length > 0)
              .map((node) => node.getBoundingClientRect())
              .filter((rect) => rect.width < 44 || rect.height < 44).length;
            const primary = [...document.querySelectorAll('button.ui-button-primary')]
              .filter((node) => node.getClientRects().length > 0).length;
            return { overflow, clipped, tiny, primary };
          });
          assert.ok(layout.overflow <= 1, `${style}/${theme}/${motion}@${width} 横向溢出 ${layout.overflow}px`);
          assert.deepEqual(layout.clipped, [], `${style}/${theme}/${motion}@${width} 关键文字截断`);
          assert.equal(layout.tiny, 0, `${style}/${theme}/${motion}@${width} 命中区不足 44`);
          assert.equal(layout.primary, 1, `${style}/${theme}/${motion}@${width} 首页主操作不唯一`);
          if (motion === 'reduced') {
            const motionState = await page.evaluate(() => ({
              panel: getComputedStyle(document.querySelector('.workspace-route-panel')).animationName,
              tab: getComputedStyle(document.querySelector('.workspace-tab-indicator')).transitionDuration,
            }));
            assert.equal(motionState.panel, 'none');
            assert.equal(motionState.tab, '0s');
          }
        }
      }
    }
  }

  // 6. 200% text zoom keeps the workspace and settings inside a 390px viewport.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    localStorage.setItem(
      'zhiyu:appearance',
      JSON.stringify({ version: 2, style: 'md3', theme: 'light', motion: 'standard' }),
    );
  });
  await page.reload();
  await heading('改名后的工作区').waitFor();
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.id = 'workspace-text-zoom';
    style.textContent =
      ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;--font-size-page-title:48px;--line-height-page-title:64px;--font-size-section:40px;--line-height-section:56px;}';
    document.head.append(style);
  });
  const zoomed = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    clipped: [
      ...document.querySelectorAll('.workspace h1, .workspace h2, .workspace-tab, .ui-button, .ui-badge'),
    ]
      .filter((node) => node.getClientRects().length > 0)
      .filter((node) => node.scrollWidth > node.clientWidth + 1)
      .map((node) => node.className),
  }));
  assert.ok(zoomed.overflow <= 1, `200% 文本放大横向溢出 ${zoomed.overflow}px`);
  assert.deepEqual(zoomed.clipped, [], `200% 文本放大内容被截断：${zoomed.clipped}`);
  await button('项目设置').click();
  const zoomedSettings = page.getByRole('dialog', { name: '项目设置' });
  await zoomedSettings.waitFor();
  await zoomedSettings.evaluate((node) =>
    Promise.all(node.getAnimations().map((animation) => animation.finished.catch(() => {}))),
  );
  const bounds = await zoomedSettings.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      width: window.innerWidth,
      height: window.innerHeight,
      overflow: node.scrollWidth - node.clientWidth,
    };
  });
  assert.ok(bounds.left >= -1 && bounds.right <= bounds.width + 1, '200% 项目设置不越界');
  assert.ok(bounds.top >= -1 && bounds.bottom <= bounds.height + 1, '200% 项目设置完整在视口内');
  assert.ok(bounds.overflow <= 1, `200% 项目设置横向溢出 ${bounds.overflow}px`);

  assert.deepEqual(errors, [], `页面运行错误：${errors.join('\n')}`);
  console.log('项目工作区地址、首页、更多、设置、返回恢复、响应式与无障碍冒烟全部通过');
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
