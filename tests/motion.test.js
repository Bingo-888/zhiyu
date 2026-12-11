import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MOTION_MODE,
  MOTION_MODES,
  MOTION_STORAGE_KEY,
  computeFlipDelta,
  computeRippleGeometry,
  createPresenceState,
  evaluateFlipEligibility,
  isRectInViewport,
  motionStatusText,
  normalizeMotionMode,
  parseCssDurationMs,
  parseStoredMotionMode,
  resolveMotionMode,
  routeTransitionKind,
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

test('isRectInViewport 判定元素矩形是否在视口内并拦截不可见、零尺寸和边缘微露', () => {
  const viewport = { width: 1280, height: 800 };

  assert.equal(isRectInViewport({ left: 100, top: 120, width: 320, height: 200 }, viewport), true);
  // 高于视口的长页面在首屏可见时应算作在视口内
  assert.equal(isRectInViewport({ left: 280, top: 0, width: 800, height: 1800 }, viewport), true);

  // 完全滚出上方、下方或右侧
  assert.equal(isRectInViewport({ left: 100, top: -240, width: 320, height: 200 }, viewport), false);
  assert.equal(isRectInViewport({ left: 100, top: 820, width: 320, height: 200 }, viewport), false);
  assert.equal(isRectInViewport({ left: 1300, top: 100, width: 320, height: 200 }, viewport), false);

  // 仅在视口边缘露出一丝（10px / 5%）时降级
  assert.equal(isRectInViewport({ left: 100, top: -190, width: 320, height: 200 }, viewport), false);
  assert.equal(isRectInViewport({ left: 100, top: 788, width: 320, height: 200 }, viewport), false);

  // 一半以上仍在视口内时允许触发
  assert.equal(isRectInViewport({ left: 100, top: -80, width: 320, height: 200 }, viewport), true);

  // 零尺寸、缺失或非法视口拒绝
  assert.equal(isRectInViewport({ left: 100, top: 100, width: 0, height: 200 }, viewport), false);
  assert.equal(isRectInViewport(null, viewport), false);
  assert.equal(isRectInViewport({ left: 0, top: 0, width: 100, height: 100 }, { width: 0, height: 800 }), false);
});

test('computeFlipDelta 计算反向位移缩放并限制过长页面的纵轴拉伸', () => {
  const viewport = { width: 1280, height: 800 };
  const card = { left: 320, top: 200, width: 320, height: 160 };
  const page = { left: 280, top: 40, width: 800, height: 1600 };

  const delta = computeFlipDelta(card, page, viewport);
  assert.ok(delta);
  assert.equal(delta.dx, 40);
  assert.equal(delta.dy, 160);
  assert.equal(delta.sx, 0.4);
  // 目标高度按视口高度 800 截断，而非 1600，避免 0.1 倍过度压扁
  assert.equal(delta.sy, 0.25);
  assert.equal(delta.isNoop, false);
  assert.equal(delta.transform, 'translate(40px, 160px) scale(0.4, 0.25)');

  // 几乎重合时标记 isNoop
  const same = computeFlipDelta(card, { left: 320.2, top: 199.8, width: 320, height: 160 }, viewport);
  assert.equal(same.isNoop, true);

  // 极大缩放差时夹取到安全上下限
  const extreme = computeFlipDelta(
    { left: 0, top: 0, width: 1000, height: 1000 },
    { left: 0, top: 0, width: 200, height: 200 },
    viewport,
  );
  assert.equal(extreme.sx, 2);
  assert.equal(extreme.sy, 2);
  assert.equal(computeFlipDelta(null, page, viewport), null);
});

