import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MOTION_MODE,
  MOTION_MODES,
  MOTION_STORAGE_KEY,
  computeRippleGeometry,
  createPresenceState,
  motionStatusText,
  normalizeMotionMode,
  parseCssDurationMs,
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


test('parseCssDurationMs 解析毫秒、秒与多段动画时长', () => {
  assert.equal(parseCssDurationMs('180ms'), 180);
  assert.equal(parseCssDurationMs('0.12s'), 120);
  assert.equal(parseCssDurationMs('.32s'), 320);
  assert.equal(parseCssDurationMs('120ms, 240ms'), 240);
  assert.equal(parseCssDurationMs('0.01ms'), 0.01);
  assert.equal(parseCssDurationMs('none', 200), 200);
  assert.equal(parseCssDurationMs('', 150), 150);
  assert.equal(parseCssDurationMs(null, 100), 100);
});

test('computeRippleGeometry 根据指针坐标计算最大覆盖半径并在键盘激活时回退中心', () => {
  const rect = { left: 100, top: 200, width: 120, height: 40 };

  // 指针点击左上角附近：(110, 205) -> 相对坐标 (10, 5)，最远角为右下 (120, 40)
  const pointer = computeRippleGeometry(rect, { clientX: 110, clientY: 205 });
  assert.equal(pointer.centered, false);
  assert.equal(pointer.x, 10);
  assert.equal(pointer.y, 5);
  assert.ok(Math.abs(pointer.radius - Math.hypot(110, 35)) < 0.01);
  assert.ok(Math.abs(pointer.diameter - pointer.radius * 2) < 0.01);

  // 指针坐标超出边界时夹取在元素矩形内
  const clamped = computeRippleGeometry(rect, { clientX: 500, clientY: 10 });
  assert.equal(clamped.x, 120);
  assert.equal(clamped.y, 0);
  assert.equal(clamped.centered, false);

  // 键盘激活（无指针坐标）回退元素中心
  const keyboard = computeRippleGeometry(rect, null);
  assert.equal(keyboard.centered, true);
  assert.equal(keyboard.x, 60);
  assert.equal(keyboard.y, 20);
  assert.ok(Math.abs(keyboard.radius - Math.hypot(60, 20)) < 0.01);

  // 零尺寸容器保护
  const empty = computeRippleGeometry({ left: 0, top: 0, width: 0, height: 0 }, null);
  assert.equal(empty.radius, 0);
  assert.equal(empty.diameter, 0);
});

test('createPresenceState 支持可中断退场、防止重复退场与过期完成回调拦截', () => {
  const presence = createPresenceState();
  assert.equal(presence.state(), 'idle');

  // idle 下退场是空操作
  assert.deepEqual(presence.requestExit(), { action: 'noop', token: 0 });

  // 打开 -> 开始退场
  const open1 = presence.enter();
  assert.equal(presence.state(), 'open');
  assert.equal(open1.interruptedExit, false);

  const exit1 = presence.requestExit();
  assert.equal(exit1.action, 'start');
  assert.equal(presence.state(), 'exiting');

  // 退场未结束时再次非强制退场不重复重启
  assert.equal(presence.requestExit().action, 'noop');

  // 退场尚未结束时立即重新打开：中断旧退场，并拦截旧的 finishExit
  const open2 = presence.enter();
  assert.equal(open2.interruptedExit, true);
  assert.equal(presence.state(), 'open');
  assert.equal(presence.finishExit(exit1.token), false);
  assert.equal(presence.state(), 'open');

  // 正常完成第二次退场
  const exit2 = presence.requestExit();
  assert.equal(exit2.action, 'start');
  assert.equal(presence.finishExit(exit2.token), true);
  assert.equal(presence.state(), 'idle');

  // 减弱动效模式下立即完成退场，不进入 exiting
  presence.enter();
  const immediateExit = presence.requestExit({ immediate: true });
  assert.equal(immediateExit.action, 'complete');
  assert.equal(presence.state(), 'idle');

  // 正在退场时收到 immediate 退场请求也能立即收尾并拦截原退场回调
  presence.enter();
  const exit3 = presence.requestExit();
  assert.equal(exit3.action, 'start');
  const forceExit = presence.requestExit({ immediate: true });
  assert.equal(forceExit.action, 'complete');
  assert.equal(presence.state(), 'idle');
  assert.equal(presence.finishExit(exit3.token), false);
});
