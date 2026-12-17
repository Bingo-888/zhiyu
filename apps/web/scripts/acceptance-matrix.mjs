import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { colors as designColors, motionTokens, styleTokens } from '@zhiyu/design';
import {
  ACCEPTANCE_WIDTHS,
  TEXT_ZOOM_CSS,
  buildAcceptanceCells,
  describeAcceptanceFailure,
  expectedAssistantSurface,
  expectedDialogPlacement,
  expectedNavigationSkeleton,
} from './lib/acceptance-plan.mjs';
import { VIDEO_WEBM, buildPdf, createMockAi } from './lib/acceptance-fixtures.mjs';

const origin =
  process.env.ZHIYU_WEB_ORIGIN ?? process.env.ZHIYU_URL ?? 'http://127.0.0.1:3000';
const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const outDir = resolve(
  process.env.ZHIYU_ACCEPTANCE_OUT ?? join(rootDir, '.artifacts/acceptance'),
);
const screenshotDir = join(outDir, 'screenshots');
const packageVersion = JSON.parse(
  readFileSync(join(rootDir, 'package.json'), 'utf8'),
).version;
const cells = buildAcceptanceCells();
const stateFilter = (process.env.ZHIYU_ACCEPTANCE_STATES ?? '')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);

mkdirSync(screenshotDir, { recursive: true });

const report = {
  schema: 1,
  kind: 'web-acceptance-matrix',
  version: packageVersion,
  startedAt: new Date().toISOString(),
  origin,
  dimensions: {
    widths: ACCEPTANCE_WIDTHS,
    styles: ['md3', 'winui'],
    themes: ['light', 'dark'],
    motions: ['standard', 'reduced'],
    zooms: ['normal', '200'],
    cells: cells.length,
  },
  states: [],
  failure: null,
};

function flushReport() {
  writeFileSync(join(outDir, 'matrix.json'), `${JSON.stringify(report, null, 2)}\n`);
}

function rgb(hex) {
  const value = hex.replace('#', '');
  return `rgb(${Number.parseInt(value.slice(0, 2), 16)}, ${Number.parseInt(value.slice(2, 4), 16)}, ${Number.parseInt(value.slice(4, 6), 16)})`;
}

function shouldRun(stateId) {
  return stateFilter.length === 0 || stateFilter.includes(stateId);
}

function installAcceptanceRuntime() {
  // Repository hooks are deliberately installed only by the acceptance run;
  // production builds without this init script keep the unwrapped repository.
  const hooks = {
    counts: {},
    failOnce: null,
    failMessage: '模拟验收写入失败',
    hold: {},
    before(operation) {
      hooks.counts[operation] = (hooks.counts[operation] || 0) + 1;
      if (hooks.failOnce === operation) {
        hooks.failOnce = null;
        throw new Error(hooks.failMessage);
      }
      if (hooks.hold[operation]) {
        return new Promise((resolve) => {
          window.__zhiyuAcceptanceHolds = window.__zhiyuAcceptanceHolds || {};
          window.__zhiyuAcceptanceHolds[operation] = resolve;
        });
      }
      return undefined;
    },
  };
  window.__zhiyuRepositoryHooks = hooks;
  window.__zhiyuAcceptanceRelease = (operation) => {
    hooks.hold[operation] = false;
    const resolve = window.__zhiyuAcceptanceHolds?.[operation];
    if (resolve) resolve();
    if (window.__zhiyuAcceptanceHolds) delete window.__zhiyuAcceptanceHolds[operation];
  };

  const visible = (node) => {
    if (!(node instanceof Element)) return false;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const normalized = (value) => (value || '').replace(/\s+/g, ' ').trim();
  const accessibleName = (node) => {
    const aria = node.getAttribute('aria-label');
    if (aria && aria.trim()) return normalized(aria);
    if (node instanceof HTMLInputElement || node instanceof HTMLSelectElement) {
      const label = node.labels?.[0];
      if (label) return normalized(label.innerText);
    }
    const labelledBy = node.getAttribute('aria-labelledby');
    if (labelledBy) {
      return normalized(
        labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' '),
      );
    }
    return normalized(node.innerText || node.getAttribute('title') || '');
  };
  const textOverflow = (node) => {
    const box = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    const clipsX = style.overflowX !== 'visible';
    const clipsY = style.overflowY !== 'visible';
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent?.trim();
      if (!text) continue;
      const parent = walker.currentNode.parentElement;
      if (parent?.closest('.sr-only')) continue;
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      for (const rect of range.getClientRects()) {
        if (rect.width <= 0 || rect.height <= 0) continue;
        if (
          rect.left < -2.5 ||
          rect.right > window.innerWidth + 2.5 ||
          (clipsX && (rect.left < box.left - 2.5 || rect.right > box.right + 2.5)) ||
          (clipsY && (rect.top < box.top - 2.5 || rect.bottom > box.bottom + 2.5))
        ) {
          return `left=${(rect.left - box.left).toFixed(1)},right=${(rect.right - box.right).toFixed(1)},top=${(rect.top - box.top).toFixed(1)},bottom=${(rect.bottom - box.bottom).toFixed(1)}`;
        }
      }
    }
    return '';
  };
  const describeNode = (node) =>
    `${node.tagName.toLowerCase()}${node.className ? `.${String(node.className).split(/\s+/)[0]}` : ''}「${(accessibleName(node) || node.textContent || '').slice(0, 36)}」`;

  window.__zhiyuAcceptanceAudit = {
    collect(check) {
      const root = document.documentElement;
      const rootStyle = getComputedStyle(root);
      const bodyStyle = getComputedStyle(document.body);
      const allVisibleText = normalized(document.body.innerText);
      const headings = [...document.querySelectorAll('h1,h2,h3')]
        .filter((node) => visible(node) && !node.closest('.sr-only'))
        .map((node) => normalized(node.innerText));
      const missingHeadings = (check.headings ?? []).filter(
        (heading) => !headings.includes(normalized(heading)),
      );
      const missingTexts = (check.texts ?? []).filter(
        (text) => !allVisibleText.includes(normalized(text)),
      );
      const forbiddenTexts = (check.absent ?? []).filter((text) =>
        allVisibleText.includes(normalized(text)),
      );

      const keyNodes = [
        ...document.querySelectorAll(
          'h1,h2,h3,button,a.nav-link,a.brand,summary,[role="tab"],[role="button"],.ui-badge',
        ),
      ].filter(
        (node) =>
          visible(node) &&
          !node.closest('.sr-only') &&
          !node.closest('[inert]') &&
          node.getBoundingClientRect().width > 2 &&
          node.getBoundingClientRect().height > 2,
      );
      const clippedText = keyNodes
        .map((node) => ({ node, overflow: textOverflow(node) }))
        .filter((item) => item.overflow)
        .map((item) => `${describeNode(item.node)}(${item.overflow})`);
      const clippedOverflow = keyNodes
        .filter(
          (node) =>
            node.scrollWidth > node.clientWidth + 1 &&
            (node.matches('h1,h2,h3,.workspace-tab,.ui-button,.ui-badge') ||
              node.getAttribute('role') === 'tab'),
        )
        .map(describeNode);

      const interactives = [
        ...document.querySelectorAll(
          'button,a[href],summary,[role="tab"],[role="button"],select,input[type="checkbox"],input[type="radio"]',
        ),
      ].filter(
        (node) => visible(node) && !node.closest('.sr-only') && !node.closest('[inert]'),
      );
      const tiny = [];
      const outside = [];
      const unnamed = [];
      for (const node of interactives) {
        let target = node;
        if (
          node instanceof HTMLInputElement &&
          (node.type === 'checkbox' || node.type === 'radio')
        ) {
          const label = node.closest('label');
          if (label && visible(label)) target = label;
        }
        const rect = target.getBoundingClientRect();
        const name = accessibleName(node) || accessibleName(target);
        if (!name) unnamed.push(describeNode(node));
        if (rect.width < 43.5 || rect.height < 43.5) {
          tiny.push(`${describeNode(target)} ${Math.round(rect.width)}×${Math.round(rect.height)}`);
        }
        if (rect.left < -1 || rect.right > window.innerWidth + 1) {
          outside.push(`${describeNode(target)} [${Math.round(rect.left)}, ${Math.round(rect.right)}]`);
        }
      }

      const primaryCount = [...document.querySelectorAll('.ui-button-primary')].filter(
        (node) => visible(node) && !node.closest('[inert]'),
      ).length;
      const selectorCounts = {};
      for (const rule of check.selectors ?? []) {
        selectorCounts[rule.selector] = [...document.querySelectorAll(rule.selector)].filter(
          (node) =>
            !(rule.visible ?? true) ||
            (visible(node) && !node.closest('[inert]')),
        ).length;
      }

      const navShell = document.querySelector('.nav-shell');
      const navigation = document.querySelector('.navigation');
      const navShellRect = navShell?.getBoundingClientRect();
      const navRect = navigation?.getBoundingClientRect();
      const navDisplay = navShell ? getComputedStyle(navShell).display : '';
      const navWidth = navDisplay === 'contents' ? 0 : Math.round(navShellRect?.width ?? 0);
      const navRectInfo = navRect
        ? {
            left: navRect.left,
            right: navRect.right,
            top: navRect.top,
            bottom: navRect.bottom,
            width: navRect.width,
            height: navRect.height,
          }
        : null;
      const currentLinks = [...document.querySelectorAll('.nav-link[aria-current="page"]')]
        .filter((node) => visible(node))
        .map((node) => accessibleName(node));
      const tabs = [...document.querySelectorAll('[role="tab"]')].filter(visible);
      const selectedTabs = tabs.filter((node) => node.getAttribute('aria-selected') === 'true');
      const panels = [...document.querySelectorAll('[role="tabpanel"]')].filter(visible);

      const dialogNodes = [...document.querySelectorAll('dialog[open]')];
      const dialogs = dialogNodes.map((node) => {
        const rect = node.getBoundingClientRect();
        const body = node.querySelector('.ui-dialog-body');
        const labelledBy = node.getAttribute('aria-labelledby');
        const label = labelledBy
          ? normalized(document.getElementById(labelledBy)?.textContent ?? '')
          : normalized(node.getAttribute('aria-label') ?? '');
        return {
          label,
          modal: node.matches(':modal'),
          ariaModal: node.getAttribute('aria-modal'),
          phase: node.dataset.phase,
          focusInside: node.contains(document.activeElement),
          rect: {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
          },
          overflow: Math.max(
            node.scrollWidth - node.clientWidth,
            body ? body.scrollWidth - body.clientWidth : 0,
          ),
        };
      });

      const assistantNode = document.getElementById('project-assistant');
      let assistant = null;
      if (assistantNode) {
        const rect = assistantNode.getBoundingClientRect();
        const scrim = document.querySelector('.assistant-scrim');
        const scrimVisible = scrim ? visible(scrim) : false;
        const backgroundTarget = document.querySelector(
          '.workspace-back, .workspace-header button, .projects-panel button, .settings-center button',
        );
        const activeBefore = document.activeElement;
        let backgroundFocusable = null;
        if (
          check.testAssistantBackgroundFocus &&
          backgroundTarget instanceof HTMLElement &&
          !assistantNode.contains(backgroundTarget)
        ) {
          backgroundTarget.focus();
          backgroundFocusable = document.activeElement === backgroundTarget;
          if (activeBefore instanceof HTMLElement && assistantNode.contains(activeBefore)) {
            activeBefore.focus({ preventScroll: true });
          }
        }
        assistant = {
          open: assistantNode.open,
          surface: assistantNode.dataset.surface,
          phase: assistantNode.dataset.phase,
          ariaModal: assistantNode.getAttribute('aria-modal'),
          modal: assistantNode.matches(':modal'),
          focusInside: assistantNode.contains(document.activeElement),
          scrimVisible,
          backgroundFocusable,
          rect: {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
          },
          overflow: Math.max(
            assistantNode.scrollWidth - assistantNode.clientWidth,
            assistantNode.querySelector('.assistant-messages')
              ? assistantNode.querySelector('.assistant-messages').scrollWidth -
                  assistantNode.querySelector('.assistant-messages').clientWidth
              : 0,
          ),
        };
      }

      const readingNode = document.querySelector('.reading');
      const reading = readingNode
        ? {
            kind: readingNode.dataset.kind,
            style: readingNode.dataset.style,
            theme: readingNode.dataset.theme,
            motion: readingNode.dataset.motion,
            overflow: readingNode.scrollWidth - window.innerWidth,
          }
        : null;

      const toastRegion = document.querySelector('.ui-toast-region');
      const toast = toastRegion
        ? {
            role: toastRegion.getAttribute('role'),
            live: toastRegion.getAttribute('aria-live'),
            pointerEvents: getComputedStyle(toastRegion).pointerEvents,
            focused: toastRegion.contains(document.activeElement),
            count: toastRegion.querySelectorAll('.ui-toast').length,
          }
        : null;

      return {
        root: {
          style: root.dataset.style,
          theme: root.dataset.theme,
          motion: root.dataset.motion,
          motionPreference: root.dataset.motionPreference,
        },
        bodyBackground: bodyStyle.backgroundColor,
        tokens: {
          motionEnter: rootStyle.getPropertyValue('--motion-duration-enter').trim(),
          motionExit: rootStyle.getPropertyValue('--motion-duration-exit').trim(),
          radiusCard: rootStyle.getPropertyValue('--radius-card').trim(),
          pressScale: rootStyle.getPropertyValue('--motion-scale-press-button').trim(),
          bodyFontSize: rootStyle.getPropertyValue('--font-size-body').trim(),
          hasEveryColorToken:
            [
              '--color-canvas',
              '--color-nav',
              '--color-surface',
              '--color-inset',
              '--color-ink',
              '--color-ink-secondary',
              '--color-ink-tertiary',
              '--color-line',
              '--color-control-border',
              '--color-accent',
              '--color-on-accent',
              '--color-accent-soft',
              '--color-buoy',
              '--color-buoy-soft',
              '--color-danger',
              '--color-danger-soft',
              '--color-on-danger',
              '--color-focus',
            ].every((name) => rootStyle.getPropertyValue(name).trim().length > 0),
        },
        overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth,
        clippedText,
        clippedOverflow,
        tiny,
        outside,
        unnamed,
        primaryCount,
        missingHeadings,
        missingTexts,
        forbiddenTexts,
        selectorCounts,
        nav: {
          display: navDisplay,
          width: navWidth,
          rect: navRectInfo,
        },
        currentLinks,
        workspace: {
          tabs: tabs.length,
          selectedTabs: selectedTabs.length,
          panels: panels.length,
          labelled: panels.every((panel) =>
            Boolean(panel.getAttribute('aria-labelledby')),
          ),
        },
        dialogs,
        assistant,
        reading,
        toast,
        activeTag: document.activeElement?.tagName ?? '',
      };
    },
  };
}