test('routeTransitionKind 识别层级、专注页、宽窄屏设置与从阅读器返回语义', () => {
  const projects = { route: 'projects', id: '', subroute: '', detailId: '' };
  const projectHome = { route: 'project', id: 'p1', subroute: '', detailId: '' };
  const projectOutline = { route: 'project', id: 'p1', subroute: 'outline', detailId: '' };
  const projectReview = { route: 'project', id: 'p1', subroute: 'review', detailId: '' };
  const projectQuiz = { route: 'project', id: 'p1', subroute: 'quizzes', detailId: 'q1' };
  const projectQuizzes = { route: 'project', id: 'p1', subroute: 'quizzes', detailId: '' };
  const settingsHub = { route: 'settings', id: '', subroute: '', detailId: '' };
  const settingsAppearance = { route: 'settings', id: 'appearance', subroute: '', detailId: '' };
  const settingsReading = { route: 'settings', id: 'reading', subroute: '', detailId: '' };
  const readerResource = { route: 'resource', id: 'r1', subroute: '', detailId: '' };

  assert.equal(routeTransitionKind(null, projects).kind, 'initial');
  assert.equal(routeTransitionKind(projects, projects).kind, 'refresh');
  assert.equal(routeTransitionKind(projectHome, { ...projectHome, subroute: 'home' }).kind, 'refresh');

  // 两条核心 FLIP 路径及其退化方向
  const cardEnter = routeTransitionKind(projects, projectHome);
  assert.equal(cardEnter.flipPair, 'project-card');
  assert.equal(cardEnter.direction, 'forward');
  assert.equal(cardEnter.fallback, 'push');

  const cardExit = routeTransitionKind(projectOutline, projects);
  assert.equal(cardExit.flipPair, 'project-back');
  assert.equal(cardExit.direction, 'backward');
  assert.equal(cardExit.fallback, 'pop');

  const narrowSettingsEnter = routeTransitionKind(settingsHub, settingsAppearance, { wide: false });
  assert.equal(narrowSettingsEnter.flipPair, 'settings-category');
  assert.equal(narrowSettingsEnter.direction, 'forward');
  assert.equal(narrowSettingsEnter.fallback, 'push');

  const narrowSettingsExit = routeTransitionKind(settingsAppearance, settingsHub, { wide: false });
  assert.equal(narrowSettingsExit.flipPair, 'settings-back');
  assert.equal(narrowSettingsExit.direction, 'backward');
  assert.equal(narrowSettingsExit.fallback, 'pop');

  // 宽屏设置双栏切换：详情区轻柔淡入，不触发 FLIP
  const wideSwitch = routeTransitionKind(settingsAppearance, settingsReading, { wide: true });
  assert.equal(wideSwitch.kind, 'settings-master-detail');
  assert.equal(wideSwitch.fallback, 'detail-fade');
  assert.equal(wideSwitch.flipPair, null);

  // 专注页进出采用方向 push/pop
  assert.deepEqual(
    { kind: routeTransitionKind(projectHome, projectReview).kind, fallback: routeTransitionKind(projectHome, projectReview).fallback },
    { kind: 'focus-enter', fallback: 'push' },
  );
  assert.deepEqual(
    { kind: routeTransitionKind(projectQuiz, projectQuizzes).kind, fallback: routeTransitionKind(projectQuiz, projectQuizzes).fallback },
    { kind: 'focus-exit', fallback: 'pop' },
  );

  // 顶层切换与从阅读器返回采用淡入降级
  assert.equal(routeTransitionKind(projects, settingsHub).fallback, 'fade');
  assert.equal(routeTransitionKind(readerResource, projects).kind, 'from-reader');
  assert.equal(routeTransitionKind(readerResource, projects).flipPair, null);
});

