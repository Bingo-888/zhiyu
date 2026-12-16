import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { navigationLayout } from '@zhiyu/design';
import { resolveSettingsView } from '@zhiyu/storage';
import {
  VIEWPORT_MEASURE_TOLERANCE_PX,
  nextMeasuredViewport,
  resolveAppViewport,
} from '../src/viewport.ts';

test('Windows 使用根布局实测尺寸，测量前与其他平台保留窗口尺寸回退', () => {
  const fallback = { width: 976, height: 700 };
  const measured800 = { width: 800, height: 700 };
  const measuredMax = { width: 1936, height: 1009 };

  assert.equal(resolveAppViewport('windows', fallback, null), fallback);
  assert.equal(resolveAppViewport('windows', fallback, measured800), measured800);
  assert.equal(resolveAppViewport('android', fallback, measured800), fallback);
  assert.equal(resolveAppViewport('web', fallback, measured800), fallback);

  assert.equal(navigationLayout('windows', measured800.width).skeleton, 'compactRail');
  assert.equal(navigationLayout('windows', measuredMax.width).skeleton, 'expandedSidebar');
  assert.equal(resolveSettingsView(measured800.width, 'appearance').layout, 'spoke');
  assert.equal(resolveSettingsView(measuredMax.width, 'appearance').layout, 'master-detail');
});

test('视口测量在容差内返回原引用，忽略无效尺寸', () => {
  const current = { width: 800, height: 700 };
  assert.equal(
    nextMeasuredViewport(current, {
      width: 800 + VIEWPORT_MEASURE_TOLERANCE_PX,
      height: 700 - VIEWPORT_MEASURE_TOLERANCE_PX,
    }),
    current,
  );
  assert.equal(nextMeasuredViewport(current, { width: 0, height: 700 }), current);

  const changed = nextMeasuredViewport(current, { width: 801, height: 700 });
  assert.deepEqual(changed, { width: 801, height: 700 });
  assert.notEqual(changed, current);
});

test('App 根 View 在 Windows 通过 onLayout 驱动统一视口尺寸', () => {
  const source = readFileSync(new URL('../src/app.tsx', import.meta.url), 'utf8');
  assert.match(source, /useWindowDimensions\(\)/);
  assert.doesNotMatch(source, /const \{ width, height \} = useWindowDimensions\(\)/);
  assert.match(source, /useState<ViewportSize \| null>\(null\)/);
  assert.match(source, /resolveAppViewport\(platform, windowViewport, measuredViewport\)/);
  assert.match(source, /Platform\.OS !== 'windows'/);
  assert.match(source, /nextMeasuredViewport\(current,/);
  assert.match(
    source,
    /<View\s+style=\{\[styles\.fill, \{ backgroundColor: colors\.canvas \}\]\}\s+onLayout=\{handleRootLayout\}/,
  );
});