function assertCellMetrics(state, sample) {
  const { cell, metrics: m, baseVariant } = sample;
  const context = { screen: state.screen, state: state.state, cell };
  const fail = (type, detail) => {
    throw new Error(describeAcceptanceFailure({ ...context, type, detail }));
  };
  const tokens = motionTokens(cell.style, cell.motion);
  const expected = {
    style: cell.style,
    theme: cell.theme,
    motion: cell.motion,
  };
  if (m.root.style !== expected.style || m.root.theme !== expected.theme || m.root.motion !== expected.motion) {
    fail(
      '外观未生效',
      `根节点为 ${m.root.style}/${m.root.theme}/${m.root.motion}，期望 ${expected.style}/${expected.theme}/${expected.motion}`,
    );
  }
  if (!m.tokens.hasEveryColorToken) fail('令牌不完整', '根节点缺少共享颜色变量');
  if (m.bodyBackground !== rgb(designColors[cell.theme].canvas)) {
    fail('主题颜色不符', `body 背景为 ${m.bodyBackground}，期望 ${designColors[cell.theme].canvas}`);
  }
  if (m.tokens.motionEnter !== `${tokens.durations.enter}ms`) {
    fail('动效令牌不符', `enter=${m.tokens.motionEnter}，期望 ${tokens.durations.enter}ms`);
  }
  if (m.tokens.motionExit !== `${tokens.durations.exit}ms`) {
    fail('动效令牌不符', `exit=${m.tokens.motionExit}，期望 ${tokens.durations.exit}ms`);
  }
  const expectedRadius = `${styleTokens[cell.style].radii.card}px`;
  if (m.tokens.radiusCard !== expectedRadius) {
    fail('圆角令牌不符', `radius=${m.tokens.radiusCard}，期望 ${expectedRadius}`);
  }
  const expectedPressScale =
    cell.motion === 'reduced' ? '1' : String(styleTokens[cell.style].feedback.pressScaleButton);
  if (m.tokens.pressScale !== expectedPressScale) {
    fail('按压反馈令牌不符', `pressScale=${m.tokens.pressScale}，期望 ${expectedPressScale}`);
  }
  const expectedBodyFont = cell.zoom === '200' ? '30px' : '15px';
  if (m.tokens.bodyFontSize !== expectedBodyFont) {
    fail('200% 文本未生效', `body 字号为 ${m.tokens.bodyFontSize}，期望 ${expectedBodyFont}`);
  }
  if (m.overflow > 1) fail('横向溢出', `文档超出视口 ${m.overflow}px`);
  if (m.clippedText.length || m.clippedOverflow.length) {
    fail(
      '关键文字截断',
      [
        m.clippedText.length ? `范围越界=${m.clippedText.slice(0, 4).join('；')}` : '',
        m.clippedOverflow.length ? `滚动宽度=${m.clippedOverflow.slice(0, 4).join('；')}` : '',
      ]
        .filter(Boolean)
        .join(' | '),
    );
  }
  if (m.tiny.length) fail('命中区不足 44×44', m.tiny.slice(0, 6).join('；'));
  if (m.outside.length) fail('控件超出视口', m.outside.slice(0, 6).join('；'));
  if (m.unnamed.length) fail('缺少可访问名称', m.unnamed.slice(0, 6).join('；'));

  if (state.primary !== undefined && m.primaryCount !== state.primary) {
    fail('主操作数量不符', `可见实心主操作 ${m.primaryCount} 个，期望 ${state.primary} 个`);
  }
  if (state.check.headings?.length && m.missingHeadings.length) {
    fail('缺少标题', m.missingHeadings.join('、'));
  }
  if (state.check.texts?.length && m.missingTexts.length) {
    fail('缺少状态文案', m.missingTexts.join('、'));
  }
  if (state.check.absent?.length && m.forbiddenTexts.length) {
    fail('出现不应可见的内容', m.forbiddenTexts.join('、'));
  }
  for (const rule of state.check.selectors ?? []) {
    const count = m.selectorCounts[rule.selector] ?? 0;
    if (rule.exact !== undefined && count !== rule.exact) {
      fail('元素数量不符', `${rule.selector} 数量 ${count}，期望 ${rule.exact}`);
    }
    if (rule.min !== undefined && count < rule.min) {
      fail('缺少元素', `${rule.selector} 数量 ${count}，至少需要 ${rule.min}`);
    }
    if (rule.max !== undefined && count > rule.max) {
      fail('元素数量过多', `${rule.selector} 数量 ${count}，最多允许 ${rule.max}`);
    }
  }

  const skeleton = expectedNavigationSkeleton(cell.width);
  if (skeleton === 'bottom') {
    if (!m.nav.rect || m.nav.rect.bottom < cell.height - 2 || m.nav.rect.width < cell.width - 2) {
      fail('底栏骨架不符', JSON.stringify(m.nav));
    }
  } else {
    const expectedWidth = skeleton === 'rail' ? 88 : 248;
    if (Math.abs(m.nav.width - expectedWidth) > 2) {
      fail('导航骨架宽度不符', `nav width=${m.nav.width}，期望 ${expectedWidth}`);
    }
  }
  if (m.currentLinks.length !== 1) {
    fail('当前页语义不符', `aria-current 数量 ${m.currentLinks.length}`);
  }
  if (state.workspaceSemantics) {
    if (m.workspace.tabs < 3 || m.workspace.selectedTabs !== 1 || m.workspace.panels !== 1 || !m.workspace.labelled) {
      fail('页签语义不符', JSON.stringify(m.workspace));
    }
  }
  if (state.settingsCategory) {
    const categorySelectors = state.check.selectors ?? [];
    if (!categorySelectors.some((rule) => rule.selector.includes(`data-settings-panel="${state.settingsCategory}"`))) {
      fail('设置分类缺少断言', state.settingsCategory);
    }
  }
  if (state.kind === 'dialog') {
    if (m.dialogs.length !== 1) fail('模态数量不符', `打开 ${m.dialogs.length} 个 dialog`);
    const dialog = m.dialogs[0];
    if (!dialog.modal || dialog.ariaModal !== 'true') {
      fail('模态语义不符', `matches(:modal)=${dialog.modal}, aria-modal=${dialog.ariaModal}`);
    }
    if (!dialog.focusInside) fail('焦点未进入模态', 'activeElement 不在打开的 dialog 内');
    if (dialog.overflow > 1) fail('弹窗横向溢出', `${dialog.overflow}px`);
    if (state.dialogTitle && !dialog.label.includes(state.dialogTitle)) {
      fail('弹窗标题不符', `实际「${dialog.label}」，期望「${state.dialogTitle}」`);
    }
    const placement = expectedDialogPlacement(cell.width, cell.style);
    if (placement === 'sheet') {
      if (
        Math.abs(dialog.rect.bottom - cell.height) > 2 ||
        dialog.rect.width < cell.width - 2 ||
        dialog.rect.left < -1 ||
        dialog.rect.right > cell.width + 1
      ) {
        fail('底部表单几何不符', JSON.stringify(dialog.rect));
      }
    } else {
      const center = (dialog.rect.left + dialog.rect.right) / 2;
      if (
        Math.abs(center - cell.width / 2) > 2 ||
        dialog.rect.left < -1 ||
        dialog.rect.right > cell.width + 1 ||
        dialog.rect.top < -1 ||
        dialog.rect.bottom > cell.height + 1
      ) {
        fail('居中弹窗几何不符', JSON.stringify(dialog.rect));
      }
    }
  }
  if (state.kind === 'assistant') {
    if (!m.assistant?.open) fail('AI 面板未打开', '找不到打开的 #project-assistant');
    const assistant = m.assistant;
    const surface = expectedAssistantSurface(cell.width, cell.style);
    if (assistant.surface !== surface) {
      fail('AI 空间态不符', `surface=${assistant.surface}，期望 ${surface}`);
    }
    if (assistant.phase !== 'open') fail('AI 面板阶段不符', `phase=${assistant.phase}`);
    if (assistant.overflow > 1) fail('AI 面板横向溢出', `${assistant.overflow}px`);
    if (surface === 'docked') {
      if (assistant.ariaModal !== null || assistant.modal || assistant.scrimVisible) {
        fail('非模态停靠栏谎称模态', JSON.stringify({ ariaModal: assistant.ariaModal, modal: assistant.modal, scrim: assistant.scrimVisible }));
      }
      if (baseVariant && assistant.backgroundFocusable !== true) {
        fail('非模态背景不可操作', '程序化聚焦背景控件失败');
      }
    } else {
      if (assistant.ariaModal !== 'true' || !assistant.modal) {
        fail('遮罩面板缺少模态语义', JSON.stringify({ ariaModal: assistant.ariaModal, modal: assistant.modal }));
      }
      if (!assistant.focusInside) fail('焦点未进入 AI 面板', 'activeElement 不在面板内');
      if (baseVariant && assistant.backgroundFocusable === true) {
        fail('模态背景可被聚焦', '背景控件绕过模态约束获得焦点');
      }
    }
  }
  if (state.kind === 'reader') {
    if (!m.reading) fail('阅读器壳缺失', '找不到 .reading');
    if (state.readerKind && m.reading.kind !== state.readerKind) {
      fail('阅读器类型不符', `${m.reading.kind}，期望 ${state.readerKind}`);
    }
    if (
      m.reading.style !== cell.style ||
      m.reading.theme !== cell.theme ||
      m.reading.motion !== cell.motion
    ) {
      fail(
        '阅读器外观未同步',
        `${m.reading.style}/${m.reading.theme}/${m.reading.motion}，期望 ${cell.style}/${cell.theme}/${cell.motion}`,
      );
    }
    if (m.reading.overflow > 1) fail('阅读器横向溢出', `${m.reading.overflow}px`);
  }
}

