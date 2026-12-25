# 0.6.1 跨端动效探针与验收基线（#59–#69）

本文件记录 #59 先于后续界面切片完成的跨端动效能力探针、各切片已验证手段、#69 收口后的完整验收基线、允许的降级与复验方式。共享层依据见 [ADR 0012](./adr/0012-shared-design-tokens-and-native-motion-primitives.md) 与 [ADR 0013](./adr/0013-visual-motion-acceptance-baseline.md)，当前界面 as-built 见 [docs/agents/ui.md](./ui.md)，最终结论见 [docs/agents/release-0.6.1.md](./release-0.6.1.md)。

## 探针范围

| 能力 | Web | Android 模拟器 | Windows 构建 |
| --- | --- | --- | --- |
| 可中断浮层进出场与清理 | 共享 `createPresence` 状态机 + Web CSS 令牌；`foundation-smoke` 校验减弱态零过渡/零动画；#60 `Dialog`（`apps/web/app/ui/dialog.tsx`）用原生 `<dialog>` + CSS 进出场接入；#66 AI 工作栏（`apps/web/app/assistant-panel.tsx`）以 `<dialog>` 非模态 `show()` / 模态 `showModal()` + 共享 `usePresence` 做右滑进场、退场中断与 epoch 保护，`assistant-smoke` 覆盖停靠/抽屉/全屏与返回键守卫 | 共享 `createPresence` 纯逻辑单测；#60 `AppModal` 与 #66 `AssistantPanel`（`apps/native/src/assistant-panel.tsx`）用 React Native `Modal` + `Animated` 接入共享 presence；`assistantLayout` 决定停靠/抽屉/全屏 | 同 Android 共享逻辑；Windows 实机冒烟通过（居中表单、数字摘要、命中区、增改删与级联清单） |
| 阅读器/视频外壳过渡与全屏 | #68 `reader/core.js` 用 `readerPanelPresentation`、共享 `createPresence` 与 `scopedDesignTokenCss('.reading')` 驱动宽屏侧栏/圆润底部抽屉/紧凑侧边抽屉；`reader-shell-smoke` 覆盖退场中重开、离开取消、Escape/Tab/焦点归还、全屏与减弱降级、200% 文本 | 同一共享 WebView 内核（Android）通过 `appearance` 实时 prop 与 `requestBack` 注入；原生视频壳用共享令牌与系统控件 | Windows 独立阅读窗口实时接收有效外观；同一 WebView 内核提供面板/全屏与纸张主题保护，原生冒烟补充面板/全屏/返回检查 |
| 原生 `Animated` 的 opacity / transform | 不适用（Web 用 CSS/WAAPI） | `apps/native/src/feedback.tsx` 的 `Animated.timing` transform scale（`useNativeDriver: true`，Easing 由共享 `curves` 派生）；`App` 已移除整页 opacity 淡入 | 同 Android，`FeedbackPressable` 在 Windows 紧凑风格生效；窗口骨架按 48/248 断点 |
| 目录重排测量 | 后续 #62 使用 DOM 测量 + 轻量 FLIP；不稳定时即时归位 + 高亮 + 保留焦点 | React Native `onLayout`/`measure` 方案；无法稳定测量时即时归位 + 短暂高亮 + 保留焦点 | 同 Android |
| 触摸 / 键盘按压反馈 | 圆润：全局委托 Material 涟漪（指针坐标/键盘控件中心）；紧凑：CSS `:active` 按压缩放 + 3px 选中强调条；`foundation-smoke` 校验对比与几何 | 圆润：原生有界 `android_ripple`；紧凑：`Animated` scale（按钮 0.985、图标 0.95）；`accessibilityState` 保留选中 | 紧凑：`Animated` scale + 强调条/选中胶囊；圆润保留选中胶囊与按压缩放降级，不伪造原生涟漪 |
| 模态焦点隔离 | #60 `Dialog` 接入 `presencePolicies.modal`：`showModal()` 使背景 inert、Tab 循环陷阱、加载后聚焦第一个字段/复选框、关闭归还触发元素（已删除则回到页面标题）；`projects-smoke` 断言焦点进入/循环/归还，共享层已测三角色策略 | RN `Modal` 自身隔离背景；`AppModal` 处理 Android 返回键/无障碍 Esc 优先关闭，并在打开/关闭后尽力设置无障碍焦点（`findNodeHandle`/`AccessibilityInfo.setAccessibilityFocus`）；共享层已测焦点归还目标 | 同 Android；Windows 实机冒烟验证弹窗打开/取消与焦点可用性；共享 `focusReturnTarget` 已测模态/非模态/Toast |
| 减弱动效降级 | 根节点 `data-motion=reduced`：所有动画/过渡 `none`、共享时长/位移 0、缩放 1、错峰 0；切到减弱立即 finish/cancel 在途动画并移除涟漪；`foundation-smoke` 校验无动画、无涟漪、选中仍清晰 | 共享 `resolveAppearance` 真值表 + `motionTokens(style,'reduced')` 全零；`FeedbackPressable` 停止 Animated 并复位 scale；`App` 移除整页淡入 | 同 Android；系统 `AnimationsEnabled` 由 RNW `AccessibilityInfo.reduceMotionChanged` 驱动，`auto` 实时跟随 |
| 首屏无闪烁 | 根布局 `<head>` 内联令牌样式 + `appearanceBootstrapScript()`；`foundation-smoke` 在阻断 Next.js 客户端脚本时验证已应用有效主题/动效与深色画布 | 原生启动背景已改为新画布色（Android `startupBackground` / Windows `startupBackground`）；JS 首次渲染前读取 v1→v2 迁移并写回 | 同 Android |

