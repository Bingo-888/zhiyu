import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  NATIVE_ANIMATION_SETTLE_GRACE_MS,
  animationFallbackDelayMs,
} from '../src/motion-fallback.ts';

const workspace = readFileSync(
  new URL('../src/workspace.tsx', import.meta.url),
  'utf8',
);
const review = readFileSync(
  new URL('../src/review-section.tsx', import.meta.url),
  'utf8',
);
const assistant = readFileSync(
  new URL('../src/assistant-panel.tsx', import.meta.url),
  'utf8',
);

test('native 动效兜底延迟包含合理宽限，并在减弱或无时长时立即终态', () => {
  assert.equal(
    animationFallbackDelayMs(180),
    180 + NATIVE_ANIMATION_SETTLE_GRACE_MS,
  );
  assert.equal(animationFallbackDelayMs(0), 0);
  assert.equal(animationFallbackDelayMs(-1), 0);
  assert.equal(animationFallbackDelayMs(Number.NaN), 0);
  assert.equal(animationFallbackDelayMs(180, true), 0);
});

test('项目路由内容始终可见，并由独立计时与清理恢复方向位移终态', () => {
  assert.doesNotMatch(workspace, /opacity:\s*contentProgress/);
  assert.match(workspace, /animationFallbackDelayMs\(effectiveMotion\.durations\.state\)/);
  assert.match(
    workspace,
    /setTimeout\(\(\) => \{[\s\S]*?contentProgress\.stopAnimation\(\);[\s\S]*?contentProgress\.setValue\(1\);[\s\S]*?\}, animationFallbackDelayMs/,
  );
  assert.match(
    workspace,
    /return \(\) => \{[\s\S]*?clearTimeout\(settle\);[\s\S]*?animation\.stop\(\);[\s\S]*?contentProgress\.setValue\(1\);/,
  );
});

test('复习新卡的非 native 完成兜底会恢复两张卡透明度并结束重叠状态', () => {
  assert.match(review, /swapFallbackRef/);
  assert.match(review, /animationFallbackDelayMs\(effective\.durations\.enter\)/);
  assert.match(
    review,
    /function resetSwapVisual\(\) \{[\s\S]*?incomingOpacity\.setValue\(1\);[\s\S]*?outgoingOpacity\.setValue\(0\);/,
  );
  assert.match(
    review,
    /swapFallbackRef\.current = setTimeout\(\(\) => \{[\s\S]*?resetSwapVisual\(\);[\s\S]*?setSwapFrom\(null\);[\s\S]*?\}, animationFallbackDelayMs/,
  );
  assert.match(review, /clearTimeout\(swapFallbackRef\.current\)/);
});

test('助手新消息气泡由独立计时强制终态，并在替换或卸载时清理', () => {
  assert.match(assistant, /animationFallbackDelayMs\(duration, reducedMotion\)/);
  assert.match(
    assistant,
    /setTimeout\(\(\) => \{[\s\S]*?progress\.stopAnimation\(\);[\s\S]*?progress\.setValue\(1\);[\s\S]*?\}, animationFallbackDelayMs/,
  );
  assert.match(
    assistant,
    /clearTimeout\(settle\);[\s\S]*?animation\.stop\(\);[\s\S]*?progress\.setValue\(1\);/,
  );
});
