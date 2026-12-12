import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MOTION_MODE,
  MOTION_MODES,
  MOTION_STORAGE_KEY,
  computeFlipDelta,
  computePdfTurnDirection,
  computeRevealGeometry,
  computeReviewProgress,
  computeRippleGeometry,
  computeScoreFillPlan,
  computeSegmentedIndicator,
  computeStaggerDelays,
  createPresenceState,
  evaluateFlipEligibility,
  isProjectShellTab,
  isRectInViewport,
  messageRenderKey,
  motionStatusText,
  normalizeMotionMode,
  parseCssDurationMs,
  parseStoredMotionMode,
  planThreadPatch,
  readerDrawerEdge,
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

test('项目内页签与子页切换使用 detail-fade 局部过渡，专注页保持独立推拉', () => {
  const home = { route: 'project', id: 'p1', subroute: 'home', detailId: '' };
  const outline = { route: 'project', id: 'p1', subroute: 'outline', detailId: '' };
  const more = { route: 'project', id: 'p1', subroute: 'more', detailId: '' };
  const sources = { route: 'project', id: 'p1', subroute: 'sources', detailId: '' };
  const cards = { route: 'project', id: 'p1', subroute: 'cards', detailId: '' };
  const other = { route: 'project', id: 'p2', subroute: 'outline', detailId: '' };

  assert.equal(isProjectShellTab('', ''), true);
  assert.equal(isProjectShellTab('outline', ''), true);
  assert.equal(isProjectShellTab('sources', ''), true);
  assert.equal(isProjectShellTab('review', ''), false);
  assert.equal(isProjectShellTab('quizzes', ''), true);
  assert.equal(isProjectShellTab('quizzes', 'q1'), false);

  const tabSwitch = routeTransitionKind(home, outline);
  assert.equal(tabSwitch.kind, 'project-tab');
  assert.equal(tabSwitch.fallback, 'detail-fade');
  assert.equal(tabSwitch.flipPair, null);

  const moreSub = routeTransitionKind(more, sources);
  assert.equal(moreSub.kind, 'project-tab');
  assert.equal(moreSub.fallback, 'detail-fade');

  const subSwitch = routeTransitionKind(sources, cards);
  assert.equal(subSwitch.kind, 'project-tab');
  assert.equal(subSwitch.fallback, 'detail-fade');

  const crossProject = routeTransitionKind(home, other);
  assert.equal(crossProject.kind, 'project-switch');
  assert.equal(crossProject.fallback, 'fade');
});

test('computeSegmentedIndicator 计算胶囊位置并在首次挂载、同位刷新或减弱动效时禁用滑动', () => {
  const first = computeSegmentedIndicator({ left: 3, top: 3, width: 120, height: 34 });
  assert.deepEqual(first, {
    left: 3,
    top: 3,
    width: 120,
    height: 34,
    transform: 'translate(3px, 3px)',
    animate: false,
  });

  // 切换到新页签：存在上一位置且非减弱动效 -> 启用横向滑动
  const moved = computeSegmentedIndicator(
    { left: 125, top: 3, width: 120, height: 34 },
    { previousBox: first, animate: true, reducedMotion: false },
  );
  assert.equal(moved.transform, 'translate(125px, 3px)');
  assert.equal(moved.animate, true);

  // 同一位置刷新或仅尺寸未变：不重复滑动
  const same = computeSegmentedIndicator(
    { left: 125, top: 3, width: 120, height: 34 },
    { previousBox: moved, animate: true, reducedMotion: false },
  );
  assert.equal(same.animate, false);

  // 减弱动效：直接落位不滑动
  const reduced = computeSegmentedIndicator(
    { left: 247, top: 3, width: 120, height: 34 },
    { previousBox: moved, animate: true, reducedMotion: true },
  );
  assert.equal(reduced.transform, 'translate(247px, 3px)');
  assert.equal(reduced.animate, false);

  // 非法或零尺寸几何返回 null
  assert.equal(computeSegmentedIndicator({ left: 0, top: 0, width: 0, height: 34 }), null);
  assert.equal(computeSegmentedIndicator(null), null);
});

