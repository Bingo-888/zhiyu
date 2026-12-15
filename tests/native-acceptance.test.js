import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(path, 'utf8');

test('Android 原生验收脚本覆盖底部/导轨、系统字号、返回与焦点、真实错误和留档', () => {
  const script = read('scripts/smoke-native-android.py');
  for (const marker of [
    'ARTIFACT_DIR',
    'results.json',
    'screencap',
    'assert_bottom_navigation',
    'assert_rail_navigation',
    'configure_display',
    'set_font_scale',
    'wait_focused',
    'KEYCODE_BACK',
    '请输入项目名称',
    '圆润 · 浅色 · 标准动效',
    '紧凑 · 深色 · 减弱动效',
    'android-font-scale-150',
  ]) {
    assert.ok(script.includes(marker), `Android 验收脚本缺少 ${marker}`);
  }
});

test('Windows 原生验收脚本覆盖图标轨/展开导航、系统文字缩放、键盘焦点与截图留档', () => {
  const script = read('scripts/smoke-native-windows.ps1');
  for (const marker of [
    'ArtifactDir',
    'results.json',
    'PrintWindow',
    'MoveWindow',
    'compactRail',
    'expandedSidebar',
    'TextScaleFactor',
    'SendWait',
    'Wait-ElementFocused',
    '请输入项目名称',
    'windows-font-scale-150',
    'windows-reader-main',
  ]) {
    assert.ok(script.includes(marker), `Windows 验收脚本缺少 ${marker}`);
  }
});
