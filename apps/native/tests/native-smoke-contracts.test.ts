import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const android = readFileSync(
  new URL('../../../scripts/smoke-native-android.py', import.meta.url),
  'utf8',
);
const windows = readFileSync(
  new URL('../../../scripts/smoke-native-windows.ps1', import.meta.url),
  'utf8',
);

test('Android 冒烟按 dp 密度换算并稳定重试空名称提交', () => {
  assert.match(android, /def dpi_to_scale\(density_dpi\):/);
  assert.match(android, /def px_to_dp\(pixels, density_scale\):/);
  assert.match(android, /width_dp = px_to_dp\(width, dpi_to_scale\(density\)\)/);
  assert.doesNotMatch(android, /round\(width \/ density\)/);
  assert.match(android, /tap_expect\('创建', '请输入项目名称'\)/);
  const tapExpect = android.slice(
    android.indexOf('def tap_expect('),
    android.indexOf('def write_pdf('),
  );
  assert.match(tapExpect, /tap_stable\(label\)/);
});

test('Windows 冒烟序列化 UIA 边界时安全处理 Infinity/NaN', () => {
  assert.match(windows, /function Format-UiCoordinate/);
  assert.match(windows, /\[double\]::IsPositiveInfinity/);
  assert.match(windows, /function Test-UiRectFinite/);
  const tree = windows.slice(
    windows.indexOf('function Save-WindowTree'),
    windows.indexOf('function Save-WindowScreenshot'),
  );
  assert.match(tree, /\(Format-UiRect \$rect\)/);
  assert.doesNotMatch(tree, /\[int\]\$rect/);
  assert.doesNotMatch(tree, /\{3\},\{4\},\{5\},\{6\}/);
});
