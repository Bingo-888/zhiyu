import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { colors, contrastRatio, motionTokens, space, styleTokens } from '@zhiyu/design';
import {
  normalizeSettingsCategory,
  resolveSettingsView,
  settingsBackAction,
  settingsTransitionDirection,
} from '@zhiyu/storage';
import {
  SETTINGS_TRANSITION_SETTLE_GRACE_MS,
  settingsTransitionPlan,
} from '../src/settings-transition.ts';
import { navigationGlyphColor } from '../src/navigation-presentation.ts';
import { settingsCategoryPresentation } from '../src/settings-presentation.ts';

test('原生设置窄屏二级分类返回 Hub，分类状态跨断点保留', () => {
  const selected = normalizeSettingsCategory('reading');
  assert.equal(selected, 'reading');
  assert.equal(resolveSettingsView(390, selected).layout, 'spoke');
  assert.equal(resolveSettingsView(960, selected).layout, 'master-detail');
  assert.equal(resolveSettingsView(960, selected).activeCategory, 'reading');
  assert.equal(settingsBackAction(390, selected), 'hub');
  assert.equal(settingsBackAction(960, selected), 'exit');
  assert.equal(settingsTransitionDirection('', selected), 'forward');
  assert.equal(settingsTransitionDirection(selected, ''), 'back');
});

test('原生设置过渡只移动可见内容，并在动画未推进时由独立兜底归位', () => {
  const standard = motionTokens('md3', 'standard');
  assert.deepEqual(settingsTransitionPlan('forward', 'md3', 'standard'), {
    translateX: standard.offsets.medium,
    duration: standard.durations.enter,
    fallbackDelayMs: standard.durations.enter + SETTINGS_TRANSITION_SETTLE_GRACE_MS,
    curve: standard.curves.decelerate,
  });
  assert.ok(settingsTransitionPlan('forward', 'md3', 'standard').translateX > 0);
  assert.ok(settingsTransitionPlan('back', 'md3', 'standard').translateX < 0);
  assert.deepEqual(settingsTransitionPlan('none', 'md3', 'standard'), {
    translateX: 0,
    duration: 0,
    fallbackDelayMs: 0,
    curve: null,
  });
  assert.deepEqual(settingsTransitionPlan('forward', 'winui', 'reduced'), {
    translateX: 0,
    duration: 0,
    fallbackDelayMs: 0,
    curve: null,
  });

  const source = readFileSync(
    new URL('../src/settings-section.tsx', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(source, /\bopacity\b/);
  assert.match(source, /translateX\.setValue\(plan\.translateX\)/);
  assert.match(
    source,
    /setTimeout\(\(\) => \{[\s\S]*?translateX\.stopAnimation\(\);[\s\S]*?translateX\.setValue\(0\);[\s\S]*?\}, plan\.fallbackDelayMs\);/,
  );
  assert.match(
    source,
    /return \(\) => \{[\s\S]*?clearTimeout\(settle\);[\s\S]*?animation\.stop\(\);[\s\S]*?translateX\.setValue\(0\);/,
  );
});

test('原生关于页读取的发布版本与仓库发布元数据一致', () => {
  const readVersion = (path: URL) =>
    JSON.parse(readFileSync(path, 'utf8')).version as string;
  assert.equal(
    readVersion(new URL('../package.json', import.meta.url)),
    readVersion(new URL('../../../package.json', import.meta.url)),
  );
});

test('原生设置分类使用有界圆角、足够留白且不画行内强调条', () => {
  for (const style of ['md3', 'winui'] as const) {
    const presentation = settingsCategoryPresentation(style);
    const tokens = styleTokens[style];
    assert.equal(presentation.radius, tokens.radii.control);
    assert.equal(presentation.inlineIndicator, 'none');
    assert.ok(presentation.paddingHorizontal >= presentation.radius);
    assert.equal(presentation.paddingHorizontal, space.md);
    assert.equal(presentation.paddingVertical, space.sm);
    assert.equal(presentation.gap, space.xxs);
    if (style === 'md3') assert.ok(presentation.radius < tokens.radii.navItem);
  }

  const settingsSource = readFileSync(new URL('../src/settings-section.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(settingsSource, /localStyles\.navBar|radii\.navItem/);
  assert.match(settingsSource, /settingsCategoryPresentation\(appearanceStyle\)/);
});

test('原生主导航图标直接使用满足对比度的语义前景色', () => {
  for (const scheme of ['light', 'dark'] as const) {
    const palette = colors[scheme];
    for (const selected of [false, true]) {
      const foreground = navigationGlyphColor(palette, selected);
      const backgrounds = selected ? [palette.nav, palette.accentSoft] : [palette.nav];
      for (const background of backgrounds) {
        const ratio = contrastRatio(foreground, background);
        assert.ok(ratio >= 4.5, `${scheme}/${selected ? 'selected' : 'idle'} icon ${foreground} on ${background}: ${ratio}`);
      }
    }
  }

  const navigationSource = readFileSync(new URL('../src/navigation.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(navigationSource, /\btintColor\b|projects\.png|settings\.png/);
  assert.match(navigationSource, /navigationGlyphColor\(colors, current\)/);
  assert.match(navigationSource, /<NavigationGlyph/);
});
