import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const origin = process.env.ZHIYU_WEB_ORIGIN ?? 'http://127.0.0.1:3000';
const browser = await chromium.launch({ channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium' });

let failure;
try {
  const context = await browser.newContext({ colorScheme: 'dark' });
  const page = await context.newPage();
  const response = await page.goto(origin);
  assert.equal(response?.headers()['cross-origin-opener-policy'], 'same-origin');
  assert.equal(response?.headers()['cross-origin-embedder-policy'], 'credentialless');
  assert.equal(await page.evaluate(() => crossOriginIsolated && 'getDirectory' in navigator.storage), true);
  await page.getByRole('heading', { name: '项目', exact: true }).waitFor();
  await page.getByText('暂无项目', { exact: true }).waitFor();

  // 1. 离线状态下新建项目与重命名项目
  await context.setOffline(true);
  await page.getByRole('button', { name: '新建项目', exact: true }).first().click();
  const createDialog = page.getByRole('dialog', { name: '新建项目' });
  await createDialog.waitFor();
  await createDialog.getByLabel('项目名称').fill('线性代数');
  await createDialog.getByRole('button', { name: '创建', exact: true }).click();
  await page.getByRole('heading', { name: '线性代数', exact: true }).waitFor();

  await page.getByRole('button', { name: '新建项目', exact: true }).first().click();
  await createDialog.getByLabel('项目名称').fill('英语精读');
  await createDialog.getByRole('button', { name: '创建', exact: true }).click();
  await page.getByRole('heading', { name: '英语精读', exact: true }).waitFor();

  // 2. 离线状态下重命名项目
  await page.getByRole('button', { name: '重命名 线性代数', exact: true }).click();
  const renameDialog = page.getByRole('dialog', { name: '重命名项目' });
  await renameDialog.waitFor();
  await renameDialog.getByLabel('项目名称').fill('高等代数');
  await renameDialog.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByRole('heading', { name: '高等代数', exact: true }).waitFor();
  assert.equal(await page.getByRole('heading', { name: '线性代数', exact: true }).count(), 0);

  // 3. 刷新后 OPFS 持久化校验
  await context.setOffline(false);
  await page.reload();
  await page.getByRole('heading', { name: '高等代数', exact: true }).waitFor();
  await page.getByRole('heading', { name: '英语精读', exact: true }).waitFor();

  // 4. 离线状态下删除项目（必须二次确认）
  await context.setOffline(true);
  await page.getByRole('button', { name: '删除 英语精读', exact: true }).click();
  const deleteDialog = page.getByRole('dialog', { name: '删除项目' });
  await deleteDialog.waitFor();
  const confirmDelete = deleteDialog.getByRole('button', { name: '确认删除', exact: true });
  assert.equal(await confirmDelete.isDisabled(), true);
  await deleteDialog.getByLabel('我已知晓，删除后无法恢复').check();
  assert.equal(await confirmDelete.isDisabled(), false);
  await confirmDelete.click();
  await page.getByText('已删除项目', { exact: true }).waitFor();
  assert.equal(await page.getByRole('heading', { name: '英语精读', exact: true }).count(), 0);

  await context.setOffline(false);
  await page.reload();
  await page.getByRole('heading', { name: '高等代数', exact: true }).waitFor();
  assert.equal(await page.getByRole('heading', { name: '英语精读', exact: true }).count(), 0);

  // 5. 设置页：外观回归 + 本地存储汇总与孤儿清理
  await page.getByRole('link', { name: '设置', exact: true }).click();
  await page.getByRole('navigation', { name: '设置分类' }).waitFor();
  await page.getByRole('heading', { name: '外观', exact: true }).waitFor();
  await page.getByRole('navigation', { name: '设置分类' })
    .getByRole('button', { name: '本地存储', exact: true }).click();
  await page.waitForURL(/\/settings\/storage$/);
  await page.getByRole('heading', { name: '本地存储', exact: true }).waitFor();
  await page.getByText('1 个项目 · 0 个章节 · 0 个任务点', { exact: true }).waitFor();
  await page.getByText('没有发现已删除项目遗留的数据。', { exact: true }).waitFor();

  // 写入一个真实的 OPFS 孤儿文件（无归属资料记录）并验证设置页检测与清理闭环
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const filesDir = await root.getDirectoryHandle('zhiyu-files', { create: true });
    const sourcesDir = await filesDir.getDirectoryHandle('sources', { create: true });
    const handle = await sourcesDir.getFileHandle('orphan-e2e-source', { create: true });
    const writable = await handle.createWritable();
    await writable.write(new Uint8Array(2048));
    await writable.close();
  });

  await page.getByRole('button', { name: '刷新统计', exact: true }).click();
  await page.getByText('发现 1 项残留数据，清理后可释放约 2 KB。', { exact: true }).waitFor();
  await page.getByRole('button', { name: '清理残留', exact: true }).click();
  const cleanupDialog = page.getByRole('dialog', { name: '清理存储残留' });
  await cleanupDialog.waitFor();
  await cleanupDialog.getByRole('button', { name: '清理', exact: true }).click();
  await page.getByText('已清理 1 项残留数据', { exact: true }).waitFor();
  await page.getByText('没有发现已删除项目遗留的数据。', { exact: true }).waitFor();

  // 验证 OPFS 孤儿文件已被真实删除
  const orphanExists = await page.evaluate(async () => {
    try {
      const root = await navigator.storage.getDirectory();
      const filesDir = await root.getDirectoryHandle('zhiyu-files');
      const sourcesDir = await filesDir.getDirectoryHandle('sources');
      await sourcesDir.getFileHandle('orphan-e2e-source');
      return true;
    } catch {
      return false;
    }
  });
  assert.equal(orphanExists, false);

  await page.getByRole('navigation', { name: '设置分类' })
    .getByRole('button', { name: '外观', exact: true }).click();
  await page.waitForURL(/\/settings\/appearance$/);
  await page.getByRole('group', { name: '界面风格', exact: true }).getByRole('radio', { name: '圆润', exact: true }).check();
  await page.getByRole('group', { name: '主题', exact: true }).getByRole('radio', { name: '浅色', exact: true }).check();
  await page.getByRole('group', { name: '动效', exact: true }).getByRole('radio', { name: '减弱动效', exact: true }).check();
  const appearance = (p) => p.locator('html').evaluate((root) => ({
    style: root.dataset.style,
    colorScheme: getComputedStyle(root).colorScheme,
    motion: root.dataset.motion,
  }));
  assert.deepEqual(await appearance(page), { style: 'md3', colorScheme: 'light', motion: 'reduced' });

  // Only the inline bootstrap may run on this load. The saved palette must
  // already be active before Next.js hydrates the settings controls.
  await page.route('**/_next/**/*.js', (route) => route.abort());
  await page.reload();
  assert.deepEqual(await appearance(page), { style: 'md3', colorScheme: 'light', motion: 'reduced' });
  await page.unrouteAll();
  await page.reload();
  await page.locator('.settings-center[data-has-category="true"]').waitFor();
  for (const name of ['圆润', '浅色', '减弱动效']) {
    await page.locator('input:enabled:checked').and(page.getByRole('radio', { name, exact: true })).waitFor();
  }
  await page.getByRole('group', { name: '主题', exact: true }).getByRole('radio', { name: '跟随系统', exact: true }).check();
  assert.equal(await page.locator('html').evaluate((root) => getComputedStyle(root).colorScheme), 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(
    () => getComputedStyle(document.documentElement).colorScheme === 'light',
    null,
    { timeout: 3000 },
  );

  // 双主题 × 浅/深 × 宽窄断点视觉审计：风格与色彩方案随选项即时生效且无横向溢出。
  for (const [styleName, styleValue] of [['圆润', 'md3'], ['紧凑', 'winui']]) {
    await page.getByRole('group', { name: '界面风格', exact: true }).getByRole('radio', { name: styleName, exact: true }).check();
    for (const [modeName, scheme] of [['浅色', 'light'], ['深色', 'dark']]) {
      await page.getByRole('group', { name: '主题', exact: true }).getByRole('radio', { name: modeName, exact: true }).check();
      for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        const state = await appearance(page);
        assert.equal(state.style, styleValue, `${styleName}/${modeName}@${viewport.width} 风格`);
        assert.equal(state.colorScheme, scheme, `${styleName}/${modeName}@${viewport.width} 色彩方案`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(overflow <= 1, `${styleName}/${modeName}@${viewport.width} 横向溢出 ${overflow}px`);
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('link', { name: '项目', exact: true }).click();
  await page.getByRole('heading', { name: '高等代数', exact: true }).waitFor();

  // 6. 测验：从目录新建任务点，作答、验证历史窗口并把错题加入牌组。
  const button = (name) => page.getByRole('button', { name, exact: true });
  const tab = (name) => page.getByRole('tab', { name, exact: true });
  const heading = (name) => page.getByRole('heading', { name, exact: true });
  await button('高等代数').click();
  await tab('目录').click();
  await button('新建章节').click();
  const chapterDialog = page.getByRole('dialog', { name: '新建章节' });
  await chapterDialog.getByLabel('章节名称').fill('向量');
  await chapterDialog.getByRole('button', { name: '创建', exact: true }).click();
  await chapterDialog.waitFor({ state: 'hidden' });
  await heading('向量').waitFor();

  async function addTask(kind, title) {
    await button('添加任务点').click();
    const taskDialog = page.getByRole('dialog', { name: '新建任务点' });
    await taskDialog
      .getByRole('radio', {
        name: kind === 'deck' ? /牌组任务点/ : /测验任务点/,
      })
      .check();
    await taskDialog
      .getByLabel(kind === 'deck' ? '牌组名称' : '测验名称')
      .fill(title);
    await taskDialog.getByRole('button', { name: '创建', exact: true }).click();
    await taskDialog.waitFor({ state: 'hidden' });
    await heading(title).waitFor();
  }
  await addTask('deck', '向量错题');
  await addTask('deck', '历史错题');
  await addTask('quiz', '向量测验');

  async function openQuizzes() {
    await tab('更多').click();
    await page.getByRole('button', { name: /^(进入|查看)测验$/ }).click();
    await heading('项目测验').waitFor();
  }
  await openQuizzes();
  assert.equal(await button('开始作答').count(), 0);
  await button('添加题目').click();
  const editor = page.getByRole('dialog', { name: '新增题目' });
  await editor.getByLabel('题型').selectOption('multiple');
  await editor.getByLabel('题干').fill('哪些数是偶数？');
  await editor.getByLabel('选项 A', { exact: true }).fill('2');
  await editor.getByLabel('选项 B', { exact: true }).fill('4');
  await editor.getByRole('button', { name: '添加选项', exact: true }).click();
  await editor.getByLabel('选项 C', { exact: true }).fill('5');
  await editor.getByLabel('题型').selectOption('boolean');
  await editor.getByLabel('题型').selectOption('multiple');
  assert.equal(await editor.getByLabel('选项 C', { exact: true }).inputValue(), '5');
  await editor.getByLabel('正确答案 A', { exact: true }).check();
  await editor.getByLabel('正确答案 B', { exact: true }).check();
  await editor.getByLabel('解析').fill('偶数能被 2 整除。');
  await editor.getByRole('button', { name: '保存题目', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });

  await button('开始作答').click();
  assert.equal(await button('提交答案').isDisabled(), false);
  assert.equal(await page.getByText('偶数能被 2 整除。', { exact: false }).count(), 0);
  assert.equal(await page.getByText('正确答案：', { exact: false }).count(), 0);
  async function submitQuiz(allCorrect) {
    await page.getByRole('checkbox', { name: /：2$/ }).check();
    if (allCorrect) await page.getByRole('checkbox', { name: /：4$/ }).check();
    await button('提交答案').click();
    await page
      .locator('.quiz-result-score')
      .getByText(`${allCorrect ? 1 : 0} / 1`, { exact: false })
      .waitFor();
  }
  await submitQuiz(true);
  for (let i = 0; i < 21; i++) {
    await button('重新作答').click();
    await submitQuiz(false);
  }
  await page.getByText('回答错误', { exact: false }).first().waitFor();
  await page.getByText('正确答案', { exact: false }).first().waitFor();
  await page.getByText('偶数能被 2 整除。', { exact: true }).waitFor();
  await button('错题转卡（1）').click();
  const wrongDialog = page.getByRole('dialog', { name: '错题转卡' });
  await page.getByLabel('目标牌组').selectOption({ label: '向量错题' });
  await wrongDialog.getByRole('button', { name: '加入牌组', exact: true }).click();
  await wrongDialog.waitFor({ state: 'hidden' });
  await page
    .locator('.quiz-conversion-status')
    .filter({ hasText: '已把第 22 次作答的错题加入「向量错题」：新增 1 张，跳过 0 张重复卡片' })
    .waitFor();

  await page.reload();
  await button('返回测验').click();
  await heading('项目测验').waitFor();
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('data-focus-key')?.startsWith('quiz:start:') === true,
    null,
    { timeout: 5000 },
  );
  await tab('目录').click();
  const completedQuiz = page
    .locator('.outline-task')
    .filter({ has: heading('向量测验') });
  await completedQuiz.getByText('1 道题 · 最近成绩 0 / 1', { exact: true }).waitFor();
  await completedQuiz.getByText('✓ 已完成', { exact: true }).waitFor();
  await openQuizzes();
  const quizCard = page.locator('.quiz-card').filter({ has: heading('向量测验') });
  for (const expected of ['最高分', '1 / 1', '100%', '最近成绩', '0 / 1']) {
    await quizCard.getByText(expected, { exact: true }).first().waitFor();
  }
  await quizCard.getByText('作答历史（22）', { exact: true }).click();
  const history = quizCard.locator('.quiz-history-list');
  assert.equal(await history.getByRole('listitem').count(), 20);
  await history.getByText('第 1 次作答', { exact: true }).waitFor();
  const olderWrong = history.getByRole('listitem').filter({ hasText: '第 4 次作答' });
  await olderWrong
    .getByRole('button', { name: '第 4 次作答错题转卡', exact: true })
    .click();
  let historyDialog = page.getByRole('dialog', { name: '错题转卡' });
  await historyDialog.getByLabel('目标牌组').selectOption({ label: '历史错题' });
  await historyDialog.getByRole('button', { name: '加入牌组', exact: true }).click();
  await historyDialog.waitFor({ state: 'hidden' });
  await page
    .locator('.quiz-list-status')
    .filter({ hasText: '已把第 4 次作答的错题加入「历史错题」：新增 1 张，跳过 0 张重复卡片' })
    .waitFor();
  await olderWrong
    .getByRole('button', { name: '第 4 次作答错题转卡', exact: true })
    .click();
  historyDialog = page.getByRole('dialog', { name: '错题转卡' });
  await historyDialog.getByLabel('目标牌组').selectOption({ label: '历史错题' });
  await historyDialog.getByRole('button', { name: '加入牌组', exact: true }).click();
  await historyDialog.waitFor({ state: 'hidden' });
  await page
    .locator('.quiz-list-status')
    .filter({ hasText: '已把第 4 次作答的错题加入「历史错题」：新增 0 张，跳过 1 张重复卡片' })
    .waitFor();
  await tab('更多').click();
  await button('查看卡片').click();
  const converted = page.getByText('哪些数是偶数？', { exact: true });
  await converted.nth(1).waitFor();
  assert.equal(await converted.count(), 2);
  console.log('smoke: 全部通过');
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
