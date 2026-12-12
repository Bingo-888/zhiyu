import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const origin = process.env.ZHIYU_WEB_ORIGIN ?? 'http://127.0.0.1:3000';
const browser = await chromium.launch({ channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium' });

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
  await page.getByRole('heading', { name: '外观', exact: true }).waitFor();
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

  await page.getByRole('radio', { name: 'MD3', exact: true }).check();
  await page.getByRole('radio', { name: '浅色', exact: true }).check();
  await page.getByRole('radio', { name: '减弱动效', exact: true }).check();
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
  for (const name of ['MD3', '浅色', '减弱动效']) {
    await page.locator('input:enabled:checked').and(page.getByRole('radio', { name, exact: true })).waitFor();
  }
  await page.getByRole('radio', { name: '跟随系统', exact: true }).check();
  assert.equal(await page.locator('html').evaluate((root) => getComputedStyle(root).colorScheme), 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  assert.equal(await page.locator('html').evaluate((root) => getComputedStyle(root).colorScheme), 'light');
  await page.getByRole('link', { name: '项目', exact: true }).click();
  await page.getByRole('heading', { name: '高等代数', exact: true }).waitFor();
} finally {
  await browser.close();
}
