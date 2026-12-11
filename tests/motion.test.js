import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MOTION_MODE,
  MOTION_MODES,
  MOTION_STORAGE_KEY,
  motionStatusText,
  normalizeMotionMode,
  parseStoredMotionMode,
  resolveMotionMode,
  shouldReduceMotion,
} from '../src/motion-state.js';

test('定义三档界面动效选项与默认存储键', () => {
  assert.equal(DEFAULT_MOTION_MODE, 'auto');
  assert.equal(MOTION_STORAGE_KEY, 'zhiyu:motion-mode');
  assert.deepEqual(MOTION_MODES, [
    ['auto', '跟随系统'],
    ['standard', '标准动效'],
    ['reduce', '减弱动效'],
  ]);
});

test('normalizeMotionMode 与 parseStoredMotionMode 归一化合法值并过滤坏数据', () => {
  assert.equal(normalizeMotionMode('auto'), 'auto');
  assert.equal(normalizeMotionMode(' standard '), 'standard');
  assert.equal(normalizeMotionMode({ mode: 'reduce' }), 'reduce');
  assert.equal(normalizeMotionMode('unknown'), 'auto');
  assert.equal(normalizeMotionMode(null, 'reduce'), 'reduce');
  assert.equal(normalizeMotionMode(undefined, 'invalid'), 'auto');

  assert.equal(parseStoredMotionMode('standard'), 'standard');
  assert.equal(parseStoredMotionMode({ mode: ' reduce ' }), 'reduce');
  assert.equal(parseStoredMotionMode(''), null);
  assert.equal(parseStoredMotionMode('fast'), null);
  assert.equal(parseStoredMotionMode(null), null);
  assert.equal(parseStoredMotionMode(['reduce']), null);
});

test('resolveMotionMode 与 shouldReduceMotion 按偏好和系统媒体查询组合解析', () => {
  // 跟随系统：取决于系统是否开启减少动态效果
  assert.equal(resolveMotionMode('auto', { systemReduced: false }), 'standard');
  assert.equal(resolveMotionMode('auto', { systemReduced: true }), 'reduce');
  assert.equal(resolveMotionMode('auto'), 'standard');

  // 显式选择标准动效：即使系统开启减少动态效果也保持标准动效
  assert.equal(resolveMotionMode('standard', { systemReduced: false }), 'standard');
  assert.equal(resolveMotionMode('standard', { systemReduced: true }), 'standard');

  // 显式选择减弱动效：无论系统状态均降级为减弱动效
  assert.equal(resolveMotionMode('reduce', { systemReduced: false }), 'reduce');
  assert.equal(resolveMotionMode('reduce', { systemReduced: true }), 'reduce');

  // 非法偏好回退到 auto
  assert.equal(resolveMotionMode('bogus', { systemReduced: true }), 'reduce');
  assert.equal(resolveMotionMode(null, { systemReduced: false }), 'standard');

  assert.equal(shouldReduceMotion('auto', { systemReduced: false }), false);
  assert.equal(shouldReduceMotion('auto', { systemReduced: true }), true);
  assert.equal(shouldReduceMotion('standard', { systemReduced: true }), false);
  assert.equal(shouldReduceMotion('reduce', { systemReduced: false }), true);
});

test('motionStatusText 返回当前偏好与生效动效模式的中文说明文案', () => {
  assert.equal(
    motionStatusText('auto', { systemReduced: false }),
    '跟随系统，当前使用标准动效。',
  );
  assert.equal(
    motionStatusText('auto', { systemReduced: true }),
    '跟随系统，当前已减弱动效（系统已开启减少动态效果）。',
  );
  assert.equal(
    motionStatusText('standard', { systemReduced: true }),
    '始终使用标准动效。',
  );
  assert.equal(
    motionStatusText('reduce', { systemReduced: false }),
    '始终减弱动效，过渡与动画将即时完成。',
  );
  assert.equal(
    motionStatusText('invalid', { systemReduced: false }),
    '跟随系统，当前使用标准动效。',
  );
});