## 本轮实际验证

- **Web**：`node apps/web/scripts/foundation-smoke.mjs`（在 `pnpm build:web` 后的生产服务上）覆盖：默认跟随系统、真值表与显式 `standard` 持久化、旧 `standard → auto` / 旧 `reduced` 保留迁移、首屏无 JS 客户端脚本时的根状态与深色画布、系统明暗/减弱实时变化、跨标签页同步、存储失败仍在本会话生效并显示提示、圆润指针/键盘中心涟漪及清理、紧凑无涟漪/3px 强调条/0.985 与 0.95 缩放令牌、减弱零过渡与选中形状保留、390/600/1008/1440 × 浅深 × 标准/减弱 × 圆润/紧凑 的外壳无横向溢出和 ≥44×44 命中区、200% 字号令牌放大。
- **共享层**：`node --test packages/design/tests/*.test.ts packages/appearance/tests/*.test.ts` 覆盖令牌完整性、实际前景/背景对比度与控件边界非文本对比度、导航骨架、控件反馈与涟漪几何、列表错峰、presence 生命周期/中断/清理与角色焦点策略、外观解析与 bootstrap 迁移。
- **Android 模拟器**：本机存在 AVD `Medium_Phone_API_37.0`，SDK/emulator 在 `%LOCALAPPDATA%\Android\Sdk`。本轮实际尝试 `pnpm build:android`：首次被 AGP 的「项目路径包含非 ASCII 字符」检查拒绝；经 ASCII junction 与 `android.overridePathCheck=true` 重试后，仍卡在 `react-native-video` 原生 prefab CMake 步骤（该步骤把中文路径写成了乱码），属于本机工作区路径限制，不是 TypeScript/JS 改动失败。因此本轮未能在该机产出新 APK 或启动模拟器；共享层已用纯 TS 测试验证 `Animated` 参数来源、减弱全零、导航骨架与 presence 生命周期。CI 的 `pnpm build:android` + `scripts/smoke-native-android.py` 在 ASCII 路径 ubuntu runner 上复验；设备侧待复验项：原生有界涟漪、`Animated` scale（`useNativeDriver`）、48dp 命中区、返回键关闭覆盖层、Animated 停止后复位、读屏可访问名称。
- **Windows 构建**：本机 `pnpm build:windows` 成功（Release x64，MSBuild 0 警告 0 错误）；`scripts/smoke-native-windows.ps1 -Executable apps/native/windows/bin/x64/Release/Zhiyu.exe` 在 #60 新增的「新建/重命名/删除 → 总览数字摘要 → 命中区 → 居中表单 → 级联清单」断言后，继续覆盖外观选择「圆润/深色/减弱动效」并重启校验 → 导入 PDF → 打开独立阅读窗口 → 实时同步与摘录对话全流程通过。该实机冒烟同时确认后端 JS bundle 可加载、新外观标签与三档动效可持久化、独立阅读窗口可同步有效外观。窄窗 48px 图标轨 / ≥1008 248px 侧栏的像素与命中区由共享 `navigationLayout` 单测覆盖；`Animated` transform 按压反馈的动画帧与焦点归还由组件实现/共享 presence 测试覆盖，后续界面切片继续在同一入口复验。
- **#60 Web**：`node apps/web/scripts/projects-smoke.mjs` 通过（含 390/720/1008/1440 矩阵、圆润底部表单/紧凑居中、减弱无退场中间态、错误与忙碌状态）。**Android**：本机 `pnpm build:android` 仍被 AGP 的「项目路径包含非 ASCII 字符」检查拦截（未进入原生编译/模拟器阶段）；共享层、Android 专用 `sheet-safe-area.android.tsx` 与 JS 通过 `pnpm typecheck`，Android 冒烟脚本已补充底部/居中表单与命中区断言，待 CI 的 ASCII 路径 runner 复验。
- **#68 Web/共享**：`node apps/web/scripts/reader-shell-smoke.mjs`（`pnpm test:web:reader-shell`）在 `pnpm build:web` 后通过：命名加载宿主、PDF/EPUB/视频真实流程、实时外观与系统减弱、面板退场中重开/Escape/Tab/焦点归还、离开时取消在途过渡与背景恢复、全屏进入/退出/不支持原因、标注失败保留与成功确认、视频字幕/选集/控件/全屏/失败、390/1440 × 两风格/明暗/双动效与 200% 文本；`packages/design/tests/reader-shell.test.ts` 与 `apps/native/tests/reader-bridge.test.ts` 覆盖纯逻辑与实时 getter；既有 `apps/web/scripts/*` 11 个冒烟与 372 项 `pnpm test` 全部通过。Android/Windows 原生构建与运行未在本机重跑，由 CI 复验新增的阅读面板/全屏/返回键断言；200% 文本矩阵在 Web 冒烟实跑，原生系统字号缩放依赖 RN 可缩放 `Text`/WebView 令牌布局并待原生 CI 复验。

