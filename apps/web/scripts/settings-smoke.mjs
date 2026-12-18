import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const origin = process.env.ZHIYU_WEB_ORIGIN ?? process.env.ZHIYU_URL ?? 'http://127.0.0.1:3000';
const appVersion = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
).version;
const browser = await chromium.launch({
  channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium',
});

const CATEGORY_TITLES = {
  appearance: '外观',
  reading: '阅读偏好',
  models: '模型接口',
  storage: '本地存储',
  about: '关于与许可',
};

async function openCategory(page, category) {
  const title = CATEGORY_TITLES[category];
  const desktopNav = page.getByRole('navigation', { name: '设置分类' });
  if (await desktopNav.isVisible().catch(() => false)) {
    await desktopNav.getByRole('button', { name: title, exact: true }).click();
  } else {
    await page
      .getByRole('navigation', { name: '设置分类入口' })
      .getByRole('button', { name: title, exact: true })
      .click();
  }
  await page.waitForURL(new RegExp(`/settings/${category}(?:[?#]|$)`));
  await page.locator(`.settings-panel[data-settings-panel="${category}"]`).waitFor({ state: 'visible' });
}

async function backToHub(page) {
  await page.getByRole('button', { name: '返回设置分类', exact: true }).click();
  await page.waitForURL(/\/settings\/?$/);
  await page.getByRole('navigation', { name: '设置分类入口' }).waitFor({ state: 'visible' });
}

async function waitReadingReady(page) {
  await page.getByRole('combobox', { name: '默认字体', exact: true }).waitFor({ state: 'visible' });
}

async function waitModelsReady(page) {
  await page.getByRole('heading', { name: '模型接口列表', exact: true }).waitFor({ state: 'visible' });
}

async function waitStorageReady(page) {
  await page.getByRole('heading', { name: '本地存储概览', exact: true }).waitFor({ state: 'visible' });
}