test('planThreadPatch 识别同对话局部更新、追加与跨对话整段替换', () => {
  const m1 = { id: 'm1', role: 'user', text: '拆分第一章', status: 'done', operations: [], results: [] };
  const m2Pending = {
    id: 'm2',
    role: 'assistant',
    text: '需要确认删除操作',
    status: 'pending',
    operations: [{ type: 'chapter.delete', chapterId: 'c1' }],
    results: [],
  };
  const m2Done = {
    ...m2Pending,
    status: 'done',
    results: [{ ok: true, type: 'chapter.delete', message: '已删除章节' }],
  };
  const m2Undone = { ...m2Done, undone: true, undoRestored: 1 };
  const m3 = { id: 'm3', role: 'assistant', text: '已完成', status: 'done', operations: [], results: [] };

  const rendered = {
    conversationId: 'c1',
    items: [
      { id: m1.id, key: messageRenderKey(m1) },
      { id: m2Pending.id, key: messageRenderKey(m2Pending) },
    ],
  };

  // 同对话完全一致（如切换项目页签后同步）：零改动
  const unchanged = planThreadPatch(rendered, [m1, m2Pending], 'c1');
  assert.equal(unchanged.mode, 'patch');
  assert.equal(unchanged.updates.length, 0);
  assert.equal(unchanged.appends.length, 0);

  // 确认执行后 m2 更新且追加 m3：保留 m1，原地更新 m2，追加 m3
  const confirmed = planThreadPatch(rendered, [m1, m2Done, m3], 'c1');
  assert.equal(confirmed.mode, 'patch');
  assert.equal(confirmed.updates.length, 1);
  assert.equal(confirmed.updates[0].index, 1);
  assert.equal(confirmed.updates[0].message.id, 'm2');
  assert.equal(confirmed.appends.length, 1);
  assert.equal(confirmed.appends[0].message.id, 'm3');

  // 撤销操作后 m2 key 变化：触发原地更新
  const afterConfirm = {
    conversationId: 'c1',
    items: [
      { id: m1.id, key: messageRenderKey(m1) },
      { id: m2Done.id, key: messageRenderKey(m2Done) },
    ],
  };
  const undonePatch = planThreadPatch(afterConfirm, [m1, m2Undone], 'c1');
  assert.equal(undonePatch.mode, 'patch');
  assert.equal(undonePatch.updates.length, 1);
  assert.equal(undonePatch.updates[0].message.undone, true);

  // 切换对话或清空消息：整段替换
  const switched = planThreadPatch(rendered, [m1], 'c2');
  assert.equal(switched.mode, 'replace');
  const cleared = planThreadPatch(rendered, [], 'c1');
  assert.equal(cleared.mode, 'replace');
});

test('computeReviewProgress 计算百分比并夹取边界与空队列', () => {
  assert.deepEqual(computeReviewProgress(0, 4), {
    done: 0,
    total: 4,
    percent: 0,
  });
  assert.deepEqual(computeReviewProgress(1, 4), {
    done: 1,
    total: 4,
    percent: 25,
  });
  assert.deepEqual(computeReviewProgress(9, 4), {
    done: 4,
    total: 4,
    percent: 100,
  });
  assert.deepEqual(computeReviewProgress(-2, 0), {
    done: 0,
    total: 0,
    percent: 0,
  });
});

test('computeRevealGeometry 计算抽认卡答案槽展开高度与间距偏移并在减弱动效时关闭', () => {
  assert.deepEqual(
    computeRevealGeometry({ left: 100, top: 200, width: 640, height: 180 }, { gapPx: 16 }),
    {
      animate: true,
      targetHeight: 180,
      gapOffset: 16,
    },
  );
  // 极长答案同样按实际测量高度展开，不截断或跳变
  assert.deepEqual(
    computeRevealGeometry({ left: 100, top: 200, width: 640, height: 960.5 }, { gapPx: 16 }),
    {
      animate: true,
      targetHeight: 960.5,
      gapOffset: 16,
    },
  );
  assert.equal(
    computeRevealGeometry({ left: 100, top: 200, width: 640, height: 180 }, { gapPx: 16, reducedMotion: true }).animate,
    false,
  );
  assert.equal(computeRevealGeometry(null).animate, false);
});