async function setCell(page, cell, options = {}) {
  await page.setViewportSize({ width: cell.width, height: cell.height });
  const raw = JSON.stringify({
    version: 2,
    style: cell.style,
    theme: cell.theme,
    motion: cell.motion,
  });
  await page.evaluate(
    async ({ rawValue, zoom, zoomCss }) => {
      localStorage.setItem('zhiyu:appearance', rawValue);
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'zhiyu:appearance',
          newValue: rawValue,
        }),
      );
      let zoomNode = document.getElementById('zhiyu-acceptance-text-zoom');
      if (!zoomNode) {
        zoomNode = document.createElement('style');
        zoomNode.id = 'zhiyu-acceptance-text-zoom';
        document.head.appendChild(zoomNode);
      }
      zoomNode.textContent = zoom === '200' ? zoomCss : '';
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    },
    { rawValue: raw, zoom: cell.zoom, zoomCss: TEXT_ZOOM_CSS },
  );
  if (options.waitForSurface) {
    await page.waitForFunction(
      (surface) => {
        const panel = document.getElementById('project-assistant');
        return panel?.dataset.phase === 'open' && panel.dataset.surface === surface;
      },
      expectedAssistantSurface(cell.width, cell.style),
    );
  }
}

async function captureScreenshot(page, name, fullPage = true) {
  const file = join(screenshotDir, `${name}.png`);
  try {
    await page.screenshot({ path: file, fullPage });
  } catch {
    // A crashed page cannot always be captured; the failure report still
    // records the exact cell and type.
  }
  return file;
}

async function sweepState(page, state, pageErrors) {
  if (!shouldRun(state.id)) return;
  const started = Date.now();
  let sampled = 0;
  const screenshots = [];
  const failuresBefore = pageErrors.length;
  for (const width of ACCEPTANCE_WIDTHS) {
    const height = width <= 412 ? 844 : 900;
    try {
      await page.setViewportSize({ width, height });
      if (state.kind === 'assistant') {
        await page.waitForFunction(
          (surface) => {
            const panel = document.getElementById('project-assistant');
            return panel?.dataset.phase === 'open' && panel.dataset.surface === surface;
          },
          expectedAssistantSurface(width, 'md3'),
        );
      }
      const samples = await page.evaluate(
        async ({ variants, zoomCss, check }) => {
          const results = [];
          const root = document.documentElement;
          let zoomNode = document.getElementById('zhiyu-acceptance-text-zoom');
          if (!zoomNode) {
            zoomNode = document.createElement('style');
            zoomNode.id = 'zhiyu-acceptance-text-zoom';
            document.head.appendChild(zoomNode);
          }
          for (const variant of variants) {
            const raw = JSON.stringify({
              version: 2,
              style: variant.style,
              theme: variant.theme,
              motion: variant.motion,
            });
            localStorage.setItem('zhiyu:appearance', raw);
            window.dispatchEvent(
              new StorageEvent('storage', {
                key: 'zhiyu:appearance',
                newValue: raw,
              }),
            );
            zoomNode.textContent = variant.zoom === '200' ? zoomCss : '';
            for (let attempt = 0; attempt < 12; attempt += 1) {
              await new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(resolve)),
              );
              const rootReady =
                root.dataset.style === variant.style &&
                root.dataset.theme === variant.theme &&
                root.dataset.motion === variant.motion;
              const reader = document.querySelector('.reading');
              const readerReady =
                !check.readerSync ||
                (reader?.dataset.style === variant.style &&
                  reader.dataset.theme === variant.theme &&
                  reader.dataset.motion === variant.motion);
              if (rootReady && readerReady) break;
            }
            const baseVariant =
              variant.style === 'md3' &&
              variant.theme === 'light' &&
              variant.motion === 'standard' &&
              variant.zoom === 'normal';
            if (check.animationScope) {
              const nodes =
                check.animationScope === 'dialog'
                  ? [...document.querySelectorAll('dialog[open]')]
                  : check.animationScope === 'readerPanel'
                    ? [...document.querySelectorAll('.reader-panel[data-panel-state="open"]')]
                    : [...document.querySelectorAll('#project-assistant')];
              await Promise.all(
                nodes
                  .flatMap((node) => node.getAnimations())
                  .filter((animation) => {
                    const timing = animation.effect?.getTiming?.();
                    return timing?.iterations !== Infinity;
                  })
                  .map((animation) => animation.finished.catch(() => {})),
              );
              await new Promise((resolve) => requestAnimationFrame(resolve));
            }
            const metrics = window.__zhiyuAcceptanceAudit.collect({
              ...check,
              testAssistantBackgroundFocus: baseVariant,
            });
            results.push({ variant, metrics, baseVariant });
          }
          return results;
        },
        {
          variants: cells
            .filter((cell) => cell.width === width)
            .map(({ width: _width, height: _height, label: _label, ...variant }) => variant),
          zoomCss: TEXT_ZOOM_CSS,
          check: {
            ...state.check,
            animationScope:
              state.kind === 'dialog'
                ? 'dialog'
                : state.kind === 'assistant'
                  ? 'assistant'
                  : state.id === 'reader-panel'
                    ? 'readerPanel'
                  : null,
            readerSync: state.kind === 'reader',
          },
        },
      );
      for (const sample of samples) {
        const cell = cells.find((item) => item.id === sample.variant.id);
        assert.ok(cell, `找不到验收单元格 ${sample.variant.id}`);
        try {
          assertCellMetrics(state, { cell, ...sample });
        } catch (error) {
          await setCell(page, cell, { waitForSurface: state.kind === 'assistant' });
          const shot = await captureScreenshot(
            page,
            `failure-${state.id}-${cell.id}`,
            state.kind !== 'reader',
          );
          report.failure = {
            state: state.id,
            screen: state.screen,
            context: state.state,
            cell,
            type: error instanceof Error ? error.message : String(error),
            screenshot: shot,
            at: new Date().toISOString(),
          };
          flushReport();
          throw error;
        }
        sampled += 1;
      }
    } catch (error) {
      if (!report.failure) {
        report.failure = {
          state: state.id,
          screen: state.screen,
          context: state.state,
          type: error instanceof Error ? error.message : String(error),
          at: new Date().toISOString(),
        };
      }
      throw error;
    }
  }

  // Keep human-reviewable screenshots at both ends of the visual matrix
  // without creating thousands of near-duplicate PNGs.
  for (const cellId of [
    '390-md3-light-standard-normal',
    '1440-winui-dark-reduced-200',
  ]) {
    const cell = cells.find((item) => item.id === cellId);
    await setCell(page, cell, { waitForSurface: state.kind === 'assistant' });
    screenshots.push(
      await captureScreenshot(
        page,
        `${state.id}--${cell.id}`,
        state.kind !== 'reader',
      ),
    );
  }
  // Leave the page at the canonical setup cell for the next state.
  const baseCell = cells.find((item) => item.id === '1440-winui-light-standard-normal');
  await setCell(page, baseCell, { waitForSurface: state.kind === 'assistant' });

  const newErrors = pageErrors.slice(failuresBefore);
  if (newErrors.length) {
    throw new Error(
      describeAcceptanceFailure({
        screen: state.screen,
        state: state.state,
        cell: baseCell,
        type: '页面运行错误',
        detail: newErrors.join(' | '),
      }),
    );
  }
  report.states.push({
    id: state.id,
    screen: state.screen,
    state: state.state,
    description: state.description,
    kind: state.kind ?? 'page',
    cellsChecked: sampled,
    coverage: {
      widths: ACCEPTANCE_WIDTHS,
      styles: ['md3', 'winui'],
      themes: ['light', 'dark'],
      motions: ['standard', 'reduced'],
      zooms: ['normal', '200'],
    },
    screenshots: screenshots.map((file) => file.slice(outDir.length + 1)),
    durationMs: Date.now() - started,
  });
  flushReport();
  console.log(
    `[matrix] ${state.id}: ${sampled} cells passed (${Date.now() - started}ms)`,
  );
}

