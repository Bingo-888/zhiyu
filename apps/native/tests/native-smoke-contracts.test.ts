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

test('Android 冒烟按 dp 密度换算、稳定提交并可靠滚动定位长页面', () => {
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
  assert.match(android, /find_with_scroll\('进入测验'\)/);
  assert.doesNotMatch(android, /\n\s*find\('进入测验'\)/);
  assert.match(android, /def scroll_screen\(direction, xml=None\):/);
  assert.match(android, /def scroll_to_top\(max_swipes=20\):/);
  assert.doesNotMatch(android, /\n\s*find\('界面风格'\)/);
  const appearance = android.slice(
    android.indexOf('def choose_appearance('),
    android.indexOf('original_size ='),
  );
  assert.match(appearance, /scroll_to_top\(\)/);
  assert.match(appearance, /for option in \(theme, style, motion\):/);
  assert.match(appearance, /find_with_scroll\(option\)/);
  assert.match(android, /MORE_PAGE_DESCRIPTION = '资料、抽认卡和测验/);
  assert.doesNotMatch(android, /\n\s*tap\('更多'\)/);
  assert.equal(
    [...android.matchAll(/tap_expect\('更多', MORE_PAGE_DESCRIPTION\)/g)].length,
    2,
  );
});

test('Windows 冒烟安全序列化 UIA 边界并用真实窗口可见性判断控件消失', () => {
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
  assert.match(windows, /public static extern bool IsWindowVisible\(IntPtr hWnd\)/);
  assert.match(windows, /function Get-UiOwnerWindow/);
  assert.match(windows, /RawViewWalker\.GetParent/);
  assert.match(windows, /function Test-UiElementVisible/);
  assert.match(windows, /\[Win32Click\]::IsWindowVisible\(\$handle\)/);
  const sendKeys = windows.slice(
    windows.indexOf('function Send-AppKeys'),
    windows.indexOf('function Wait-ElementFocused'),
  );
  assert.match(sendKeys, /\$Target = \$null/);
  assert.match(sendKeys, /Get-UiOwnerWindow \$Target/);
  assert.match(sendKeys, /\$Target\.SetFocus\(\)/);
  assert.match(sendKeys, /SetForegroundWindow/);
  const gone = windows.slice(
    windows.indexOf('function Wait-ControlGone'),
    windows.indexOf('function Restart-SmokeApp'),
  );
  assert.match(gone, /Test-UiElementVisible \$el/);
  assert.doesNotMatch(gone, /\$el\.Current\.IsOffscreen/);
  const escapeFlow = windows.slice(
    windows.indexOf("Send-AppKeys $app '{ESC}'"),
    windows.indexOf("Set-ProjectName $app '代数'"),
  );
  assert.match(escapeFlow, /Wait-ControlGone \$app '项目名称'/);
  assert.match(escapeFlow, /Assert-Check 'windows-escape-closes-dialog'/);
  assert.match(escapeFlow, /Wait-Control \$app '新建项目'/);
  assert.match(escapeFlow, /Send-AppKeys \$app '\{ESC\}' \$dialogInput/);
});
