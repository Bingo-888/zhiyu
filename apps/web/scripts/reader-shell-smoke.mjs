import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { colors as designColors } from '@zhiyu/design';
import { epubFixture } from '../../../scripts/epub-fixture.mjs';

const origin =
  process.env.ZHIYU_WEB_ORIGIN ??
  process.env.ZHIYU_URL ??
  'http://127.0.0.1:3000';
const browser = await chromium.launch({
  channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium',
});

const VIDEO_WEBM = Buffer.from(
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAASTEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggE0TbuMU6uEHFO7a1OsggR97AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjMuMTYuMTAwV0GNTGF2ZjYzLjE2LjEwMESJiECPQAAAAAAAFlSua9euAQAAAAAAAE7XgQFzxYgTGx+0VOkau5yBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAJiWgDgkLCBoLqBWpqBAlWwhFW5gQFV7oEA7AEAAAAAAAACAAASVMNn/HNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjMuMTYuMTAwc3PWY8CLY8WIExsftFTpGrtnyKFFo4dFTkNPREVSRIeUTGF2YzYzLjI0LjEwMCBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAxLjAwMDAwMDAwMAAfQ7Z1QsLngQCjz4EAAIBwBQCdASqgAFoAAEcIhYWIhYSIAgICdPJA6IrIIaqk13EOqpNdxDqqTXcQ6qk13EOqpNdtAP79PgKrLUQ5H//I4//8jj//yOP/kMijmIEAKAARAgABEBAAGAAYWC/0AAiAgQAAAKOYgQBQABECAAEQEAAYABhYL/QACICBAAAAo5iBAHgAEQIAARAQABgAGFgv9AAIgIEAAACjmIEAoAARAgABEBAAGAAYWC/0AAiAgQAAAKOYgQDIABECAAEQEAAYABhYL/QACICBAAAAo5iBAPAAEQIAARAQABgAGFgv9AAIgIEAAACjl4EBGADxAQABEBAUYABhYL/QACICBAAAo5iBAUAAEQIAARAQABgAGFgv9AAIgIEAAACjmIEBaAARAgABEBAAGAAYWC/0AAiAgQAAAKOYgQGQABECAAEQEAAYABhYL/QACICBAAAAo5iBAbgAEQIAARAQABgAGFgv9AAIgIEAAACjmIEB4AARAgABEBAAGAAYWC/0AAiAgQAAAKOYgQIIABECAAEQEAAYABhYL/QACICBAAAAo5iBAjAAEQIAARAQABgAGFgv9AAIgIEAAACjmIECWAARAgABEBAAGAAYWC/0AAiAgQAAAKOYgQKAABECAAEQEAAYABhYL/QACICBAAAAo5iBAqgAEQIAARAQABgAGFgv9AAIgIEAAACjl4EC0ADxAQABEBAUYABhYL/QACICBAAAo5iBAvgAEQIAARAQABgAGFgv9AAIgIEAAACjmIEDIAARAgABEBAAGAAYWC/0AAiAgQAAAKOYgQNIABECAAEQEAAYABhYL/QACICBAAAAo5iBA3AAEQIAARAQABgAGFgv9AAIgIEAAACjmIEDmAARAgABEBAAGAAYWC/0AAiAgQAAAKOYgQPAABECAAEQEAAYABhYL/QACICBAAAAHFO7a5G7j7OBALeK94EB8YIBtfCBAw==',
  'base64',
);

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

function rgb(hex) {
  const value = hex.replace('#', '');
  return `rgb(${Number.parseInt(value.slice(0, 2), 16)}, ${Number.parseInt(value.slice(2, 4), 16)}, ${Number.parseInt(value.slice(4, 6), 16)})`;
}

function installHooks() {
  const hooks = {
    delayOnce: {},
    failures: {},
    messages: {},
    counts: {},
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
  };
  window.__zhiyuRepositoryHooks = hooks;
}

async function ensureChrome(page) {
  const visible = await page
    .locator('.reading')
    .evaluate((node) => node.dataset.chrome === 'visible')
    .catch(() => false);
  if (visible) return;
  await page.mouse.move(6, 6);
  await page.waitForFunction(() => document.querySelector('.reading')?.dataset.chrome === 'visible');
}

async function openPanel(page, buttonName, panelName) {
  await ensureChrome(page);
  await page.getByRole('button', { name: buttonName, exact: true }).click();
  const panel = page.locator(`.reader-panel[data-reader-panel="${panelName}"]`);
  await panel.waitFor({ state: 'visible' });
  await page.waitForFunction(
    (name) => {
      const node = document.querySelector(`.reader-panel[data-reader-panel="${name}"]`);
      return node && !node.hidden && node.dataset.panelState === 'open' && node.contains(document.activeElement);
    },
    panelName,
  );
  await panel.evaluate(async (node) => {
    const animations = node.getAnimations?.() ?? [];
    await Promise.all(animations.map((animation) => animation.finished.catch(() => {})));
  });
  return panel;
}

async function waitPanelHidden(page, name) {
  await page.waitForFunction(
    (panelName) => {
      const node = document.querySelector(`.reader-panel[data-reader-panel="${panelName}"]`);
      return !node || node.hidden;
    },
    name,
  );
}

async function selectPdfText(page, text) {
  const target = page.locator('.reading .textLayer').getByText(text, { exact: true }).first();
  await target.waitFor();
  await target.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.querySelector('.reader-pdf-pages')?.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.getByRole('toolbar', { name: '选中文字操作' }).waitFor();
}

async function closeReader(page) {
  const reading = page.locator('.reading');
  if ((await reading.count()) === 0) return;
  if (await reading.getAttribute('data-fullscreen').then((v) => v && v !== 'none').catch(() => false)) {
    await page.locator('.reader-fullscreen-exit').click();
    await page.waitForFunction(() => document.querySelector('.reading')?.dataset.fullscreen === 'none');
  }
  await ensureChrome(page);
  await page.getByRole('button', { name: '退出阅读', exact: true }).click();
  await reading.waitFor({ state: 'detached', timeout: 20000 });
}

