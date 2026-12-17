import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/ui.tsx', import.meta.url), 'utf8');
const assistant = readFileSync(
  new URL('../src/assistant-panel.tsx', import.meta.url),
  'utf8',
);
const start = source.indexOf('export function AppModal');
const end = source.indexOf('const uiStyles', start);
assert.ok(start >= 0 && end > start);
const modal = source.slice(start, end);

test('原生模态在可挂载后的首个 effect 立即聚焦，不等待入场动画', () => {
  assert.doesNotMatch(modal, /enterDelayRef|exitDelayRef/);
  assert.doesNotMatch(modal, /setTimeout\s*\(/);
  const openBranch = modal.slice(
    modal.indexOf("if (phase === 'open')"),
    modal.indexOf("if (phase === 'closed'"),
  );
  assert.match(openBranch, /initialFocusLatest\.current\?\.current/);
  assert.match(openBranch, /focusable\.focus\(\)/);
  assert.match(openBranch, /AccessibilityInfo\.setAccessibilityFocus/);
  const assistantFocus = assistant.slice(
    assistant.indexOf('// Modal focus enters the composer'),
    assistant.indexOf('function requestClose()'),
  );
  assert.doesNotMatch(assistantFocus, /setTimeout\s*\(/);
  assert.match(assistantFocus, /composerRef\.current\?\.focus\(\)/);
});

test('AppModal 在 Windows 根视图处理 Escape，并沿用非忙碌关闭门禁', () => {
  assert.match(source, /type WindowsKeyViewProps = ViewProps &/);
  assert.match(
    source,
    /const WindowsKeyView = View as unknown as ComponentType<WindowsKeyViewProps>/,
  );
  const windowsProps = modal.slice(
    modal.indexOf('const windowsKeyProps'),
    modal.indexOf('const cardWidth'),
  );
  assert.match(windowsProps, /Platform\.OS === 'windows'/);
  assert.match(windowsProps, /event\.nativeEvent\.code === 'Escape'/);
  assert.match(windowsProps, /keyDownEvents: \[\{ code: 'Escape', handledEventPhase: 3 \}\]/);
  assert.match(windowsProps, /requestClose\(\)/);
  assert.match(modal, /if \(!busy\) onRequestClose\(\);/);
  assert.match(modal, /<WindowsKeyView\s+\{\.\.\.windowsKeyProps\}/);
});