async function setHooks(page, patch) {
  await page.evaluate((value) => {
    Object.assign(window.__zhiyuRepositoryHooks, value);
  }, patch);
}

async function releaseHold(page, operation) {
  await page.evaluate((name) => {
    window.__zhiyuAcceptanceRelease(name);
  }, operation);
}

async function waitDialogClosed(dialog) {
  await dialog.waitFor({ state: 'hidden' });
  await dialog.page().waitForFunction(() => !document.querySelector('dialog[open]'));
}

function button(page, name) {
  return page.getByRole('button', { name, exact: true });
}

async function createProject(page, title) {
  await button(page, '新建项目').first().click();
  const dialog = page.getByRole('dialog', { name: '新建项目' });
  await dialog.getByLabel('项目名称').fill(title);
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await waitDialogClosed(dialog);
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
}

async function enterProject(page, title) {
  await page.getByRole('button', { name: title, exact: true }).click();
  await page.waitForURL(/\/project\/[^/]+$/);
  return decodeURIComponent(new URL(page.url()).pathname.split('/')[2]);
}

async function openTab(page, name) {
  await page.getByRole('tab', { name, exact: true }).click();
}

function outlineNode(page, title, depth) {
  return page
    .locator(`.outline-node[data-depth="${depth}"]`)
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) })
    .first();
}

async function createChapter(page, title, parentNode) {
  const trigger = parentNode
    ? parentNode.locator(':scope > .outline-chapter-row').getByRole('button', { name: '添加子章节', exact: true })
    : page.getByRole('button', { name: '新建章节', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: parentNode ? '新建子章节' : '新建章节' });
  await dialog.getByLabel('章节名称').fill(title);
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await waitDialogClosed(dialog);
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
}

async function createTask(page, chapterNode, kind, title, range) {
  await chapterNode
    .locator(':scope > .outline-chapter-row')
    .getByRole('button', { name: '添加任务点', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: '新建任务点' });
  if (kind !== 'material') {
    await dialog
      .getByRole('radio', {
        name: new RegExp(`${kind === 'deck' ? '牌组' : '测验'}任务点`),
      })
      .check();
  }
  await dialog
    .getByLabel(
      kind === 'material' ? '资料任务名称' : kind === 'deck' ? '牌组名称' : '测验名称',
    )
    .fill(title);
  if (kind === 'material') {
    await dialog.getByLabel('引用资料（必填）').selectOption({ label: '验收讲义.pdf' });
    await dialog.getByLabel('学习范围').fill(range);
  }
  await dialog.getByRole('button', { name: '创建', exact: true }).click();
  await waitDialogClosed(dialog);
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
}

async function addCard(page, front, back) {
  const deckAdd = page.getByRole('button', {
    name: /^在牌组「核心牌组」中新增卡片$/,
  });
  if (await deckAdd.count()) {
    await deckAdd.click();
  } else {
    await page.getByRole('button', { name: '新增卡片', exact: true }).click();
  }
  const dialog = page.getByRole('dialog', { name: '新增卡片' });
  await dialog.getByLabel('正面').fill(front);
  await dialog.getByLabel('背面').fill(back);
  await dialog.getByRole('button', { name: '新增', exact: true }).click();
  await waitDialogClosed(dialog);
}

async function ensureReaderChrome(page) {
  const state = await page.evaluate(() => document.querySelector('.reading')?.dataset.chrome);
  if (state === 'visible') return;
  await page.locator('.reader-stage').click({ position: { x: 24, y: 24 } }).catch(() => {});
  await page.waitForFunction(
    () => document.querySelector('.reading')?.dataset.chrome === 'visible',
  );
}

async function addQuizQuestion(page, card, question) {
  await card.getByRole('button', { name: '添加题目', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '新增题目' });
  await dialog.getByLabel('题型', { exact: true }).selectOption(question.type);
  await dialog.getByLabel('题干', { exact: true }).fill(question.prompt);
  for (const [index, option] of question.options.entries()) {
    const letter = String.fromCharCode(65 + index);
    if (question.type !== 'boolean' && index >= 2) {
      await dialog.getByRole('button', { name: '添加选项', exact: true }).click();
    }
    if (question.type !== 'boolean') {
      await dialog.getByLabel(`选项 ${letter}`, { exact: true }).fill(option);
    }
    if (question.correct.includes(index)) {
      await dialog
        .getByRole(question.type === 'multiple' ? 'checkbox' : 'radio', {
          name: `正确答案 ${letter}`,
          exact: true,
        })
        .check();
    }
  }
  await dialog.getByLabel('解析', { exact: true }).fill(question.explanation);
  await dialog.getByRole('button', { name: '保存题目', exact: true }).click();
  await waitDialogClosed(dialog);
}

function state(definition) {
  return {
    kind: 'page',
    check: {},
    primary: undefined,
    ...definition,
  };
}

