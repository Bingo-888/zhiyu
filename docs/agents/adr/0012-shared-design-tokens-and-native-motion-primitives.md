# 0012：共享设计令牌与平台原生动效原语

> 状态：已采纳（0.6.1 / #59）。替代 0.5.2 的 [0007-motion-architecture-and-shell-reuse.md](./0007-motion-architecture-and-shell-reuse.md) 中关于 Vanilla JS、全局 FLIP 遮罩与 Chrome 107 的动效实现约束；项目边界与逻辑分层仍沿用 [0008-logic-first-monorepo.md](./0008-logic-first-monorepo.md)。

## 背景

0.6.0 已迁到 Next.js（React 19）、React Native / React Native Windows 和共享存储包，但视觉/动效参数仍散落在 Web CSS 与原生 `theme.ts` 中：两套颜色表、两档动效、140ms 全页透明度淡入、Android 和 Windows 共用 184px 导轨。0.6.1 的后续界面切片都依赖同一套语义令牌、三档有效动效解析和可中断的反馈/presence 基础。

## 决策

1. **新增框架无关的 `@zhiyu/design`**（`packages/design`），只导出纯数据、类型和纯函数：画布/导航/表面/内嵌四级表面、文字/行动/浮标/危险语义色、字体角色、间距、圆角、抬升、动效计时/曲线/位移/缩放，以及导航骨架与控件反馈/涟漪几何辅助。它不依赖 DOM、React 或 React Native。
2. **Web 与原生读取同一份令牌**。Web 在根布局的 `<head>` 内联 `designTokenCss()` 生成的 CSS 自定义属性（`--color-*`、`--radius-*`、`--shadow-*`、`--motion-*`），组件 CSS 不再写颜色/时长/圆角字面量；原生在 `apps/native/src/theme.ts` 把同一份令牌映射为 StyleSheet、原生抬升参数和 `Animated`/`Easing.bezier` 参数，组件通过 `theme.ts`/`@zhiyu/design` 读取。对比度由共享层测试枚举实际前景/背景与控件边界组合校验（文本 ≥ 4.5:1，控件边界 ≥ 3:1）。
3. **外观偏好由 `@zhiyu/appearance` 统一解析**。动效扩为 `auto / standard / reduced`，默认 `auto`；有效值真值表：`reduced → reduced`、`standard → standard`、`auto → 系统减弱 ? reduced : standard`。存储记录写入 `version: 2`；读取旧记录时 `reduced` 保留，旧 `standard` 一律归一为 `auto`，只有升级后显式保存的 v2 `standard` 才覆盖系统减弱。`appearanceBootstrapScript()` 在首屏绘制前镜像同一解析并写回迁移后的 v2 记录；Web 运行时和原生 `App` 继续监听系统明暗/减弱变化与存储变更，并把有效主题/动效同步给已打开的阅读器（Web 根节点属性 + 阅读器观察器、Android WebView、Windows 独立窗口消息）。
4. **动效反馈只使用平台现有能力，不引入第三方运行时动画库**：
   - Web：CSS 过渡/关键帧 + Web Animations API（取消/完成在途动画）；圆润风格用全局委托的 Material 涟漪（实际指针坐标，键盘激活从控件中心），紧凑风格不生成涟漪，用 CSS 按压缩放、悬停底色和 3px 选中强调条；有效动效切到减弱时立即清零共享时长/位移/缩放变量，并禁用动画/过渡、结束在途动画。
   - Android：`Pressable` 的原生有界 `android_ripple`（`borderless: false`，明确不伪造任意原点涟漪）；紧凑圆润的缩放使用 React Native `Animated` transform。
   - Windows：`Animated` transform 的紧凑按压缩放 + 选中胶囊/强调条；窗口宽度决定 48px 图标轨或约 248px 带标签侧栏，不再在窄窗退化为手机底栏。
   - 所有动画时长、曲线、位移和缩放都来自 `@zhiyu/design` 的动效角色；减弱模式下时长/位移为零、缩放为一，淡入/错峰/涟漪不播放，状态仍由形状/位置/文字/图标表达。
5. **统一 presence 状态机放在 `@zhiyu/design`**：`closed → open → exiting → closed`，退场用可注入调度器计时而非等待 `animationend`；退场中重开清理旧计时器并递增 epoch，迟到的旧完成回调被忽略；`setMotion('reduced')` 立即结束退场；`dispose()` 清理挂起计时器。三种角色预置焦点/遮罩策略：模态（焦点陷阱、背景 inert、总是还原到触发元素）、非模态停靠（无遮罩/不困焦点，仅当焦点在面板内时还原）、只读 Toast（不接收焦点/不拦截指针，`aria-live=polite`）。
6. **导航骨架只由平台与视口决定**。`navigationLayout(platform, width)` 给出 Web `<600` 底栏 / `600–1007` 88px 图标轨 / `≥1008` 248px 带标签侧栏，Android `<600` 底栏 / `≥600` 88dp 导轨，Windows `<1008` 48px 图标轨 / `≥1008` 248px 侧栏；圆润/紧凑只改变圆角、密度、抬升、选中指示与按压/悬停反馈。

## 允许的降级与边界

- Android 的圆润涟漪必须是有界原生涟漪，原点在触摸点；不承诺任意原点动画。键盘激活涟漪在 Android 原生框架没有通用 API，键盘/读屏仍通过焦点态、选中形状与 `accessibilityState` 表达。
- Windows 没有 Material 涟漪原语：圆润风格在 Windows 上保留选中胶囊与原生焦点/按压态，不伪造任意原点涟漪；紧凑风格按本规格使用低位移缩放。
- 后续目录重排若平台测量不稳定，按父规格允许的降级为「即时归位 + 短暂高亮 + 保留焦点」，绝不退回整页淡入/位移；本切片未修改目录业务逻辑，滑尺测量结果记录在动效探针文档中。
- 不引入 CSS/JS 动画库，不重写阅读器排版/解码内核；阅读器只消费有效主题/动效同步。

## 后果

- Web 与原生不再各自维护颜色表；新增角色先改 `packages/design/src/tokens.ts`，再运行共享层测试与 Web 构建。
- 旧版 `standard` 无法证明是用户主动选择，升级后跟随系统减弱；用户需要在设置中再次明确选择「标准动效」才能覆盖系统。设置页同时展示所选值与「当前生效」结果。
- Web 首屏无闪烁依赖根布局的内联令牌样式与内联 bootstrap；即使 Next.js 客户端脚本尚未加载，有效主题/动效也先落到根节点。
- 后续界面切片可以直接消费 `designTokenCss` 变量、原生 `theme.ts` 与 `@zhiyu/design` 的 `createPresence` / `controlFeedback`，不再各自发明时长、颜色或退场生命周期。
