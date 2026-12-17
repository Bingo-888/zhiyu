import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assistantLayout,
  designTokenCss,
  navigationLayout,
  styleTokens,
} from '../dist/index.js';

function webLayout(width: number, style: 'md3' | 'winui', measuredNavigationWidth?: number) {
  return assistantLayout('web', width, style, measuredNavigationWidth);
}

test('AI 助手空间态按实际可用宽度、平台导轨与风格判定', () => {
  assert.equal(webLayout(390, 'md3').surface, 'fullscreen');
  assert.equal(webLayout(720, 'md3').surface, 'modal');
  assert.equal(webLayout(900, 'winui').surface, 'modal');
  assert.equal(webLayout(1100, 'md3').surface, 'modal');
  assert.equal(webLayout(1280, 'winui').surface, 'modal');
  assert.equal(webLayout(1440, 'md3').surface, 'docked');
  assert.equal(webLayout(1440, 'winui').surface, 'docked');

  // 圆润的页边距与栏间距更大，因此停靠阈值略高于紧凑。
  assert.equal(webLayout(1431, 'md3').surface, 'modal');
  assert.equal(webLayout(1432, 'md3').surface, 'docked');
  assert.equal(webLayout(1419, 'winui').surface, 'modal');
  assert.equal(webLayout(1420, 'winui').surface, 'docked');
});

test('停靠时右侧工作栏约 420px，主内容可读宽度保持约 700px 以上', () => {
  const rounded = webLayout(1440, 'md3');
  assert.equal(rounded.surface, 'docked');
  assert.equal(rounded.panelWidth, 420);
  assert.ok(rounded.mainWidth >= 700, `圆润 1440 主列仅 ${rounded.mainWidth}px`);

  const compact = webLayout(1440, 'winui');
  assert.equal(compact.surface, 'docked');
  assert.equal(compact.panelWidth, 420);
  assert.ok(compact.mainWidth >= 700, `紧凑 1440 主列仅 ${compact.mainWidth}px`);
});

test('平台骨架与实测导航宽度参与判定', () => {
  assert.equal(assistantLayout('windows', 1280, 'winui').surface, 'modal');
  assert.equal(assistantLayout('windows', 1440, 'winui').surface, 'docked');
  assert.equal(assistantLayout('android', 1280, 'md3').surface, 'docked');
  assert.equal(assistantLayout('android', 1100, 'md3').surface, 'modal');
  assert.equal(
    navigationLayout('windows', 1440).width,
    248,
    'Windows 1440 使用展开侧栏，不能误按窄导轨计算',
  );

  // Web 传入从 DOM 测得的真实导航宽度；超过阈值才停靠。
  assert.equal(webLayout(1440, 'winui', 48).surface, 'docked');
  assert.equal(webLayout(1440, 'winui', 248).surface, 'docked');
  assert.equal(webLayout(1420, 'winui', 248).surface, 'docked');
  assert.equal(webLayout(1419, 'winui', 248).surface, 'modal');
  assert.equal(
    webLayout(1440, 'winui', 400).surface,
    'modal',
    '实测导航占用更大时主内容不足 700px，应退回模态',
  );
});

test('共享令牌导出助手工作栏尺寸，供 Web CSS 与原生布局消费', () => {
  assert.equal(styleTokens.md3.assistant.width, 420);
  assert.equal(styleTokens.md3.assistant.minMainWidth, 700);
  assert.equal(styleTokens.md3.assistant.fullscreenBreakpoint, 720);
  assert.ok(styleTokens.md3.assistant.gap > styleTokens.winui.assistant.gap);
  assert.ok(styleTokens.md3.assistant.pageInset > styleTokens.winui.assistant.pageInset);

  const css = designTokenCss();
  for (const name of [
    '--assistant-width',
    '--assistant-min-main-width',
    '--assistant-gap',
    '--assistant-page-inset',
    '--assistant-fullscreen-breakpoint',
  ]) {
    assert.ok(css.includes(`${name}:`), `缺少 CSS 变量 ${name}`);
  }
});