test('evaluateFlipEligibility 严格校验触发源、路由配对、视口边界与减弱动效降级', () => {
  const viewport = { width: 412, height: 915 };
  const inViewCard = { left: 16, top: 180, width: 380, height: 180 };
  const offViewCard = { left: 16, top: -240, width: 380, height: 180 };
  const targetPage = { left: 16, top: 16, width: 380, height: 700 };
  const projects = { route: 'projects', id: '', subroute: '', detailId: '' };
  const projectHome = { route: 'project', id: 'p1', subroute: '', detailId: '' };
  const settingsHub = { route: 'settings', id: '', subroute: '', detailId: '' };
  const settingsAppearance = { route: 'settings', id: 'appearance', subroute: '', detailId: '' };

  // 合法点击进入项目卡片 -> 触发 FLIP
  const okCard = evaluateFlipEligibility({
    trigger: 'click',
    fromRoute: projects,
    toRoute: projectHome,
    intent: { flipKind: 'project-card', flipKey: 'p1', capturedAt: 1000 },
    sourceRect: inViewCard,
    targetRect: targetPage,
    viewport,
    now: 1120,
  });
  assert.equal(okCard.eligible, true);
  assert.equal(okCard.flipPair, 'project-card');

  // 合法窄屏设置分类下钻 -> 触发 FLIP
  const okSettings = evaluateFlipEligibility({
    trigger: 'click',
    fromRoute: settingsHub,
    toRoute: settingsAppearance,
    wide: false,
    intent: { flipKind: 'settings-category', flipKey: 'appearance', capturedAt: 2000 },
    sourceRect: { left: 16, top: 220, width: 380, height: 72 },
    targetRect: targetPage,
    viewport,
    now: 2080,
  });
  assert.equal(okSettings.eligible, true);
  assert.equal(okSettings.flipPair, 'settings-category');

  // 减弱动效：降级
  assert.equal(evaluateFlipEligibility({
    reducedMotion: true,
    trigger: 'click',
    fromRoute: projects,
    toRoute: projectHome,
    intent: { flipKind: 'project-card', flipKey: 'p1', capturedAt: 1000 },
    sourceRect: inViewCard,
    targetRect: targetPage,
    viewport,
    now: 1050,
  }).eligible, false);

  // 浏览器前进/后退或直接 URL：非 click 触发 -> 降级
  const browserBack = evaluateFlipEligibility({
    trigger: 'hashchange',
    fromRoute: projectHome,
    toRoute: projects,
    intent: null,
    sourceRect: targetPage,
    targetRect: inViewCard,
    viewport,
  });
  assert.equal(browserBack.eligible, false);
  assert.equal(browserBack.reason, 'non-click-navigation');
  assert.equal(browserBack.fallback, 'pop');

  // 直接链接访问：无 fromRoute -> 降级
  const direct = evaluateFlipEligibility({
    trigger: 'initial',
    fromRoute: null,
    toRoute: projectHome,
    sourceRect: inViewCard,
    targetRect: targetPage,
    viewport,
  });
  assert.equal(direct.eligible, false);
  assert.equal(direct.fallback, 'fade');

  // 从阅读器返回：即使有点击记录也禁止跨屏 FLIP
  const fromReader = evaluateFlipEligibility({
    trigger: 'click',
    fromRoute: { route: 'resource', id: 'r1', subroute: '', detailId: '' },
    toRoute: projects,
    intent: { flipKind: 'project-back', flipKey: 'p1', capturedAt: 1000 },
    sourceRect: targetPage,
    targetRect: inViewCard,
    viewport,
    now: 1020,
  });
  assert.equal(fromReader.eligible, false);
  assert.equal(fromReader.reason, 'from-reader');

  // 源卡片滚出视口 -> 降级为标准方向转场
  const offscreenSource = evaluateFlipEligibility({
    trigger: 'click',
    fromRoute: projects,
    toRoute: projectHome,
    intent: { flipKind: 'project-card', flipKey: 'p1', capturedAt: 1000 },
    sourceRect: offViewCard,
    targetRect: targetPage,
    viewport,
    now: 1050,
  });
  assert.equal(offscreenSource.eligible, false);
  assert.equal(offscreenSource.reason, 'source-out-of-viewport');
  assert.equal(offscreenSource.fallback, 'push');

  // 返回时目标卡片在首屏之外 -> 降级为 pop
  const offscreenTarget = evaluateFlipEligibility({
    trigger: 'click',
    fromRoute: projectHome,
    toRoute: projects,
    intent: { flipKind: 'project-back', flipKey: 'p1', capturedAt: 1000 },
    sourceRect: targetPage,
    targetRect: { left: 16, top: 1200, width: 380, height: 180 },
    viewport,
    now: 1050,
  });
  assert.equal(offscreenTarget.eligible, false);
  assert.equal(offscreenTarget.reason, 'target-out-of-viewport');
  assert.equal(offscreenTarget.fallback, 'pop');

  // 过期意图或键值不匹配 -> 降级
  assert.equal(evaluateFlipEligibility({
    trigger: 'click',
    fromRoute: projects,
    toRoute: projectHome,
    intent: { flipKind: 'project-card', flipKey: 'p2', capturedAt: 1000 },
    sourceRect: inViewCard,
    targetRect: targetPage,
    viewport,
    now: 1050,
  }).reason, 'key-mismatch');

  assert.equal(evaluateFlipEligibility({
    trigger: 'click',
    fromRoute: projects,
    toRoute: projectHome,
    intent: { flipKind: 'project-card', flipKey: 'p1', capturedAt: 1000 },
    sourceRect: inViewCard,
    targetRect: targetPage,
    viewport,
    now: 5000,
  }).reason, 'stale-intent');
});
