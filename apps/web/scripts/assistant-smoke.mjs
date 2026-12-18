import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';

const origin = process.env.ZHIYU_WEB_ORIGIN ?? process.env.ZHIYU_URL ?? 'http://127.0.0.1:3000';
const APPEARANCE_KEY = 'zhiyu:appearance';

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
  for (const [index, page] of pages.entries()) {
    const contentId = 5 + index * 2;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    const lines = Array.isArray(page) ? page : [page];
    const run = lines
      .map((line, lineIndex) => `1 0 0 1 20 ${740 - lineIndex * 12} Tm (${escapePdfText(line)}) Tj`)
      .join(' ');
    const stream = `BT /F1 10 Tf ${run} ET`;
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const start = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(pdf);
}

function createMockAi() {
  const queue = [];
  const requests = [];
  const server = createServer((request, response) => {
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers':
        'content-type, authorization, x-api-key, x-goog-api-key, anthropic-version, anthropic-dangerous-direct-browser-access',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Content-Type': 'application/json',
    };
    if (request.method === 'OPTIONS') {
      response.writeHead(204, headers);
      response.end();
      return;
    }
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        body = {};
      }
      requests.push(body);
      const next = queue.shift();
      const reply = (item) => {
        let content;
        try {
          content = typeof item === 'function' ? item(body, requests) : item;
        } catch (error) {
          response.writeHead(500, headers);
          response.end(JSON.stringify({ error: { message: error instanceof Error ? error.message : 'mock failed' } }));
          return;
        }
        if (typeof content !== 'string') {
          response.writeHead(500, headers);
          response.end(JSON.stringify({ error: { message: 'mock reply queue is empty' } }));
          return;
        }
        response.writeHead(200, headers);
        response.end(JSON.stringify({ choices: [{ message: { content } }] }));
      };
      if (next && typeof next === 'object' && !Array.isArray(next) && 'content' in next) {
        setTimeout(() => reply(next.content), Number(next.delayMs) || 0);
        return;
      }
      reply(next);
    });
  });
  return {
    requests,
    push: (...items) => queue.push(...items),
    start: () =>
      new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
      }),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function systemOf(request) {
  return request?.messages?.find((message) => message.role === 'system')?.content ?? '';
}

function chapterIdFrom(request, title) {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`${escaped}［章节 id: ([A-Za-z0-9-]+)］`).exec(systemOf(request));
  assert.ok(match, `系统提示里没有章节「${title}」`);
  return match[1];
}

const appearance = (style, theme, motion) =>
  JSON.stringify({ version: 2, style, theme, motion });

const dockThreshold = (style) => (style === 'md3' ? 1432 : 1420);

function expectedSurface(width, style) {
  if (width < 720) return 'fullscreen';
  return width >= dockThreshold(style) ? 'docked' : 'modal';
}

