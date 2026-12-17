import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPresence,
  focusReturnTarget,
  presencePolicies,
  type MotionScheduler,
} from '../dist/index.js';

function fakeScheduler() {
  let nextId = 1;
  const tasks = new Map<number, { callback: () => void; delay: number }>();
  const scheduler: MotionScheduler = {
    setTimeout: (callback, delay) => {
      const id = nextId++;
      tasks.set(id, { callback, delay });
      return id;
    },
    clearTimeout: (handle) => {
      tasks.delete(handle as number);
    },
  };
  return {
    scheduler,
    tasks,
    delays: () => [...tasks.values()].map((task) => task.delay),
    fire: (handle: number) => {
      const task = tasks.get(handle);
      assert.ok(task, `timer ${handle} should exist`);
      tasks.delete(handle);
      task.callback();
    },
    runNext: () => {
      const first = tasks.entries().next().value;
      assert.ok(first, 'expected a scheduled timer');
      const [handle, task] = first;
      tasks.delete(handle);
      task.callback();
      return handle;
    },
  };
}

test('presence 生命周期：closed→open→exiting→closed，不依赖 animationend', () => {
  const clock = fakeScheduler();
  const controller = createPresence({ role: 'modal', style: 'md3', scheduler: clock.scheduler, getMotion: () => 'standard' });
  assert.equal(controller.getPhase(), 'closed');
  assert.equal(controller.isMounted(), false);
  const opened = controller.open();
  assert.equal(controller.getPhase(), 'open');
  assert.equal(controller.isMounted(), true);
  assert.equal(controller.getSnapshot().epoch, opened);
  assert.equal(controller.getSnapshot().policy.modal, true);

  controller.close();
  assert.equal(controller.getPhase(), 'exiting');
  assert.equal(controller.isMounted(), true, '退场中仍应挂载');
  assert.equal(clock.tasks.size, 0, '请求关闭时不得在动画启动前开始计时');
  assert.equal(controller.beginExit(), true);
  assert.deepEqual(clock.delays(), [180], '圆润标准退出时长 180ms');

  // 不触发 animationend，仅由计时器完成退场。
  clock.runNext();
  assert.equal(controller.getPhase(), 'closed');
  assert.equal(controller.isMounted(), false);
  assert.equal(clock.tasks.size, 0);
  controller.dispose();
});

test('退场中重开可被打断，旧退场完成不会误关新实例', () => {
  const clock = fakeScheduler();
  const states: string[] = [];
  const controller = createPresence({
    role: 'nonModal',
    style: 'winui',
    scheduler: clock.scheduler,
    onStateChange: (state) => states.push(state.phase),
  });
  controller.open();
  controller.close();
  assert.equal(controller.getPhase(), 'exiting');
  assert.equal(clock.tasks.size, 0);
  assert.equal(controller.beginExit(), true);
  assert.deepEqual(clock.delays(), [140], '紧凑标准退出时长 140ms');
  const staleToken = controller.getSnapshot().epoch;
  const staleCallback = [...clock.tasks.values()][0]?.callback;
  assert.ok(staleCallback);

  controller.open();
  assert.equal(controller.getPhase(), 'open');
  assert.equal(clock.tasks.size, 0, '重开时清理旧退场计时器');
  // 即使旧计时回调迟到，也不得关闭新实例。
  staleCallback();
  assert.equal(controller.getPhase(), 'open');
  assert.equal(controller.finishExit(staleToken), false);
  assert.equal(controller.getPhase(), 'open');

  controller.close();
  const currentToken = controller.getSnapshot().epoch;
  assert.notEqual(currentToken, staleToken);
  assert.equal(controller.finishExit(staleToken), false, '旧令牌不能关闭新的退场');
  assert.equal(controller.getPhase(), 'exiting');
  assert.equal(controller.beginExit(currentToken), true);
  assert.equal(controller.finishExit(currentToken), true);
  assert.equal(controller.getPhase(), 'closed');
  assert.deepEqual(states, ['open', 'exiting', 'open', 'exiting', 'closed']);
  controller.dispose();
});