async function waitForReaderSurfaceFocus(page, kind) {
  try {
    await page.waitForFunction((expectedKind) => {
      const root = document.querySelector('.reading');
      const active = document.activeElement;
      if (!root || !active || active === document.body || !root.contains(active)) return false;
      const stage = root.querySelector('.reader-stage');
      if (expectedKind === 'video') {
        return active.matches('video.reader-video') || active === stage;
      }
      return active === stage;
    }, kind, { timeout: 4000 });
  } catch (error) {
    const diagnostic = await page.evaluate(() => {
      const root = document.querySelector('.reading');
      const active = document.activeElement;
      const stage = root?.querySelector('.reader-stage');
      return {
        url: location.pathname,
        reading: Boolean(root),
        activeTag: active?.tagName,
        activeClass: typeof active?.className === 'string' ? active.className : '',
        activeLabel: active?.getAttribute?.('aria-label'),
        insideReading: Boolean(root && active && root.contains(active)),
        isStage: active === stage,
        stageTabIndex: stage?.getAttribute('tabindex'),
      };
    });
    throw new Error(`${kind} 初始焦点未落到阅读面：${JSON.stringify(diagnostic)}`, { cause: error });
  }
  const focus = await page.evaluate(() => {
    const root = document.querySelector('.reading');
    const active = document.activeElement;
    const stage = root?.querySelector('.reader-stage');
    return {
      tag: active?.tagName || '',
      className: typeof active?.className === 'string' ? active.className : '',
      insideReader: Boolean(root && active && root.contains(active)),
      isBody: active === document.body,
      surface: active === stage ? 'stage' : active?.matches?.('video.reader-video') ? 'video' : 'other',
      stageTabIndex: stage?.getAttribute('tabindex'),
    };
  });
  assert.equal(focus.isBody, false, `${kind}: 阅读器初始焦点不得停留在 BODY`);
  assert.equal(focus.insideReader, true, `${kind}: 初始焦点必须在 .reading 内`);
  assert.equal(focus.tag === 'BODY', false);
  if (kind === 'video') {
    assert.ok(focus.surface === 'video' || focus.surface === 'stage', `video 焦点目标：${JSON.stringify(focus)}`);
    if (focus.surface === 'stage') assert.notEqual(focus.stageTabIndex, null, '视频回退阅读面必须由宿主设为可聚焦');
  } else {
    assert.equal(focus.surface, 'stage', `${kind}: PDF/EPUB 初始焦点应落在真实 .reader-stage`);
  }
  return focus;
}