- **#69 Web 验收基线**：`pnpm acceptance:web` 在构建后的生产包上实跑：`acceptance-matrix` 用 176 格（11 宽度 × `md3/winui` × 明暗 × 标准/减弱 × 100%/200% 文本）跑满 42 个页面/状态（含目录折叠/重排、来源占位/加载/错误/数据、卡片/复习/测验失败与结果、AI 空/对话/待确认/错误与三种空间态、五类设置、六类弹窗/底部表单、PDF 阅读器/导航面板/视频壳），共 7392 格，全部断言通过；随后 12 个既有 Web 冒烟（`smoke`、`foundation-smoke`、`projects-smoke`、`workspace-smoke`、`outline-smoke`、`sources-smoke`、`cards-smoke`、`quizzes-smoke`、`assistant-smoke`、`settings-smoke`、`reader-shell-smoke`、`ai-smoke`）全部通过。标准动效的“发生且可中断”由这些冒烟中的 WAAPI/CSS/presence 断言直接检查（含页签指示器与路由过渡、Toast `ui-toast-pulse`、AI `assistant-panel-enter/exit` 退场中重开、视频控制层 `reader-video-controls-in` 与字幕面板 `reader-video-panel-in`），减弱零时长/零缩放/零涟漪由共享设计测试 + 每格有效令牌 + 专项冒烟三重检查；未使用 `transition:none` 作为唯一实现。矩阵实际发现并修复了跳过链接/图标轨品牌入口 44px 命中区与 `.workspace strong{min-width:120px}` 泄漏到评分按钮的问题。结果写入 `.artifacts/acceptance/`（截图、逐状态结果、日志），CI 上传为 `zhiyu-web-acceptance` / `release-web-acceptance`。Android/Windows 脚本新增多宽度骨架、明暗/标准与减弱、系统字号、真实校验错误、返回/键盘与焦点路径、截图/界面树/结果留档；本机仅做 Python/AST/静态检查，实机由 CI 三端 job 复验。