test('computeStaggerDelays 生成依次浮现延迟并限制长列表上限，减弱动效全为 0', () => {
  assert.deepEqual(computeStaggerDelays(4, { stepMs: 32 }), [0, 32, 64, 96]);
  assert.deepEqual(computeStaggerDelays(6, { stepMs: 35, maxItems: 3 }), [0, 35, 70, 105, 105, 105]);
  assert.deepEqual(computeStaggerDelays(4, { stepMs: 32, reducedMotion: true }), [0, 0, 0, 0]);
  assert.deepEqual(computeStaggerDelays(0), []);
  assert.deepEqual(computeStaggerDelays(-3), []);
});

test('computeScoreFillPlan 规划得分进度条从零填充到目标百分比与减弱动效瞬时落位', () => {
  assert.deepEqual(computeScoreFillPlan(67), {
    fromPercent: 0,
    targetPercent: 67,
    animate: true,
  });
  assert.deepEqual(computeScoreFillPlan(0), {
    fromPercent: 0,
    targetPercent: 0,
    animate: false,
  });
  assert.deepEqual(computeScoreFillPlan(120, { reducedMotion: false }), {
    fromPercent: 0,
    targetPercent: 100,
    animate: true,
  });
  assert.deepEqual(computeScoreFillPlan(67, { reducedMotion: true }), {
    fromPercent: 67,
    targetPercent: 67,
    animate: false,
  });
});

test('readerDrawerEdge 按平台、布局形态与面板停靠边解析滑入滑出方向', () => {
  assert.equal(readerDrawerEdge({ side: 'left', layout: 'docked', ui: 'md3' }), 'left');
  assert.equal(readerDrawerEdge({ side: 'right', layout: 'docked', ui: 'md3' }), 'right');
  assert.equal(readerDrawerEdge({ side: 'left', layout: 'modal', ui: 'md3' }), 'left');
  assert.equal(readerDrawerEdge({ side: 'right', layout: 'modal', ui: 'md3' }), 'right');
  assert.equal(readerDrawerEdge({ side: 'left', layout: 'sheet', ui: 'md3' }), 'bottom');
  assert.equal(readerDrawerEdge({ side: 'right', layout: 'sheet', ui: 'md3' }), 'bottom');
  assert.equal(readerDrawerEdge({ side: 'left', layout: 'docked', ui: 'winui' }), 'left');
  assert.equal(readerDrawerEdge({ side: 'right', layout: 'docked', ui: 'winui' }), 'right');
  // WinUI 模态下左右面板均停靠在右侧
  assert.equal(readerDrawerEdge({ side: 'left', layout: 'modal', ui: 'winui' }), 'right');
  assert.equal(readerDrawerEdge({ side: 'right', layout: 'modal', ui: 'winui' }), 'right');
});

test('computePdfTurnDirection 仅在单页模式、启用翻页动画且非减弱动效时返回翻页方向', () => {
  assert.equal(computePdfTurnDirection(1, 2, { mode: 'single', pageAnimation: 'slide', reducedMotion: false }), 1);
  assert.equal(computePdfTurnDirection(3, 1, { mode: 'single', pageAnimation: 'slide', reducedMotion: false }), -1);
  assert.equal(computePdfTurnDirection(2, 2, { mode: 'single', pageAnimation: 'slide', reducedMotion: false }), 0);
  assert.equal(computePdfTurnDirection(1, 2, { mode: 'continuous', pageAnimation: 'slide', reducedMotion: false }), 0);
  assert.equal(computePdfTurnDirection(1, 2, { mode: 'single', pageAnimation: 'none', reducedMotion: false }), 0);
  assert.equal(computePdfTurnDirection(1, 2, { mode: 'single', pageAnimation: 'slide', reducedMotion: true }), 0);
  assert.equal(computePdfTurnDirection(0, 2, { mode: 'single', pageAnimation: 'slide', reducedMotion: false }), 0);
});
