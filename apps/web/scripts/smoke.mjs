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
  await page.getByRole('link', { name: '设置', exact: true }).click();
  await page.getByRole('heading', { name: '外观', exact: true }).waitFor();

  await page.getByRole('radio', { name: 'MD3', exact: true }).check();
  await page.getByRole('radio', { name: '浅色', exact: true }).check();
  await page.getByRole('radio', { name: '减弱动效', exact: true }).check();
  const appearance = (page) => page.locator('html').evaluate((root) => ({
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
  await page.getByText('暂无项目', { exact: true }).waitFor();
} finally {
  await browser.close();
}