async function setRange(page, label, value) {
  const slider = page.getByRole('slider', { name: label, exact: true });
  await slider.evaluate((node, next) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(node, String(next));
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

async function clearHooks(page) {
  await page.evaluate(() => {
    window.__zhiyuRepositoryHooks = undefined;
  });
}

async function assertNoOverflow(page, label) {
  const state = await page.evaluate(() => {
    const detail = document.querySelector('.settings-detail');
    const rect = detail?.getClientRects().length ? detail.getBoundingClientRect() : null;
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      width: window.innerWidth,
      detail: rect ? { left: rect.left, right: rect.right, width: rect.width } : null,
    };
  });
  assert.ok(state.overflow <= 1, `${label}: 横向溢出 ${state.overflow}px`);
  if (state.detail) {
    assert.ok(state.detail.left >= -1, `${label}: 详情左边界越界 ${state.detail.left}`);
    assert.ok(state.detail.right <= state.width + 1, `${label}: 详情右边界越界 ${state.detail.right}/${state.width}`);
  }
}

async function assertSettingsCategorySurface(page, expectedRadius, label) {
  const state = await page.evaluate(() => {
    const item = document.querySelector('.settings-nav-item[aria-current]');
    const marker = document.querySelector('.settings-nav-marker');
    const copy = item?.querySelector('.settings-category-copy');
    if (!item || !marker || !copy) return null;
    const itemStyle = getComputedStyle(item);
    const markerStyle = getComputedStyle(marker);
    const copyStyle = getComputedStyle(copy);
    return {
      itemRadius: itemStyle.borderTopLeftRadius,
      markerRadius: markerStyle.borderTopLeftRadius,
      paddingLeft: itemStyle.paddingLeft,
      paddingTop: itemStyle.paddingTop,
      markerBorderLeft: markerStyle.borderLeftWidth,
      markerBorderTop: markerStyle.borderTopWidth,
      copyGap: copyStyle.rowGap,
    };
  });
  assert.ok(state, `${label}: 找不到当前设置分类及其选中标记`);
  assert.equal(state.itemRadius, `${expectedRadius}px`, `${label}: 分类行应使用控件圆角`);
  assert.equal(state.markerRadius, `${expectedRadius}px`, `${label}: 选中标记应与分类行同圆角`);
  assert.equal(state.paddingLeft, '16px', `${label}: 分类行横向留白应大于圆角`);
  assert.equal(state.paddingTop, '12px', `${label}: 分类行纵向留白应给双行文字留出空间`);
  assert.equal(state.markerBorderLeft, '1px', `${label}: 紧凑选中标记不应改成行首竖条`);
  assert.equal(state.markerBorderTop, '1px', `${label}: 选中标记应保持完整描边`);
  assert.equal(state.copyGap, '4px', `${label}: 标题与摘要之间应有明确间隔`);
}

async function phaseNavigationAndAppearance(browser) {
  const context = await browser.newContext({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  try {
    await page.goto(`${origin}/settings`);
    await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
    await page.locator('.settings-center').waitFor();

    const desktopNav = page.getByRole('navigation', { name: '设置分类' });
    const hub = page.getByRole('navigation', { name: '设置分类入口' });
    assert.equal(await desktopNav.isVisible(), true, '1440 宽屏显示左侧分类');
    assert.equal(await hub.isVisible(), false, '1440 宽屏不显示 Hub');
    const navButtons = desktopNav.getByRole('button');
    assert.deepEqual(await navButtons.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label'))), [
      '外观',
      '阅读偏好',
      '模型接口',
      '本地存储',
      '关于与许可',
    ]);
    for (const id of Object.keys(CATEGORY_TITLES)) {
      const button = desktopNav.getByRole('button', { name: CATEGORY_TITLES[id], exact: true });
      const describedBy = await button.getAttribute('aria-describedby');
      assert.ok(describedBy, `${CATEGORY_TITLES[id]} 分类缺少摘要关联`);
      const summary = await page.locator(`#${describedBy}`).innerText();
      assert.ok(summary.trim().length > 0, `${CATEGORY_TITLES[id]} 分类摘要为空`);
    }
    assert.equal(
      await page.getByRole('heading', { name: '外观', exact: true }).isVisible(),
      true,
      '宽屏设置根默认展示外观',
    );
    await assertSettingsCategorySurface(page, 6, '紧凑设置分类');

    await page.locator('.settings-center').evaluate((node) => {
      window.__settingsShell = node;
    });
    const markerBefore = await page.locator('.settings-nav-marker').evaluate((node) => node.style.transform);
    await openCategory(page, 'reading');
    await waitReadingReady(page);
    assert.equal(
      await page.evaluate(() => document.querySelector('.settings-center') === window.__settingsShell),
      true,
      '宽屏切换分类不重建设置壳',
    );
    await page.waitForFunction(
      (before) => document.querySelector('.settings-nav-marker')?.style.transform !== before,
      markerBefore,
    );
    assert.equal(await page.locator('.settings-panel[data-settings-panel="appearance"]').count(), 0);
    assert.equal(await page.locator('.settings-detail [role="status"]').first().innerText(), '当前分类：阅读偏好');

    await page.reload();
    await page.waitForURL(/\/settings\/reading$/);
    await page.getByRole('heading', { name: '阅读偏好', exact: true }).waitFor();
    await waitReadingReady(page);
    await page.goBack();
    await page.waitForURL(/\/settings$/);
    await page.getByRole('heading', { name: '外观', exact: true }).waitFor();

    const storageNav = desktopNav.getByRole('button', { name: '本地存储', exact: true });
    await storageNav.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/settings\/storage$/);
    await waitStorageReady(page);
    await page.setViewportSize({ width: 900, height: 900 });
    await page.waitForFunction(() => {
      const nav = document.querySelector('.settings-nav');
      const back = document.querySelector('.settings-back');
      return nav && getComputedStyle(nav).display === 'none'
        && back && getComputedStyle(back).display !== 'none';
    });
    assert.equal(
      await page.getByRole('heading', { name: '本地存储', exact: true }).isVisible(),
      true,
      '跨到窄屏保留当前分类',
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForFunction(() => {
      const nav = document.querySelector('.settings-nav');
      const back = document.querySelector('.settings-back');
      return nav && getComputedStyle(nav).display !== 'none'
        && back && getComputedStyle(back).display === 'none';
    });
    assert.equal(new URL(page.url()).pathname, '/settings/storage');
    await page.setViewportSize({ width: 390, height: 520 });
    await page.waitForFunction(() => {
      const nav = document.querySelector('.settings-nav');
      const back = document.querySelector('.settings-back');
      return nav && getComputedStyle(nav).display === 'none'
        && back && getComputedStyle(back).display !== 'none';
    });
    const narrowBack = page.getByRole('button', { name: '返回设置分类', exact: true });
    await narrowBack.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/settings\/?$/);
    await hub.waitFor({ state: 'visible' });
    await page.waitForFunction(() =>
      document.activeElement?.getAttribute('data-settings-category') === 'storage',
    );

    const aboutEntry = hub.getByRole('button', { name: '关于与许可', exact: true });
    await aboutEntry.scrollIntoViewIfNeeded();
    const savedScroll = await page.evaluate(() => window.scrollY);
    assert.ok(savedScroll > 0, '窄屏 Hub 应可滚动以验证恢复');
    await aboutEntry.click();
    await page.waitForURL(/\/settings\/about$/);
    await page.waitForFunction(() => document.activeElement?.id === 'settings-about-title');
    const forwardAnimation = await page.locator('.settings-detail').evaluate(
      (node) => getComputedStyle(node).animationName,
    );
    assert.equal(forwardAnimation, 'settings-enter-forward');
    await backToHub(page);
    await page.waitForFunction(() =>
      document.activeElement?.getAttribute('data-settings-category') === 'about',
    );
    const restoredScroll = await page.evaluate(() => window.scrollY);
    assert.ok(
      Math.abs(restoredScroll - savedScroll) <= 2,
      `返回分类列表应恢复滚动位置（${restoredScroll} vs ${savedScroll}）`,
    );
    const backAnimation = await hub.evaluate((node) => getComputedStyle(node).animationName);
    assert.equal(backAnimation, 'settings-enter-back');

    await hub.getByRole('button', { name: '阅读偏好', exact: true }).click();
    await page.waitForURL(/\/settings\/reading$/);
    await page.goBack();
    await page.waitForURL(/\/settings$/);
    await page.waitForFunction(() =>
      document.activeElement?.getAttribute('data-settings-category') === 'reading',
    );
    await page.goForward();
    await page.waitForURL(/\/settings\/reading$/);
    await page.getByRole('heading', { name: '阅读偏好', exact: true }).waitFor();
    await page.goBack();
    await page.waitForURL(/\/settings$/);
    await hub.waitFor({ state: 'visible' });

    // 快速切换：延迟首次阅读偏好读取并篡改其结果，第二次读取应立即显示真实值。
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${origin}/settings/appearance`);
    await page.getByRole('heading', { name: '外观', exact: true }).waitFor();
    await page.evaluate(() => {
      window.__readerCalls = 0;
      window.__staleReaderMark = false;
      window.__staleReaderMutated = false;
      window.__zhiyuRepositoryHooks = {
        before: async (operation) => {
          if (operation !== 'getReaderPreferences') return;
          const index = window.__readerCalls++;
          if (index === 0) {
            await new Promise((resolve) => setTimeout(resolve, 360));
            window.__staleReaderMark = true;
          }
        },
        after: (operation, _args, result) => {
          if (operation === 'getReaderPreferences' && window.__staleReaderMark && result?.global) {
            result.global.fontSize = 31;
            window.__staleReaderMark = false;
            window.__staleReaderMutated = true;
          }
        },
      };
    });
    await openCategory(page, 'reading');
    await page.waitForFunction(() => window.__readerCalls >= 1);
    await openCategory(page, 'appearance');
    await openCategory(page, 'reading');
    await waitReadingReady(page);
    await page.waitForFunction(() => window.__staleReaderMutated === true);
    assert.equal(
      await page.getByRole('slider', { name: '默认字号', exact: true }).inputValue(),
      '18',
      '快速切换后不显示上一个分类的迟到结果',
    );
    await clearHooks(page);

    // 外观：三张真实明暗预览卡、即时生效与保存失败降级提示。
    await openCategory(page, 'appearance');
    await page.getByRole('group', { name: '主题', exact: true }).waitFor();
    const previewCards = page.locator('.theme-preview-choice');
    assert.equal(await previewCards.count(), 3, '外观应有跟随系统/浅色/深色三张预览卡');
    assert.deepEqual(
      await previewCards.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-theme-value'))),
      ['system', 'light', 'dark'],
    );
    const previewColors = await page.evaluate(() => {
      const light = document.querySelector('[data-theme-value="light"] [data-theme-preview="light"]');
      const dark = document.querySelector('[data-theme-value="dark"] [data-theme-preview="dark"]');
      return {
        light: getComputedStyle(light).backgroundColor,
        dark: getComputedStyle(dark).backgroundColor,
        systemParts: document.querySelectorAll('[data-theme-value="system"] [data-theme-preview]').length,
      };
    });
    assert.notEqual(previewColors.light, previewColors.dark, '浅色与深色预览卡应真实反映明暗');
    assert.equal(previewColors.systemParts, 2, '跟随系统卡应同时反映浅色与深色');
    assert.equal(
      await page.locator('[data-theme-value="system"] .theme-preview-check').isVisible(),
      true,
      '选中的预览卡有文字标记',
    );

    const themeGroup = page.getByRole('group', { name: '主题', exact: true });
    const styleGroup = page.getByRole('group', { name: '界面风格', exact: true });
    const motionGroup = page.getByRole('group', { name: '动效', exact: true });
    const initialAppearanceText = await page.locator('.settings-panel').innerText();
    assert.match(initialAppearanceText, /当前生效：紧凑 · 浅色 · 标准动效/);
    assert.match(initialAppearanceText, /选择摘要：跟随系统 · 当前浅色/);
    assert.match(initialAppearanceText, /选择摘要：跟随系统 · 当前标准动效/);
    await themeGroup.getByRole('radio', { name: '深色', exact: true }).check();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    await styleGroup.getByRole('radio', { name: '圆润', exact: true }).check();
    await page.waitForFunction(() => document.documentElement.dataset.style === 'md3');
    await assertSettingsCategorySurface(page, 14, '圆润设置分类');
    await motionGroup.getByRole('radio', { name: '减弱动效', exact: true }).check();
    const outcome = await page.locator('[data-appearance-outcome]').innerText();
    assert.match(outcome, /圆润/);
    assert.match(outcome, /深色/);
    assert.match(outcome, /减弱动效/);
    assert.match(await page.locator('.settings-panel').innerText(), /选择摘要：深色/);
    assert.match(await page.locator('.settings-panel').innerText(), /选择摘要：减弱动效/);

    await page.evaluate(() => {
      window.__originalStorageSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = () => {
        throw new Error('storage unavailable');
      };
    });
    await themeGroup.getByRole('radio', { name: '浅色', exact: true }).check();
    await page.getByRole('status').filter({ hasText: '外观设置无法保存' }).waitFor();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
    assert.match(await page.locator('.settings-panel').innerText(), /仅本次使用期间生效/);
    await page.evaluate(() => {
      Storage.prototype.setItem = window.__originalStorageSetItem;
    });
  } finally {
    await context.close();
  }
}

async function phaseReading(browser) {
  const context = await browser.newContext({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  try {
    await page.goto(`${origin}/settings/reading`);
    await waitReadingReady(page);
    const panel = page.locator('.settings-panel[data-settings-panel="reading"]');
    const preview = page.getByLabel('阅读排版预览', { exact: true });
    await preview.waitFor();
    assert.equal(await preview.locator('p').count(), 2, '阅读预览显示同一段中文双段');
    assert.equal(await panel.locator('input[type="range"]').count(), 7, '阅读偏好应有 7 个滑块');
    assert.equal(await page.locator('output[for="reader-font-size"]').innerText(), '18 px');
    assert.equal(
      await page.getByRole('slider', { name: '默认字号', exact: true }).getAttribute('aria-valuetext'),
      '18 px',
    );

    await setRange(page, '默认字号', 24);
    await page.waitForFunction(
      () => getComputedStyle(document.querySelector('.reader-preview')).fontSize === '24px',
    );
    await page.getByText('调整已即时预览', { exact: false }).waitFor();
    await page.getByText('已保存全局阅读偏好', { exact: true }).waitFor();

    await page.evaluate(() => {
      window.__failReadingSave = true;
      window.__delayReadingSave = 0;
      window.__zhiyuRepositoryHooks = {
        before: async (operation) => {
          if (operation !== 'saveReaderPreferences') return;
          if (window.__delayReadingSave) {
            await new Promise((resolve) => setTimeout(resolve, window.__delayReadingSave));
          }
          if (window.__failReadingSave) throw new Error('模拟阅读保存失败');
        },
      };
    });
    await setRange(page, '默认字号', 26);
    await page.getByRole('alert').filter({ hasText: '模拟阅读保存失败' }).waitFor();
    assert.equal(
      await page.getByRole('slider', { name: '默认字号', exact: true }).inputValue(),
      '26',
      '保存失败仍保留预览值',
    );
    await page.evaluate(() => {
      window.__failReadingSave = false;
    });
    await page.getByRole('button', { name: '重试保存', exact: true }).click();
    await page.getByText('已保存全局阅读偏好', { exact: true }).waitFor();

    // A debounced edit made just before leaving must survive an unmount. If its
    // detached save fails, reopening the category keeps the pending value and
    // exposes a real retry action instead of silently falling back to old data.
    const savedLineHeight = await page.getByRole('slider', { name: '默认行高', exact: true }).inputValue();
    await page.evaluate(() => {
      window.__failReadingSave = true;
    });
    await setRange(page, '默认行高', 2);
    await openCategory(page, 'appearance');
    await page.waitForTimeout(450);
    await openCategory(page, 'reading');
    await waitReadingReady(page);
    await page.getByRole('alert').filter({ hasText: '模拟阅读保存失败' }).waitFor();
    assert.equal(
      await page.getByRole('slider', { name: '默认行高', exact: true }).inputValue(),
      savedLineHeight,
      '重新进入时显示已落盘值，同时保留失败的待写补丁',
    );
    await page.evaluate(() => {
      window.__failReadingSave = false;
    });
    await page.getByRole('button', { name: '重试保存', exact: true }).click();
    // A detached retry is restored in a fresh component instance, so the
    // generic saved message is expected here; the value assertion below
    // proves the pending global edit was actually applied.
    await page.getByText('已保存阅读偏好', { exact: true }).waitFor();
    assert.equal(
      await page.getByRole('slider', { name: '默认行高', exact: true }).inputValue(),
      '2',
      '重试成功后应用离开前尚未落盘的修改',
    );

    await page.evaluate(() => {
      window.__delayReadingSave = 180;
    });
    await page.getByRole('combobox', { name: '默认字体', exact: true }).selectOption('kai');
    await page.getByRole('status').filter({ hasText: '正在保存…' }).waitFor();
    await page.getByText('已保存全局阅读偏好', { exact: true }).waitFor();
    await page.evaluate(() => {
      window.__delayReadingSave = 0;
    });
    await page.getByRole('radiogroup', { name: '默认对齐方式', exact: true }).getByRole('radio', { name: '左对齐', exact: true }).check();
    await page.getByText('已保存全局阅读偏好', { exact: true }).waitFor();
    await page.getByRole('radiogroup', { name: 'PDF 默认模式', exact: true }).getByRole('radio', { name: '单页', exact: true }).check();
    await page.getByText('已保存 PDF 默认设置', { exact: true }).waitFor();
    await page.reload();
    await waitReadingReady(page);
    assert.equal(await page.getByRole('combobox', { name: '默认字体', exact: true }).inputValue(), 'kai');
    assert.equal(await page.getByRole('slider', { name: '默认字号', exact: true }).inputValue(), '26');
    assert.equal(
      await page.getByRole('radiogroup', { name: '默认对齐方式', exact: true })
        .getByRole('radio', { name: '左对齐', exact: true }).isChecked(),
      true,
    );
    assert.equal(
      await page.getByRole('radiogroup', { name: 'PDF 默认模式', exact: true })
        .getByRole('radio', { name: '单页', exact: true }).isChecked(),
      true,
    );

    // 翻页动画在全局减弱动效下保留选择并说明降级。
    await page.goto(`${origin}/settings/appearance`);
    await page.getByRole('group', { name: '动效', exact: true })
      .getByRole('radio', { name: '减弱动效', exact: true }).check();
    await openCategory(page, 'reading');
    await waitReadingReady(page);
    const readingText = await page.locator('.settings-panel[data-settings-panel="reading"]').innerText();
    assert.match(readingText, /翻页动画已选择：平滑滑动 · 当前生效：无动画/);
    assert.match(readingText, /全局减弱动效下自动降级，原选择保留/);
    assert.equal(
      await page.getByRole('radiogroup', { name: '翻页动画', exact: true })
        .getByRole('radio', { name: '平滑滑动', exact: true }).isChecked(),
      true,
    );

    // 恢复默认：取消不写入；失败不误报；成功只重置全局与 PDF 默认。
    await page.getByRole('button', { name: '恢复默认偏好', exact: true }).click();
    const resetDialog = page.getByRole('dialog', { name: '恢复默认偏好' });
    await resetDialog.waitFor();
    await resetDialog.getByRole('button', { name: '取消', exact: true }).click();
    await resetDialog.waitFor({ state: 'hidden' });
    assert.equal(await page.getByRole('combobox', { name: '默认字体', exact: true }).inputValue(), 'kai');
    assert.equal(await page.getByText('已恢复默认阅读偏好', { exact: true }).count(), 0);

    await page.getByRole('button', { name: '恢复默认偏好', exact: true }).click();
    await resetDialog.waitFor();
    await page.evaluate(() => {
      window.__failReadingSave = true;
      window.__zhiyuRepositoryHooks = {
        before: (operation) => {
          if (operation === 'saveReaderPreferences' && window.__failReadingSave) {
            throw new Error('模拟阅读保存失败');
          }
        },
      };
    });
    await resetDialog.getByRole('button', { name: '确认恢复默认', exact: true }).click();
    await resetDialog.getByRole('alert').filter({ hasText: '模拟阅读保存失败' }).waitFor();
    assert.equal(await resetDialog.isVisible(), true, '恢复失败保留确认弹窗');
    assert.equal(await page.getByRole('combobox', { name: '默认字体', exact: true }).inputValue(), 'kai');
    assert.equal(await page.getByText('已恢复默认阅读偏好', { exact: true }).count(), 0);
    await page.evaluate(() => {
      window.__failReadingSave = false;
    });
    await resetDialog.getByRole('button', { name: '确认恢复默认', exact: true }).click();
    await page.getByText('已恢复默认阅读偏好', { exact: true }).waitFor();
    await resetDialog.waitFor({ state: 'hidden' });
    assert.equal(await page.getByRole('combobox', { name: '默认字体', exact: true }).inputValue(), 'serif');
    assert.equal(await page.getByRole('slider', { name: '默认字号', exact: true }).inputValue(), '18');
    assert.equal(await page.locator('output[for="reader-line-height"]').innerText(), '1.75');
    assert.equal(
      await page.getByRole('slider', { name: '默认行高', exact: true }).getAttribute('aria-valuetext'),
      '1.75',
    );
    assert.equal(await page.getByRole('slider', { name: '默认段间距', exact: true }).inputValue(), '0.6');
    assert.equal(await page.getByRole('slider', { name: '默认字号', exact: true }).getAttribute('aria-valuetext'), '18 px');
    assert.equal(
      await page.getByRole('radiogroup', { name: '默认对齐方式', exact: true })
        .getByRole('radio', { name: '两端对齐', exact: true }).isChecked(),
      true,
    );
    assert.equal(
      await page.getByRole('radiogroup', { name: 'PDF 默认模式', exact: true })
        .getByRole('radio', { name: '连续滚动', exact: true }).isChecked(),
      true,
    );
    assert.equal(
      await page.getByRole('radiogroup', { name: 'PDF 默认适配', exact: true })
        .getByRole('radio', { name: '适宽', exact: true }).isChecked(),
      true,
    );
  } finally {
    await context.close();
  }
}

async function phaseModels(browser) {
  const context = await browser.newContext({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  try {
    await page.goto(`${origin}/settings/models`);
    await waitModelsReady(page);
    const bodyText = await page.locator('.settings-panel[data-settings-panel="models"]').innerText();
    for (const expected of ['Web 同源代理', 'HTTPS', '本机回环 HTTP', '浏览器直连', '原生直连', 'Android 与 Windows']) {
      assert.ok(bodyText.includes(expected), `模型设置缺少说明：${expected}`);
    }

    await page.getByRole('button', { name: '添加接口', exact: true }).click();
    const addDialog = page.getByRole('dialog', { name: '添加模型接口' });
    await addDialog.waitFor();
    await addDialog.getByRole('button', { name: '添加接口', exact: true }).click();
    await addDialog.getByText('请输入接口名称', { exact: true }).waitFor();
    assert.equal(await addDialog.getByLabel('接口名称').getAttribute('aria-invalid'), 'true');

    await page.evaluate(() => {
      window.__failAiSave = true;
      window.__zhiyuRepositoryHooks = {
        before: (operation) => {
          if (operation === 'saveAiSettings' && window.__failAiSave) {
            throw new Error('模拟模型保存失败');
          }
        },
      };
    });
    await addDialog.getByLabel('接口名称').fill('Mock 模型');
    await addDialog.getByLabel('厂商类型').selectOption('openai');
    await addDialog.getByLabel('基础地址').fill('http://127.0.0.1:11434/v1');
    await addDialog.getByLabel('模型名称').fill('mock-secret-model');
    await addDialog.getByLabel('API 密钥').fill('super-secret-key');
    await addDialog.getByRole('button', { name: '添加接口', exact: true }).click();
    await addDialog.getByRole('alert').filter({ hasText: '模拟模型保存失败' }).waitFor();
    assert.equal(await addDialog.isVisible(), true, '保存失败保留表单');
    assert.equal(await addDialog.getByLabel('接口名称').inputValue(), 'Mock 模型');
    assert.equal(await addDialog.getByLabel('模型名称').inputValue(), 'mock-secret-model');
    assert.equal(await addDialog.getByLabel('API 密钥').inputValue(), 'super-secret-key');

    await page.evaluate(() => {
      window.__failAiSave = false;
    });
    await addDialog.getByRole('button', { name: '添加接口', exact: true }).click();
    await addDialog.waitFor({ state: 'hidden' });
    await page.getByText('模型接口已添加', { exact: true }).waitFor();
    const providerRow = page.getByRole('listitem', { name: '模型接口「Mock 模型」' });
    await providerRow.waitFor();
    const rowText = await providerRow.innerText();
    for (const expected of ['OpenAI 兼容', '模型：mock-secret-model', '密钥已保存', '视频转写：未启用（使用已导入字幕）', 'http://127.0.0.1:11434/v1']) {
      assert.ok(rowText.includes(expected), `模型条目缺少：${expected}`);
    }
    assert.equal(rowText.includes('super-secret-key'), false, '列表不暴露密钥明文');
    assert.equal((await page.locator('body').innerText()).includes('super-secret-key'), false, '页面不暴露密钥明文');

    await page.getByRole('button', { name: '编辑 接口「Mock 模型」', exact: true }).click();
    const editDialog = page.getByRole('dialog', { name: '编辑模型接口' });
    await editDialog.waitFor();
    assert.equal(await editDialog.getByLabel('API 密钥').inputValue(), '', '编辑界面不填回密钥明文');
    assert.match(await editDialog.getByLabel('API 密钥').getAttribute('placeholder'), /已保存密钥/);
    await editDialog.getByLabel('模型名称').fill('mock-model-2');
    await page.evaluate(() => {
      window.__failAiSave = true;
    });
    await editDialog.getByRole('button', { name: '保存接口', exact: true }).click();
    await editDialog.getByRole('alert').filter({ hasText: '模拟模型保存失败' }).waitFor();
    assert.equal(await editDialog.getByLabel('模型名称').inputValue(), 'mock-model-2');
    await page.evaluate(() => {
      window.__failAiSave = false;
    });
    await editDialog.getByRole('button', { name: '保存接口', exact: true }).click();
    await editDialog.waitFor({ state: 'hidden' });
    await page.getByText('模型接口已更新', { exact: true }).waitFor();
    assert.match(await providerRow.innerText(), /模型：mock-model-2/);
    assert.match(await providerRow.innerText(), /密钥已保存/);

    await page.getByRole('radio', { name: '浏览器直连', exact: true }).click();
    await page.getByText('已切换为浏览器直连模式', { exact: true }).waitFor();
    await page.evaluate(() => {
      window.__failAiSave = true;
    });
    await page.getByRole('radio', { name: '同源代理', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: '模拟模型保存失败' }).waitFor();
    assert.equal(await page.getByRole('radio', { name: '浏览器直连', exact: true }).isChecked(), true, '模式保存失败不假装切换');
    await page.evaluate(() => {
      window.__failAiSave = false;
    });
    await page.getByRole('button', { name: '重试', exact: true }).click();
    await page.getByText('已切换为同源代理模式', { exact: true }).waitFor();
    await page.getByRole('radio', { name: '同源代理', exact: true }).waitFor();
    assert.equal(await page.getByRole('radio', { name: '同源代理', exact: true }).isChecked(), true);

    await page.getByRole('button', { name: '删除 接口「Mock 模型」', exact: true }).click();
    const deleteDialog = page.getByRole('dialog', { name: '删除模型接口' });
    await deleteDialog.waitFor();
    assert.match(await deleteDialog.innerText(), /Mock 模型/);
    await deleteDialog.getByRole('button', { name: '取消', exact: true }).click();
    await deleteDialog.waitFor({ state: 'hidden' });
    assert.equal(await providerRow.count(), 1, '取消删除保留接口');

    await page.getByRole('button', { name: '删除 接口「Mock 模型」', exact: true }).click();
    await deleteDialog.waitFor();
    await page.evaluate(() => {
      window.__failAiSave = true;
    });
    await deleteDialog.getByRole('button', { name: '删除', exact: true }).click();
    await deleteDialog.getByRole('alert').filter({ hasText: '模拟模型保存失败' }).waitFor();
    assert.equal(await deleteDialog.isVisible(), true);
    await page.evaluate(() => {
      window.__failAiSave = false;
    });
    await deleteDialog.getByRole('button', { name: '重试删除', exact: true }).click();
    await deleteDialog.waitFor({ state: 'hidden' });
    await page.getByText('模型接口已删除', { exact: true }).waitFor();
    assert.equal(await page.locator('.ai-provider-list [role="listitem"]').count(), 0);
    assert.match(await page.locator('.settings-panel[data-settings-panel="models"]').innerText(), /尚未配置模型接口/);
  } finally {
    await context.close();
  }
}

async function phaseStorage(browser) {
  const context = await browser.newContext({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  try {
    await page.goto(`${origin}/settings/storage`);
    await waitStorageReady(page);
    assert.equal(await page.locator('.storage-segments [data-segment]').count(), 3);
    const legend = await page.locator('.storage-legend').innerText();
    for (const expected of ['资料', '封面', '其他数据']) {
      assert.ok(legend.includes(expected), `存储图例缺少：${expected}`);
    }
    const storageText = await page.locator('.storage-panel').innerText();
    assert.match(storageText, /已用空间/);
    assert.match(storageText, /数据库/);
    const quotaProgress = await page.getByRole('progressbar', { name: '本地存储配额使用比例' }).count();
    assert.ok(quotaProgress === 1 || storageText.includes('配额暂不可用'), '配额比例应显示或明确说明不可用');

    // 模拟读取失败并就地重试。
    await page.evaluate(() => {
      window.__failStorage = true;
      window.__delayStorage = 0;
      window.__zhiyuRepositoryHooks = {
        before: async (operation) => {
          if (operation !== 'getStorageSummary') return;
          if (window.__delayStorage) await new Promise((resolve) => setTimeout(resolve, window.__delayStorage));
          if (window.__failStorage) throw new Error('模拟存储读取失败');
        },
      };
    });
    await page.evaluate(() => {
      window.__failStorage = true;
    });
    const refreshButton = page.getByRole('button', { name: '刷新统计', exact: true });
    await refreshButton.click();
    await page.getByRole('alert').filter({ hasText: '模拟存储读取失败' }).waitFor();
    assert.equal(await page.locator('.storage-panel').getByText('学习记录', { exact: true }).isVisible(), true, '刷新失败保留已有统计');
    await page.evaluate(() => {
      window.__failStorage = false;
    });
    await page.getByRole('button', { name: '重试', exact: true }).click();
    await page.getByText('存储统计已刷新', { exact: true }).waitFor();

    // 快速刷新竞态：第一次延迟并注入过期数值，第二次立即返回真实结果。
    await page.evaluate(() => {
      window.__storageCalls = 0;
      window.__mutateNextStorage = false;
      window.__staleStorageMutated = false;
      window.__zhiyuRepositoryHooks = {
        before: async (operation) => {
          if (operation !== 'getStorageSummary') return;
          const index = window.__storageCalls++;
          if (index === 0) {
            await new Promise((resolve) => setTimeout(resolve, 380));
            window.__mutateNextStorage = true;
          }
        },
        after: (operation, _args, result) => {
          if (operation === 'getStorageSummary' && window.__mutateNextStorage) {
            window.__mutateNextStorage = false;
            result.usageBytes = 1024 * 1024 * 123;
            result.measuredBytes = 1024 * 1024 * 123;
            window.__staleStorageMutated = true;
          }
        },
      };
    });
    await refreshButton.click();
    await openCategory(page, 'appearance');
    await openCategory(page, 'storage');
    await waitStorageReady(page);
    await refreshButton.click();
    await page.getByText('存储统计已刷新', { exact: true }).waitFor();
    await page.waitForFunction(() => window.__storageCalls >= 2);
    await page.waitForFunction(() => window.__staleStorageMutated === true, null, { timeout: 3000 });
    assert.equal(
      (await page.locator('.storage-panel').innerText()).includes('123 MB'),
      false,
      '过期的存储统计不应覆盖较新的结果',
    );
    await clearHooks(page);

    // 写入一个真实孤儿文件并验证发现、取消、失败重试与清理完成态。
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const filesDir = await root.getDirectoryHandle('zhiyu-files', { create: true });
      const sourcesDir = await filesDir.getDirectoryHandle('sources', { create: true });
      const handle = await sourcesDir.getFileHandle('orphan-settings-smoke', { create: true });
      const writable = await handle.createWritable();
      await writable.write(new Uint8Array(2048));
      await writable.close();
    });
    await refreshButton.click();
    await page.getByText('发现 1 项残留数据，清理后可释放约 2 KB。', { exact: true }).waitFor();
    await page.getByRole('button', { name: '清理残留', exact: true }).click();
    const cleanupDialog = page.getByRole('dialog', { name: '清理存储残留' });
    await cleanupDialog.waitFor();
    await cleanupDialog.getByRole('button', { name: '取消', exact: true }).click();
    await cleanupDialog.waitFor({ state: 'hidden' });
    assert.equal(await page.getByText('发现 1 项残留数据', { exact: false }).isVisible(), true);

    await page.getByRole('button', { name: '清理残留', exact: true }).click();
    await cleanupDialog.waitFor();
    await page.evaluate(() => {
      window.__failCleanup = true;
      window.__zhiyuRepositoryHooks = {
        before: (operation) => {
          if (operation === 'cleanupOrphans' && window.__failCleanup) {
            throw new Error('模拟清理失败');
          }
        },
      };
    });
    await cleanupDialog.getByRole('button', { name: '清理', exact: true }).click();
    await cleanupDialog.getByRole('alert').filter({ hasText: '模拟清理失败' }).waitFor();
    assert.equal(await cleanupDialog.isVisible(), true);
    await page.evaluate(() => {
      window.__failCleanup = false;
    });
    await cleanupDialog.getByRole('button', { name: '重试清理', exact: true }).click();
    await cleanupDialog.waitFor({ state: 'hidden' });
    await page.getByText('已清理 1 项残留数据', { exact: true }).waitFor();
    await page.getByText('没有发现已删除项目遗留的数据。', { exact: true }).waitFor();
    assert.equal(await page.getByText('无残留', { exact: true }).isVisible(), true);
    const orphanExists = await page.evaluate(async () => {
      try {
        const root = await navigator.storage.getDirectory();
        const filesDir = await root.getDirectoryHandle('zhiyu-files');
        const sourcesDir = await filesDir.getDirectoryHandle('sources');
        await sourcesDir.getFileHandle('orphan-settings-smoke');
        return true;
      } catch {
        return false;
      }
    });
    assert.equal(orphanExists, false, '清理应真实删除孤儿文件');
    await clearHooks(page);
  } finally {
    await context.close();
  }
}

async function phaseAbout(browser) {
  const context = await browser.newContext({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const licenseRequests = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/licenses/')) licenseRequests.push(request.url());
  });
  try {
    await page.goto(`${origin}/settings/about`);
    await page.getByRole('heading', { name: '关于与许可', exact: true }).waitFor();
    const aboutCard = page.locator('.about-card');
    const text = await aboutCard.innerText();
    assert.match(text, /知屿/);
    assert.ok(text.includes(`v${appVersion}`), `关于页应显示真实版本 v${appVersion}`);
    assert.match(text, /本地离线定位/);
    assert.equal(await aboutCard.locator('img').getAttribute('src'), '/branding/icon.png');
    assert.equal(await page.locator('.about-settings a[href^="http"]').count(), 0, '关于页不提供外部联网入口');
    assert.equal(
      await page.getByRole('button', { name: /检查更新|隐私/ }).count(),
      0,
      '不新增更新检查或隐私卡',
    );
    assert.equal(licenseRequests.length, 0, '许可证正文必须按需懒加载');

    await page.route('**/api/licenses/license', (route) =>
      route.fulfill({ status: 500, contentType: 'text/plain', body: 'forced failure' }),
    );
    await page.getByRole('button', { name: '查看 知屿 MIT 许可证', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'HTTP 500' }).waitFor();
    assert.equal(await page.getByRole('dialog', { name: '知屿 MIT 许可证' }).count(), 0);
    await page.unroute('**/api/licenses/license');
    await page.getByRole('button', { name: '重试', exact: true }).click();
    const licenseDialog = page.getByRole('dialog', { name: '知屿 MIT 许可证' });
    await licenseDialog.waitFor();
    assert.match(await licenseDialog.locator('.license-text').innerText(), /MIT License/);
    await licenseDialog.getByRole('button', { name: '关闭', exact: true }).click();
    await licenseDialog.waitFor({ state: 'hidden' });

    await page.getByRole('button', { name: '查看 依赖许可证汇编', exact: true }).click();
    const bundleDialog = page.getByRole('dialog', { name: '依赖许可证汇编' });
    await bundleDialog.waitFor();
    assert.match(await bundleDialog.locator('.license-text').innerText(), /知屿开源许可证汇编/);
    await bundleDialog.getByRole('button', { name: '关闭', exact: true }).click();
    await bundleDialog.waitFor({ state: 'hidden' });

    const downloadLink = page.getByRole('link', { name: '下载 第三方组件声明', exact: true });
    assert.equal(await downloadLink.getAttribute('download'), 'zhiyu-THIRD-PARTY.md');
    assert.equal(await downloadLink.getAttribute('href'), '/api/licenses/third-party');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      downloadLink.click(),
    ]);
    assert.match(download.suggestedFilename(), /THIRD-PARTY/);
    assert.equal(await download.failure(), null);
    assert.ok(licenseRequests.length >= 2, '查看和下载均按需请求本地许可证');
  } finally {
    await context.close();
  }
}

async function phaseResponsiveMatrix(browser) {
  const textZoomCss =
    ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;--font-size-section:40px;--line-height-section:56px;--font-size-page-title:48px;--line-height-page-title:64px;}';
  const context = await browser.newContext({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  try {
    for (const [style, styleLabel] of [['md3', '圆润'], ['winui', '紧凑']]) {
      for (const [theme, themeLabel] of [['light', '浅色'], ['dark', '深色']]) {
        for (const [motion, motionLabel] of [['standard', '标准动效'], ['reduced', '减弱动效']]) {
          await page.setViewportSize({ width: 1440, height: 900 });
          await page.goto(`${origin}/settings/appearance`);
          await page.evaluate(
            ({ value }) => localStorage.setItem('zhiyu:appearance', value),
            { value: JSON.stringify({ version: 2, style, theme, motion }) },
          );
          await page.reload();
          await page.getByRole('heading', { name: '外观', exact: true }).waitFor();
          await page.getByRole('group', { name: '主题', exact: true }).waitFor();
          for (const width of [390, 600, 900, 960, 1440]) {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
            const label = `${styleLabel}/${themeLabel}/${motionLabel}@${width}`;
            await page.waitForFunction(
              ({ expectedStyle, expectedTheme, expectedMotion, expectedWide }) => {
                const root = document.documentElement;
                const nav = document.querySelector('.settings-nav');
                const detail = document.querySelector('.settings-detail');
                const back = document.querySelector('.settings-back');
                const navVisible = Boolean(nav && nav.getClientRects().length > 0);
                const detailVisible = Boolean(detail && detail.getClientRects().length > 0);
                const backVisible = Boolean(back && back.getClientRects().length > 0);
                return root.dataset.style === expectedStyle
                  && root.dataset.theme === expectedTheme
                  && root.dataset.motion === expectedMotion
                  && navVisible === expectedWide
                  && detailVisible
                  && backVisible === !expectedWide;
              },
              {
                expectedStyle: style,
                expectedTheme: theme,
                expectedMotion: motion,
                expectedWide: width >= 960,
              },
            );
            await assertNoOverflow(page, label);
            const controls = await page.evaluate(() =>
              [...document.querySelectorAll('.settings-center button, .settings-center a.ui-button, .settings-center input:not([type="hidden"]), .settings-center select')]
                .filter((node) => node.getClientRects().length > 0)
                .map((node) => {
                  const rect = node.getBoundingClientRect();
                  return { width: rect.width, height: rect.height, tag: node.tagName, type: node.getAttribute('type') };
                })
                .filter((rect) => rect.width < 43.5 || rect.height < 43.5),
            );
            assert.deepEqual(controls, [], `${label}: 存在命中区不足 44px 的控件`);
            if (motion === 'reduced') {
              const runningAnimations = await page.evaluate(
                () => document.getAnimations().filter((animation) => animation.playState === 'running').length,
              );
              assert.equal(runningAnimations, 0, `${label}: 减弱动效不应有在途动画`);
            }
          }
          await page.evaluate((css) => {
            const style = document.createElement('style');
            style.setAttribute('data-settings-zoom', 'true');
            style.textContent = css;
            document.head.append(style);
          }, textZoomCss);
          for (const width of [390, 600, 900, 960, 1440]) {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
            await page.waitForFunction((expectedWide) => {
              const nav = document.querySelector('.settings-nav');
              const detail = document.querySelector('.settings-detail');
              const back = document.querySelector('.settings-back');
              return Boolean(nav && nav.getClientRects().length > 0) === expectedWide
                && Boolean(detail && detail.getClientRects().length > 0)
                && Boolean(back && back.getClientRects().length > 0) === !expectedWide;
            }, width >= 960);
            const label = `${styleLabel}/${themeLabel}/${motionLabel}/200%@${width}`;
            await assertNoOverflow(page, label);
            const clipped = await page.evaluate(() =>
              [...document.querySelectorAll('.settings-center h1, .settings-center h2, .settings-center h3, .settings-center .ui-button, .settings-center .ui-badge')]
                .filter((node) => node.getClientRects().length > 0)
                .filter((node) => node.scrollWidth > node.clientWidth + 1)
                .map((node) => node.textContent?.trim().slice(0, 30) || node.className),
            );
            assert.deepEqual(clipped, [], `${label}: 关键内容被截断`);
          }
          await page.evaluate(() => {
            document.querySelectorAll('style[data-settings-zoom]').forEach((node) => node.remove());
          });
        }
      }
    }

    // 200% 文本放大：五类详情均不横向溢出，且弹窗不越界。
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${origin}/settings/appearance`);
    await page.getByRole('group', { name: '主题', exact: true }).waitFor();
    await page.evaluate((css) => {
      const style = document.createElement('style');
      style.id = 'settings-text-zoom';
      style.textContent = css;
      document.head.append(style);
    }, textZoomCss);
    for (const category of Object.keys(CATEGORY_TITLES)) {
      if (category !== 'appearance') {
        await backToHub(page);
        await openCategory(page, category);
      }
      if (category === 'reading') await waitReadingReady(page);
      if (category === 'models') await waitModelsReady(page);
      if (category === 'storage') await waitStorageReady(page);
      if (category === 'about') await page.locator('.about-card').waitFor();
      await assertNoOverflow(page, `200%@${category}`);
      const clipped = await page.evaluate(() =>
        [...document.querySelectorAll('.settings-center h1, .settings-center h2, .settings-center h3, .settings-center .ui-button, .settings-center .ui-badge')]
          .filter((node) => node.getClientRects().length > 0)
          .filter((node) => node.scrollWidth > node.clientWidth + 1)
          .map((node) => node.textContent?.trim().slice(0, 30) || node.className),
      );
      assert.deepEqual(clipped, [], `200%@${category}: 关键内容被截断`);
      if (category === 'models') {
        await page.getByRole('button', { name: '添加接口', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: '添加模型接口' });
        await dialog.waitFor();
        const bounds = await dialog.evaluate((node) => {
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
        assert.ok(bounds.left >= -1 && bounds.right <= bounds.width + 1, '200% 模型弹窗不横向越界');
        assert.ok(bounds.top >= -1 && bounds.bottom <= bounds.height + 1, '200% 模型弹窗不纵向越界');
        assert.ok(bounds.overflow <= 1, `200% 模型弹窗内部溢出 ${bounds.overflow}px`);
        await dialog.getByRole('button', { name: '关闭添加模型接口', exact: true }).click();
        await dialog.waitFor({ state: 'hidden' });
      }
    }
  } finally {
    await context.close();
  }
}

let failure;
try {
  await phaseNavigationAndAppearance(browser);
  await phaseReading(browser);
  await phaseModels(browser);
  await phaseStorage(browser);
  await phaseAbout(browser);
  await phaseResponsiveMatrix(browser);
  console.log('设置中心五分类、实时预览、真实保存、存储可视化、许可证懒加载与响应式矩阵冒烟全部通过');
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