let failure;
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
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
  const appearance = (style, theme, motion) =>
    JSON.stringify({ version: 2, style, theme, motion });
  const rowFor = (title) =>
    page.locator('.source-row').filter({ has: page.getByText(title, { exact: true }) });
  const setReaderAppearanceDirectly = async (style, theme, motion) => {
    await page.evaluate(({ nextStyle, nextTheme, nextMotion }) => {
      const root = document.documentElement;
      root.dataset.style = nextStyle;
      root.dataset.theme = nextTheme;
      root.dataset.motion = nextMotion;
    }, { nextStyle: style, nextTheme: theme, nextMotion: motion });
    await page.waitForFunction(
      ({ style: expectedStyle, theme: expectedTheme, motion: expectedMotion }) => {
        const reading = document.querySelector('.reading');
        return reading?.dataset.style === expectedStyle
          && reading?.dataset.theme === expectedTheme
          && reading?.dataset.motion === expectedMotion;
      },
      { style, theme, motion },
    );
  };
  const setRootAppearance = (style, theme, motion) =>
    page.evaluate(({ nextStyle, nextTheme, nextMotion }) => {
      const root = document.documentElement;
      root.dataset.style = nextStyle;
      root.dataset.theme = nextTheme;
      root.dataset.motion = nextMotion;
    }, { nextStyle: style, nextTheme: theme, nextMotion: motion });

  await page.goto(origin);
  await page.getByText('暂无项目', { exact: true }).waitFor();
  await button('新建项目').first().click();
  const projectDialog = page.getByRole('dialog', { name: '新建项目' });
  await projectDialog.getByLabel('项目名称').fill('阅读器外壳验收');
  await projectDialog.getByRole('button', { name: '创建', exact: true }).click();
  await projectDialog.waitFor({ state: 'hidden' });
  await button('阅读器外壳验收').click();
  await page.waitForURL(/\/project\/[^/]+$/);
  const projectId = decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);
  await tab('更多').click();
  await button('导入资料').click();
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();

  const input = page.locator('#source-import-input');
  await input.setInputFiles([
    {
      name: '阅读器样本.pdf',
      mimeType: 'application/pdf',
      buffer: buildPdf(['Alpha Reader Page One', 'Beta Reader Page Two', 'Gamma Reader Page Three']),
    },
    {
      name: '读本.epub',
      mimeType: 'application/epub+zip',
      buffer: epubFixture(),
    },
    { name: '短片一.webm', mimeType: 'video/webm', buffer: VIDEO_WEBM },
    { name: '短片二.webm', mimeType: 'video/webm', buffer: VIDEO_WEBM },
    { name: '损坏.webm', mimeType: 'video/webm', buffer: Buffer.from('not-a-playable-video') },
  ]);
  for (const title of ['阅读器样本.pdf', '读本.epub', '短片一.webm', '短片二.webm', '损坏.webm']) {
    await rowFor(title).waitFor({ timeout: 30000 });
  }

  // 1. PDF reader: named host, semantic tokens, live appearance sync and paper isolation.
  await page.goto(`${origin}/project/${projectId}/sources`);
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
  await page.evaluate(({ value }) => localStorage.setItem('zhiyu:appearance', value), {
    value: appearance('md3', 'light', 'standard'),
  });
  await page.reload();
  await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
  await rowFor('阅读器样本.pdf').getByRole('button', { name: '阅读《阅读器样本.pdf》' }).click();
  await page.locator('.reader-host-dialog[open]').getByRole('heading', { name: '《阅读器样本.pdf》', exact: true }).waitFor();
  await page.locator('.reading[data-kind="pdf"]').waitFor({ timeout: 20000 });
  await page.locator('.reading .textLayer').getByText('Alpha Reader Page One', { exact: true }).waitFor();
  const pdfFocus = await waitForReaderSurfaceFocus(page, 'pdf');
  assert.match(pdfFocus.className, /reader-stage/);
  await page.locator('.reading').getByRole('button', { name: '阅读导航', exact: true }).focus();
  await page.waitForTimeout(150);
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
    '阅读导航',
    '一次性初始聚焦不得在重渲染后抢回用户已移入阅读器的焦点',
  );

  const reading = page.locator('.reading');
  assert.equal(
    await page.evaluate(() => document.querySelector('.nav-shell')?.hasAttribute('inert')),
    true,
    '打开阅读器后底层应用壳不可交互',
  );
  assert.equal(await reading.getAttribute('data-motion'), 'standard');
  assert.equal(await reading.getAttribute('data-page-animation'), 'slide');
  assert.equal(
    await page.locator('.reader-topbar').evaluate((node) => getComputedStyle(node).backgroundColor),
    rgb(designColors.light.surface),
  );
  assert.equal(
    await page.locator('.reader-pdf-scroll').evaluate((node) => getComputedStyle(node).backgroundColor),
    'rgb(238, 240, 244)',
    'PDF 纸面保持原样，不套用应用绿色外壳',
  );

  const settings = await context.newPage();
  await settings.goto(`${origin}/settings/appearance`);
  await settings.getByRole('heading', { name: '外观', exact: true }).waitFor();
  const choose = async (group, name) => {
    await settings.getByRole('group', { name: group, exact: true }).getByRole('radio', { name, exact: true }).check();
  };
  await choose('界面风格', '紧凑');
  await choose('主题', '深色');
  await choose('动效', '减弱动效');
  await page.waitForFunction(() => {
    const root = document.querySelector('.reading');
    return root?.dataset.style === 'winui' && root.dataset.theme === 'dark' && root.dataset.motion === 'reduced';
  });
  assert.equal(
    await page.locator('.reader-topbar').evaluate((node) => getComputedStyle(node).backgroundColor),
    rgb(designColors.dark.surface),
  );
  assert.equal(await reading.getAttribute('data-page-animation'), 'none');
  assert.equal(await reading.getAttribute('data-page-animation-reason'), 'appearance-reduced');

  // auto follows live system reduced motion; explicit saved standard overrides it.
  await choose('动效', '跟随系统');
  await choose('界面风格', '圆润');
  await choose('主题', '浅色');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => document.querySelector('.reading')?.dataset.motion === 'reduced');
  assert.equal(await reading.getAttribute('data-page-animation'), 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForFunction(() => document.querySelector('.reading')?.dataset.motion === 'standard');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => document.querySelector('.reading')?.dataset.motion === 'reduced');
  await choose('动效', '标准动效');
  await page.waitForFunction(() => document.querySelector('.reading')?.dataset.motion === 'standard');
  await page.waitForFunction(() => document.querySelector('.reading')?.dataset.pageAnimation === 'slide');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await settings.close();

  // 2. Wide unpinned panels are modal overlays; pinning makes them a true
  // non-modal sidebar with an operable reading stage behind it.
  await page.setViewportSize({ width: 900, height: 900 });
  const navPanel = await openPanel(page, '阅读导航', 'nav');
  assert.equal(await navPanel.getAttribute('role'), 'dialog');
  assert.equal(await navPanel.getAttribute('aria-modal'), 'true');
  assert.equal(await reading.getAttribute('data-panel-layout'), 'docked');
  assert.equal(await navPanel.getAttribute('data-drawer-edge'), 'left');
  assert.equal(await page.locator('.reader-stage').getAttribute('inert'), '');
  assert.equal(await page.locator('.reader-scrim').isVisible(), true);
  await page.keyboard.press('Tab');
  assert.equal(await navPanel.evaluate((node) => node.contains(document.activeElement)), true);
  await page.keyboard.press('Shift+Tab');
  assert.equal(await navPanel.evaluate((node) => node.contains(document.activeElement)), true);
  await navPanel.getByRole('tab', { name: '目录', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.querySelector(
    '.reader-panel[data-reader-panel="nav"] [role="tab"][aria-selected="true"]',
  )?.getAttribute('data-reader-tab') === 'bookmarks');
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => document.querySelector(
    '.reader-panel[data-reader-panel="nav"] [role="tab"][aria-selected="true"]',
  )?.getAttribute('data-reader-tab') === 'toc');
  await page.keyboard.down('Escape');
  await page.waitForFunction(() => document.querySelector('.reader-panel[data-reader-panel="nav"]')?.dataset.panelState === 'exiting');
  await page.keyboard.up('Escape');
  await waitPanelHidden(page, 'nav');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '阅读导航');
  assert.equal(await page.locator('.reader-stage').getAttribute('inert'), null);

  await openPanel(page, '阅读导航', 'nav');
  await navPanel.getByRole('button', { name: '固定阅读导航', exact: true }).click();
  await page.waitForFunction(() => {
    const panel = document.querySelector('.reader-panel[data-reader-panel="nav"]');
    const stage = document.querySelector('.reader-stage');
    const scrim = document.querySelector('.reader-scrim');
    return panel?.getAttribute('role') === 'complementary'
      && panel.getAttribute('aria-modal') === null
      && !stage?.hasAttribute('inert')
      && scrim?.hidden;
  });
  await ensureChrome(page);
  const backgroundNext = page.getByRole('button', { name: '下一页', exact: true });
  await backgroundNext.focus();
  assert.equal(
    await navPanel.evaluate((node) => node.contains(document.activeElement)),
    false,
    '固定侧栏不得抢回已移到正文工具栏的焦点',
  );
  const pageBeforeBackgroundAction = await page.locator('.reader-progress-meta output').innerText();
  await backgroundNext.click();
  await page.waitForFunction(
    (before) => document.querySelector('.reader-progress-meta output')?.textContent !== before,
    pageBeforeBackgroundAction,
  );
  await page.getByRole('button', { name: '上一页', exact: true }).click();
  await navPanel.getByRole('button', { name: '取消固定阅读导航', exact: true }).click();
  await page.waitForFunction(() => {
    const panel = document.querySelector('.reader-panel[data-reader-panel="nav"]');
    const stage = document.querySelector('.reader-stage');
    const scrim = document.querySelector('.reader-scrim');
    return panel?.getAttribute('role') === 'dialog'
      && panel.getAttribute('aria-modal') === 'true'
      && stage?.hasAttribute('inert')
      && !scrim?.hidden;
  });
  await navPanel.getByRole('button', { name: '关闭阅读导航', exact: true }).click();
  await waitPanelHidden(page, 'nav');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '阅读导航');

  const settingsPanel = await openPanel(page, '阅读设置', 'settings');
  assert.equal(await settingsPanel.getAttribute('data-drawer-edge'), 'right');
  await settingsPanel.getByRole('button', { name: '单页', exact: true }).click();
  await settingsPanel.getByRole('button', { name: '平滑滑动', exact: true }).click();
  await page.keyboard.press('Escape');
  await waitPanelHidden(page, 'settings');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '阅读设置');

  // 3. Narrow sheet, interruptible exit, scrim and focus return.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector('.reading')?.dataset.panelLayout === 'sheet');
  assert.equal(await reading.getAttribute('data-panel-layout'), 'sheet');
  await openPanel(page, '阅读导航', 'nav');
  assert.equal(await navPanel.getAttribute('data-drawer-edge'), 'bottom');
  assert.equal(await navPanel.getAttribute('role'), 'dialog');
  assert.equal(await navPanel.getAttribute('aria-modal'), 'true');
  const sheetBox = await navPanel.boundingBox();
  assert.ok(sheetBox && sheetBox.y + sheetBox.height <= 845 && sheetBox.x >= -1 && sheetBox.x + sheetBox.width <= 391);
  assert.equal(await page.locator('.reader-scrim').isVisible(), true);
  await page.keyboard.down('Escape');
  await page.waitForFunction(() => {
    const node = document.querySelector('.reader-panel[data-reader-panel="nav"]');
    return node?.hidden || node?.dataset.panelState === 'exiting';
  });
  await page.keyboard.up('Escape');
  await waitPanelHidden(page, 'nav');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '阅读导航');

  await openPanel(page, '阅读导航', 'nav');
  await navPanel.getByRole('button', { name: '关闭阅读导航', exact: true }).click();
  await navPanel.evaluate((node) => node.dispatchEvent(new Event('transitionend')));
  await page.evaluate(() => document.querySelector('.reading [aria-label="阅读导航"]')?.click());
  await page.waitForFunction(() => {
    const node = document.querySelector('.reader-panel[data-reader-panel="nav"]');
    return node && !node.hidden && node.dataset.panelState === 'open';
  });
  await page.waitForTimeout(260);
  assert.equal(await navPanel.isVisible(), true, '退场中重新打开不得误关新视图');
  await page.keyboard.press('Escape');
  await waitPanelHidden(page, 'nav');

  // Compact narrow uses a side drawer rather than a bottom sheet.
  await setReaderAppearanceDirectly('winui', 'light', 'standard');
  await page.waitForFunction(() => document.querySelector('.reading')?.dataset.panelLayout === 'modal');
  await openPanel(page, '阅读导航', 'nav');
  assert.equal(await navPanel.getAttribute('data-drawer-edge'), 'left');
  assert.equal(await reading.getAttribute('data-panel-layout'), 'modal');
  assert.match(await navPanel.evaluate((node) => getComputedStyle(node).animationName), /reader-drawer-in-left/);
  await page.keyboard.press('Escape');
  await waitPanelHidden(page, 'nav');
  await setReaderAppearanceDirectly('md3', 'light', 'standard');

  // 4. Page-turn truth table: preference + effective motion, no page reset.
  const beforePage = await page.locator('.reader-progress-meta output').innerText();
  await openPanel(page, '阅读设置', 'settings');
  await settingsPanel.getByRole('button', { name: '无动画', exact: true }).click();
  assert.equal(await reading.getAttribute('data-page-animation'), 'none');
  assert.equal(await reading.getAttribute('data-page-animation-reason'), 'disabled');
  await page.keyboard.press('Escape');
  await waitPanelHidden(page, 'settings');
  await ensureChrome(page);
  await button('下一页').click();
  assert.equal(await page.locator('.pdf-page.is-turning').count(), 0);
  await openPanel(page, '阅读设置', 'settings');
  await settingsPanel.getByRole('button', { name: '平滑滑动', exact: true }).click();
  await page.keyboard.press('Escape');
  await waitPanelHidden(page, 'settings');
  await ensureChrome(page);
  await button('下一页').click();
  assert.equal(await page.locator('.pdf-page.is-turning').count(), 1);
  await setReaderAppearanceDirectly('md3', 'light', 'reduced');
  assert.equal(await reading.getAttribute('data-page-animation'), 'none');
  await ensureChrome(page);
  await button('上一页').click();
  assert.equal(await page.locator('.pdf-page.is-turning').count(), 0);
  await setReaderAppearanceDirectly('md3', 'light', 'standard');
  await openPanel(page, '阅读设置', 'settings');
  await settingsPanel.getByRole('button', { name: '连续滚动', exact: true }).click();
  await page.keyboard.press('Escape');
  await waitPanelHidden(page, 'settings');
  await ensureChrome(page);
  await button('上一页').click();
  await button('上一页').click();
  await page.locator('.reading .textLayer').getByText('Alpha Reader Page One', { exact: true }).waitFor();
  assert.ok(beforePage);

  // 5. Fullscreen entry/exit keeps the current page and keeps an exit control reachable.
  const pageBeforeFullscreen = await page.locator('.reader-progress-meta output').innerText();
  await ensureChrome(page);
  await button('全屏').click();
  await page.waitForFunction(() => {
    const mode = document.querySelector('.reading')?.dataset.fullscreen;
    return mode && mode !== 'none';
  });
  const fullscreenMode = await reading.getAttribute('data-fullscreen');
  assert.ok(['native', 'pseudo', 'immersive'].includes(fullscreenMode));
  assert.equal(await page.locator('.reader-fullscreen-exit').isVisible(), true);
  if (fullscreenMode !== 'pseudo') {
    const overlapsExit = await page.evaluate(() => {
      const exit = document.querySelector('.reader-fullscreen-exit')?.getBoundingClientRect();
      if (!exit) return true;
      return [...document.querySelectorAll('.reader-topbar button')]
        .filter((node) => node.getClientRects().length > 0)
        .some((node) => {
          const rect = node.getBoundingClientRect();
          return !(rect.right <= exit.left || rect.left >= exit.right
            || rect.bottom <= exit.top || rect.top >= exit.bottom);
        });
    });
    assert.equal(overlapsExit, false, '全屏退出按钮不得遮挡顶部工具栏');
  }
  assert.equal(await page.locator('.reader-progress-meta output').innerText(), pageBeforeFullscreen);
  await page.locator('.reader-fullscreen-exit').focus();
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('reader-fullscreen-exit')), true);
  await page.locator('.reader-fullscreen-exit').click();
  await page.waitForFunction(() => document.querySelector('.reading')?.dataset.fullscreen === 'none');
  assert.equal(await page.locator('.reader-progress-meta output').innerText(), pageBeforeFullscreen);

  // 6. Annotations: failures keep state/selection, successes announce in text.
  await ensureChrome(page);
  await setHooks({
    failures: { saveAnnotation: 1 },
    messages: { saveAnnotation: '模拟标注保存失败' },
  });
  const bookmarkButton = page.getByRole('button', { name: '添加书签', exact: true });
  await bookmarkButton.click();
  await page.getByRole('alert').filter({ hasText: '模拟标注保存失败' }).waitFor();
  assert.equal(await bookmarkButton.getAttribute('aria-pressed'), 'false');
  assert.equal(await bookmarkButton.innerText(), '书签');
  await bookmarkButton.click();
  const savedBookmark = page.getByRole('button', { name: '移除书签', exact: true });
  await savedBookmark.waitFor();
  assert.equal(await savedBookmark.innerText(), '已书签');
  await page.getByRole('status').filter({ hasText: '已添加书签' }).waitFor();

  await selectPdfText(page, 'Alpha Reader Page One');
  const selectionMenu = page.getByRole('toolbar', { name: '选中文字操作' });
  await setHooks({
    failures: { saveAnnotation: 1 },
    messages: { saveAnnotation: '模拟高亮保存失败' },
  });
  await selectionMenu.getByRole('button', { name: '高亮黄色', exact: true }).click();
  await selectionMenu.getByRole('alert').filter({ hasText: '保存失败：模拟高亮保存失败' }).waitFor();
  await page.locator('.reader-status-toast[role="alert"]').filter({ hasText: '模拟高亮保存失败' }).waitFor();
  assert.match(await page.evaluate(() => window.getSelection()?.toString() || ''), /Alpha Reader Page One/);
  assert.equal(await selectionMenu.isVisible(), true);
  await selectionMenu.getByRole('button', { name: '高亮黄色', exact: true }).click();
  await selectionMenu.waitFor({ state: 'hidden' });
  await page.getByRole('status').filter({ hasText: '已添加高亮' }).waitFor();

  await selectPdfText(page, 'Alpha Reader Page One');
  await selectionMenu.getByRole('button', { name: '添加笔记', exact: true }).click();
  const noteDialog = page.getByRole('dialog', { name: '编辑笔记', exact: true });
  await noteDialog.waitFor();
  const noteInput = noteDialog.getByLabel('笔记内容', { exact: true });
  await noteInput.fill('阅读器外壳笔记');
  await page.keyboard.press('Tab');
  assert.equal(await noteDialog.evaluate((node) => node.contains(document.activeElement)), true);
  await setHooks({
    failures: { saveAnnotation: 1 },
    messages: { saveAnnotation: '模拟笔记保存失败' },
  });
  await noteDialog.getByRole('button', { name: '保存', exact: true }).click();
  await noteDialog.getByRole('alert').filter({ hasText: '保存失败：模拟笔记保存失败' }).waitFor();
  assert.equal(await noteInput.inputValue(), '阅读器外壳笔记');
  assert.equal(await noteDialog.isVisible(), true);
  await noteDialog.getByRole('button', { name: '保存', exact: true }).click();
  await noteDialog.waitFor({ state: 'hidden' });
  await page.getByRole('status').filter({ hasText: '已保存笔记' }).waitFor();

  await openPanel(page, '阅读导航', 'nav');
  await navPanel.getByRole('tab', { name: '笔记 1', exact: true }).click();
  await navPanel.getByText('阅读器外壳笔记', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await waitPanelHidden(page, 'nav');

  // 7. Fullscreen unsupported environment explains itself instead of doing nothing.
  await closeReader(page);
  await page.evaluate(() => {
    window.__ZHIYU_READER_FULLSCREEN_ENV = {
      nativeFullscreen: false,
      nativeImmersive: false,
      pseudoFullscreen: false,
    };
  });
  await rowFor('阅读器样本.pdf').getByRole('button', { name: '阅读《阅读器样本.pdf》' }).click();
  await page.locator('.reading[data-kind="pdf"]').waitFor({ timeout: 20000 });
  await ensureChrome(page);
  const unsupportedFullscreen = page.locator('.reader-actions button[data-unsupported="true"]');
  assert.equal(await unsupportedFullscreen.getAttribute('aria-disabled'), 'true');
  assert.match(await unsupportedFullscreen.getAttribute('title'), /不支持全屏/);
  // Release runners can be slower while the reader toolbar auto-hides after
  // its idle delay. Re-enter the real pointer path and let focus inside the
  // toolbar keep chrome stable before forcing a click on an aria-disabled control.
  await ensureChrome(page);
  await unsupportedFullscreen.focus();
  await ensureChrome(page);
  await unsupportedFullscreen.click({ force: true });
  await page.getByRole('alert').filter({ hasText: /无法进入全屏.*不支持全屏/ }).waitFor();
  await page.evaluate(() => { delete window.__ZHIYU_READER_FULLSCREEN_ENV; });
  await closeReader(page);

  // 7.5 Failed open stays on the host error dialog; successful Retry still delivers initial reader focus.
  await setHooks({
    failures: { listAnnotations: 1 },
    messages: { listAnnotations: '模拟阅读记录读取失败' },
  });
  await rowFor('阅读器样本.pdf').getByRole('button', { name: '阅读《阅读器样本.pdf》' }).click();
  const openFailure = page.locator('.reader-host-dialog[open]');
  await openFailure.getByRole('heading', { name: '无法打开《阅读器样本.pdf》', exact: true }).waitFor({ timeout: 20000 });
  await openFailure.getByRole('alert').filter({ hasText: '模拟阅读记录读取失败' }).waitFor();
  const failedFocus = await page.evaluate(() => {
    const active = document.activeElement;
    const dialog = document.querySelector('.reader-host-dialog[open]');
    return {
      readingExists: Boolean(document.querySelector('.reading, .reader-stage, .reader-video')),
      activeTag: active?.tagName || '',
      activeIsBody: active === document.body,
      activeInDialog: Boolean(dialog && active && dialog.contains(active)),
      activeText: active?.textContent?.trim() || '',
    };
  });
  assert.equal(failedFocus.readingExists, false, '错误态不保留/不聚焦阅读面');
  assert.equal(failedFocus.activeInDialog, true, '错误态焦点留在错误对话框');
  assert.notEqual(failedFocus.activeIsBody, true, '错误态焦点不应掉回 BODY');
  await openFailure.getByRole('button', { name: '重试', exact: true }).click();
  await page.locator('.reading[data-kind="pdf"]').waitFor({ timeout: 20000 });
  await page.locator('.reading .textLayer').getByText('Alpha Reader Page One', { exact: true }).waitFor();
  const retryFocus = await waitForReaderSurfaceFocus(page, 'pdf');
  assert.match(retryFocus.className, /reader-stage/);
  await closeReader(page);
  await page.waitForFunction(() => {
    const active = document.activeElement;
    const label = active?.getAttribute('aria-label') || active?.textContent || '';
    return active?.tagName === 'BUTTON' && label.includes('阅读《阅读器样本.pdf》');
  }, undefined, { timeout: 10000 });

  // 8. EPUB keeps user reading theme and CFI through shell panels/fullscreen.
  await rowFor('读本.epub').getByRole('button', { name: '阅读《读本.epub》' }).click();
  await page.locator('.reading[data-kind="book"]').waitFor({ timeout: 20000 });
  const epubSubtitle = page.locator('.reader-subtitle');
  await epubSubtitle.filter({ hasText: '第一章' }).waitFor({ timeout: 20000 });
  const epubFocus = await waitForReaderSurfaceFocus(page, 'epub');
  assert.match(epubFocus.className, /reader-stage/);
  const epubStatus = await page.locator('.reader-bottombar output').first().innerText();
  await openPanel(page, '阅读设置', 'settings');
  await settingsPanel.getByRole('tab', { name: '主题', exact: true }).click();
  await settingsPanel.getByRole('button', { name: '主题 米黄', exact: true }).click();
  await page.waitForFunction(() => {
    const stage = document.querySelector('.reading .reader-stage');
    return stage && getComputedStyle(stage).backgroundColor === 'rgb(244, 236, 216)';
  });
  await page.keyboard.press('Escape');
  await waitPanelHidden(page, 'settings');
  await epubSubtitle.filter({ hasText: '第一章' }).waitFor();
  await ensureChrome(page);
  await button('全屏').click();
  await page.waitForFunction(() => {
    const mode = document.querySelector('.reading')?.dataset.fullscreen;
    return mode && mode !== 'none';
  });
  await epubSubtitle.filter({ hasText: '第一章' }).waitFor();
  await page.locator('.reader-fullscreen-exit').click();
  await page.waitForFunction(() => document.querySelector('.reading')?.dataset.fullscreen === 'none');
  await epubSubtitle.filter({ hasText: '第一章' }).waitFor();
  assert.equal(await page.locator('.reader-bottombar output').first().innerText(), epubStatus);
  await closeReader(page);

  // 9. Video shell: native controls, playlist, subtitles/transcript, fullscreen and failure.
  await page.setViewportSize({ width: 1440, height: 900 });
  await setRootAppearance('md3', 'light', 'standard');
  await rowFor('短片一.webm').getByRole('button', { name: '播放《短片一.webm》' }).click();
  await page.locator('.reading[data-kind="video"]').waitFor({ timeout: 20000 });
  await page.waitForFunction(() => {
    const video = document.querySelector('.reading video');
    return Boolean(video && video.controls && video.readyState >= 1);
  }, null, { timeout: 20000 });
  const videoFocus = await waitForReaderSurfaceFocus(page, 'video');
  if (videoFocus.surface === 'video') assert.equal(videoFocus.tag, 'VIDEO');
  assert.equal(await page.locator('.reading video').evaluate((video) => video.controls), true);
  assert.equal(
    await page.locator('.reader-video-bar').evaluate((node) => getComputedStyle(node).animationName),
    'reader-video-controls-in',
    '视频控件层标准动效应播放进入过渡',
  );
  const playlistSelect = page.getByLabel('播放列表', { exact: true });
  await playlistSelect.waitFor();
  assert.equal(await playlistSelect.locator('option').count(), 3);
  await page.getByLabel('字幕文件', { exact: true }).setInputFiles({
    name: '短片字幕.vtt',
    mimeType: 'text/vtt',
    buffer: Buffer.from(
      'WEBVTT\n\n00:00:00.000 --> 00:00:00.500\n第一句字幕\n\n00:00:00.500 --> 00:00:01.000\n第二句字幕\n',
    ),
  });
  await page.getByText(/已加载字幕并保存给 AI 读取：短片字幕\.vtt/).waitFor();
  const transcript = page.locator('.reader-video-panel');
  assert.equal(await transcript.evaluate((node) => node.open), true);
  assert.equal(
    await transcript.evaluate((node) => getComputedStyle(node).animationName),
    'reader-video-panel-in',
    '视频字幕面板标准动效应播放进入过渡',
  );
  assert.equal(await transcript.locator('.reader-video-cue').count(), 2);
  await setReaderAppearanceDirectly('md3', 'light', 'reduced');
  await page.waitForFunction(() => document.querySelector('.reading')?.dataset.motion === 'reduced');
  const reducedVideoMotion = await page.evaluate(() => ({
    bar: getComputedStyle(document.querySelector('.reader-video-bar')).animationName,
    panel: getComputedStyle(document.querySelector('.reader-video-panel')).animationName,
    barTransition: getComputedStyle(document.querySelector('.reader-video-bar')).transitionDuration,
  }));
  assert.deepEqual(reducedVideoMotion, {
    bar: 'none',
    panel: 'none',
    barTransition: '0s',
  });
  await setReaderAppearanceDirectly('md3', 'light', 'standard');
  await page.waitForFunction(() => document.querySelector('.reading')?.dataset.motion === 'standard');
  const videoBox = await page.locator('.reading video').boundingBox();
  const barBox = await page.locator('.reader-video-bar').boundingBox();
  assert.ok(videoBox && barBox && barBox.y >= videoBox.y + videoBox.height - 1, '视频控制条不得遮挡播放器');
  await transcript.getByText(/第二句字幕/).click();
  await page.waitForFunction(() => (document.querySelector('.reading video')?.currentTime || 0) >= 0.45);
  await transcript.locator('summary').click();
  assert.equal(await transcript.evaluate((node) => node.open), false);
  await ensureChrome(page);
  await button('全屏').click();
  await page.waitForFunction(() => {
    const mode = document.querySelector('.reading')?.dataset.fullscreen;
    return mode && mode !== 'none';
  });
  const fullscreenVideo = await page.locator('.reading video').evaluate((video) => ({
    controls: video.controls,
    present: video.isConnected,
  }));
  assert.deepEqual(fullscreenVideo, { controls: true, present: true });
  await page.locator('.reader-fullscreen-exit').click();
  await page.waitForFunction(() => document.querySelector('.reading')?.dataset.fullscreen === 'none');

  await page.setViewportSize({ width: 390, height: 844 });
  const narrowVideoControls = await page.evaluate(() => {
    const root = document.querySelector('.reading');
    const buttons = [...document.querySelectorAll('.reader-video-bar button')].map((node) => {
      const rect = node.getBoundingClientRect();
      return { width: rect.width, height: rect.height, left: rect.left, right: rect.right };
    });
    return {
      overflow: (root?.scrollWidth || 0) - window.innerWidth,
      buttons,
    };
  });
  assert.ok(narrowVideoControls.overflow <= 1);
  assert.ok(narrowVideoControls.buttons.length >= 4);
  assert.ok(narrowVideoControls.buttons.every((item) => item.width >= 44 && item.height >= 44 && item.left >= -1 && item.right <= 391));
  await closeReader(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await rowFor('损坏.webm').getByRole('button', { name: '播放《损坏.webm》' }).click();
  const videoError = page.locator('.reader-host-dialog[open]');
  await videoError.getByRole('heading', { name: '无法打开《损坏.webm》', exact: true }).waitFor({ timeout: 20000 });
  assert.match(await videoError.getByRole('alert').innerText(), /无法播放|文件|编码/);
  assert.equal(await videoError.getByRole('button', { name: '重试', exact: true }).count(), 1);
  await videoError.getByRole('button', { name: '返回项目', exact: true }).click();
  await videoError.waitFor({ state: 'hidden' });

  // 10. Appearance matrix × 390/1440 and 200% text on the reader shell.
  await rowFor('阅读器样本.pdf').getByRole('button', { name: '阅读《阅读器样本.pdf》' }).click();
  await page.locator('.reading[data-kind="pdf"]').waitFor({ timeout: 20000 });
  await page.locator('.reading .textLayer').getByText('Alpha Reader Page One', { exact: true }).waitFor();
  await ensureChrome(page);
  await openPanel(page, '阅读设置', 'settings');
  await settingsPanel.getByRole('tab', { name: '页面', exact: true }).click();
  await settingsPanel.getByRole('button', { name: '连续滚动', exact: true }).click();
  await page.keyboard.press('Escape');
  await waitPanelHidden(page, 'settings');

  for (const style of ['md3', 'winui']) {
    for (const theme of ['light', 'dark']) {
      for (const motion of ['standard', 'reduced']) {
        await setReaderAppearanceDirectly(style, theme, motion);
        for (const width of [390, 900, 1440]) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          await ensureChrome(page);
          const panelBox = await openPanel(page, '阅读导航', 'nav');
          const layout = await page.evaluate(() => {
            const readingRoot = document.querySelector('.reading');
            const topbar = document.querySelector('.reader-topbar');
            const panel = document.querySelector('.reader-panel[data-reader-panel="nav"]');
            const textFits = (node) => {
              const box = node.getBoundingClientRect();
              const rects = [];
              const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
              while (walker.nextNode()) {
                if (!walker.currentNode.textContent?.trim()) continue;
                const range = document.createRange();
                range.selectNodeContents(walker.currentNode);
                rects.push(...[...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0));
              }
              return rects.every((rect) => rect.left >= box.left - 1 && rect.right <= box.right + 1
                && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1);
            };
            const buttons = [...document.querySelectorAll('.reader-topbar button')]
              .filter((node) => node.getClientRects().length > 0)
              .map((node) => {
                const rect = node.getBoundingClientRect();
                return {
                  name: node.getAttribute('aria-label') || node.textContent || '',
                  width: rect.width,
                  height: rect.height,
                  left: rect.left,
                  right: rect.right,
                  clipped: !textFits(node),
                };
              });
            const panelRect = panel.getBoundingClientRect();
            return {
              overflow: (readingRoot?.scrollWidth || 0) - window.innerWidth,
              topbarBackground: topbar ? getComputedStyle(topbar).backgroundColor : '',
              motionDuration: readingRoot
                ? getComputedStyle(readingRoot).getPropertyValue('--motion-duration-enter').trim()
                : '',
              panel: {
                left: panelRect.left,
                right: panelRect.right,
                top: panelRect.top,
                bottom: panelRect.bottom,
                animation: getComputedStyle(panel).animationName,
              },
              buttons,
            };
          });
          const label = `${style}/${theme}/${motion}@${width}`;
          assert.ok(layout.overflow <= 1, `${label}: 阅读器横向溢出`);
          assert.equal(layout.topbarBackground, rgb(designColors[theme].surface), `${label}: 外壳语义色`);
          assert.equal(
            layout.motionDuration,
            motion === 'reduced' ? '0ms' : style === 'md3' ? '260ms' : '200ms',
            `${label}: 减弱变量必须清零`,
          );
          assert.ok(layout.panel.left >= -1 && layout.panel.right <= width + 1, `${label}: 面板越界`);
          assert.ok(layout.panel.top >= -1 && layout.panel.bottom <= (width === 390 ? 845 : 901), `${label}: 面板纵向越界`);
          assert.ok(layout.buttons.every((b) => b.width >= 44 && b.height >= 44 && b.left >= -1 && b.right <= width + 1));
          assert.equal(
            layout.buttons.some((b) => b.clipped),
            false,
            `${label}: 工具栏文字截断 ${JSON.stringify(layout.buttons.filter((b) => b.clipped))}`,
          );
          if (motion === 'reduced') {
            assert.equal(layout.panel.animation, 'none', `${label}: 减弱动效应即时终态`);
          } else {
            assert.notEqual(layout.panel.animation, 'none', `${label}: 标准动效应播放面板过渡`);
          }
          await page.keyboard.press('Escape');
          await waitPanelHidden(page, 'nav');
          assert.ok(panelBox);
        }
      }
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await setReaderAppearanceDirectly('md3', 'light', 'standard');
  await ensureChrome(page);
  await page.locator('.reading').evaluate((root) => {
    root.style.setProperty('--font-size-body', '30px');
    root.style.setProperty('--line-height-body', '48px');
    root.style.setProperty('--font-size-label', '26px');
    root.style.setProperty('--line-height-label', '40px');
    root.style.setProperty('--font-size-meta', '24px');
    root.style.setProperty('--line-height-meta', '36px');
    root.style.setProperty('--font-size-card-title', '32px');
    root.style.setProperty('--line-height-card-title', '48px');
  });
  await openPanel(page, '阅读导航', 'nav');
  const zoomed = await page.evaluate(() => {
    const root = document.querySelector('.reading');
    const panel = document.querySelector('.reader-panel[data-reader-panel="nav"]');
    const textFits = (node) => {
      const box = node.getBoundingClientRect();
      const rects = [];
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        if (!walker.currentNode.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        rects.push(...[...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0));
      }
      return rects.every((rect) => rect.left >= box.left - 1 && rect.right <= box.right + 1
        && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1);
    };
    const clickables = [...document.querySelectorAll('.reading .reader-topbar button, .reading .reader-panel[data-panel-state="open"] button')]
      .filter((node) => node.getClientRects().length > 0)
      .map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          name: node.getAttribute('aria-label') || node.textContent || '',
          width: rect.width,
          height: rect.height,
          left: rect.left,
          right: rect.right,
          clipped: !textFits(node),
        };
      });
    const panelRect = panel.getBoundingClientRect();
    return {
      overflow: (root?.scrollWidth || 0) - window.innerWidth,
      panel: { left: panelRect.left, right: panelRect.right, top: panelRect.top, bottom: panelRect.bottom },
      clickables,
    };
  });
  assert.ok(zoomed.overflow <= 1, `200% 文本横向溢出 ${zoomed.overflow}px`);
  assert.ok(zoomed.panel.left >= -1 && zoomed.panel.right <= 391 && zoomed.panel.top >= -1 && zoomed.panel.bottom <= 845);
  assert.ok(
    zoomed.clickables.every((item) => item.width >= 44 && item.height >= 44 && item.right <= 391),
    `200% 文本控件越界 ${JSON.stringify(zoomed.clickables.filter((item) => item.width < 44 || item.height < 44 || item.right > 391))}`,
  );
  assert.equal(zoomed.clickables.some((item) => item.clipped), false, '200% 文本按钮内容被截断');
  await page.keyboard.press('Escape');
  await waitPanelHidden(page, 'nav');

  // Leaving during an in-flight panel exit cancels timers and restores the app shell.
  await openPanel(page, '阅读导航', 'nav');
  await navPanel.getByRole('button', { name: '关闭阅读导航', exact: true }).click();
  await page.evaluate(() => document.querySelector('.reading [aria-label="退出阅读"]')?.click());
  await reading.waitFor({ state: 'detached', timeout: 20000 });
  await page.waitForFunction(() => !document.querySelector('[data-reader-isolated]')
    && !document.querySelector('.nav-shell')?.hasAttribute('inert'));

  assert.deepEqual(errors, [], `页面运行错误：${errors.join('\n')}`);
  console.log('阅读器初始焦点目标：', JSON.stringify({
    pdf: pdfFocus,
    epub: epubFocus,
    video: videoFocus,
    retry: retryFocus,
  }));
  console.log('阅读器与视频外壳、全屏、标注反馈、实时外观、降级与响应式冒烟全部通过');
} catch (error) {
  failure = error;
}
if (failure) {
  await Promise.race([
    browser.close().catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
  console.error(failure);
  process.exit(1);
}
await Promise.race([
  browser.close().catch(() => {}),
  new Promise((resolve) => setTimeout(resolve, 2000)),
]);
process.exit(0);