test('重复关闭不会重复排程，销毁清理计时器', () => {
  const clock = fakeScheduler();
  const controller = createPresence({ role: 'modal', style: 'md3', scheduler: clock.scheduler });
  controller.open();
  controller.close();
  controller.close();
  assert.equal(clock.tasks.size, 0);
  assert.equal(controller.beginExit(), true);
  assert.equal(controller.beginExit(), true);
  assert.equal(clock.tasks.size, 1);
  controller.dispose();
  assert.equal(clock.tasks.size, 0);
  assert.equal(controller.finishExit(), false);
  controller.dispose();
});

test('减弱的有效动效立即结束退场并清零延迟', () => {
  const clock = fakeScheduler();
  const controller = createPresence({ role: 'modal', style: 'md3', scheduler: clock.scheduler, getMotion: () => 'standard' });
  controller.open();
  controller.close();
  assert.equal(controller.getPhase(), 'exiting');
  assert.equal(controller.beginExit(), true);
  controller.setMotion('reduced');
  assert.equal(controller.getPhase(), 'closed');
  assert.equal(clock.tasks.size, 0);

  const reducedClock = fakeScheduler();
  const reduced = createPresence({ role: 'toast', style: 'md3', scheduler: reducedClock.scheduler, getMotion: () => 'reduced' });
  reduced.open();
  reduced.close();
  assert.equal(reduced.getPhase(), 'closed', '减弱动效下不排程退场');
  assert.equal(reducedClock.tasks.size, 0);
  reduced.dispose();
});

test('toggle 在打开与退场之间切换', () => {
  const clock = fakeScheduler();
  const controller = createPresence({ role: 'nonModal', style: 'winui', scheduler: clock.scheduler });
  controller.toggle();
  assert.equal(controller.getPhase(), 'open');
  controller.toggle();
  assert.equal(controller.getPhase(), 'exiting');
  assert.equal(clock.tasks.size, 0, '退场阶段等待动画真正启动后再计时');
  controller.toggle();
  assert.equal(controller.getPhase(), 'open');
  controller.dispose();
});

test('退场计时从动画实际启动时起算，过期启动通知不会影响重开后的实例', () => {
  const clock = fakeScheduler();
  const controller = createPresence({
    role: 'modal',
    style: 'md3',
    scheduler: clock.scheduler,
    getMotion: () => 'standard',
  });
  controller.open();
  controller.close();
  const staleEpoch = controller.getSnapshot().epoch;
  assert.equal(clock.tasks.size, 0, 'close 只进入 exiting，不提前计时');
  assert.equal(controller.beginExit(staleEpoch - 1), false, '旧 epoch 不得启动当前退场');
  assert.equal(clock.tasks.size, 0);

  controller.open();
  controller.close();
  const currentEpoch = controller.getSnapshot().epoch;
  assert.notEqual(currentEpoch, staleEpoch);
  assert.equal(controller.beginExit(staleEpoch), false, '重开前的动画启动通知必须失效');
  assert.equal(clock.tasks.size, 0);
  assert.equal(controller.beginExit(currentEpoch), true);
  assert.deepEqual(clock.delays(), [180]);
  clock.runNext();
  assert.equal(controller.getPhase(), 'closed');
  controller.dispose();
});

test('模态、非模态停靠与只读 Toast 的焦点策略相互区分', () => {
  const modal = presencePolicies.modal;
  assert.equal(modal.modal, true);
  assert.equal(modal.trapsFocus, true);
  assert.equal(modal.hidesBackground, true);
  assert.equal(modal.dismissOnBackdrop, true);
  assert.equal(modal.ariaModal, true);
  assert.equal(modal.interactive, true);
  assert.equal(focusReturnTarget('modal', false), 'trigger');
  assert.equal(focusReturnTarget('modal', true), 'trigger');

  const dock = presencePolicies.nonModal;
  assert.equal(dock.modal, false);
  assert.equal(dock.trapsFocus, false);
  assert.equal(dock.hidesBackground, false);
  assert.equal(dock.dismissOnBackdrop, false);
  assert.equal(dock.restoresFocus, 'if-contained');
  assert.equal(focusReturnTarget('nonModal', false), 'none');
  assert.equal(focusReturnTarget('nonModal', true), 'trigger');

  const toast = presencePolicies.toast;
  assert.equal(toast.modal, false);
  assert.equal(toast.trapsFocus, false);
  assert.equal(toast.interactive, false);
  assert.equal(toast.dismissOnEscape, false);
  assert.equal(toast.liveRegion, 'polite');
  assert.equal(focusReturnTarget('toast', true), 'none');
});