async function main() {
  const mock = createMockAi();
  const mockUrl = await mock.start();
  const browser = await chromium.launch({ channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium' });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'light',
      reducedMotion: 'no-preference',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(25000);
    page.on('pageerror', (error) => console.error('pageerror:', error));

    const button = (name) => page.getByRole('button', { name, exact: true });
    const heading = (name) => page.getByRole('heading', { name, exact: true });
    const tab = (name) => page.getByRole('tab', { name, exact: true });
    const panel = page.locator('#project-assistant');
    const toggle = button('AI 助手');
    const composer = page.getByLabel('给 AI 助手发消息');

    async function waitPanelOpen() {
      await page.waitForFunction(() => {
        const node = document.getElementById('project-assistant');
        if (!node?.open || node.dataset.phase !== 'open') return false;
        const transform = getComputedStyle(node).transform;
        if (!transform || transform === 'none') return true;
        const matrix = new DOMMatrixReadOnly(transform);
        return Math.abs(matrix.m41) < 1;
      });
    }
    async function openAssistant() {
      if (await panel.evaluate((node) => node.open).catch(() => false)) return;
      await toggle.click();
      await waitPanelOpen();
    }
    async function closeAssistant() {
      if (!(await panel.evaluate((node) => node.open).catch(() => false))) return;
      await button('关闭 AI 助手').click();
      await page.waitForFunction(() => {
        const node = document.getElementById('project-assistant');
        return Boolean(
          node &&
            !node.open &&
            getComputedStyle(node).display === 'none' &&
            node.getClientRects().length === 0,
        );
      });
    }
    async function waitDialogClosed(dialog, expectedFocusName = null) {
      await dialog.waitFor({ state: 'hidden' });
      // Shared Dialog restores focus in a queued microtask after its presence
      // phase closes. Wait until that return has settled before typing or
      // clicking, so a late focus restore cannot steal the next interaction.
      // A docked assistant is a non-modal <dialog>, so returning focus inside
      // it is valid; only the explicit trigger target or a modal layer matters.
      await page.waitForFunction((expectedName) => {
        const active = document.activeElement;
        if (
          !(active instanceof HTMLElement) ||
          active === document.body ||
          active.getClientRects().length === 0
        ) {
          return false;
        }
        if (expectedName) {
          const name =
            active.getAttribute('aria-label') ??
            active.textContent?.replace(/\s+/g, ' ').trim() ??
            '';
          return name === expectedName;
        }
        return !active.closest('dialog[open][aria-modal="true"]');
      }, expectedFocusName);
    }
    async function expectSurface(surface) {
      await page.waitForFunction(
        (expected) => {
          const node = document.getElementById('project-assistant');
          return node?.open && node.dataset.surface === expected && node.dataset.phase === 'open';
        },
        surface,
      );
      await waitPanelOpen();
    }
    async function panelMetrics() {
      return page.evaluate(() => {
        const node = document.getElementById('project-assistant');
        const primary = document.querySelector('.workspace-primary');
        const nodeRect = node.getBoundingClientRect();
        const primaryRect = primary.getBoundingClientRect();
        const primaryStyle = getComputedStyle(primary);
        return {
          surface: node.dataset.surface,
          phase: node.dataset.phase,
          modal: node.matches(':modal'),
          ariaModal: node.getAttribute('aria-modal'),
          panel: {
            left: nodeRect.left,
            right: nodeRect.right,
            top: nodeRect.top,
            bottom: nodeRect.bottom,
            width: nodeRect.width,
            height: nodeRect.height,
          },
          primary: {
            left: primaryRect.left,
            right: primaryRect.right,
            width: primaryRect.width,
            innerWidth:
              primaryRect.width -
              Number.parseFloat(primaryStyle.paddingLeft) -
              Number.parseFloat(primaryStyle.paddingRight),
          },
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          activeInside: node.contains(document.activeElement),
        };
      });
    }

    // Configure a mock provider through the product UI.
    await page.goto(origin);
    await heading('项目').waitFor();
    await page.getByRole('link', { name: '设置', exact: true }).click();
    await page.getByRole('navigation', { name: '设置分类' })
      .getByRole('button', { name: '模型接口', exact: true }).click();
    await page.waitForURL(/\/settings\/models$/);
    await heading('模型接口').waitFor();
    await button('添加接口').click();
    const addProviderDialog = page.getByRole('dialog', { name: '添加模型接口' });
    await addProviderDialog.waitFor();
    await addProviderDialog.getByLabel('接口名称').fill('Mock 模型');
    await addProviderDialog.getByLabel('厂商类型').selectOption('openai');
    await addProviderDialog.getByLabel('基础地址').fill(`${mockUrl}/v1`);
    await addProviderDialog.getByLabel('模型名称').fill('mock-model');
    await addProviderDialog.getByLabel('API 密钥').fill('test-key');
    await addProviderDialog.getByRole('button', { name: '添加接口', exact: true }).click();
    await addProviderDialog.waitFor({ state: 'hidden' });
    await page.getByText('模型接口已添加', { exact: true }).waitFor();
    await page.getByRole('radio', { name: '浏览器直连', exact: true }).click();
    await page.getByText('已切换为浏览器直连模式', { exact: true }).waitFor();
    await page.getByRole('link', { name: '项目', exact: true }).click();

    await button('新建项目').first().click();
    const createDialog = page.getByRole('dialog', { name: '新建项目' });
    await createDialog.getByLabel('项目名称').fill('AI 工作栏');
    await createDialog.getByRole('button', { name: '创建', exact: true }).click();
    // The empty-state trigger is replaced by the project grid after the first
    // project, so the shared Dialog intentionally falls back to the page title.
    await waitDialogClosed(createDialog);
    await button('AI 工作栏').click();
    await page.waitForURL(/\/project\/[^/]+$/);
    await heading('AI 工作栏').waitFor();
    const projectPath = new URL(page.url()).pathname;
    assert.equal(await toggle.getAttribute('aria-controls'), 'project-assistant');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await page.waitForFunction(() => {
      const node = document.getElementById('project-assistant');
      return Boolean(
        node &&
          !node.open &&
          getComputedStyle(node).display === 'none' &&
          getComputedStyle(node).pointerEvents === 'none' &&
          node.getClientRects().length === 0,
      );
    });
    const closedPanelState = await panel.evaluate((node) => ({
      ariaModal: node.getAttribute('aria-modal'),
      display: getComputedStyle(node).display,
      pointerEvents: getComputedStyle(node).pointerEvents,
      rectCount: node.getClientRects().length,
    }));
    assert.deepEqual(closedPanelState, {
      ariaModal: null,
      display: 'none',
      pointerEvents: 'none',
      rectCount: 0,
    });

    // 1. Space surface matrix across styles, themes, motion and boundary widths.
    for (const style of ['md3', 'winui']) {
      for (const theme of ['light', 'dark']) {
        for (const motion of ['standard', 'reduced']) {
          await page.evaluate(
            ({ key, value }) => localStorage.setItem(key, value),
            { key: APPEARANCE_KEY, value: appearance(style, theme, motion) },
          );
          await page.reload();
          await heading('AI 工作栏').waitFor();
          const widths = [390, 720, 900, 1100, 1280, 1440, dockThreshold(style) - 1, dockThreshold(style)];
          for (const width of widths) {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
            await openAssistant();
            const expected = expectedSurface(width, style);
            await expectSurface(expected);
            const metrics = await panelMetrics();
            assert.equal(metrics.surface, expected);
            assert.equal(metrics.overflow <= 1, true, `${style}/${theme}/${motion}@${width} 横向溢出`);
            assert.equal(metrics.modal, expected !== 'docked');
            assert.equal(metrics.ariaModal, expected === 'docked' ? null : 'true');
            assert.ok(Math.abs(metrics.panel.width - (expected === 'fullscreen' ? width : 420)) <= 2);
            assert.ok(metrics.panel.height >= metrics.viewportHeight - 1);
            if (expected === 'docked') {
              assert.ok(metrics.primary.innerWidth >= 699.5, `${style}/${theme}@${width} 主列仅 ${metrics.primary.innerWidth}`);
              assert.ok(metrics.primary.right <= metrics.panel.left + 1, '停靠栏不能覆盖主内容');
              assert.ok(metrics.panel.top <= 1, '停靠栏应固定全高');
            }
            if (expected === 'modal') {
              assert.ok(Math.abs(metrics.panel.right - width) <= 1);
            }
            await closeAssistant();
          }
        }
      }
    }

    // Restore standard compact light appearance at the wide docked layout.
    await page.evaluate(
      ({ key, value }) => localStorage.setItem(key, value),
      { key: APPEARANCE_KEY, value: appearance('winui', 'light', 'standard') },
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await heading('AI 工作栏').waitFor();

    // 2. Modal focus containment, Escape, focus return and docked background operation.
    await page.setViewportSize({ width: 1280, height: 900 });
    await toggle.click();
    await expectSurface('modal');
    assert.equal(
      await panel.evaluate((node) => getComputedStyle(node).animationName),
      'assistant-panel-enter',
      '标准动效下 AI 面板应播放进入过渡',
    );
    let metrics = await panelMetrics();
    assert.equal(metrics.activeInside, true, '模态打开后焦点进入面板');
    for (let index = 0; index < 14; index += 1) {
      await page.keyboard.press('Tab');
      assert.equal(
        await panel.evaluate((node) => node.contains(document.activeElement)),
        true,
        '模态焦点不能逃出面板',
      );
    }
    const backgroundFocusable = await page.evaluate(() => {
      const target = document.querySelector('#workspace-tab-more');
      target.focus();
      return document.activeElement === target;
    });
    assert.equal(backgroundFocusable, false, '模态背景不可聚焦');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('project-assistant')?.open);
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('aria-label') === 'AI 助手',
    );

    await page.setViewportSize({ width: 1440, height: 900 });
    await toggle.click();
    await expectSurface('docked');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    const beforeScroll = await page.evaluate(() => window.scrollY);
    await tab('更多').click();
    assert.equal(await page.evaluate(() => window.scrollY), beforeScroll, '打开停靠栏不改变正文滚动');
    const backgroundFocusInDock = await page.evaluate(() => {
      const target = document.querySelector('#workspace-tab-more');
      target.focus();
      return document.activeElement === target;
    });
    assert.equal(backgroundFocusInDock, true, '非模态停靠栏不困焦点');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(30);
    assert.equal(await panel.evaluate((node) => node.open), true, '焦点不在停靠栏内时 Escape 不关闭');
    await composer.focus();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('project-assistant')?.open);
    await tab('首页').click();

    // Docked close/reopen interrupts the exit without allowing the old timer to close it.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(
      ({ key, value }) => localStorage.setItem(key, value),
      { key: APPEARANCE_KEY, value: appearance('md3', 'light', 'standard') },
    );
    await page.reload();
    await heading('AI 工作栏').waitFor();
    await toggle.click();
    await expectSurface('docked');
    await page.evaluate(() => document.querySelector('[data-assistant-close]')?.click());
    await page.waitForFunction(
      () => document.getElementById('project-assistant')?.dataset.phase === 'exiting',
      null,
      { polling: 16 },
    );
    assert.equal(
      await panel.evaluate((node) => getComputedStyle(node).animationName),
      'assistant-panel-exit',
      '关闭中的 AI 面板应播放退场过渡',
    );
    await toggle.click();
    await expectSurface('docked');
    assert.equal(
      await panel.evaluate((node) => getComputedStyle(node).animationName),
      'assistant-panel-enter',
      '退场中重开应立即接管并播放进入过渡',
    );
    await page.waitForTimeout(250);
    assert.equal(await panel.evaluate((node) => node.open && node.dataset.phase === 'open'), true);
    await closeAssistant();

    // Restore compact light standard for the functional flow.
    await page.evaluate(
      ({ key, value }) => localStorage.setItem(key, value),
      { key: APPEARANCE_KEY, value: appearance('winui', 'light', 'standard') },
    );
    await page.reload();
    await heading('AI 工作栏').waitFor();

    // 3. Empty state: no sources disables the single outline entry and explains why.
    await toggle.click();
    await expectSurface('docked');
    assert.equal(await panel.getByText('逐次确认', { exact: true }).count(), 1);
    assert.ok((await panel.innerText()).includes('模型可用'));
    const emptyGenerate = panel.getByRole('button', { name: '按资料生成目录', exact: true });
    assert.equal(await emptyGenerate.count(), 1);
    assert.equal(await emptyGenerate.isDisabled(), true);
    assert.ok((await panel.innerText()).includes('项目内还没有资料'));
    await closeAssistant();

    // 4. Import a source and retain outline dialog choices, instructions and failures.
    await tab('更多').click();
    await button('导入资料').click();
    await page.waitForURL(/\/sources$/);
    await page.locator('input[type=file]').setInputFiles({
      name: '讲义.pdf',
      mimeType: 'application/pdf',
      buffer: buildPdf(['Linear Algebra Notes']),
    });
    await page.getByText(/1 页/).waitFor();
    await tab('首页').click();
    await page.waitForURL(new RegExp(`${projectPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));

    await toggle.click();
    await expectSurface('docked');
    const generateButton = panel.getByRole('button', { name: '按资料生成目录', exact: true });
    assert.equal(await generateButton.count(), 1);
    assert.equal(await generateButton.isEnabled(), true);
    await generateButton.click();
    let outlineDialog = page.getByRole('dialog', { name: '按资料生成目录' });
    await outlineDialog.waitFor();
    assert.equal(await outlineDialog.getByRole('checkbox', { name: '讲义.pdf', exact: true }).isChecked(), true);
    assert.equal(await outlineDialog.getByLabel('补充要求（可选）').count(), 1);
    await outlineDialog.getByRole('button', { name: '取消', exact: true }).click();
    await waitDialogClosed(outlineDialog, '按资料生成目录');

    await generateButton.click();
    outlineDialog = page.getByRole('dialog', { name: '按资料生成目录' });
    await outlineDialog.getByLabel('补充要求（可选）').fill('按周划分');
    mock.push(JSON.stringify({ reply: '学习目录已就绪', operations: [] }));
    await outlineDialog.getByRole('button', { name: '生成目录', exact: true }).click();
    await waitDialogClosed(outlineDialog);
    await page.getByText('学习目录已就绪', { exact: true }).waitFor();
    assert.equal(
      await panel.getByRole('button', { name: '按资料生成目录', exact: true }).count(),
      1,
      '有消息后只在工具栏保留一个生成目录入口',
    );
    assert.equal(await panel.getByRole('log', { name: '对话消息' }).count(), 1);
    const bubbles = await page.evaluate(() => {
      const log = document.querySelector('.assistant-messages');
      const logRect = log.getBoundingClientRect();
      return [...log.querySelectorAll('.assistant-message')].map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          role: node.getAttribute('data-role'),
          fresh: node.getAttribute('data-fresh'),
          background: getComputedStyle(node).backgroundColor,
          rightGap: logRect.right - rect.right,
          leftGap: rect.left - logRect.left,
        };
      });
    });
    const userBubble = bubbles.find((item) => item.role === 'user');
    const assistantBubble = bubbles.find((item) => item.role === 'assistant');
    assert.ok(userBubble && assistantBubble);
    assert.equal(userBubble.fresh, 'true', '新用户气泡只做一次短促进场');
    assert.ok(userBubble.rightGap < userBubble.leftGap, '用户消息应右对齐');
    assert.notEqual(userBubble.background, assistantBubble.background);

    // 5. Request failure keeps the draft and does not fake project changes.
    mock.push(() => {
      throw new Error('mock network down');
    });
    await composer.fill('网络失败也要保留');
    await button('发送').click();
    await panel.getByRole('alert').filter({ hasText: /mock network down|请求未完成/ }).waitFor();
    assert.equal(await composer.inputValue(), '网络失败也要保留', '请求失败保留输入');

    // 6. Long history: user reading upward is not forced down; new-message pill jumps back.
    await composer.fill('');
    const longReply = '长回复段落。'.repeat(600);
    mock.push(JSON.stringify({ reply: longReply, operations: [] }));
    await composer.fill('请给我一段很长的说明');
    await button('发送').click();
    await page.getByText('长回复段落。', { exact: false }).first().waitFor();
    assert.equal(await composer.inputValue(), '', '成功完成后清空已发送草稿');
    // 快速返回的长回复也必须自动回底，且不能被误判成用户向上阅读。
    await page.waitForFunction(
      () => {
        const log = document.querySelector('.assistant-messages');
        if (!log) return false;
        const distance = log.scrollHeight - log.scrollTop - log.clientHeight;
        return distance <= 4 && !document.querySelector('.assistant-new-messages');
      },
      null,
      { timeout: 5000 },
    );
    const logHeight = await panel.getByRole('log', { name: '对话消息' }).evaluate((node) => ({
      top: node.scrollTop,
      scrollHeight: node.scrollHeight,
      clientHeight: node.clientHeight,
    }));
    assert.ok(logHeight.scrollHeight > logHeight.clientHeight + 80, '长对话应产生可滚动日志');
    assert.ok(
      logHeight.scrollHeight - logHeight.top - logHeight.clientHeight <= 4,
      '无用户向上滚动时快速长回复应停在底部',
    );
    mock.push({
      delayMs: 1200,
      content: JSON.stringify({ reply: '延迟到达的新消息', operations: [] }),
    });
    await composer.fill('等待延迟回复');
    await button('发送').click();
    // 发送中的草稿文本与对话消息同名；只在消息日志内确认用户消息已入列，
    // 避免 Playwright strict 模式把禁用输入框的文本值也算成第二个节点。
    await panel
      .getByRole('log', { name: '对话消息' })
      .getByText('等待延迟回复', { exact: true })
      .waitFor();
    // 先等待用户自己这条消息的程序性回底完成，再模拟真实用户向上阅读。
    await page.waitForFunction(
      () => {
        const log = document.querySelector('.assistant-messages');
        if (!log) return false;
        const distance = log.scrollHeight - log.scrollTop - log.clientHeight;
        return (
          distance <= 4 &&
          log.getAttribute('aria-busy') === 'true' &&
          !document.querySelector('.assistant-new-messages')
        );
      },
      null,
      { timeout: 1000 },
    );
    await panel.getByRole('log', { name: '对话消息' }).evaluate((node) => {
      node.scrollTop = 0;
    });
    await page.waitForTimeout(80);
    await button('有新消息').waitFor();
    await panel.getByText('延迟到达的新消息', { exact: true }).waitFor();
    const stillUp = await panel.getByRole('log', { name: '对话消息' }).evaluate((node) => ({
      top: node.scrollTop,
      distance: node.scrollHeight - node.scrollTop - node.clientHeight,
    }));
    assert.ok(stillUp.top <= 2 && stillUp.distance > 80, '用户向上阅读时不强制抢滚动');
    await button('有新消息').click();
    await button('有新消息').waitFor({ state: 'hidden' });
    await page.waitForFunction(
      () => {
        const log = document.querySelector('.assistant-messages');
        if (!log) return false;
        const distance = log.scrollHeight - log.scrollTop - log.clientHeight;
        return distance <= 4 && !document.querySelector('.assistant-new-messages');
      },
      null,
      { timeout: 5000 },
    );

    // 7. Success / pending / cancel / undo update the same bubble in place and refresh workspace.
    mock.push((request) =>
      JSON.stringify({
        reply: '创建可撤销章节',
        operations: [{ type: 'chapter.create', title: '可撤销章节' }],
      }),
    );
    mock.push(JSON.stringify({ reply: '可撤销章节已创建', operations: [] }));
    await composer.fill('创建可撤销章节');
    await button('发送').click();
    await page.getByText('可撤销章节已创建', { exact: true }).waitFor();
    const undoButton = button('一步撤销');
    assert.equal(await undoButton.count(), 1);
    const undoBubble = panel
      .locator('.assistant-message[data-role="assistant"]')
      .filter({ hasText: '可撤销章节' })
      .first();
    assert.ok((await undoBubble.innerText()).includes('成功'));
    await undoBubble.evaluate((node) => {
      window.__assistantUndoBubble = node;
    });
    await undoButton.click();
    await page.getByText(/已撤销 · 恢复 1 项/).waitFor();
    assert.equal(
      await page.evaluate(
        () =>
          window.__assistantUndoBubble?.isConnected &&
          window.__assistantUndoBubble.textContent?.includes('已撤销'),
      ),
      true,
      '撤销原地更新同一条气泡',
    );
    await tab('目录').click();
    assert.equal(await heading('可撤销章节').count(), 0, '撤销后真实刷新工作区');
    await button('新建章节').click();
    const chapterDialog = page.getByRole('dialog', { name: '新建章节' });
    await chapterDialog.getByLabel('章节名称').fill('待取消删除章节');
    await chapterDialog.getByRole('button', { name: '创建', exact: true }).click();
    await waitDialogClosed(chapterDialog, '新建章节');
    await heading('待取消删除章节').waitFor();

    mock.push((request) =>
      JSON.stringify({
        reply: '需要确认删除',
        operations: [{ type: 'chapter.delete', chapterId: chapterIdFrom(request, '待取消删除章节') }],
      }),
    );
    await composer.fill('删除这个章节但先取消');
    await button('发送').click();
    const pending = panel.getByRole('group', { name: '待确认的项目操作' });
    await pending.waitFor();
    await pending.evaluate((node) => {
      window.__assistantPendingBubble = node.closest('.assistant-message');
    });
    await pending.getByRole('button', { name: '取消剩余操作', exact: true }).click();
    await pending.waitFor({ state: 'hidden' });
    assert.equal(
      await page.evaluate(
        () =>
          window.__assistantPendingBubble?.isConnected &&
          window.__assistantPendingBubble.textContent?.includes('已取消'),
      ),
      true,
      '取消后同一条气泡原地替换为已取消结果',
    );
    assert.equal(await heading('待取消删除章节').count(), 1, '取消不会删除章节');

    // 8. Permission changes update the title bar immediately.
    await button('项目设置').click();
    const settingsDialog = page.getByRole('dialog', { name: '项目设置' });
    await settingsDialog.getByRole('radio', { name: '完全信任', exact: true }).click();
    await settingsDialog.getByText('AI 权限模式已保存', { exact: true }).waitFor();
    await settingsDialog.getByRole('button', { name: '完成', exact: true }).click();
    await waitDialogClosed(settingsDialog, '项目设置');
    assert.ok((await panel.innerText()).includes('完全信任'), '权限变更后标题栏立即更新');

    // 9. Reloading history does not replay bubble entrance animations.
    await page.reload();
    await heading('AI 工作栏').waitFor();
    await toggle.click();
    await expectSurface('docked');
    await panel.locator('.assistant-message').first().waitFor();
    assert.equal(await panel.locator('.assistant-message[data-fresh="true"]').count(), 0);
    await closeAssistant();

    // 10. Reduced motion lands directly on final state; 200% text stays within the panel.
    await page.evaluate(
      ({ key, value }) => localStorage.setItem(key, value),
      { key: APPEARANCE_KEY, value: appearance('md3', 'dark', 'reduced') },
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await heading('AI 工作栏').waitFor();
    await toggle.click();
    await expectSurface('fullscreen');
    assert.equal(
      await panel.evaluate((node) => getComputedStyle(node).animationName),
      'none',
      '减弱动效下 AI 面板立即到终态',
    );
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.id = 'assistant-zoom-probe';
      style.textContent =
        ':root{--font-size-body:30px;--line-height-body:48px;--font-size-label:26px;--line-height-label:40px;--font-size-meta:24px;--line-height-meta:36px;--font-size-card-title:32px;--line-height-card-title:48px;}';
      document.head.appendChild(style);
    });
    const zoomLayout = await panel.evaluate((node) => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      panelOverflow: node.scrollWidth - node.clientWidth,
      rect: node.getBoundingClientRect().toJSON(),
    }));
    assert.ok(zoomLayout.overflow <= 1, `200% 文本横向溢出 ${zoomLayout.overflow}px`);
    assert.ok(zoomLayout.panelOverflow <= 1, '200% 文本面板内部溢出');
    await button('关闭 AI 助手').click();
    await page.waitForFunction(() => !document.getElementById('project-assistant')?.open, null, { timeout: 1000 });
    await page.locator('#assistant-zoom-probe').evaluate((node) => node.remove());

    // 11. Model unconfigured state is visible and keeps the input.
    await page.evaluate(
      ({ key, value }) => localStorage.setItem(key, value),
      { key: APPEARANCE_KEY, value: appearance('winui', 'light', 'standard') },
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();
    await heading('AI 工作栏').waitFor();
    await page.getByRole('link', { name: '设置', exact: true }).click();
    await page.getByRole('navigation', { name: '设置分类' })
      .getByRole('button', { name: '模型接口', exact: true }).click();
    await page.waitForURL(/\/settings\/models$/);
    await heading('模型接口').waitFor();
    await page.getByRole('button', { name: '删除 接口「Mock 模型」', exact: true }).click();
    const deleteProviderDialog = page.getByRole('dialog', { name: '删除模型接口' });
    await deleteProviderDialog.waitFor();
    await deleteProviderDialog.getByRole('button', { name: '删除', exact: true }).click();
    await deleteProviderDialog.waitFor({ state: 'hidden' });
    await page.getByText('模型接口已删除', { exact: true }).waitFor();
    await page.getByRole('link', { name: '项目', exact: true }).click();
    await button('AI 工作栏').click();
    await heading('AI 工作栏').waitFor();
    await toggle.click();
    await expectSurface('docked');
    await panel.getByText('模型未配置', { exact: true }).first().waitFor();
    await composer.fill('未配置模型时也要保留');
    assert.equal(await composer.inputValue(), '未配置模型时也要保留');
    assert.equal(await button('发送').isDisabled(), true);

    console.log('AI 助手空间态、无障碍、对话层级、新消息提示、原地确认撤销与失败保留冒烟全部通过');
  } finally {
    await browser.close().catch(() => {});
    await mock.close();
  }
}

try {
  await main();
  process.exit(0);
} catch (error) {
  console.error(error);
  process.exit(1);
}