async function runMatrix() {
  const mock = createMockAi();
  const mockUrl = await mock.start();
  const browser = await chromium.launch({
    channel: process.env.ZHIYU_BROWSER_CHANNEL ?? 'chromium',
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    acceptDownloads: true,
  });
  await context.addInitScript(installAcceptanceRuntime);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const nativeDialogs = [];
  page.on('dialog', (dialog) => {
    nativeDialogs.push(dialog.message());
    void dialog.dismiss();
  });
  const baseCell = cells.find((cell) => cell.id === '1440-winui-light-standard-normal');

  try {
    // ---------------------------------------------------------------------
    // Empty project states (the projects overview and an empty project home).
    // ---------------------------------------------------------------------
    await page.goto(origin);
    await page.getByText('暂无项目', { exact: true }).waitFor();
    await sweepState(
      page,
      state({
        id: 'projects-empty',
        screen: '项目总览',
        state: '空态',
        description: '无项目时的唯一主操作、空态说明与响应式网格。',
        primary: 1,
        check: {
          headings: ['项目'],
          texts: ['暂无项目'],
          selectors: [{ selector: '.projects-grid', exact: 0 }],
        },
      }),
      pageErrors,
    );

    await createProject(page, '空白项目');
    await enterProject(page, '空白项目');
    await page.getByRole('heading', { name: '从第一步开始搭建学习路径', exact: true }).waitFor();
    await sweepState(
      page,
      state({
        id: 'home-empty',
        screen: '项目首页',
        state: '空态',
        description: '没有章节、资料与任务点时的三条起步路径。',
        primary: 1,
        workspaceSemantics: true,
        check: {
          headings: ['从第一步开始搭建学习路径'],
          texts: ['先建立章节，再导入资料并添加任务点'],
          selectors: [
            { selector: '.next-task-card', exact: 0 },
            { selector: '.home-state-card', exact: 1 },
          ],
        },
      }),
      pageErrors,
    );

    // ---------------------------------------------------------------------
    // Seed the main learning workspace through the real product UI.
    // ---------------------------------------------------------------------
    await page.getByRole('link', { name: '项目', exact: true }).click();
    await page.getByRole('heading', { name: '项目', exact: true }).waitFor();
    await createProject(page, '验收主项目');
    const projectId = await enterProject(page, '验收主项目');
    await page.getByRole('heading', { name: '从第一步开始搭建学习路径', exact: true }).waitFor();

    await page.getByRole('button', { name: '导入资料', exact: true }).click();
    await page.waitForURL(new RegExp(`/project/${projectId}/sources$`));
    await page.getByRole('heading', { name: '还没有学习资料', exact: true }).waitFor();

    const lecturePdf = buildPdf([
      'Acceptance Page One',
      'Acceptance Page Two',
      'Acceptance Page Three',
      'Acceptance Page Four',
      'Acceptance Page Five',
      'Acceptance Page Six',
    ]);
    await setHooks(page, { hold: { cover: true } });
    await page.locator('#source-import-input').setInputFiles({
      name: '验收讲义.pdf',
      mimeType: 'application/pdf',
      buffer: lecturePdf,
    });
    const lectureRow = page
      .locator('.source-row')
      .filter({ has: page.getByText('验收讲义.pdf', { exact: true }) });
    await lectureRow.waitFor();
    await lectureRow.locator('.source-cover-skeleton').waitFor();
    await sweepState(
      page,
      state({
        id: 'sources-placeholder',
        screen: '资料',
        state: '封面占位/生成中',
        description: '资料行已可读，封面骨架等待真实后台任务完成。',
        primary: 1,
        check: {
          headings: ['资料清单'],
          texts: ['验收讲义.pdf'],
          selectors: [
            { selector: '.source-row', exact: 1 },
            { selector: '.source-cover-skeleton', exact: 1 },
          ],
        },
      }),
      pageErrors,
    );
    await releaseHold(page, 'cover');
    await lectureRow.locator('.source-cover-ready img').waitFor({ timeout: 30000 });
    await lectureRow.getByText('6 页', { exact: false }).waitFor();

    await setHooks(page, { hold: { importSource: true } });
    await page.locator('#source-import-input').setInputFiles({
      name: '验收视频.webm',
      mimeType: 'video/webm',
      buffer: VIDEO_WEBM,
    });
    await page.locator('.source-import-progress').waitFor();
    await sweepState(
      page,
      state({
        id: 'sources-loading',
        screen: '资料',
        state: '导入加载/busy',
        description: '导入期间的进度、禁用重复提交与已有资料保留。',
        primary: 1,
        check: {
          headings: ['资料清单'],
          texts: ['正在导入 1 / 1', '验收视频.webm'],
          selectors: [
            { selector: '.source-import-progress', exact: 1 },
            { selector: '.source-row', min: 1 },
          ],
        },
      }),
      pageErrors,
    );
    await releaseHold(page, 'importSource');
    await page
      .locator('.source-row')
      .filter({ has: page.getByText('验收视频.webm', { exact: true }) })
      .waitFor();

    await page.locator('#source-import-input').setInputFiles({
      name: '损坏讲义.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('not-a-pdf-acceptance-fixture'),
    });
    const brokenRow = page
      .locator('.source-row')
      .filter({ has: page.getByText('损坏讲义.pdf', { exact: true }) });
    await brokenRow.waitFor();
    await brokenRow.getByText('封面生成失败', { exact: true }).waitFor();
    await sweepState(
      page,
      state({
        id: 'sources-error',
        screen: '资料',
        state: '封面失败/错误不误报',
        description: '坏文件的封面失败与原位重试可见，同时有效资料保持可用。',
        primary: 1,
        check: {
          headings: ['资料清单'],
          texts: ['损坏讲义.pdf', '封面生成失败', '验收讲义.pdf'],
          selectors: [
            { selector: '.source-row', exact: 3 },
            { selector: 'button[aria-label="重试生成《损坏讲义.pdf》"]', exact: 1 },
          ],
        },
      }),
      pageErrors,
    );
    await sweepState(
      page,
      state({
        id: 'sources-data',
        screen: '资料',
        state: '有数据',
        description: 'PDF、视频与失败封面三类真实资料行。',
        primary: 1,
        check: {
          headings: ['资料清单'],
          texts: ['验收讲义.pdf', '验收视频.webm', '损坏讲义.pdf'],
          selectors: [
            { selector: '.source-row', exact: 3 },
            { selector: 'button[aria-label="阅读《验收讲义.pdf》"]', exact: 1 },
            { selector: 'button[aria-label="播放《验收视频.webm》"]', exact: 1 },
          ],
        },
      }),
      pageErrors,
    );

    // Outline tree, collapse, and reorder.
    await openTab(page, '目录');
    await page.waitForURL(new RegExp(`/project/${projectId}/outline$`));
    await page.getByRole('heading', { name: '学习目录还是空的', exact: true }).waitFor();
    await createChapter(page, '第一章 向量');
    await createChapter(page, '1.1 子空间', outlineNode(page, '第一章 向量', 1));
    await createChapter(page, '基与维数', outlineNode(page, '1.1 子空间', 2));
    await createChapter(page, '第二章 矩阵');
    await createChapter(page, '第三章 概率');
    await createTask(page, outlineNode(page, '第一章 向量', 1), 'material', '阅读讲义', '2-5');
    await createTask(page, outlineNode(page, '第一章 向量', 1), 'deck', '核心牌组');
    await createTask(page, outlineNode(page, '第一章 向量', 1), 'quiz', '综合测验');
    await page.getByRole('heading', { name: '阅读讲义', exact: true }).waitFor();
    await sweepState(
      page,
      state({
        id: 'outline-tree',
        screen: '目录',
        state: '三级树/有数据',
        description: '三级嵌套、编号、三类任务点摘要与唯一下一步。',
        primary: 1,
        workspaceSemantics: true,
        check: {
          headings: ['第一章 向量', '1.1 子空间', '基与维数', '第二章 矩阵', '第三章 概率'],
          texts: ['1.1.1', '阅读讲义', '核心牌组', '综合测验', '待学习'],
          selectors: [
            { selector: '.outline-tree[aria-label="学习目录树"]', exact: 1 },
            { selector: '.outline-node[data-depth="3"]', exact: 1 },
            { selector: '.outline-task', exact: 3 },
          ],
        },
      }),
      pageErrors,
    );
    const collapse = page.getByRole('button', { name: '收起章节「第一章 向量」', exact: true });
    await collapse.click();
    await page.waitForFunction(() => {
      const branch = [...document.querySelectorAll('.outline-node[data-depth="1"]')]
        .find((node) => node.querySelector('h3')?.textContent?.includes('第一章 向量'))
        ?.querySelector(':scope > .outline-branch');
      return branch?.getAttribute('data-collapsed') === 'true' && branch.hasAttribute('inert');
    });
    await sweepState(
      page,
      state({
        id: 'outline-collapsed',
        screen: '目录',
        state: '折叠',
        description: '折叠分支 inert、焦点仍在标题按钮、编号仍可读。',
        primary: 1,
        workspaceSemantics: true,
        check: {
          headings: ['第一章 向量', '第二章 矩阵'],
          selectors: [
            { selector: 'button[aria-label="展开章节「第一章 向量」"][aria-expanded="false"]', exact: 1 },
            { selector: '.outline-branch[data-collapsed="true"]', exact: 1, visible: false },
            { selector: '.outline-branch[data-collapsed="true"][inert]', exact: 1, visible: false },
          ],
        },
      }),
      pageErrors,
    );
    await page.getByRole('button', { name: '展开章节「第一章 向量」', exact: true }).click();
    await page.waitForFunction(
      () => document.querySelector('.outline-branch[data-collapsed="true"]') === null,
    );
    await page.getByRole('button', { name: '下移章节「第二章 矩阵」', exact: true }).click();
    await page.waitForFunction(() => {
      const roots = [...document.querySelectorAll('.outline-node[data-depth="1"] > .outline-chapter-row h3')].map(
        (node) => node.textContent?.trim(),
      );
      return roots[0] === '第一章 向量' && roots[1] === '第三章 概率' && roots[2] === '第二章 矩阵';
    });
    await page.waitForFunction(
      () => document.querySelector('.outline-node[data-flash="true"]') === null,
      null,
      { timeout: 4000 },
    );
    await sweepState(
      page,
      state({
        id: 'outline-reordered',
        screen: '目录',
        state: '重排后',
        description: '真实顺序落位后重排结果、编号与焦点入口保持稳定。',
        primary: 1,
        workspaceSemantics: true,
        check: {
          headings: ['第一章 向量', '第三章 概率', '第二章 矩阵'],
          texts: ['第三章 概率', '第二章 矩阵'],
          selectors: [{ selector: '.outline-node[data-depth="1"]', exact: 3 }],
        },
      }),
      pageErrors,
    );

    // Cards: empty, due, suspended, and card dialog.
    await openTab(page, '更多');
    await page.locator('[data-entry="cards"]').click();
    await page.waitForURL(new RegExp(`/project/${projectId}/cards$`));
    await page.getByRole('heading', { name: '按牌组整理，再专注复习', exact: true }).waitFor();
    await sweepState(
      page,
      state({
        id: 'cards-empty',
        screen: '卡片',
        state: '空牌组',
        description: '空牌组仍显示对象摘要和直接创建入口。',
        primary: 1,
        workspaceSemantics: true,
        check: {
          headings: ['按牌组整理，再专注复习', '核心牌组'],
          texts: ['这个牌组还没有卡片'],
          selectors: [{ selector: '.cards-row', exact: 0 }],
        },
      }),
      pageErrors,
    );

    await page.getByRole('button', { name: '新增卡片', exact: true }).click();
    const cardDialog = page.getByRole('dialog', { name: '新增卡片' });
    await cardDialog.waitFor();
    await sweepState(
      page,
      state({
        id: 'dialog-card',
        screen: '卡片',
        state: '新增卡片弹窗/底部表单',
        description: '卡片新增弹窗在圆润窄屏为底部表单，其余居中。',
        kind: 'dialog',
        dialogTitle: '新增卡片',
        check: {
          headings: ['新增卡片'],
          selectors: [{ selector: 'dialog[open]', exact: 1 }],
        },
      }),
      pageErrors,
    );
    await cardDialog.getByRole('button', { name: '取消', exact: true }).click();
    await waitDialogClosed(cardDialog);

    await addCard(page, '二分查找的时间复杂度是多少？', '最坏情况下是 O(log n)。');
    await addCard(page, '稳定排序会改变相等元素吗？', '不会改变相等元素的相对顺序。');
    await addCard(page, '堆是稳定的排序吗？', '不是。');
    await sweepState(
      page,
      state({
        id: 'cards-due',
        screen: '卡片',
        state: '有到期卡片',
        description: '到期卡片驱动的唯一主操作、卡片状态与摘要。',
        primary: 1,
        workspaceSemantics: true,
        check: {
          headings: ['按牌组整理，再专注复习', '核心牌组'],
          texts: ['开始复习', '新卡片', '二分查找的时间复杂度是多少？'],
          selectors: [{ selector: '.cards-row', exact: 3 }],
        },
      }),
      pageErrors,
    );
    await page.getByRole('button', { name: '暂停卡片「二分查找的时间复杂度是多少？」', exact: true }).click();
    await page
      .locator('.cards-row')
      .filter({ has: page.getByText('二分查找的时间复杂度是多少？', { exact: true }) })
      .getByText('已暂停', { exact: true })
      .waitFor();
    await sweepState(
      page,
      state({
        id: 'cards-suspended',
        screen: '卡片',
        state: '含暂停卡片',
        description: '暂停卡片以文字状态区分，不影响剩余到期卡片。',
        primary: 1,
        workspaceSemantics: true,
        check: {
          headings: ['按牌组整理，再专注复习', '核心牌组'],
          texts: ['已暂停', '开始复习'],
          selectors: [
            { selector: '.cards-row[data-status="suspended"]', exact: 1 },
            { selector: '.cards-row', exact: 3 },
          ],
        },
      }),
      pageErrors,
    );

    // Focused review: front, answer/rating, failure, completion.
    await page.getByRole('button', { name: '开始复习', exact: true }).click();
    await page.getByRole('button', { name: '显示答案', exact: true }).waitFor();
    await sweepState(
      page,
      state({
        id: 'review-front',
        screen: '复习',
        state: '正面',
        description: '专注复习隐藏项目壳，题面可读、显示答案可用。',
        primary: 1,
        check: {
          headings: ['验收主项目'],
          texts: ['核心牌组', '显示答案'],
          selectors: [
            { selector: '.workspace-tabs', exact: 0 },
            { selector: '.review-card-question', exact: 1 },
            { selector: '.review-card-answer', exact: 0 },
          ],
        },
      }),
      pageErrors,
    );
    await page.getByRole('button', { name: '显示答案', exact: true }).click();
    await page.locator('.review-rating-grid').waitFor();
    await sweepState(
      page,
      state({
        id: 'review-answer',
        screen: '复习',
        state: '答案与评分',
        description: '答案与四档评分同时可读、同帧可聚焦和操作。',
        primary: 1,
        check: {
          headings: ['验收主项目'],
          texts: ['核心牌组', '重来', '良好'],
          selectors: [
            { selector: '.review-card-answer', exact: 1 },
            { selector: '.review-rating-grid button', exact: 4 },
          ],
        },
      }),
      pageErrors,
    );
    await setHooks(page, { failOnce: 'reviewCard', failMessage: '评分写入验收失败' });
    await page.locator('.review-rating-grid button').first().click();
    await page.getByText(/评分写入验收失败。当前卡片和答案已保留/).waitFor();
    await sweepState(
      page,
      state({
        id: 'review-failure',
        screen: '复习',
        state: '评分失败保留重试',
        description: '失败不推进、不关闭，保留当前卡和答案。',
        primary: 1,
        check: {
          headings: ['验收主项目'],
          texts: ['核心牌组', '评分写入验收失败。当前卡片和答案已保留', '重试保存'],
          selectors: [
            { selector: '.review-save-error[role="alert"]', exact: 1 },
            { selector: '.review-card-answer', exact: 1 },
          ],
        },
      }),
      pageErrors,
    );
    await page.getByRole('button', { name: '重试保存', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('.review-card-outgoing'));
    await page.getByRole('button', { name: '显示答案', exact: true }).waitFor();
    await page.getByRole('button', { name: '显示答案', exact: true }).click();
    await page.locator('.review-rating-grid button').first().click();
    await page.getByRole('heading', { name: '本轮复习完成', exact: true }).waitFor();
    await sweepState(
      page,
      state({
        id: 'review-complete',
        screen: '复习',
        state: '本轮完成',
        description: '完成摘要、真实数量和下一步入口。',
        primary: 1,
        check: {
          headings: ['本轮复习完成'],
          texts: ['2 / 2'],
          selectors: [
            { selector: '.review-complete', exact: 1 },
            { selector: '.review-progress[aria-valuenow="2"]', exact: 1 },
          ],
        },
      }),
      pageErrors,
    );
    await page.getByRole('button', { name: '返回卡片页', exact: true }).click();
    await page.waitForURL(new RegExp(`/project/${projectId}/cards$`));

    // Quizzes: answering, missing, failed submit, result, history, dialog.
    await openTab(page, '更多');
    await page.locator('[data-entry="quizzes"]').click();
    await page.waitForURL(new RegExp(`/project/${projectId}/quizzes$`));
    await page.getByRole('heading', { name: '项目测验', exact: true }).waitFor();
    const quizCard = page
      .locator('.quiz-card')
      .filter({ has: page.getByRole('heading', { name: '综合测验', exact: true }) });
    await addQuizQuestion(page, quizCard, {
      type: 'single',
      prompt: '1 + 1 等于多少？',
      options: ['1', '2'],
      correct: [1],
      explanation: '1 加 1 等于 2。',
    });
    await addQuizQuestion(page, quizCard, {
      type: 'boolean',
      prompt: '0 是偶数。',
      options: ['正确', '错误'],
      correct: [0],
      explanation: '0 可以写成 2 × 0，所以是偶数。',
    });
    await quizCard.getByText('2 道题 · 单选 1 · 判断 1', { exact: true }).waitFor();
    await quizCard.getByRole('button', { name: '添加题目', exact: true }).click();
    const questionDialog = page.getByRole('dialog', { name: '新增题目' });
    await questionDialog.waitFor();
    await sweepState(
      page,
      state({
        id: 'dialog-question',
        screen: '测验',
        state: '新增题目弹窗/底部表单',
        description: '题目编辑弹窗在圆润窄屏为底部表单，其余居中。',
        kind: 'dialog',
        dialogTitle: '新增题目',
        check: {
          headings: ['新增题目'],
          selectors: [{ selector: 'dialog[open]', exact: 1 }],
        },
      }),
      pageErrors,
    );
    await questionDialog.getByRole('button', { name: '取消', exact: true }).click();
    await waitDialogClosed(questionDialog);

    await quizCard.getByRole('button', { name: '开始作答', exact: true }).click();
    await page.getByText('专注作答', { exact: true }).waitFor();
    await sweepState(
      page,
      state({
        id: 'quiz-answering',
        screen: '测验',
        state: '作答中',
        description: '提交前不渲染答案、解析或结果，原生单选语义可用。',
        primary: 1,
        check: {
          headings: ['综合测验'],
          texts: ['1 + 1 等于多少？', '0 是偶数。', '提交答案'],
          absent: ['正确答案：', '1 加 1 等于 2。'],
          selectors: [
            { selector: '.workspace-tabs', exact: 0 },
            { selector: '.quiz-question-card', exact: 2 },
            { selector: '.quiz-result-card', exact: 0 },
          ],
        },
      }),
      pageErrors,
    );
    await page.getByRole('button', { name: '提交答案', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: '还有 2 道题未作答' }).waitFor();
    await page.locator('.quiz-question-card[data-pulse="true"]').waitFor();
    await sweepState(
      page,
      state({
        id: 'quiz-missing',
        screen: '测验',
        state: '漏答引导',
        description: '漏答提示、题号高亮与首个漏题聚焦保持可操作。',
        primary: 1,
        check: {
          headings: ['综合测验'],
          texts: ['还有 2 道题未作答'],
          selectors: [
            { selector: '.quiz-question-card[data-invalid="true"]', exact: 2 },
            { selector: '.quiz-question-card[data-pulse="true"]', exact: 1 },
          ],
        },
      }),
      pageErrors,
    );
    await page.getByRole('radio', { name: /^第 1 题A：1$/ }).check();
    await page.getByRole('radio', { name: /^第 2 题B：错误$/ }).check();
    await setHooks(page, { failOnce: 'submitQuiz', failMessage: '判分写入验收失败' });
    await page.getByRole('button', { name: '提交答案', exact: true }).click();
    await page.locator('.quiz-submit-error').filter({ hasText: '判分写入验收失败' }).waitFor();
    await sweepState(
      page,
      state({
        id: 'quiz-error',
        screen: '测验',
        state: '提交失败保留答案',
        description: '提交失败保留全部答案、不切结果，并允许原位重试。',
        primary: 1,
        check: {
          headings: ['综合测验'],
          texts: ['判分写入验收失败', '重试提交'],
          selectors: [
            { selector: '.quiz-submit-error[role="alert"]', exact: 1 },
            { selector: '.quiz-result-card', exact: 0 },
          ],
        },
      }),
      pageErrors,
    );
    await page.getByRole('button', { name: '重试提交', exact: true }).click();
    await page.locator('.quiz-result-card').first().waitFor();
    await sweepState(
      page,
      state({
        id: 'quiz-result',
        screen: '测验',
        state: '错误结果与解析',
        description: '得分、逐题对错、正确答案与解析同帧可读。',
        primary: 1,
        check: {
          headings: ['综合测验'],
          texts: ['0 / 2', '错误', '1 加 1 等于 2。', '0 可以写成 2 × 0，所以是偶数。'],
          selectors: [
            { selector: '.quiz-result-card', exact: 2 },
            { selector: '.quiz-result-card[data-correct="false"]', exact: 2 },
          ],
        },
      }),
      pageErrors,
    );
    await page.getByRole('button', { name: '返回测验列表', exact: true }).click();
    await page.getByRole('heading', { name: '项目测验', exact: true }).waitFor();
    const historyCard = page
      .locator('.quiz-card')
      .filter({ has: page.getByRole('heading', { name: '综合测验', exact: true }) });
    await historyCard.getByText('作答历史（1）', { exact: true }).click();
    await sweepState(
      page,
      state({
        id: 'quiz-history',
        screen: '测验',
        state: '作答历史',
        description: '历史记录展示真实次数、最高/最近与错题转卡入口。',
        primary: 1,
        check: {
          headings: ['项目测验', '综合测验'],
          texts: ['第 1 次作答', '最高分', '最近成绩', '错题转卡（2）'],
          selectors: [
            { selector: '.quiz-history-item', exact: 1 },
            { selector: '.quiz-history-list', exact: 1 },
          ],
        },
      }),
      pageErrors,
    );

    // Settings: all five categories, plus storage cleanup and project dialogs.
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const files = await root.getDirectoryHandle('zhiyu-files', { create: true });
      const sources = await files.getDirectoryHandle('sources', { create: true });
      const handle = await sources.getFileHandle('acceptance-orphan', { create: true });
      const writable = await handle.createWritable();
      await writable.write(new Blob(['orphan']));
      await writable.close();
    });
    await page.getByRole('link', { name: '设置', exact: true }).click();
    await page.getByRole('heading', { name: '设置', exact: true }).waitFor();
    await page.getByRole('navigation', { name: '设置分类' }).waitFor();

    for (const category of [
      { id: 'appearance', title: '外观', text: ['界面风格', '主题', '动效', '当前生效结果'] },
      { id: 'reading', title: '阅读偏好', text: ['实时预览', '字体与字号', '间距与版心'] },
      { id: 'models', title: '模型接口', text: ['模型接口列表', '请求方式', '尚未配置模型接口'] },
      { id: 'storage', title: '本地存储', text: ['本地存储概览', '空间分解', '残留数据'] },
      { id: 'about', title: '关于与许可', text: ['知屿', `v${packageVersion}`, '开源许可证'] },
    ]) {
      await page
        .getByRole('navigation', { name: '设置分类' })
        .getByRole('button', { name: category.title, exact: true })
        .click();
      await page.waitForURL(new RegExp(`/settings/${category.id}(?:[?#]|$)`));
      await page
        .locator(`.settings-panel[data-settings-panel="${category.id}"]`)
        .waitFor();
      if (category.id === 'models') {
        await page.getByRole('button', { name: '添加接口', exact: true }).click();
        const providerDialog = page.getByRole('dialog', { name: '添加模型接口' });
        await providerDialog.getByLabel('接口名称').fill('Mock 验收模型');
        await providerDialog.getByLabel('厂商类型').selectOption('openai');
        await providerDialog.getByLabel('基础地址').fill(`${mockUrl}/v1`);
        await providerDialog.getByLabel('模型名称').fill('mock-model');
        await providerDialog.getByLabel('API 密钥').fill('test-key');
        await providerDialog.getByRole('button', { name: '添加接口', exact: true }).click();
        await waitDialogClosed(providerDialog);
        await page.getByText('模型接口已添加', { exact: true }).waitFor();
        await page.getByRole('radio', { name: '浏览器直连', exact: true }).click();
        await page.getByText('已切换为浏览器直连模式', { exact: true }).waitFor();
        category.text = ['模型接口列表', '请求方式', 'Mock 验收模型', '浏览器直连'];
      }
      await sweepState(
        page,
        state({
          id: `settings-${category.id}`,
          screen: '设置',
          state: `${category.title}分类`,
          description: `${category.title}的真实数据、语义层级与 960px 双栏/窄屏切换。`,
          settingsCategory: category.id,
          check: {
            texts: category.text,
            selectors: [
              { selector: `.settings-panel[data-settings-panel="${category.id}"]`, exact: 1 },
            ],
          },
        }),
        pageErrors,
      );
      if (category.id === 'storage') {
        await page.getByRole('button', { name: '清理残留', exact: true }).click();
        const cleanupDialog = page.getByRole('dialog', { name: '清理存储残留' });
        await cleanupDialog.waitFor();
        await sweepState(
          page,
          state({
            id: 'dialog-storage-cleanup',
            screen: '设置',
            state: '清理确认弹窗',
            description: '清理残留确认与真实计数，不误报成功。',
            kind: 'dialog',
            dialogTitle: '清理存储残留',
            check: {
              headings: ['清理存储残留'],
              texts: ['残留', '清理'],
              selectors: [{ selector: 'dialog[open]', exact: 1 }],
            },
          }),
          pageErrors,
        );
        await cleanupDialog.getByRole('button', { name: '取消', exact: true }).click();
        await waitDialogClosed(cleanupDialog);
      }
    }

    // Project-level dialogs and project overview with real data.
    await page.getByRole('link', { name: '项目', exact: true }).click();
    await page.getByRole('heading', { name: '项目', exact: true }).waitFor();
    await sweepState(
      page,
      state({
        id: 'projects-populated',
        screen: '项目总览',
        state: '有数据',
        description: '两张真实项目卡的网格、摘要与低权重管理动作。',
        primary: 1,
        check: {
          headings: ['项目', '验收主项目', '空白项目'],
          texts: ['验收主项目', '空白项目', '资料 3', '章节 5'],
          selectors: [{ selector: '.project-card', exact: 2 }],
        },
      }),
      pageErrors,
    );
    await page.getByRole('button', { name: '新建项目', exact: true }).click();
    const createDialog = page.getByRole('dialog', { name: '新建项目' });
    await createDialog.waitFor();
    await sweepState(
      page,
      state({
        id: 'dialog-project-create',
        screen: '项目',
        state: '新建项目弹窗/底部表单',
        description: '新建项目弹窗在圆润窄屏为底部表单，其余居中。',
        kind: 'dialog',
        dialogTitle: '新建项目',
        check: {
          headings: ['新建项目'],
          selectors: [{ selector: 'dialog[open]', exact: 1 }],
        },
      }),
      pageErrors,
    );
    await createDialog.getByRole('button', { name: '取消', exact: true }).click();
    await waitDialogClosed(createDialog);

    await enterProject(page, '验收主项目');
    await page.getByRole('heading', { name: '项目进度', exact: true }).waitFor();
    await sweepState(
      page,
      state({
        id: 'home-active',
        screen: '项目首页',
        state: '进行中',
        description: '真实进度、唯一醒目的下一项任务与最近活动。',
        primary: 1,
        workspaceSemantics: true,
        check: {
          headings: ['项目进度', '最近活动', '阅读讲义'],
          texts: ['阅读讲义', '已完成 1 / 3'],
          selectors: [
            { selector: '.next-task-card', exact: 1 },
            { selector: '.tide[role="progressbar"]', min: 1 },
          ],
        },
      }),
      pageErrors,
    );
    await page.getByRole('button', { name: '项目设置', exact: true }).click();
    const projectSettings = page.getByRole('dialog', { name: '项目设置' });
    await projectSettings.waitFor();
    await sweepState(
      page,
      state({
        id: 'dialog-project-settings',
        screen: '项目',
        state: '项目设置弹窗/底部表单',
        description: '项目名称、五类统计和三档权限说明的共享弹窗。',
        kind: 'dialog',
        dialogTitle: '项目设置',
        check: {
          headings: ['项目设置'],
          texts: ['项目名称', 'AI 权限模式'],
          selectors: [{ selector: 'dialog[open]', exact: 1 }],
        },
      }),
      pageErrors,
    );
    await projectSettings.getByRole('button', { name: '完成', exact: true }).click();
    await waitDialogClosed(projectSettings);

    await openTab(page, '更多');
    await page.locator('[data-entry="sources"]').click();
    await page.waitForURL(new RegExp(`/project/${projectId}/sources$`));
    await page.getByRole('heading', { name: '资料清单', exact: true }).waitFor();
    await page.getByRole('button', { name: '移除《损坏讲义.pdf》', exact: true }).click();
    const sourceDialog = page.getByRole('dialog', { name: '移除资料' });
    await sourceDialog.waitFor();
    await sweepState(
      page,
      state({
        id: 'dialog-source-delete',
        screen: '资料',
        state: '移除确认弹窗/底部表单',
        description: '移除资料的级联后果、必勾选确认与底部表单/居中形态。',
        kind: 'dialog',
        dialogTitle: '移除资料',
        check: {
          headings: ['移除资料'],
          texts: ['损坏讲义.pdf', '我已了解'],
          selectors: [{ selector: 'dialog[open]', exact: 1 }],
        },
      }),
      pageErrors,
    );
    await sourceDialog.getByRole('button', { name: '取消', exact: true }).click();
    await waitDialogClosed(sourceDialog);

    // Reader shell, panel, and video shell.
    await page.getByRole('button', { name: '阅读《验收讲义.pdf》', exact: true }).click();
    await page.locator('.reading[data-kind="pdf"]').waitFor({ timeout: 30000 });
    await page.locator('.reading .textLayer').getByText('Acceptance Page One', { exact: true }).waitFor();
    await ensureReaderChrome(page);
    await sweepState(
      page,
      state({
        id: 'reader-pdf',
        screen: '阅读器',
        state: 'PDF 外壳',
        description: 'PDF 阅读器外壳消费同一组语义色、字体、圆角、动效与真实文档。',
        kind: 'reader',
        readerKind: 'pdf',
        check: {
          selectors: [{ selector: '.reading .pdf-page', min: 1 }],
        },
      }),
      pageErrors,
    );
    await ensureReaderChrome(page);
    const readerNav = page.locator('.reading button[aria-label="阅读导航"]');
    await readerNav.click();
    await page.locator('.reader-panel[data-reader-panel="nav"][data-panel-state="open"]').waitFor();
    await sweepState(
      page,
      state({
        id: 'reader-panel',
        screen: '阅读器',
        state: '导航面板',
        description: '宽屏停靠、圆润窄屏底部抽屉、紧凑窄屏侧边模态与焦点约束。',
        kind: 'reader',
        readerKind: 'pdf',
        check: {
          selectors: [
            { selector: '.reader-panel[data-reader-panel="nav"][data-panel-state="open"]', exact: 1 },
            { selector: '.reader-panel[data-reader-panel="nav"] button[aria-label="关闭阅读导航"]', exact: 1 },
          ],
        },
      }),
      pageErrors,
    );
    await page.getByRole('button', { name: '关闭阅读导航', exact: true }).click();
    await page
      .locator('.reader-panel[data-reader-panel="nav"]')
      .waitFor({ state: 'hidden', timeout: 5000 });
    await ensureReaderChrome(page);
    await page.getByRole('button', { name: '退出阅读', exact: true }).click();
    await page.locator('.reading').waitFor({ state: 'detached', timeout: 20000 });

    await page.getByRole('button', { name: '播放《验收视频.webm》', exact: true }).click();
    await page.locator('.reading[data-kind="video"]').waitFor({ timeout: 30000 });
    await page.waitForFunction(() => {
      const video = document.querySelector('.reading video');
      return Boolean(video && video.controls && video.readyState >= 1);
    });
    await sweepState(
      page,
      state({
        id: 'video-shell',
        screen: '视频',
        state: '视频外壳/控制层',
        description: '视频外壳、原生 controls 与字幕/播放列表控制层的共享令牌和动效。',
        kind: 'reader',
        readerKind: 'video',
        check: {
          selectors: [
            { selector: '.reading video', exact: 1 },
            { selector: '.reader-video-bar', exact: 1 },
          ],
          texts: ['验收视频.webm'],
        },
      }),
      pageErrors,
    );
    await page.getByRole('button', { name: '退出阅读', exact: true }).click();
    await page.locator('.reading').waitFor({ state: 'detached', timeout: 20000 });

    // AI workbench: empty, conversation, pending confirmation, and request error.
    await openTab(page, '首页').catch(async () => {
      await page.getByRole('link', { name: '项目', exact: true }).click();
      await page.getByRole('button', { name: '验收主项目', exact: true }).click();
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'AI 助手', exact: true }).click();
    const assistant = page.locator('#project-assistant');
    await assistant.waitFor();
    await page.waitForFunction(() => {
      const panel = document.getElementById('project-assistant');
      return panel?.open && panel.dataset.surface === 'fullscreen' && panel.dataset.phase === 'open';
    });
    await sweepState(
      page,
      state({
        id: 'ai-empty',
        screen: 'AI 助手',
        state: '空态/三种空间态',
        description: '空对话唯一入口，并在矩阵宽度上切换全屏、模态抽屉与非模态停靠。',
        kind: 'assistant',
        check: {
          texts: ['开始与 AI 协作', '按资料生成目录'],
          selectors: [
            { selector: '#project-assistant .assistant-empty', exact: 1 },
            { selector: '#project-assistant [role="log"]', exact: 1 },
            { selector: '#project-assistant .assistant-scrim', min: 0 },
          ],
        },
      }),
      pageErrors,
    );
    // Return to a docked width for message composition.
    await setCell(page, baseCell, { waitForSurface: true });
    const composer = assistant.getByLabel('给 AI 助手发消息', { exact: true });
    mock.push(JSON.stringify({ reply: '验收对话已记录', operations: [] }));
    await composer.fill('请记录这次验收对话');
    await assistant.getByRole('button', { name: '发送', exact: true }).click();
    await assistant.getByText('验收对话已记录', { exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(
      () => document.getElementById('project-assistant')?.dataset.surface === 'fullscreen',
    );
    await sweepState(
      page,
      state({
        id: 'ai-conversation',
        screen: 'AI 助手',
        state: '有对话/三种空间态',
        description: '用户/助手消息层级、对话日志、输入区和三种空间态。',
        kind: 'assistant',
        check: {
          texts: ['请记录这次验收对话', '验收对话已记录', '逐次确认'],
          selectors: [
            { selector: '#project-assistant .assistant-message[data-role="user"]', exact: 1 },
            { selector: '#project-assistant .assistant-message[data-role="assistant"]', min: 1 },
          ],
        },
      }),
      pageErrors,
    );

    await setCell(page, baseCell, { waitForSurface: true });
    mock.push((request) => {
      const system = request?.messages?.find((message) => message.role === 'system')?.content ?? '';
      const match = /第三章 概率［章节 id: ([A-Za-z0-9-]+)］/.exec(system);
      assert.ok(match, 'AI 系统提示缺少待确认章节 id');
      return JSON.stringify({
        reply: '需要确认删除',
        operations: [{ type: 'chapter.delete', chapterId: match[1] }],
      });
    });
    await composer.fill('删除第三章但先保留为待确认');
    await assistant.getByRole('button', { name: '发送', exact: true }).click();
    const pending = assistant.getByRole('group', { name: '待确认的项目操作' });
    await pending.waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(
      () => document.getElementById('project-assistant')?.dataset.surface === 'fullscreen',
    );
    await sweepState(
      page,
      state({
        id: 'ai-pending',
        screen: 'AI 助手',
        state: '待确认/三种空间态',
        description: '危险操作待确认卡与确认/取消原地更新，不误执行。',
        kind: 'assistant',
        check: {
          texts: ['待确认的项目操作', '确认并继续', '取消剩余操作'],
          selectors: [
            { selector: '#project-assistant [role="group"][aria-label="待确认的项目操作"]', exact: 1 },
          ],
        },
      }),
      pageErrors,
    );
    await setCell(page, baseCell, { waitForSurface: true });
    await pending.getByRole('button', { name: '取消剩余操作', exact: true }).click();
    await pending.waitFor({ state: 'hidden' });

    mock.push(() => {
      throw new Error('acceptance mock network down');
    });
    await composer.fill('请求失败时保留草稿');
    await assistant.getByRole('button', { name: '发送', exact: true }).click();
    await assistant.getByRole('alert').filter({ hasText: /acceptance mock network down|请求未完成/ }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(
      () => document.getElementById('project-assistant')?.dataset.surface === 'fullscreen',
    );
    await sweepState(
      page,
      state({
        id: 'ai-error',
        screen: 'AI 助手',
        state: '请求失败保留草稿/三种空间态',
        description: '请求失败在面板内说明原因、不伪造写入且保留输入草稿。',
        kind: 'assistant',
        check: {
          texts: ['发送'],
          selectors: [
            { selector: '#project-assistant [role="alert"]', min: 1 },
            { selector: '#project-assistant textarea', exact: 1 },
          ],
        },
      }),
      pageErrors,
    );
    const draft = await composer.inputValue();
    assert.equal(draft, '请求失败时保留草稿', 'AI 请求失败必须保留输入草稿');
    await setCell(page, baseCell, { waitForSurface: true });
    await assistant.getByRole('button', { name: '关闭 AI 助手', exact: true }).click();
    await page.waitForFunction(() => !document.getElementById('project-assistant')?.open);

    // A separate completed project proves the completed home state.
    await page.getByRole('link', { name: '项目', exact: true }).click();
    await page.getByRole('heading', { name: '项目', exact: true }).waitFor();
    await createProject(page, '完成项目');
    const completeId = await enterProject(page, '完成项目');
    await openTab(page, '目录');
    await createChapter(page, '完成章节');
    await createTask(page, outlineNode(page, '完成章节', 1), 'quiz', '完成测验');
    await openTab(page, '更多');
    await page.locator('[data-entry="quizzes"]').click();
    await page.waitForURL(new RegExp(`/project/${completeId}/quizzes$`));
    const completeQuizCard = page
      .locator('.quiz-card')
      .filter({ has: page.getByRole('heading', { name: '完成测验', exact: true }) });
    await addQuizQuestion(page, completeQuizCard, {
      type: 'boolean',
      prompt: '验收完成题：0 是偶数。',
      options: ['正确', '错误'],
      correct: [0],
      explanation: '0 是偶数。',
    });
    await completeQuizCard.getByRole('button', { name: '开始作答', exact: true }).click();
    await page.locator('.quiz-answer-option input[type="radio"]').first().check();
    await page.getByRole('button', { name: '提交答案', exact: true }).click();
    await page.locator('.quiz-result-card').first().waitFor();
    await page.getByRole('button', { name: '返回测验列表', exact: true }).click();
    await openTab(page, '首页');
    await page.getByRole('heading', { name: '本项目的任务点已全部完成', exact: true }).waitFor();
    await sweepState(
      page,
      state({
        id: 'home-complete',
        screen: '项目首页',
        state: '完成',
        description: '全部任务点完成态、完成提示与下一步。',
        primary: 1,
        workspaceSemantics: true,
        check: {
          headings: ['本项目的任务点已全部完成'],
          texts: ['返回目录'],
          selectors: [{ selector: '.home-state-card.is-complete', exact: 1 }],
        },
      }),
      pageErrors,
    );

    assert.deepEqual(nativeDialogs, [], '验收流程不能触发浏览器原生 dialog');
    assert.deepEqual(pageErrors, [], `页面运行错误：${pageErrors.join('\n')}`);
  } finally {
    await browser.close();
    await mock.close();
  }
}

try {
  await runMatrix();
  report.finishedAt = new Date().toISOString();
  report.status = 'passed';
  flushReport();
  console.log(
    `Web 验收矩阵通过：${report.states.length} 个状态 × ${cells.length} 个单元格`,
  );
} catch (error) {
  report.finishedAt = new Date().toISOString();
  report.status = 'failed';
  flushReport();
  console.error(
    report.failure?.type ??
      (error instanceof Error ? error.message : String(error)),
  );
  process.exitCode = 1;
}
