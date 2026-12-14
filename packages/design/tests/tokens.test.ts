import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  colors,
  contrastRatio,
  controlFeedback,
  designTokenCss,
  dialogPlacement,
  layout,
  motionTokens,
  navigationLayout,
  notices,
  resolveDesignTokens,
  rippleGeometry,
  spacing,
  staggerDelay,
  styleTokens,
  typography,
} from '../dist/index.js';

const schemes = ['light', 'dark'] as const;
const styles = ['md3', 'winui'] as const;

test('语义令牌在每个风格与明暗组合下完整', () => {
  for (const style of styles) {
    for (const scheme of schemes) {
      const tokens = resolveDesignTokens(style, scheme);
      assert.equal(tokens.style, style);
      assert.equal(tokens.scheme, scheme);
      assert.equal(tokens.label, style === 'md3' ? '圆润' : '紧凑');
      for (const value of Object.values(tokens.colors)) {
        assert.equal(typeof value, 'string');
        assert.ok(value.length > 0, `${style}/${scheme} 颜色令牌不能为空`);
      }
      assert.ok(tokens.radii.card > 0);
      assert.ok(tokens.radii.control > 0);
      assert.ok(tokens.elevation.card.length > 0);
      assert.ok(tokens.elevation.raised.length > 0);
      assert.ok(tokens.elevation.overlay.length > 0);
      assert.ok(tokens.nativeElevation.overlay.elevation > tokens.nativeElevation.raised.elevation);
    }
  }
  // 四级表面与品牌参考色。
  assert.equal(colors.light.canvas, '#E9EFEA');
  assert.equal(colors.light.nav, '#DEE8E1');
  assert.equal(colors.light.surface, '#FCFEFB');
  assert.equal(colors.light.inset, '#E1EAE4');
  assert.equal(colors.light.accent, '#116B58');
  assert.equal(colors.light.buoy, '#A64325');
  assert.equal(colors.dark.canvas, '#0B1714');
  assert.equal(colors.dark.accent, '#7AD9BD');
  assert.equal(colors.dark.buoy, '#FF9C7C');
  // 平台默认蓝/紫不再是应用主色。
  for (const scheme of schemes) {
    for (const value of [colors[scheme].accent, colors[scheme].accentSoft]) {
      assert.ok(!/^#(005fb8|60cdff|b3261e|d0bcff|6750a4)/i.test(value), `不应沿用平台默认色 ${value}`);
    }
  }
});

test('字体、间距与圆角角色符合 0.6.1 规格', () => {
  assert.deepEqual(typography.display, { size: 34, lineHeight: 42, weight: 700 });
  assert.deepEqual(typography.displaySmall, { size: 28, lineHeight: 36, weight: 700 });
  assert.deepEqual(typography.pageTitle, { size: 24, lineHeight: 32, weight: 600 });
  assert.deepEqual(typography.section, { size: 20, lineHeight: 28, weight: 600 });
  assert.deepEqual(typography.cardTitle, { size: 16, lineHeight: 24, weight: 600 });
  assert.deepEqual(typography.body, { size: 15, lineHeight: 24, weight: 400 });
  assert.deepEqual(typography.label, { size: 13, lineHeight: 20, weight: 600 });
  assert.deepEqual(typography.meta, { size: 12, lineHeight: 18, weight: 500 });
  assert.deepEqual([...spacing], [4, 8, 12, 16, 20, 24, 32, 40, 48, 64]);
  assert.equal(styleTokens.md3.label, '圆润');
  assert.equal(styleTokens.winui.label, '紧凑');
  assert.deepEqual(styleTokens.md3.radii, { card: 20, inset: 14, control: 14, pill: 999, navItem: 999 });
  assert.deepEqual(styleTokens.winui.radii, { card: 8, inset: 6, control: 6, pill: 4, navItem: 6 });
  assert.equal(styleTokens.md3.selection.kind, 'pill');
  assert.equal(styleTokens.winui.selection.kind, 'bar');
  assert.equal(styleTokens.winui.selection.barWidth, 3);
});

test('标准动效语义计时按风格取值，减弱模式清零时长、位移与缩放', () => {
  assert.deepEqual(motionTokens('md3', 'standard').durations, {
    response: 90,
    state: 160,
    enter: 260,
    exit: 180,
    spatial: 340,
    stagger: 35,
    ripple: 420,
  });
  assert.deepEqual(motionTokens('winui', 'standard').durations, {
    response: 70,
    state: 120,
    enter: 200,
    exit: 140,
    spatial: 260,
    stagger: 24,
    ripple: 0,
  });
  assert.deepEqual(motionTokens('md3', 'standard').offsets, { small: 4, medium: 10, large: 20 });
  assert.deepEqual(motionTokens('winui', 'standard').offsets, { small: 2, medium: 6, large: 10 });
  assert.match(motionTokens('md3', 'standard').easings.spring, /1\.15/);
  assert.doesNotMatch(motionTokens('winui', 'standard').easings.spring, /1\.15/);

  for (const style of styles) {
    const reduced = motionTokens(style, 'reduced');
    assert.equal(reduced.reduced, true);
    assert.deepEqual(Object.values(reduced.durations), [0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(reduced.offsets, { small: 0, medium: 0, large: 0 });
    assert.deepEqual(reduced.scales, { pressButton: 1, pressIcon: 1, enter: 1, exit: 1 });
  }
});

test('控件反馈：圆润有涟漪、紧凑无涟漪但有按压缩放与 3px 强调条', () => {
  const rounded = controlFeedback('md3', 'standard');
  assert.equal(rounded.ripple, true);
  assert.equal(rounded.pressScale, 1);
  assert.equal(rounded.selection.kind, 'pill');
  assert.equal(rounded.duration, 90);

  const compactButton = controlFeedback('winui', 'standard', 'button');
  assert.equal(compactButton.ripple, false);
  assert.equal(compactButton.pressScale, 0.985);
  assert.equal(compactButton.selection.kind, 'bar');
  assert.equal(compactButton.selection.barWidth, 3);
  assert.equal(compactButton.duration, 70);
  const compactIcon = controlFeedback('winui', 'standard', 'icon');
  assert.equal(compactIcon.pressScale, 0.95);

  for (const style of styles) {
    const reduced = controlFeedback(style, 'reduced');
    assert.equal(reduced.ripple, false);
    assert.equal(reduced.pressScale, 1);
    assert.equal(reduced.duration, 0);
    assert.equal(reduced.selection.kind, styleTokens[style].selection.kind);
  }
});

test('涟漪几何：指针从实际位置扩散，键盘从控件中心扩散并覆盖最远角', () => {
  const rect = { left: 100, top: 50, width: 200, height: 44 };
  const pointer = rippleGeometry(rect, { kind: 'pointer', clientX: 140, clientY: 70 });
  assert.deepEqual({ x: pointer.x, y: pointer.y }, { x: 40, y: 20 });
  assert.equal(pointer.radius, Math.ceil(Math.hypot(Math.max(40, 160), Math.max(20, 24))));
  assert.equal(pointer.size, pointer.radius * 2);

  const keyboard = rippleGeometry(rect, { kind: 'keyboard' });
  assert.deepEqual({ x: keyboard.x, y: keyboard.y }, { x: 100, y: 22 });
  // Default (assistive/click without coordinates) is also the focal centre.
  assert.deepEqual(rippleGeometry(rect), keyboard);

  const clamped = rippleGeometry(rect, { kind: 'pointer', clientX: 1000, clientY: -20 });
  assert.equal(clamped.x, 200);
  assert.equal(clamped.y, 0);
});

test('列表错峰在减弱模式下清零', () => {
  assert.equal(staggerDelay(0, 'md3', 'standard'), 0);
  assert.equal(staggerDelay(3, 'md3', 'standard'), 105);
  assert.equal(staggerDelay(3, 'winui', 'standard'), 72);
  assert.equal(staggerDelay(3, 'md3', 'reduced'), 0);
  assert.equal(staggerDelay(3, 'winui', 'reduced'), 0);
});

test('导航骨架只由平台与视口宽度决定', () => {
  assert.equal(navigationLayout('web', 390).skeleton, 'bottom');
  assert.equal(navigationLayout('web', 390).height, 64);
  assert.equal(navigationLayout('web', 600).skeleton, 'rail');
  assert.equal(navigationLayout('web', 600).width, 88);
  assert.equal(navigationLayout('web', 1007).skeleton, 'rail');
  assert.equal(navigationLayout('web', 1008).skeleton, 'expandedSidebar');
  assert.equal(navigationLayout('web', 1008).width, 248);
  assert.equal(navigationLayout('web', 1440).expanded, true);

  assert.equal(navigationLayout('android', 390).skeleton, 'bottom');
  assert.equal(navigationLayout('android', 390).height, 64);
  assert.equal(navigationLayout('android', 600).skeleton, 'rail');
  assert.equal(navigationLayout('android', 600).width, 88);
  assert.equal(navigationLayout('android', 800).skeleton, 'rail');
  // Windows 窄窗不退回手机底栏。
  assert.equal(navigationLayout('windows', 390).skeleton, 'compactRail');
  assert.equal(navigationLayout('windows', 390).width, 48);
  assert.equal(navigationLayout('windows', 800).skeleton, 'compactRail');
  assert.equal(navigationLayout('windows', 800).width, 48);
  assert.equal(navigationLayout('windows', 1008).skeleton, 'expandedSidebar');
  assert.equal(navigationLayout('windows', 1008).width, 248);
  assert.equal(navigationLayout('windows', 1440).width, 248);

  // 风格令牌不携带导航骨架字段：骨架只能来自平台/视口解析。
  assert.equal('skeleton' in styleTokens.md3, false);
  assert.equal('skeleton' in styleTokens.winui, false);
});

test('模态形态：只有圆润窄屏是底部表单，其余居中', () => {
  assert.equal(dialogPlacement('md3', 390), 'sheet');
  assert.equal(dialogPlacement('md3', 599), 'sheet');
  assert.equal(dialogPlacement('md3', 600), 'centered');
  assert.equal(dialogPlacement('winui', 390), 'centered');
  assert.equal(dialogPlacement('winui', 720), 'centered');
  assert.equal(notices.toastVisibleMs, 4200);
});

type Pair = readonly [string, string, string];
const textPairs = (scheme: 'light' | 'dark'): Pair[] => {
  const c = colors[scheme];
  const pairs: Pair[] = [];
  const surfaces = ['canvas', 'nav', 'surface', 'inset'] as const;
  for (const surface of surfaces) {
    for (const foreground of ['ink', 'inkSecondary', 'inkTertiary', 'accent', 'buoy', 'danger'] as const) {
      pairs.push([`${foreground} on ${surface}`, c[foreground], c[surface]]);
    }
  }
  pairs.push(['ink on accentSoft', c.ink, c.accentSoft]);
  pairs.push(['ink on buoySoft', c.ink, c.buoySoft]);
  pairs.push(['ink on dangerSoft', c.ink, c.dangerSoft]);
  pairs.push(['accent on accentSoft', c.accent, c.accentSoft]);
  pairs.push(['buoy on buoySoft', c.buoy, c.buoySoft]);
  pairs.push(['danger on dangerSoft', c.danger, c.dangerSoft]);
  pairs.push(['onAccent on accent', c.onAccent, c.accent]);
  pairs.push(['onDanger on danger', c.onDanger, c.danger]);
  return pairs;
};

test('实际前景/背景文本组合达到 WCAG AA 4.5:1', () => {
  for (const scheme of schemes) {
    for (const [label, foreground, background] of textPairs(scheme)) {
      const ratio = contrastRatio(foreground, background);
      assert.ok(ratio >= 4.5, `${scheme} ${label}: ${ratio.toFixed(2)} < 4.5`);
    }
  }
});

test('输入框、未选复选框/单选按钮边界与相邻表面至少 3:1', () => {
  for (const scheme of schemes) {
    const c = colors[scheme];
    for (const surface of ['canvas', 'nav', 'surface', 'inset'] as const) {
      const ratio = contrastRatio(c.controlBorder, c[surface]);
      assert.ok(ratio >= 3, `${scheme} controlBorder on ${surface}: ${ratio.toFixed(2)} < 3`);
    }
    // 焦点环以行动色表达，也应满足非文本 3:1。
    for (const surface of ['canvas', 'nav', 'surface', 'inset'] as const) {
      assert.ok(contrastRatio(c.accent, c[surface]) >= 3, `${scheme} focus ring on ${surface}`);
    }
  }
});

test('Web 令牌样式表由共享来源生成并覆盖减弱动效', () => {
  const css = designTokenCss();
  for (const name of [
    '--color-canvas',
    '--color-nav',
    '--color-surface',
    '--color-inset',
    '--color-ink',
    '--color-accent',
    '--color-buoy',
    '--color-danger',
    '--radius-card',
    '--shadow-card',
    '--font-sans',
    '--font-size-display',
    '--space-md',
    '--motion-duration-enter',
    '--motion-duration-exit',
    '--motion-ease-emphasized',
    '--motion-offset-md',
    '--motion-scale-press-button',
    '--nav-web-expanded-width',
  ]) {
    assert.ok(css.includes(`${name}:`), `缺少 CSS 变量 ${name}`);
  }
  assert.ok(css.includes(":root[data-style='md3']"));
  assert.ok(css.includes(":root[data-style='winui']"));
  assert.ok(css.includes(":root[data-theme='dark']"));
  assert.ok(css.includes(":root[data-motion='reduced']"));
  assert.ok(css.includes('animation: none !important'));
  assert.ok(css.includes('transition: none !important'));
  for (const value of [colors.light.canvas, colors.light.accent, colors.dark.canvas, colors.dark.accent]) {
    assert.ok(css.includes(value), `CSS 缺少共享颜色 ${value}`);
  }
});

test('原生启动背景色与共享画布令牌保持一致', () => {
  // The pre-JS startup background is compiled into Kotlin/C++ and cannot import
  // the TS package. This test guards against drift from @zhiyu/design.
  const kotlin = readFileSync(resolve('apps/native/android/app/src/main/java/org/zhiyu/study/AppearancePackage.kt'), 'utf8');
  const cpp = readFileSync(resolve('apps/native/windows/Zhiyu/Zhiyu.cpp'), 'utf8');
  for (const scheme of schemes) {
    const hex = colors[scheme].canvas.slice(1).toLowerCase();
    assert.ok(kotlin.includes(`0xff${hex}.toInt()`), `Android startupBackground 未使用 ${scheme} 画布 ${hex}`);
    const bytes = hex.match(/../g)?.map((part) => `0x${part}`).join(', ');
    assert.ok(cpp.includes(`Color{255, ${bytes}}`), `Windows startupBackground 未使用 ${scheme} 画布 ${hex}`);
  }
});
