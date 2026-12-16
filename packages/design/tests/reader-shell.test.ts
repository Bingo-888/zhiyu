import assert from 'node:assert/strict';
import test from 'node:test';
import {
  notices,
  readerFullscreenCapability,
  readerPageTurnMotion,
  readerPanelFocusPolicy,
  readerPanelPresentation,
  scopedDesignTokenCss,
} from '../dist/index.js';

test('阅读器反馈与提示定时共用设计令牌', () => {
  assert.ok(notices.toastVisibleMs >= 2000);
  assert.ok(notices.feedbackVisibleMs > 0);
  assert.ok(notices.feedbackErrorVisibleMs >= notices.feedbackVisibleMs);
});

test('阅读面板在宽屏为侧栏，圆润窄屏为底部抽屉，紧凑窄屏为侧边抽屉', () => {
  const roundedSheet = readerPanelPresentation('md3', 390, 'left');
  assert.equal(roundedSheet.mode, 'sheet');
  assert.equal(roundedSheet.edge, 'bottom');
  assert.equal(roundedSheet.modal, true);
  assert.equal(roundedSheet.scrim, true);
  assert.equal(roundedSheet.role, 'dialog');
  assert.equal(roundedSheet.safeArea, 'bottom');

  const roundedModal = readerPanelPresentation('md3', 720, 'right');
  assert.equal(roundedModal.mode, 'modal');
  assert.equal(roundedModal.edge, 'right');
  assert.equal(roundedModal.modal, true);
  assert.equal(roundedModal.safeArea, 'all');

  const roundedOverlay = readerPanelPresentation('md3', 900, 'left');
  assert.equal(roundedOverlay.mode, 'docked');
  assert.equal(roundedOverlay.edge, 'left');
  assert.equal(roundedOverlay.modal, true, '未固定的宽屏侧栏是带遮罩的覆盖面板');
  assert.equal(roundedOverlay.scrim, true);
  assert.equal(roundedOverlay.role, 'dialog');
  assert.equal(roundedOverlay.safeArea, 'sides');

  const roundedPinned = readerPanelPresentation('md3', 900, 'left', true);
  assert.equal(roundedPinned.mode, 'docked');
  assert.equal(roundedPinned.modal, false);
  assert.equal(roundedPinned.scrim, false);
  assert.equal(roundedPinned.role, 'complementary');

  const compactDraft = readerPanelPresentation('winui', 390, 'left');
  assert.equal(compactDraft.mode, 'modal');
  assert.equal(compactDraft.edge, 'left');
  assert.equal(compactDraft.modal, true, '紧凑风格窄屏使用侧边抽屉');
  assert.equal(compactDraft.safeArea, 'all');

  const compactOverlay = readerPanelPresentation('winui', 900, 'right');
  assert.equal(compactOverlay.mode, 'docked');
  assert.equal(compactOverlay.modal, true);
  assert.equal(compactOverlay.role, 'dialog');
  const compactPinned = readerPanelPresentation('winui', 900, 'right', true);
  assert.equal(compactPinned.mode, 'docked');
  assert.equal(compactPinned.role, 'complementary');
});

test('面板焦点策略与模态、遮罩和角色保持一致', () => {
  const drawer = readerPanelPresentation('md3', 390, 'left');
  assert.deepEqual(readerPanelFocusPolicy(drawer, false), {
    trapFocus: true,
    isolateBackground: true,
    restoreFocus: 'always',
  });

  const pinned = readerPanelPresentation('winui', 1440, 'right', true);
  assert.equal(pinned.modal, false);
  assert.deepEqual(readerPanelFocusPolicy(pinned, true), {
    trapFocus: false,
    isolateBackground: false,
    restoreFocus: 'if-contained',
  });
  const unpinned = readerPanelPresentation('winui', 1440, 'right');
  assert.equal(unpinned.modal, true);
  assert.equal(unpinned.scrim, true);
  assert.equal(unpinned.role, 'dialog');
  assert.deepEqual(readerPanelFocusPolicy(unpinned, false), {
    trapFocus: true,
    isolateBackground: true,
    restoreFocus: 'always',
  });
});

test('翻页动画由阅读偏好与有效减弱共同决定', () => {
  assert.deepEqual(readerPageTurnMotion('slide', 'standard'), {
    mode: 'slide',
    reason: 'enabled',
  });
  assert.deepEqual(readerPageTurnMotion('slide', 'reduced'), {
    mode: 'none',
    reason: 'appearance-reduced',
  });
  assert.deepEqual(readerPageTurnMotion('none', 'standard'), {
    mode: 'none',
    reason: 'disabled',
  });
  assert.deepEqual(readerPageTurnMotion('none', 'reduced'), {
    mode: 'none',
    reason: 'disabled',
  });
});

test('全屏能力优先原生/沉浸能力，并明确降级或不可用原因', () => {
  assert.deepEqual(
    readerFullscreenCapability({ nativeFullscreen: true, nativeImmersive: true, pseudoFullscreen: true }),
    { supported: true, mode: 'native', reason: '' },
  );
  assert.deepEqual(
    readerFullscreenCapability({ nativeFullscreen: false, nativeImmersive: true, pseudoFullscreen: true }),
    { supported: true, mode: 'immersive', reason: '' },
  );
  const pseudo = readerFullscreenCapability({
    nativeFullscreen: false,
    nativeImmersive: false,
    pseudoFullscreen: true,
  });
  assert.equal(pseudo.supported, true);
  assert.equal(pseudo.mode, 'pseudo');
  assert.match(pseudo.reason, /应用内全屏/);

  const unsupported = readerFullscreenCapability({
    nativeFullscreen: false,
    nativeImmersive: false,
    pseudoFullscreen: false,
  });
  assert.equal(unsupported.supported, false);
  assert.equal(unsupported.mode, 'unsupported');
  assert.match(unsupported.reason, /不支持全屏/);
});

test('阅读器作用域令牌输出语义色、风格圆角与减弱动效清零规则', () => {
  const css = scopedDesignTokenCss('.reading');
  for (const name of [
    '--color-surface',
    '--color-ink',
    '--color-accent',
    '--radius-card',
    '--reader-panel-width',
    '--motion-duration-enter',
  ]) {
    assert.ok(css.includes(`${name}:`), `缺少阅读器令牌 ${name}`);
  }
  assert.match(css, /\.reading\[data-style='md3'\]\[data-theme='dark'\]/);
  assert.match(css, /\.reading\[data-motion='reduced'\]/);
  assert.match(
    css,
    /\.reading\[data-style='md3'\]\[data-theme='dark'\]\[data-motion='reduced'\]/,
    '减弱变量选择器必须覆盖风格+主题组合，避免被更高特异性的标准变量覆盖',
  );
  assert.match(css, /\.reading\[data-motion='reduced'\] \*/);
  assert.match(css, /animation: none !important/);
  assert.match(css, /--motion-duration-enter: 0ms/);
});
