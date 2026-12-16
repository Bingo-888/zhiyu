import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { motionTokens } from '@zhiyu/design';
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