## 允许的降级

1. Android 圆润涟漪只实现原生有界涟漪；不伪造任意原点。Web 圆润涟漪支持真实指针与键盘中心。Windows 原生无 Material 涟漪 API，使用选中胶囊 + 低位移按压缩放，不伪造涟漪。
2. 目录重排若原生测量不稳定：即时归位 + 短暂高亮 + 焦点保持在操作按钮；不得整页淡入或阻塞内容可用。
3. 原生键盘激活没有通用涟漪 API：以焦点环、选中形状/强调条与 `accessibilityState` 表达反馈。
4. 任何减弱动效降级都不得隐藏状态：成功/失败/选中仍有文字、图标或形状线索。

## 复验命令

```bash
pnpm test
pnpm typecheck
pnpm build:web
# 另起终端：pnpm --filter @zhiyu/web start
node apps/web/scripts/foundation-smoke.mjs
# 原生（需对应 SDK/工具链与模拟器/Windows 桌面）
pnpm build:android
pnpm build:windows
```

## 当前实现位置

- `packages/design/src/tokens.ts`：颜色、字体、间距、圆角、抬升、动效、导航骨架、控件反馈/涟漪几何、对比度函数。
- `packages/design/src/presence.ts`：`createPresence`、`presencePolicies`、`focusReturnTarget`。
- `packages/design/src/css.ts`：`designTokenCss()` Web CSS 变量。
- `packages/design/src/reader-shell.ts`：阅读器面板/焦点/翻页/全屏纯模型与 `scopedDesignTokenCss()`。
- `packages/appearance/src/index.ts`：三档动效、真值表、v1→v2 迁移、序列化、`appearanceBootstrapScript()`。
- `apps/web/app/layout.tsx`、`apps/web/app/lib/appearance-store.ts`、`apps/web/app/ui/feedback.ts`、`apps/web/app/navigation.tsx`、`apps/web/app/shell.css`。
- `apps/web/app/lib/assistant-layout.ts`、`apps/web/app/assistant-panel.tsx`、`apps/web/app/workspace.tsx`、`apps/web/app/workspace.css`。
- `apps/native/src/theme.ts`、`apps/native/src/feedback.tsx`、`apps/native/src/navigation.tsx`、`apps/native/src/app.tsx`、`apps/native/src/assistant-panel.tsx`、`apps/native/src/ui.tsx`、`apps/native/src/sheet-safe-area*.tsx`。
- `reader/core.js`、`reader/styles.js`、`reader/native.js`、`apps/web/app/source-reader-host.tsx`、`apps/native/src/reader.tsx`、`apps/native/src/reader-bridge.ts`、`apps/native/src/video.tsx`。
## 0.15.0 今日复习分轮

分轮复用卡片换入、进度与完成页的既有动效。今日复习冒烟覆盖标准和减弱动效，并在 390px、200% 文本下检查余量提示的换行。本轮最后一张撤回后回到题面，重评才重新显示完成页。见 [0.15.0 验收记录](./release-0.15.0.md)。
