import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const origin = process.env.ZHIYU_WEB_ORIGIN ?? process.env.ZHIYU_URL ?? 'http://127.0.0.1:3000';
const browser = await chromium.launch({ channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium' });

const group = (page, name) => page.getByRole('group', { name, exact: true });
const choose = async (page, groupName, option) => {
  await group(page, groupName).getByRole('radio', { name: option, exact: true }).check();
};
const readRoot = (page) => page.evaluate(() => {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  return {
    style: root.dataset.style,
    theme: root.dataset.theme,
    themePreference: root.dataset.themePreference,
    motion: root.dataset.motion,
    motionPreference: root.dataset.motionPreference,
    colorScheme: style.colorScheme,
    bodyBackground: getComputedStyle(document.body).backgroundColor,
    bodyColor: getComputedStyle(document.body).color,
    overflow: root.scrollWidth - window.innerWidth,
  };
});
const openSettings = async (page) => {
  await page.goto(`${origin}/settings/appearance`);
  await page.getByRole('heading', { name: '外观', exact: true }).waitFor();
  await group(page, '动效').getByRole('radio', { name: '跟随系统', exact: true }).waitFor({ state: 'visible' });
  await page.locator('input:enabled:checked').first().waitFor();
};
const luminance = (rgb) => {
  const channels = rgb.match(/[\d.]+/g)?.slice(0, 3).map((value) => Number(value) / 255) ?? [0, 0, 0];
  const linear = channels.map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
};
const contrast = (a, b) => {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

let failure;
try {
  // 1. Default follows the system truth table before and after paint.
  {
    const context = await browser.newContext({ colorScheme: 'dark', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => { throw error; });
    await openSettings(page);
    const root = await readRoot(page);
    assert.equal(root.style, 'winui');
    assert.equal(root.theme, 'dark');
    assert.equal(root.themePreference, 'system');
    assert.equal(root.motion, 'reduced');
    assert.equal(root.motionPreference, 'auto');
    assert.equal(root.colorScheme, 'dark');
    assert.ok(contrast(root.bodyColor, root.bodyBackground) >= 4.5, '正文对比度达到 AA');
    assert.equal(await group(page, '界面风格').getByRole('radio', { name: '紧凑', exact: true }).isChecked(), true);
    assert.equal(await group(page, '主题').getByRole('radio', { name: '跟随系统', exact: true }).isChecked(), true);
    assert.equal(await group(page, '动效').getByRole('radio', { name: '跟随系统', exact: true }).isChecked(), true);
    assert.deepEqual(await page.locator('.appearance-effective').allTextContents(), ['当前生效：深色', '当前生效：减弱动效']);
    assert.equal(await page.locator('nav a[aria-current="page"]').innerText(), '设置');
    assert.ok(await page.locator('nav a[aria-current="page"]').count() === 1);
    assert.equal(await page.getByRole('link', { name: '知屿', exact: true }).count(), 1);
    assert.equal(await page.locator('script#__NEXT_DATA__').count(), 0);
    const reducedState = await page.evaluate(() => {
      const nav = document.querySelector('.nav-link');
      const cs = getComputedStyle(nav);
      return { transition: cs.transitionDuration, animations: document.getAnimations().length };
    });
    assert.equal(reducedState.transition, '0s');
    assert.equal(reducedState.animations, 0);

    // 2. Rounded style: pointer ripple from the real pointer, keyboard ripple from the centre.
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
    await choose(page, '界面风格', '圆润');
    let rootAfter = await readRoot(page);
    assert.equal(rootAfter.style, 'md3');
    assert.equal(rootAfter.motion, 'standard');
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('zhiyu:appearance') ?? 'null'));
    assert.deepEqual(stored, { version: 2, style: 'md3', theme: 'system', motion: 'auto' });

    const current = page.locator('.nav-link[aria-current="page"]');
    const box = await current.boundingBox();
    await page.evaluate(({ x, y }) => {
      const nav = document.querySelector('.nav-link[aria-current="page"]');
      nav.addEventListener('click', (event) => event.preventDefault(), { capture: true, once: true });
      nav.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, pointerId: 11, pointerType: 'mouse', isPrimary: true, button: 0, clientX: x, clientY: y,
      }));
    }, { x: box.x + 12, y: box.y + 10 });
    const pointerRipple = current.locator('.ripple');
    assert.equal(await pointerRipple.count(), 1);
    const pointerStyle = await pointerRipple.evaluate((node) => ({
      left: parseFloat(node.style.left), top: parseFloat(node.style.top), size: parseFloat(node.style.width), animation: getComputedStyle(node).animationName,
    }));
    assert.equal(pointerStyle.animation, 'zhiyu-ripple');
    assert.ok(pointerStyle.left < 0 && pointerStyle.left + pointerStyle.size > box.width, '指针涟漪覆盖整个控件');
    await pointerRipple.waitFor({ state: 'detached', timeout: 5000 });
    assert.equal(await pointerRipple.count(), 0, '涟漪不依赖 animationend 也能清理');

    await page.evaluate(() => {
      const nav = document.querySelector('.nav-link[aria-current="page"]');
      nav.focus();
      nav.addEventListener('click', (event) => event.preventDefault(), { capture: true, once: true });
      nav.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    });
    const keyboardRipple = await current.locator('.ripple').evaluate((node) => ({
      left: parseFloat(node.style.left), top: parseFloat(node.style.top), size: parseFloat(node.style.width),
    }));
    const centre = { x: keyboardRipple.left + keyboardRipple.size / 2, y: keyboardRipple.top + keyboardRipple.size / 2 };
    assert.ok(Math.abs(centre.x - box.width / 2) <= 1 && Math.abs(centre.y - box.height / 2) <= 1, '键盘涟漪从焦点中心扩散');

    // 3. Compact style: no ripple nodes, 3px selection bar and press scale tokens.
    await choose(page, '界面风格', '紧凑');
    await page.waitForFunction(() => !document.querySelector('.ripple'), null, { timeout: 2000 });
    await page.evaluate(() => {
      const nav = document.querySelector('.nav-link[aria-current="page"]');
      nav.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, pointerId: 12, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 20, clientY: 20,
      }));
    });
    assert.equal(await current.locator('.ripple').count(), 0, '紧凑风格不生成涟漪');
    const compact = await current.evaluate((node) => {
      const before = getComputedStyle(node, '::before');
      return {
        width: before.width,
        background: before.backgroundColor,
        radius: before.borderRadius,
        current: node.getAttribute('aria-current'),
        rootScale: getComputedStyle(document.documentElement).getPropertyValue('--motion-scale-press-button').trim(),
        iconScale: getComputedStyle(document.documentElement).getPropertyValue('--motion-scale-press-icon').trim(),
      };
    });
    assert.equal(compact.width, '3px');
    assert.equal(compact.current, 'page');
    assert.equal(compact.rootScale, '0.985');
    assert.equal(compact.iconScale, '0.95');

    // 4. Reduced effective motion: no ripple, zero transition, selection still clear.
    await choose(page, '界面风格', '圆润');
    await choose(page, '动效', '减弱动效');
    await page.evaluate(() => {
      const nav = document.querySelector('.nav-link[aria-current="page"]');
      nav.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, pointerId: 13, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 20, clientY: 20,
      }));
      nav.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: ' ' }));
    });
    assert.equal(await current.locator('.ripple').count(), 0, '减弱动效不播放涟漪');
    assert.equal(await current.evaluate((node) => getComputedStyle(node).transitionDuration), '0s');
    assert.equal(await current.evaluate((node) => getComputedStyle(node).backgroundColor), 'rgb(213, 233, 224)', '减弱动效仍保留圆润选中形状');
    assert.equal(await page.locator('.nav-link[aria-current="page"]').getAttribute('aria-current'), 'page');

    // 5. Live system following when choices are auto/system.
    await choose(page, '主题', '跟随系统');
    await choose(page, '动效', '跟随系统');
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' });
    await page.locator('html[data-theme="dark"][data-motion="standard"]').waitFor({ state: 'attached', timeout: 5000 });
    assert.deepEqual([(await readRoot(page)).theme, (await readRoot(page)).motion], ['dark', 'standard']);
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.locator('html[data-theme="light"][data-motion="reduced"]').waitFor({ state: 'attached', timeout: 5000 });
    const live = await readRoot(page);
    assert.equal(live.theme, 'light');
    assert.equal(live.motion, 'reduced');
    assert.deepEqual(await page.locator('.appearance-effective').allTextContents(), ['当前生效：浅色', '当前生效：减弱动效']);

    // 6. Explicit standard after upgrade overrides system reduced, before and after reload.
    await choose(page, '动效', '标准动效');
    assert.equal((await readRoot(page)).motion, 'standard');
    await page.reload();
    await group(page, '动效').getByRole('radio', { name: '标准动效', exact: true }).waitFor({ state: 'visible' });
    const persisted = await readRoot(page);
    assert.equal(persisted.motion, 'standard');
    assert.equal(persisted.motionPreference, 'standard');
    assert.equal(await group(page, '动效').getByRole('radio', { name: '标准动效', exact: true }).isChecked(), true);
    assert.deepEqual(await page.locator('.appearance-effective').allTextContents(), ['当前生效：浅色', '当前生效：标准动效']);
    await context.close();
  }

  // 7. Legacy migration: old standard->auto, old reduced preserved, written back as v2.
  {
    const context = await browser.newContext({ colorScheme: 'light', reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByRole('heading', { name: '项目', exact: true }).waitFor();
    for (const [legacy, expectedPref, expectedMotion] of [
      [{ style: 'md3', theme: 'dark', motion: 'standard' }, 'auto', 'reduced'],
      [{ style: 'md3', theme: 'dark', motion: 'reduced' }, 'reduced', 'reduced'],
    ]) {
      await page.evaluate((value) => localStorage.setItem('zhiyu:appearance', JSON.stringify(value)), legacy);
      await page.reload();
      await page.getByRole('heading', { name: '项目', exact: true }).waitFor();
      const migrated = await readRoot(page);
      assert.equal(migrated.motionPreference, expectedPref);
      assert.equal(migrated.motion, expectedMotion);
      assert.equal(migrated.style, 'md3');
      assert.equal(migrated.theme, 'dark');
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('zhiyu:appearance') ?? 'null'));
      assert.deepEqual(stored, { version: 2, style: 'md3', theme: 'dark', motion: expectedPref });
    }
    await context.close();
  }

  // 8. Inline bootstrap works without the Next.js client bundles.
  {
    const context = await browser.newContext({ colorScheme: 'dark', reducedMotion: 'no-preference', viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.goto(`${origin}/settings`);
    await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
    await choose(page, '界面风格', '圆润');
    await choose(page, '主题', '深色');
    await choose(page, '动效', '减弱动效');
    await page.route('**/_next/**/*.js', (route) => route.abort());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(120);
    const root = await readRoot(page);
    assert.equal(root.style, 'md3');
    assert.equal(root.theme, 'dark');
    assert.equal(root.motion, 'reduced');
    assert.equal(root.colorScheme, 'dark');
    assert.equal(root.bodyBackground, 'rgb(11, 23, 20)', '首屏已应用深色画布');
    assert.equal(root.overflow, 0);
    await context.close();
  }

  // 9. Cross-tab storage sync and save failure feedback.
  {
    const context = await browser.newContext({ colorScheme: 'light', reducedMotion: 'no-preference', viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const second = await context.newPage();
    await openSettings(page);
    await openSettings(second);
    await choose(page, '主题', '深色');
    await choose(page, '动效', '减弱动效');
    await second.waitForTimeout(180);
    const synced = await readRoot(second);
    assert.equal(synced.theme, 'dark');
    assert.equal(synced.motion, 'reduced');
    assert.equal(await group(second, '主题').getByRole('radio', { name: '深色', exact: true }).isChecked(), true);
    assert.equal(await group(second, '动效').getByRole('radio', { name: '减弱动效', exact: true }).isChecked(), true);

    await page.evaluate(() => {
      Storage.prototype.setItem = () => { throw new Error('storage unavailable'); };
    });
    await choose(page, '主题', '浅色');
    await page.getByRole('status').filter({ hasText: '外观设置无法保存' }).waitFor();
    const fallback = await readRoot(page);
    assert.equal(fallback.theme, 'light');
    assert.equal(fallback.colorScheme, 'light');
    await context.close();
  }

  // 10. Responsive shell matrix: 390 / 600 / 1008 / 1440, light/dark, standard/reduced, both styles.
  {
    const context = await browser.newContext({ colorScheme: 'light', reducedMotion: 'no-preference', viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await openSettings(page);
    for (const styleName of ['圆润', '紧凑']) {
      await choose(page, '界面风格', styleName);
      for (const modeName of ['浅色', '深色']) {
        await choose(page, '主题', modeName);
        for (const motionName of ['标准动效', '减弱动效']) {
          await choose(page, '动效', motionName);
          for (const width of [390, 600, 1008, 1440]) {
            await page.setViewportSize({ width, height: 860 });
            await page.waitForTimeout(30);
            const layout = await page.evaluate(() => {
              const nav = document.querySelector('nav');
              const navRect = nav.getBoundingClientRect();
              const navShell = document.querySelector('.nav-shell');
              const shellRect = navShell.getBoundingClientRect();
              const links = [...nav.querySelectorAll('a')].map((link) => {
                const rect = link.getBoundingClientRect();
                const label = link.querySelector('.nav-label');
                const labelRect = label.getBoundingClientRect();
                return {
                  height: rect.height,
                  width: rect.width,
                  name: link.getAttribute('aria-label') ?? link.textContent?.trim(),
                  labelWidth: labelRect.width,
                  labelHeight: labelRect.height,
                  current: link.getAttribute('aria-current'),
                };
              });
              const brand = document.querySelector('.brand').getBoundingClientRect();
              return {
                nav: { x: navRect.x, y: navRect.y, width: navRect.width, height: navRect.height, bottom: navRect.bottom },
                shellWidth: Math.round(shellRect.width),
                brand: { width: brand.width, height: brand.height },
                links,
                overflow: document.documentElement.scrollWidth - window.innerWidth,
                touchAction: getComputedStyle(nav).backgroundColor,
              };
            });
            const label = `${styleName}/${modeName}/${motionName}@${width}`;
            assert.ok(layout.overflow <= 1, `${label}: horizontal overflow ${layout.overflow}`);
            assert.ok(layout.links.length === 2, `${label}: 导航仍只有项目与设置`);
            assert.deepEqual(layout.links.map((link) => link.name).sort(), ['设置', '项目'].sort());
            assert.ok(layout.links.every((link) => link.height >= 44 && link.width >= 44), `${label}: 命中区至少 44×44`);
            assert.ok(layout.brand.height >= 44 && layout.brand.width >= 44, `${label}: 品牌入口命中区`);
            assert.equal(layout.links.filter((link) => link.current === 'page').length, 1, `${label}: 唯一 aria-current`);
            if (width < 600) {
              assert.ok(layout.nav.y > 700 && Math.abs(layout.nav.bottom - 860) <= 2, `${label}: 窄屏底栏贴在视口底部`);
              assert.ok(layout.links.every((link) => link.labelWidth > 0 && link.labelHeight > 0), `${label}: 底栏显示文字标签`);
            } else if (width < 1008) {
              assert.equal(layout.shellWidth, 88, `${label}: 中屏图标轨约 88px`);
              assert.ok(layout.nav.x < 40 && layout.nav.height > 60, `${label}: 中屏使用侧向导轨`);
              assert.ok(layout.links.every((link) => link.labelHeight > 0), `${label}: 图标轨保留可访问标签`);
            } else {
              assert.ok(layout.shellWidth >= 240 && layout.shellWidth <= 256, `${label}: 宽屏展开侧栏约 248px`);
              assert.ok(layout.links.every((link) => link.labelWidth > 20 && link.labelHeight > 0), `${label}: 宽屏显示文字标签`);
            }
          }
        }
      }
    }
    await context.close();
  }

  // 11. 200% text zoom at 390px must not cause horizontal overflow or clip navigation labels.
  {
    const context = await browser.newContext({ colorScheme: 'light', reducedMotion: 'no-preference', viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await openSettings(page);
    // Simulate 200% text size by doubling the shared typography variables.
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.textContent = ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;--font-size-page-title:48px;--line-height-page-title:64px;--font-size-section:40px;--line-height-section:56px;}';
      document.head.append(style);
    });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `200% 文本放大横向溢出 ${overflow}px`);
    const navLabelsVisible = await page.locator('.nav-label').evaluateAll((labels) => labels.every((label) => {
      const rect = label.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.right <= window.innerWidth + 1;
    }));
    assert.equal(navLabelsVisible, true, '200% 文本放大时底栏标签仍可见且在视口内');
    await context.close();
  }

  console.log('foundation-smoke: 全部通过');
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
