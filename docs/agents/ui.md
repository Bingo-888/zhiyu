# 知屿 0.6.2 视觉与动效（0.6.1 底座 + 0.6.2 精修）

> 状态：0.6.1 已落地共享底座（#59）、项目总览/通用控件/真实反馈（#60）、可恢复的项目工作区/首页/更多入口（#61）、学习目录（#62）、资料清单（#63）、牌组卡片/专注复习（#64）、测验作答/漏答引导与结果揭晓（#65）、AI 助手工作栏/对话层级与无障碍（#66）、五类设置中心/实时预览与存储可视化（#67）、阅读器/视频外壳的视觉和动效一致性（#68），以及三端视觉/动效验收基线与发布收口（#69）。0.6.2 在此基础上精修设置分类行和原生导航图标，并完成版本收口。0.5.x 的 Vanilla JS/旧版双平台记录已由 Git 历史与 [ADR 0007](./adr/0007-motion-architecture-and-shell-reuse.md)（历史标注）保留；当前架构取舍见 [ADR 0012](./adr/0012-shared-design-tokens-and-native-motion-primitives.md) 与 [ADR 0013](./adr/0013-visual-motion-acceptance-baseline.md)，跨端动效探针与实测记录见 [docs/agents/motion-probe.md](./motion-probe.md)，当前验收结论见 [docs/agents/release-0.6.2.md](./release-0.6.2.md)，0.6.1 历史记录见 [docs/agents/release-0.6.1.md](./release-0.6.1.md)。

## 屿线令牌：单一来源

语义令牌位于框架无关的 `@zhiyu/design`（`packages/design/src/tokens.ts`）。它只导出纯数据、类型与纯函数，不依赖 DOM、React 或 React Native：

- **Web**：`apps/web/app/layout.tsx` 在 `<head>` 内联 `designTokenCss()` 生成的 CSS 自定义属性；`apps/web/app/shell.css` 只读 `--color-*`、`--font-*`、`--space-*`、`--radius-*`、`--shadow-*`、`--motion-*`、`--nav-*`，不重复写颜色/时长/圆角。
- **原生**：`apps/native/src/theme.ts` 把同一份令牌映射为兼容旧字段的调色板、StyleSheet 尺寸/字号、原生抬升参数和动效曲线；`feedback.tsx` 的 `Animated` 缩放与 `theme.ts` 的视图样式都消费共享令牌。
- **对比度**：`packages/design/tests/tokens.test.ts` 枚举实际使用的文本前景/背景组合（≥4.5:1）以及输入框/未选复选框/单选框等必需控件边界对画布、导航、表面、内嵌底的对比度（≥3:1）。

### 颜色角色

| 角色 | 令牌 | 浅色 | 深色 | 用途 |
| --- | --- | --- | --- | --- |
| 画布 | `canvas / --color-canvas` | `#E9EFEA` | `#0B1714` | 页面底 |
| 导航 | `nav / --color-nav` | `#DEE8E1` | `#10211D` | 侧栏/底栏 |
| 表面 | `surface / --color-surface` | `#FCFEFB` | `#162923` | 有意义的内容卡、浮层 |
| 内嵌 | `inset / --color-inset` | `#E1EAE4` | `#223A32` | 行内次级容器、输入底色 |
| 主墨色 | `ink / --color-ink` | `#14231F` | `#ECF3ED` | 主文字 |
| 次墨色 | `inkSecondary / --color-ink-secondary` | `#465A53` | `#AEC2B8` | 说明、元数据 |
| 弱墨色 | `inkTertiary / --color-ink-tertiary` | `#52675E` | `#9BB2A7` | 非关键提示（仍达 AA） |
| 分隔线 | `line / --color-line` | `#C4D2CA` | `#395248` | 装饰性描边/分隔 |
| 控件边界 | `controlBorder / --color-control-border` | `#6B8278` | `#6F8B80` | 输入框、未选 checkbox/radio 等边界（≥3:1） |
| 行动色 | `accent / --color-accent` | `#116B58` | `#7AD9BD` | 主操作、选中文字、进度完成段 |
| 行动色上的文字 | `onAccent / --color-on-accent` | `#FFFFFF` | `#06251E` | 实心主按钮文字 |
| 行动色浅底 | `accentSoft / --color-accent-soft` | `#D5E9E0` | `#173F34` | 选中背景、信息底色 |
| 浮标橙 | `buoy / --color-buoy` | `#A64325` | `#FF9C7C` | 仅用于此刻下一步/当前卡的文字、标记与任务签侧标 |
| 浮标橙浅底 | `buoySoft / --color-buoy-soft` | `#F6DED3` | `#45271D` | 当前项低强调背景 |
| 危险 | `danger / --color-danger` | `#AB342D` | `#FF9E91` | 不可逆操作与错误 |
| 危险浅底 | `dangerSoft / --color-danger-soft` | `#F8DEDA` | `#46201B` | 错误/危险确认背景 |

另有 `hover`、`pressed`、`scrim`、`ripple` 等交互派生角色；平台默认蓝/紫不再是应用主色。

### 字体、间距、形状与抬升

- 离线字体栈：Web `MiSans / HarmonyOS Sans SC / Noto Sans SC / PingFang SC / Microsoft YaHei UI / system-ui`；Android/Windows 使用平台中文 UI 系统字体。不联网加载字体。数字与计时用等宽数字（`font-variant-numeric: tabular-nums`）。
- 字号角色：展示标题 34/42·700（`displaySmall` 28/36·700）、页/区标题 24/32·600、小节 20/28·600、卡片标题 16/24·600、正文 15/24·400、标签 13/20·600、元信息 12/18·500。Web 以 `--font-size-*`/`--line-height-*`/`--font-weight-*` 变量输出。
- 间距刻度：4/8/12/16/20/24/32/40/48/64；可用 `--space-xxs…giant`。内容上限 1120px，阅读列约 880px，表单约 720px。
- 圆润（兼容值 `md3`，用户只看到「圆润」）：卡片/内嵌圆角 20/14，控件 48 高，胶囊选中；紧凑（兼容值 `winui`，用户只看到「紧凑」）：卡片/内嵌圆角 8/6，控件 44 高，左侧 3px 选中强调条。所有可点击目标命中区至少 44×44（Android 控件优先 48dp）。
- 抬升只用 `--shadow-card` / `--shadow-raised` / `--shadow-overlay` 表达层级（浮层 > 弹窗/侧栏 > 卡片）；原生对应 `nativeElevation` 参数（`shadowOpacity/Radius/Offset/elevation`）。悬停不使卡片上浮。
- 焦点环：2px 行动色 + 2px 外偏移，对主按钮和输入控件同样可见。

### 0.6.2 内容型列表项与导航图标

- 带两行文字或图标说明的分类行不是单行导航。原生设置分类与 Web 设置分类统一使用 `control` 圆角（圆润 14、紧凑 6）、16 横向留白、12 纵向留白和 4 行内间隔；横向留白不小于圆角，标题和摘要随内容换行并撑高整行。选中态由强调色描边、浅强调底和加粗标题共同表达，分类行内不再画绝对定位的强调条；紧凑设置选中标记也不在行首加竖线。单行主导航的胶囊、3px 选中条和紧凑图标轨保持原规则。
- 项目与设置这两个有意义的原生导航图标用 React Native 基础视图直接绘制，未选中用 `ink`、选中用 `accent`，图形自身就是最终语义色，不再对白色透明位图做运行时 `tintColor`。图标只作装饰，可访问名称、角色和 `selected` 状态仍由父级可点击项唯一提供。品牌彩色位图不受此规则约束。
- 原生宽布局验收必须真正进入 `master-detail`（Android ≥960dp 逻辑宽度、Windows 展开侧栏），覆盖圆润/紧凑、浅/深、选中首项与“模型接口”，并保留 150% 系统字号截图；窄屏 Hub 和 640/800px 导轨不能替代这组证据。Web 设置专项冒烟直接断言分类行与标记的计算圆角、内边距、描边和文字间隔。

### 动效令牌

| 角色 | 令牌 | 圆润（标准） | 紧凑（标准） |
| --- | --- | --- | --- |
| 响应 | `--motion-duration-response` / `motion.durations.response` | 90ms | 70ms |
| 状态 | `--motion-duration-state` | 160ms | 120ms |
| 进入 | `--motion-duration-enter` | 260ms | 200ms |
| 退出 | `--motion-duration-exit` | 180ms | 140ms |
| 空间移动 | `--motion-duration-spatial` | 340ms | 260ms |
| 列表错峰 | `--motion-stagger` | 35ms | 24ms |
| 涟漪 | `--motion-duration-ripple` | 420ms | 0（不生成） |
| 曲线 | `--motion-ease-standard/emphasized/decelerate/accelerate/spring` | Emphasized/减速，克制回弹 | 快速减速、无过冲 |
| 位移 | `--motion-offset-sm/md/lg` | 4/10/20px | 2/6/10px |
| 缩放 | `--motion-scale-press-button/icon` | 1 / 1 | 0.985 / 0.95 |

有效动效为减弱时，所有时长/错峰/位移为 0、缩放为 1，涟漪、淡入、骨架闪光与抖动都不播放；Web 还以 `:root[data-motion='reduced']` 全局关闭动画/过渡，并在有效值切到减弱时 finish/cancel 在途动画、移除涟漪。状态仍用颜色以外的形状、位置、文字与图标表达。原生通过 `motionTokens(style, 'reduced')` 与 `usePressFeedback` 停止/复位 `Animated`。

## 外观偏好、真值表与迁移

`@zhiyu/appearance` 管理三项选择：

- 界面风格：圆润（`md3`）/ 紧凑（`winui`）；
- 主题：跟随系统（`system`，默认）/ 浅色 / 深色；
- 动效：跟随系统（`auto`，默认）/ 标准动效（`standard`）/ 减弱动效（`reduced`）。

有效动效真值表：显式 `reduced` → 减弱；显式保存的 `standard` → 标准；`auto` → 系统减弱时为减弱，否则标准。有效主题：`system` 跟随 `prefers-color-scheme`（原生 `useSystemTheme`），否则取显式值。

**升级迁移（存储版本 `version: 2`）**：0.6.0 的旧记录没有版本字段，旧版改主题/风格时会把默认 `standard` 写回，因此读取旧记录时 `reduced` 保留，`standard` 一律归一为 `auto`；只有升级后用户在设置里再次显式选择并保存「标准动效」才写入 v2 `standard` 并覆盖系统减弱。旧 `standard` 被归一后会写回 v2 记录。`readAppearance` 容错损坏/缺失记录并回落默认 `auto`。

**首屏无闪烁**：Web 根布局 `<head>` 内联 `appearanceBootstrapScript()`，在绘制前读取本地记录与系统媒体查询，写入 `html[data-style]`、`html[data-theme]`（有效）、`html[data-theme-preference]`（原始选择）、`html[data-motion]`（有效）、`html[data-motion-preference]`（原始选择）与 `color-scheme`；即使 Next.js 客户端脚本尚未加载/被阻断也生效。原生启动背景（Android `startupBackground`、Windows `C++ startupBackground`）同步使用新画布色，App 首次渲染前读取旧记录并写回 v2。

**实时同步**：Web 运行时监听 `prefers-color-scheme` / `prefers-reduced-motion` 媒体变化与 `storage` 事件（其他标签页/窗口）；有效值变化立即更新根属性与设置页的「当前生效」文字。阅读器观察根属性，Android 阅读器接收实时 appearance prop，Windows 独立阅读窗口接收主窗口 `postMessage` 的有效 appearance。写入失败时仍在本会话生效，并在外观设置内显示可读失败提示。

**设置页展示**：`apps/web/app/settings/appearance-settings.tsx` 与 `apps/native/src/settings-section.tsx` 通过共享的 `appearanceOptions` 渲染选择控件；主题/动效下方另显示「当前生效：…」实时结果（`aria-live`/`accessibilityLiveRegion=polite`）。外观控件在浏览器存储可用性确认前保持禁用，避免 SSR/首屏误态。

## 全局外壳与导航

- 全局导航仍只有「项目」「设置」，没有全局资料库/卡片/复习/AI 工作台入口。品牌入口由现有打包应用图标（`branding/icon.png`，Web 复制到 `public/branding/icon.png` 与 `app/icon.png`；原生 `assets/icons/brand.png`）和「知屿」字标组成，指向项目首页。
- 图标为本地原创线性图标（项目：档案轮廓内两道等深线；设置：两条带圆点的滑杆），Web 用内联 SVG，原生生成本地 PNG 资源；图标按钮有可访问名称与提示（Web `title`/可见或 `sr-only` 标签，原生 `accessibilityLabel`/`accessibilityHint`）。
- 导航骨架只由平台与视口决定（`navigationLayout`）：

| 平台 | 窄 | 中 | 宽 |
| --- | --- | --- | --- |
| Web | `<600` 固定底栏 + 顶部品牌栏 | `600–1007` 88px 图标轨（标签视觉隐藏但保留可访问名称） | `≥1008` 248px 带标签展开侧栏 |
| Android | `<600` 底栏 | `≥600` 88dp 导轨 | 同左（平板及以上导轨） |
| Windows | `<1008` 48px 图标轨 | 同左 | `≥1008` 约 248px 带标签展开侧栏 |

- 当前项使用 `aria-current="page"`（原生 `accessibilityRole="tab"` + `accessibilityState.selected`），并有颜色之外的位置/形状线索：圆润为胶囊背景 + 加粗描边图标；紧凑为左侧 3px 强调条 + 加粗文字。命中区 ≥44×44，底栏/Android 控件优先 48dp；Web 在 390/600/1008/1440 宽度下无横向溢出，200% 文本放大时标签可重排/不越界。

## 控件反馈与 presence 基础

- **Web 全局控件反馈**（`apps/web/app/ui/feedback.ts` 由 `AppProviders` 安装）：圆润风格在 `pointerdown` 时按真实指针坐标在当前交互控件（`button`/链/角色控件/选择标签）内插入 `.ripple`（共享 `rippleGeometry` 计算覆盖最远角的尺寸），键盘 `Enter`/空格从控件中心触发；涟漪由 CSS `zhiyu-ripple` 播放并在计时器或 `animationend` 任一到达时清理，不依赖动画结束来释放节点。紧凑风格不创建涟漪，通过 CSS `:active` 使用 `--motion-scale-press-button/icon`（0.985/0.95）与 `--color-hover`/`--color-pressed`，选中项显示 `::before` 3px 强调条；减弱有效值下二者都不播放，但选中胶囊/强调条仍保留。控制器/脚本在减弱切换时立即移除在途涟漪与动画。
- **原生控件反馈**（`apps/native/src/feedback.tsx`）：`usePressFeedback` 用共享 `controlFeedback` 返回的缩放、时长与曲线驱动 `Animated.timing(scale, { useNativeDriver: true })`；`FeedbackPressable`（#60 起转发 `ref`）在 Android 圆润风格启用 `android_ripple`（有界 `borderless: false`），紧凑风格无涟漪、启用 `Animated` 缩放，减弱时停止/复位；导航/品牌入口、#60 的 `AppButton`/`IconButton` 与项目卡片标题入口都基于它。原生的 `AccessibilityInfo.reduceMotionChanged` 实时驱动 `systemReduced`，替换了旧的 140ms 全页透明度淡入（已从 App 移除）。
- **共享 presence**（`packages/design/src/presence.ts`）：`createPresence({ role, style, getMotion, scheduler?, onStateChange? })` 暴露 `open/close/toggle/finishExit/setMotion/dispose` 与 `getSnapshot/subscribe`（可直接接 `useSyncExternalStore`）。生命周期为 `closed → open → exiting → closed`；退场计时可由注入调度器驱动，清理/完成不依赖 `animationend`；退场中重开清除旧计时器并递增 epoch，旧令牌 `finishExit` 被忽略；减弱切换立即结束退场；`dispose` 清除挂起计时。角色策略：`modal`（遮罩/焦点陷阱/背景 inert/总是归还触发点/`aria-modal`）、`nonModal`（无遮罩/不困焦点/仅焦点在面板内时归还/`Escape` 关闭）、`toast`（不交互/不接收焦点/`aria-live=polite`）。`focusReturnTarget(role, focusWasInside)` 提供纯函数焦点归还判定，供后续弹窗/侧栏/Toast 切片复用。

## 项目总览、通用控件与真实反馈（#60 as-built）

- **总览读取模型**（`packages/storage/src/overview.ts`）：`repo.listProjectOverviews()` 与 `repo.getProjectOverview(id)` 从现有项目/章节/资料/任务点/牌组/卡片/测验/对话/消息/标注读取并派生 `ProjectOverview`：`project`、`totalTasks`、`completedTasks`、`sourceCount`、`chapterCount`、`dueCardCount`、`recentActivityAt`；`emptyProjectOverview(project)` 提供写入确认后的零值乐观总览。到期卡片复用 `dueCards()`（排除已暂停与未到期），最近活动取项目自身与学习内容 `updated_at`/消息 `created_at`/作答 `submitted_at` 的最大值；总览顺序沿用 `listProjects()`，没有新增表、迁移或业务写入。`formatRelativeTime(timestamp, now)` 输出「刚刚 / N 分钟前 / N 小时前 / N 天前 / YYYY年M月D日」，非法值返回空字符串、未来时间按「刚刚」。`@zhiyu/design` 新增 `onDanger`（危险实色上的文字，明暗对比度均达 AA）、`notices.toastVisibleMs`（Toast 可见时长）与纯函数 `dialogPlacement(style, width)`（仅圆润且 `<600` 为 `sheet`，其余 `centered`）。
- **Web 通用控件**（`apps/web/app/ui/`）：`button.tsx` 提供 primary/secondary/text/danger/dangerText 与必填 `label` 的 IconButton，所有命中区 ≥44×44、复用全局焦点环/涟漪/紧凑按压缩放；`busy` 时按钮禁用、`aria-busy`、显示 spinner 与进度文案，同时用 `aria-label` 保持可访问名称稳定。`field.tsx` 把行内错误放在字段下方并以 `role=alert` + `aria-invalid` + `aria-describedby` 关联。`primitives.tsx` 提供 Badge、Card 与潮线 `TideProgress`（海玻璃完成段 + 当前节点 + 始终可见的「已完成 X / Y 个任务点」数字文字，`role=progressbar`/`aria-valuetext`，不使用浮标橙）。`states.tsx` 提供具名 Loading（文字 + 骨架，减弱动效关闭 shimmer）、Empty、Error（`role=alert` + 重试）。`dialog.tsx`/`use-presence.ts` 用原生 `<dialog>`（showModal 模态使背景 inert、Escape 走 `cancel`）加共享 `createPresence`：初始焦点进入第一个字段/复选框、Tab 循环陷阱、关闭后焦点回到触发元素（元素已删除则回到页面标题）、退场期间保持内容并用 epoch 防止旧计时器误关新实例、减弱动效直接到终态；圆润 `.ui-dialog` 在 `<600` 用固定底部表单样式（顶部把手、`env(safe-area-inset-bottom)`、整宽贴底），其余居中。`toast.tsx` 为单实例 `role=status` 礼貌实时区域，固定浮层不推挤内容、不接收焦点、`pointer-events:none`；新结果替换旧内容并轻脉冲，错误状态独立保存不被成功 Toast 清除。
- **Web 项目总览页**（`apps/web/app/projects-panel.tsx`）：项目卡片显示标题入口（标题按钮 `::after` 拉伸覆盖整卡，整卡 hover/focus-visible/active 有可见状态，管理动作在动作层之上）、潮线进度、资料/章节/到期卡片徽标与最近活动相对时间；网格 `<600` 单列、`600–1007` 两列、`≥1008` 三列。空态「暂无项目」与唯一实心主按钮「新建项目」；有项目时唯一实心主按钮在页头，卡片管理为低权重文字按钮。新建/重命名/删除共用“意图 `open` + 保留退场内容 + `onClosed` 清空”的弹窗数据流，关闭后重置；删除先读取真实 `getProjectDeletionSummary` 并列出 `formatProjectDeletionLines` 级联清单，必须勾选「我已知晓，删除后无法恢复」才能启用实心危险确认。写入成功后才关闭并更新本地总览/显示 Toast，随后静默刷新；写入失败保留输入与弹窗并就地显示原因；`busyRef` 同步防重复提交；列表刷新失败显示独立错误与重试而不把已成功写入误报为失败。`apps/web/app/lib/storage.ts` 的 `window.__zhiyuRepositoryHooks` 仅用于 Playwright 失败/延迟注入，未安装时返回原始仓库。
- **原生通用控件**（`apps/native/src/ui.tsx`）：`AppButton`（同 Web 五种形态，`busy` 禁用重复提交、保持 `accessibilityLabel` 稳定并显示 `ActivityIndicator` + 进度文案）、`IconButton` + `CloseGlyph`（必填 `label`，用本地两条线绘制关闭图标）、`AppTextField`（错误 `accessibilityRole=alert`/`accessibilityLiveRegion=polite`）、`Badge`、`TideProgress`（进度轨 `accessibilityRole=progressbar` + `accessibilityValue`，数字文字作为独立可读节点）、`SurfaceCard`、`LoadingState`（ActivityIndicator + 「正在加载项目列表…」+ 静态骨架）、`EmptyState`/`ErrorState`、`Toast`/`useToast`（绝对定位 `pointerEvents=none`、`accessibilityLiveRegion=polite`、新消息轻脉冲、4.2s 自动消失）以及 `AppModal`。`AppModal` 复用共享 presence 生命周期 + `Animated`（reduced 直接设终值），支持 Android 返回键/无障碍 Esc、焦点进入与归还（`findNodeHandle`/`AccessibilityInfo.setAccessibilityFocus`，尽力而为）、底部把手与仅 Android 的 `SafeAreaView` 底部安全区（`sheet-safe-area.tsx` / `sheet-safe-area.android.tsx`）、键盘避让；`AppButton`/`IconButton` 经 `FeedbackPressable`（转发 ref）得到 Android 有界涟漪或紧凑 `Animated` 缩放。
- **原生项目总览页**（`apps/native/src/projects-section.tsx` + `app.tsx`）：`app.tsx` 以 `overviews`、`projectsStatus`、`projectsError`、`dialogOpen` 与 `busyRef` 管理状态，启动/返回项目/切回项目时读取总览或静默刷新，加载/错误/重试/空态均用具名状态；`ProjectsSection` 渲染 1/2/3 列自适应卡片（标题为可访问进入按钮、潮线进度、资料/章节/到期卡片徽标、最近活动相对时间、文字形态重命名/删除）、底部表单或居中弹窗（由 `dialogPlacement` 决定）、级联删除清单与勾选确认；写入成功才更新本地总览并显示单实例 Toast，保存失败保留表单并在字段/复选框下显示错误。删除摘要读取失败沿用页面错误显示并可再次触发重试；`storageError` 不会被 Toast 清除。

## 项目工作区、首页与更多入口（#61 as-built）

- **共享读取模型**（`packages/storage/src/workspace.ts`）：`buildProjectHome()` 输出 `empty / complete / active` 三态、真实任务百分比和唯一的下一项任务。章节路径由 `parent_id` 回溯；资料目标由范围结构生成「阅读《…》第 2–5 页」「阅读《…》第 2 章」「观看《…》至 90%」或「观看《…》0:00–1:30」，不直接展示 `1-5` 等输入；牌组显示卡片/到期数并决定前往复习或卡片，测验显示题量/最近成绩并决定开始作答或添加题目。`buildProjectActivity()` 区分资料、章节、资料任务、牌组任务、测验任务，非法或久远时间都有可读回退。
- **Web 地址与恢复**（`apps/web/app/lib/project-route.ts`、`app/project/[id]/[[...section]]/page.tsx`、`app/workspace.tsx`）：项目地址固定为 `/project/<id>`，首页、目录、更多、资料、卡片、测验、复习范围与具体测验分别有独立路径，刷新或直接访问只恢复地址页。项目壳在 History API 导航中保持同一 React 实例；页签使用 `tablist/tab/tabpanel`、`aria-selected` 和 `aria-labelledby`，方向键/Home/End 移动焦点。每个历史条目在离开前保存 `scrollY` 与 `data-focus-key`/可访问名称/文本签名，后退时先恢复滚动再聚焦触发入口；目标消失时聚焦当前标题并播报。深层路由只接受上述规范段，未知测验/牌组/项目以具名状态和返回按钮结束。
- **Web 项目场景**（`project-home.tsx`、`project-more.tsx`、`workspace.css`）：固定页头包含返回、项目标题、AI 助手和项目设置；实心主按钮不在页头。首页的潮线、数字和统计并列表达进度，下一项任务卡使用浮标橙边界成为唯一最高层级；空态提供新建章节、导入资料和 AI 生成目录，完成态保留复习到期卡片或返回目录。最近活动以类型徽标、标题和相对时间组成列表。更多页三张卡显示资料数、卡片到期数与测验待完成数，无内容时仍解释用途并给首个动作。项目设置复用 `Dialog`：名称、五统计和三档权限说明；保存中整组控件禁用并显示进度，只有写入成功才更新界面/Toast，失败在原处保留输入与错误；删除放入设置内的二级确认。
- **动效与原生**：页签切换只移动共享胶囊并让 route panel 做短促内容更新，页头/页签/AI 面板不重建，AI 输入保存在壳层状态中；深层进入按 `forward` 向右、后退按 `back` 向左做小位移淡入，快速切换由 React 替换旧节点，CSS 动画没有需要清理的计时器，`data-motion=reduced` 直接到终态。原生 `workspace-navigation.ts` 维护等价子路由栈与父子关系，Android 系统返回逐级弹栈、页头返回按父页归位并在根节点返回项目列表；共享 `ScrollView` 按子路由保存/恢复偏移，首页、更多、卡片复习与测验作答的稳定焦点键在返回后经 `AccessibilityInfo.setAccessibilityFocus` 回到原触发入口，入口消失则落到项目标题并播报，缺失测验/牌组同样以 live region 说明。`workspace.tsx` 用共享 token 驱动标签指示与内容过渡，隐藏激活项目上的全局「项目」页标题，设置沿用 `AppModal` 的焦点、Escape、退场和减弱行为。

## 学习目录的三级树、折叠与重排（#62 as-built）

- **读取模型与编号**（`packages/storage/src/workspace.ts`）：`buildProjectOutline(workspace, now)` 按真实 `parent_id` 构造递归树，同一父章节内依次编号 `1 / 1.1 / 1.1.1`；每个章节沿用跨分支完成数 `done/total`。任务点分为 `material / deck / quiz`：资料给出关联资料与中文目标范围，牌组给出卡片、到期和已复习数，测验给出题量与最近成绩；`completed / pending / due / reviewed / suspended / error` 都带中文状态文字，关联资料/牌组/测验缺失时明确提示更新任务点。模型不包含折叠、菜单或草稿，刷新和 AI 写入后的统一重读不会恢复界面瞬时状态。
- **层级与任务行**（`apps/web/app/outline-panel.tsx`、`workspace.css`）：目录是递归 `<ol>/<li>`，子分支拥有缩进、左引导线和独立高度轨道，不是按深度增加外边距的平铺卡片。章节行同时显示编号、标题与「已完成 X / Y」；折叠按钮通过 `aria-expanded/aria-controls` 控制分支，隐藏分支保留动画轨道但设为 `inert`，不能 Tab 进入或 Pointer 点击，键盘事件后焦点仍在父章节按钮。任务行以类型图标/徽标、标题、状态徽标、摘要和动作组成；已完成标题使用次级字重、删除线与「✓ 已完成」文字，暂停、待复习、待学习、错误均有文字。长标题与按钮允许换行，390px 与 200% 文本放大不截断。
- **操作层级与对话框**：页头只有一枚实心主操作「新建章节」。创建子章节、添加任务点、编辑、上移/下移直接出现在章节或任务行，删除收入以 `aria-haspopup="menu"` 标注的更多菜单；图标按钮都有包含对象名称的可访问名称，全部命中区 ≥44×44。新增/编辑共用 `Dialog`，新任务在资料/牌组/测验间切换时只渲染相应字段；资料字段默认项目首份资料并要求有效范围，视频留空按 90%，牌组/测验使用名称必填校验。保存失败保留草稿、弹窗与树原状，成功后才关闭、重读并 Toast；取消与关闭不调用 repository。删除先经 `outlineDeletionMessage()` 展示子章节、任务点和测验题目/作答后果，再使用实心危险确认。
- **折叠、移动与恢复**：折叠集合由 `workspace.tsx` 当前挂载的项目壳持有，切换页签保留，刷新/后退只按 `/project/<id>/outline` 恢复页面与项目，不保存折叠或草稿。移动动作进入一个 promise 队列；每个动作在实际执行前重新读取行位置，快速点击不会丢动作或使用上一个位置的动画坐标。标准动效下移动完成后用 Web Animations 从旧位置平移回新位置并静态高亮一小段；减弱模式跳过错位动画但保留同样时长的静态提示与 live region 文本。每步行先提交成功才更新树，失败保持顺序、在原位置报错；焦点在落位后恢复到同方向按钮，边界禁用时落到移动后的行。空目录根据 `sources.length` 展示创建章节、导入资料、AI 生成目录；无资料时 AI 路径禁用并说明先导入。
- **原生与验证**：`apps/native/src/outline-section.tsx` 使用相同模型、字段、校验与确认，递归分支以原生引导线表达层级；折叠时卸载分支并以 `LayoutAnimation` 改变局部高度（Android 初始化时显式启用该能力），移动通过串行队列、局部布局动画、静态高亮和方向按钮的真实 ref/`AccessibilityInfo.setAccessibilityFocus` 保留反馈。`scripts/smoke-native-windows.ps1` 已同步新对话框标签并检查折叠/更多菜单命中区，原生构建与运行由 CI 复验。`apps/web/scripts/outline-smoke.mjs` 在生产 Web 构建上覆盖空态、三级树、类型对话框、保存失败、跨父编辑、快速重排、折叠 `inert`/会话范围、减弱模式、删除确认、刷新返回、32 组外观矩阵与 200% 文本放大；`packages/storage/tests/outline.test.ts` 在真实 SQLite 仓库上覆盖编号、摘要、状态与删除后果。

## 资料清单、封面状态与安全的导入移除（#63 as-built）

- **共享读取与后果模型**（`packages/storage/src/sources.ts`）：`buildProjectSources(workspace)` 从现有资料派生标题、首字、类型、页数/章节/时长/作者与大小、学习进度、封面状态及关联任务点数；`sourceDeletionSummary(workspace, id)` 列出真实受影响的材料任务点，并说明本地文件、封面、标注和资料专属偏好会被清理。两者只读 workspace，不新增表、迁移或写入。
- **资料页与封面**（`apps/web/app/sources-panel.tsx`、`workspace.css`）：页头唯一实心主操作为「导入资料」，空态提供「导入第一份资料」。同一隐藏多选输入接受 PDF/EPUB/MOBI/AZW/AZW3 和常见视频；串行导入显示 `已处理 X / Y` 与当前文件，按钮和输入在忙碌时禁用，失败项保留文件、原因和重试入口，已有资料不被清空。每行由 52px 文档框或视频框、完整可访问标题、类型徽标、元信息、真实进度与行尾动作组成，窄屏动作换到文本列下方。封面生成中显示匹配方向骨架，标准动效微光、减弱关闭；生成失败、缩略图加载失败和图片解码失败各有文字与原地重试，无封面时使用首字和类型占位。
- **安全移除与阅读宿主**：移除共用 `Dialog`，先展示 `sourceDeletionSummary()` 的任务点清单并要求勾选，取消不写入，忙碌时禁用关闭与重复提交，失败保留资料和弹窗供重试，成功后才乐观移除并静默刷新。`source-reader-host.tsx` 保持项目壳不变，在宿主模态中依次显示准备组件、读取本地资料、恢复阅读记录、打开资料四步骨架与命名标题；文件缺失、解析或播放失败显示原因、返回项目与重试。取消、切换资料、返回或卸载会忽略迟到异步结果并释放阅读器；退出后恢复滚动位置与触发焦点，资料已删除时落到资料页标题并用 live region 播报。
- **原生与验证**：`apps/native/src/sources-section.tsx`、`Reader` 与 `reader/native.js` 复用同一清单、危险确认和命名加载/失败宿主；Reader 的进入状态由共享 `AppModal` 呈现，取消移除归还触发按钮，成功删除后落到标题。Windows/Android 文件选择器支持多选暂存，`copyPicked` 将暂存文件交给 `repo.importSource`，成功后清理、失败可重试。`packages/storage/tests/sources.test.ts` 覆盖模型；`apps/web/scripts/sources-smoke.mjs`（`pnpm test:web:sources`）覆盖空态、导入忙碌/失败重试、封面生成/加载/解码错误与减弱、打开取消/成功/失败重试/返回恢复及移除后回退播报、移除取消/失败重试、四宽度外观矩阵与 200% 文本；既有 Web 冒烟与原生自动化已适配新资料行名称，原生构建与运行由 CI 复验。

## 牌组卡片与专注复习（#64 as-built）

- **共享读取与后果**（`packages/storage/src/cards-page.ts`）：`buildProjectCards()` 从现有牌组/卡片派生牌组对象、学习进度、中文状态与唯一主操作。新卡片保留「新卡片」，已经复习但未到期的卡片是「未到期」，到期卡片是「待复习」，暂停与牌组完成分别有「已暂停」「已完成」文字徽标；项目有到期卡片时主操作为「开始复习」，否则为「新增卡片」。`deckDeletionSummary()` / `cardDeletionSummary()` 生成删除影响清单；没有新增表、迁移或业务写入。
- **管理卡片页**（`apps/web/app/cards-section.tsx`、`apps/native/src/cards-section.tsx`）：页头只有一个实心主按钮；次级导入/导出与摘要并列，牌组作为对象卡显示名称、卡片数、到期/已复习/暂停状态和进度。卡片行先呈现正面，再把背面和「依据」作为普通次级文本；编辑、暂停/恢复在行尾，删除收入“更多/管理”，窄屏时自动换到文本下方。Web 使用共享 `Dialog/Button/Badge/EmptyState`，原生使用 `AppButton/AppModal/AppTextField/Badge/SurfaceCard`；新建/编辑/重命名/删除/Anki 导入导出都不使用浏览器原生确认。校验失败关联字段，删除必须勾选影响确认，写入失败保留草稿、已选文件与弹窗供原位重试；成功写入后才退出并显示状态。暂停失败同样保留该行并显示错误。
- **专注复习与揭晓节奏**（`apps/web/app/review-section.tsx`、`apps/native/src/review-section.tsx`、各自 `workspace.tsx`）：进入复习时项目壳让位于专注视图，只保留返回、牌组/项目范围、完成数与当前卡；项目页签、项目设置和 AI 助手不挂载。空牌组、无到期和仅剩暂停卡给出可读原因与返回卡片页的动作，本轮结束给出复习数量、下一到期和任务点完成提示。点击「显示答案」只同步插入最终可读答案块，题面位置不跳，四档评分与预计间隔同时出现且不逐项错峰；写入中才禁用评分。Web 复习卡以 `.workspace .review-card` 明确覆盖 `.workspace article` 遗留的 grid 规则，保持列向 flex；meta、题面、答案与动作均不伸缩，只有动作通过 `margin-top:auto` 吸收 `min-height` 的剩余空间，避免未揭晓时首行被拉高、答案出现后题面上跳。写入失败保留当前卡与答案并按原评分重试，成功返回后才推进游标。新卡的题面、背面与评分数据在成功状态中同帧就绪，旧卡绝对叠放退场、新卡进入，两个动画都只持续一次进入时长，进度条在同一时长内插值；计时器/原生动画不依赖 `animationend`，下一次操作、减弱切换或卸载都会停止。减弱动效直接到最终卡与最终进度，仍通过静态完成标记和 live region 报告切换。
- **恢复、原生与验证**：复习地址只供已挂载的项目壳在 History API 中保持专注态，全新加载 `/review[/<deckId>]` 由 `restoreProjectRoute()`/服务端重定向回到 `/cards`，不恢复游标、答案、弹窗或在途写入。原生 `BackHandler`/返回层级把复习退回卡片页，并沿用稳定焦点键与滚动恢复。`packages/storage/tests/cards-page.test.ts` 覆盖派生模型与删除后果，`apps/web/tests/project-route.test.ts` 覆盖刷新回落；`apps/web/scripts/cards-smoke.mjs`（`pnpm test:web:cards`）覆盖创建/暂停/重命名/导入失败重试、到期主操作、专注壳、答案位置稳定、四档同帧、写入失败保留、延迟快速评分防重、结束摘要、删除确认、刷新回落、32 组宽度/风格/主题/动效矩阵与 200% 文本。既有 `ai-smoke.mjs` 与工作区冒烟已改用新的卡片行、对话框和复习入口名称；Windows/Android 原生运行由 CI 复验。

## 测验作答、漏答引导与结果揭晓（#65 as-built）

- **共享读取与结果语义**（`packages/storage/src/quizzes-page.ts`）：`buildProjectQuizzes()` 从真实任务点/章节/测验派生章节路径、题目数与题型摘要、完成状态、最高分、最近成绩、最高/最近徽标、每次作答的百分比与错题数，以及「添加题目 / 开始作答 / 重新作答」主操作；只有一条作答且同时最高、最近时合并为「最高 · 最近」。`quizResultSummary()` 把刚落盘的作答与已有历史合并，输出真实提交序号、本次/最高/最近、正确/错误数量与「全部答对 / 全部答错 / 部分答对」。模型只读现有数据，不改变全对计分、历史最多 20 条且保留最高分、错题按正反面去重等规则。
- **测验列表与编辑链路**（`apps/web/app/quizzes-section.tsx`、`apps/native/src/quizzes-section.tsx`）：每个测验作为独立对象卡，先显示章节、题目/题型摘要和完成状态，再显示最高分、最近成绩与作答次数；有题时实心主按钮为「开始作答 / 重新作答」，无题时为「添加题目」。题目管理与作答历史收在次级展开区，编辑/删除是低权重动作，删除进入共用产品对话框并要求勾选，不调用浏览器原生确认。新增/编辑复用共享字段与 `normalizeQuizQuestion()`：切题型保留可编辑选项和答案规则，失败保留题干、选项、答案、目标牌组与勾选状态；成功刷新后才关闭。错题转卡使用目标牌组选择器，提示真实的新增与去重跳过数量；无错题说明无需转卡，无牌组提供创建入口。
- **专注作答与漏答引导**：Web 与原生在进入 `/quizzes/<quizId>` 时让项目壳、页签、设置和 AI 助手退出挂载，只保留返回、测验名、进度、题干与选项。单项/多选/判断分别使用 radio/checkbox 与可检查的选中态；提交前不创建答案、解析或结果节点。提交按钮在漏答时仍可操作；点击后显示「还有 N 道题未作答」，滚动并把焦点移到第一道漏题，给它持续的危险边框、图标与文字。首次进入漏答提示后，本轮剩余时间的漏题数与逐题无效态不再保存为提交当刻快照，而由 `missingGuideActive` 与当前答案实时派生：任何题（包括此前已答的题）被清空都会立即重新计数、高亮并显示错误文案，补答只移除对应题；清空操作本身不增加 `alertVersion`、不重新聚焦，也不重播位移，只有再次点击未答完的提交才执行一次有限提示。标准动效对首题做一次有限位移提示，减弱模式跳过动画但仍保留静态强调与读屏播报。判分请求同步锁防止快速重复提交；只有 `submitQuiz` 成功返回后 Web 才切换结果，失败保留全部答案并允许原位重试；原生同样只在写入成功后显示结果。重答会清除本轮漏答提示状态，返回或卸载会停止本地提示/得分动画并忽略迟到界面更新，已发出的单次写入仍可完成。
- **结果揭晓与转卡**：结果出现时分数、百分比、本次/最高/最近、按真实提交次数计的序号、逐题结论和解析已经是最终可读文本，只有得分条宽度/缩放与少量无文字装饰参与短促揭晓；装饰差错峰使用共享 `--motion-stagger`（圆润 35ms、紧凑 24ms），减弱动效直接终态。每个正确选项带「✓ 正确答案」或「✓ 你的选择 · 正确答案」，每个错选带「× 你的选择 · 错误」，结论同时有图标、文字和语义底色；解析使用普通可换行文本。结果和历史中的最高/最近徽标保持同一语义。错题转卡失败保留目标与对话框，成功只显示仓库返回的真实新增/跳过数。
- **布局、恢复与验证**：测验卡、题目、选项和结果面板都显式覆盖 `.workspace article` 遗留的 grid 规则，设置 `min-width: 0` 与任意位置换行，390/600/900/1440、两种界面风格、明暗、标准/减弱与 200% 文本放大下保持无横向溢出，所有按钮、展开入口和选项命中区至少 44×44。返回列表使用项目壳历史记录恢复滚动与带 `quiz:start:*` 的触发按钮；popstate 恢复独立于普通前后导航聚焦，目标路由先连续两帧完成提交与布局，再确认可见触发入口和可滚动高度，滚动落位后以 `preventScroll` 聚焦入口，目标不可见时先把入口带入视口；有限重试仍找不到目标才落到页面标题并播报。清空恢复快照不会再次触发通用标题聚焦。刷新测验地址仍恢复同一项目和测验，但不恢复未提交答案、结果、弹窗或在途提交。原生使用同一模型与共享 `AppModal/AppTextField/AppButton/Badge/SurfaceCard/FeedbackPressable`，返回栈在切换前保存列表滚动与触发键，回到列表后由 App ScrollView 的下一帧恢复偏移且仅在触发键存在时聚焦该入口，没有 Web 的第二聚焦竞态。`packages/storage/tests/quizzes-page.test.ts` 覆盖模型，`apps/web/tests/project-route.test.ts` 锁定测验刷新上下文；`apps/web/scripts/quizzes-smoke.mjs`（`pnpm test:web:quizzes`）覆盖列表、编辑/删除失败、专注态、漏答、判分重试与防重、揭晓、转卡、返回恢复、32 组外观矩阵和 200% 文本。既有 `smoke.mjs`、`workspace-smoke.mjs` 与 `ai-smoke.mjs` 已同步新入口和可访问名称。

## AI 助手工作栏、对话层级与无障碍（#66 as-built）

- **共享空间态判定**（`packages/design/src/tokens.ts`、`css.ts`）：`styleTokens[style].assistant` 定义 `width: 420`、`minMainWidth: 700`、`fullscreenBreakpoint: 720`、`gap`（圆润 24 / 紧凑 20）与 `pageInset`（20 / 16）；`assistantLayout(platform, viewportWidth, style, measuredNavigationWidth?)` 先扣除平台导航或 Web 实测的 `.nav-shell` 宽度，再按实际可读宽度决定 `fullscreen / modal / docked`。390 为全屏，720/900/1100/1280 为模态抽屉，1440 在两种风格下停靠；圆润阈值 1432、紧凑阈值 1420，避免主内容被 420px 工作栏压缩到 700px 以下。CSS 输出 `--assistant-width/min-main-width/gap/page-inset/fullscreen-breakpoint`，Web 与原生共用。
- **Web 固定全高工作栏与角色化浮层**（`apps/web/app/workspace.tsx`、`assistant-panel.tsx`、`lib/assistant-layout.ts`、`workspace.css`）：页头「AI 助手」开关带 `aria-expanded`/`aria-controls`。非模态停靠态把工作栏放在主内容右侧真实布局列，页面仅在停靠时扩展到全宽并使用 `--assistant-page-inset`，面板 `position: sticky; height: 100dvh`，不覆盖正文、不随正文滚动、无遮罩、不困焦点，打开前后 `scrollY` 不变。空间不足时为右滑模态抽屉，`<720` 为满视口；使用原生 `<dialog>.showModal()` 使背景 `inert`、拦截背景聚焦，Tab 被约束在面板内，并把圆润/紧凑退出时长交给共享 `usePresence`，旧退场计时器不会关闭新实例，减弱动效直接到终态。模态打开时压入同 URL 历史守卫，浏览器/硬件返回先关闭面板；模态关闭总归还触发按钮，非模态仅在焦点位于面板内时归还；停靠态 Escape 仅当焦点/事件在面板内才关闭。
- **面板结构与协作记录**（`apps/web/app/assistant-panel.tsx`）：固定标题栏展示图标、`AI 助手`、当前权限模式徽标、模型可用/未配置状态和关闭按钮；工具栏包含当前对话选择、新建/重命名/删除对话、撤销最近一批、按资料生成目录（有消息后出现）。空态只在内容区放一个「按资料生成目录」入口，无资料时禁用并解释。消息区是 `role=log` 的可滚动区域，自动滚到底部；消息按来源分层：用户右对齐行动浅底，助手内嵌表面，失败/审核拒绝使用危险描边与浅底 + 图标，待确认卡使用浮标橙层级，执行结果逐项显示成功/失败/已取消/已跳过文字与颜色。长文本、代码式文本、操作清单、标题和无换行内容均可换行不溢出。新追加气泡只播放一次短促进场，历史加载/刷新不重播；用户向上阅读时不会被强制拉到底部，而出现可点击「有新消息」，回到底部后消失。
- **原地更新、真实状态与输入保留**：确认、取消、撤销点击后在原消息气泡内显示处理中状态，写入成功并重新读取消息后才原地变成结果，DOM 节点不重建、不重复播报历史；撤销只在成功后更新本地消息并真实刷新工作区，不可撤销时按钮不出现。发送中显示「正在思考… / 正在读取资料并生成目录…」等真实阶段并锁定同对话重复提交；模型未配置、网络/请求失败、自动审核拒绝与待确认均在面板内说明原因和下一步，失败/待确认/拒绝时保留草稿，不误写项目。按资料生成目录改为共享 `Dialog`，保留补充要求、已有目录时的重新生成说明、源资料复选框、取消、忙碌禁用与失败保留重试；改名与删除也使用产品内 `Dialog`，不调用浏览器 `confirm`。权限保存在项目设置后标题栏和新请求立即使用最新模式；输入草稿仍由项目壳持有，切页签与重开不丢失；贴底输入区使用网格末行、`env(safe-area-inset-bottom)` 与 `100dvh` 避让键盘/安全区。
- **原生外壳**（`apps/native/src/app.tsx`、`assistant-panel.tsx`、`ui.tsx`、`sheet-safe-area*.tsx`）：`App` 用同一 `assistantLayout` 决定停靠/抽屉/全屏；停靠栏移出 `ScrollView` 成为右侧 420dp 固定全高列，主内容在左侧滚动且保留可读宽度。模态/全屏使用 React Native `Modal` + 共享 `useNativePresence` 从右滑入、可中断退场、遮罩、Android 硬件返回/无障碍 Esc、安全区与键盘避让，模态初始焦点进入输入区并在关闭后归还项目页头触发按钮；停靠态不困焦点，仅面板关闭按钮显式关闭时归还。标题栏、对话切换、工具栏、空态唯一目录入口、消息层级、待确认/结果原地状态、新消息按钮、草稿保留与失败不清理输入均与 Web 对齐；目录选择、改名与删除统一走 `AppModal`，原有仓储读取、自动审核、权限、确认、撤销与真实工作区刷新逻辑不变。
- **验证**：`packages/design/tests/assistant.test.ts` 覆盖 390/720/900/1100/1280/1440、平台导航宽度、圆润/紧凑阈值两侧、主列 ≥700 与 CSS 变量；`apps/web/scripts/assistant-smoke.mjs`（`pnpm test:web:assistant`）覆盖空间态全矩阵、阈值两侧、停靠几何与不覆盖、模态遮罩/背景 inert/焦点循环/归还、Escape、非模态背景操作、退场中断、空态单入口、目录弹窗、消息层级、请求失败保留草稿、长对话新消息提示、同气泡取消/撤销、权限标题同步、历史不重播、减弱终态与 200% 文本；`ai-smoke.mjs`、`workspace-smoke.mjs` 与 Windows 原生冒烟已同步新选择器。Android/Windows 原生构建与运行由 CI 复验。

## 五类设置中心、实时预览与存储可视化（#67 as-built）

- **共享设置模型与地址**（`packages/storage/src/settings-center.ts`、`packages/appearance/src/index.ts`）：五类固定为「外观」「阅读偏好」「模型接口」「本地存储」「关于与许可」；`normalizeSettingsCategory()`/`settingsPathForCategory()`/`settingsCategoryFromPath()` 统一 `/settings/<category>` 往返，`resolveSettingsView()` 在 960px 两侧解析 `hub / spoke / master-detail` 并在跨断点保留已选分类，`settingsTransitionDirection()` 与 `settingsBackAction()` 统一方向过渡和原生窄屏返回 Hub。分类摘要由 `describeReaderSettings()`、`describeAiSettings()`、`describeStorageUsage()`、`describeAboutSettings()` 和 `appearanceThemeSummary()`/`appearanceMotionSummary()`/`appearanceEffectiveOutcome()` 派生；`describeAiProvider()` 仅输出协议、模型、密钥是否保存与视频转写状态（不包含密钥值）；`storageBreakdown()` 生成资料/封面/其他数据的分段、占比、配额与空态/超额标记；`normalizeAppVersion()` 保留真实发布版本。没有新增表、迁移、模型协议或阅读偏好字段。
- **Web 设置壳与导航**（`apps/web/app/settings/settings-center.tsx`、`page.tsx`、`[category]/page.tsx`）：`/settings` 根在宽屏默认展示外观、窄屏展示分类 Hub；`/settings/[category]` 可刷新、分享与浏览器后退，非法分类回到设置根。宽屏 `>=960px` 为左侧分类和右侧详情，切换分类复用同一个 `.settings-center` 壳，只替换右栏并移动 `.settings-nav-marker`；窄屏进入/返回在 Hub 与带「返回设置分类」的 Spoke 间切换，标准动效按方向轻移淡入、减弱直接终态。进入二级页前把 Hub 滚动位置写回历史条目，返回后恢复滚动并聚焦刚进入的分类；摘要和面板异步读取都带活动/请求代次保护，快速切换不显示迟到内容；每类入口均显示真实摘要并关联读屏描述。
- **外观与阅读偏好**（`apps/web/app/settings/appearance-settings.tsx`、`reader-settings.tsx`、`apps/native/src/settings-appearance.tsx`、`settings-reading.tsx`）：外观用 `@zhiyu/design` 真实浅/深色生成跟随系统（双预览）、浅色、深色三张预览卡，主题/圆润紧凑/动效立即改变根属性与整个应用，同时显示选择摘要和「当前生效」结果；本地存储不可用时明确提示仅本次生效。阅读偏好顶部以当前字体、字号、行高、段距、字距、对齐、主题、版心渲染同一段中文双段预览；Web 7 个滑块带可读 `output`/`aria-valuetext`（原生为可触摸拖动、可用读屏增减的可访问滑块），拖动先合并待保存补丁再防抖保存，字体下拉与对齐/主题/布局/翻页/PDF 分段立即保存；失败保留预览并给「重试保存」；「恢复默认偏好」经共享 `Dialog`/`AppModal` 确认，只重置全局与 PDF 默认值、保留单本资料独立设置，取消不写入、失败不误报；翻页动画始终保留用户选择并说明全局减弱动效下的降级。
- **模型接口、模型状态与请求限制**（`apps/web/app/settings/ai-settings.tsx`、`apps/native/src/ai-settings-section.tsx`）：条目以协议徽标、模型名、密钥是否保存和「视频转写：未启用（使用已导入字幕）」描述，不向列表或编辑表单回填密钥明文；新增/编辑/删除统一使用产品内共享 `Dialog`/`AppModal` 与共享字段，校验就地关联，保存失败保留草稿、删除确认或模式选择并可原位重试，成功写入后才更新状态；Web 明示同源代理（仅 HTTPS 或本机回环、不跟随重定向）、浏览器直连（需 CORS）与 Android/Windows 原生直连限制。
- **本地存储与关于许可**（`apps/web/app/settings/storage-settings.tsx`、`about-settings.tsx`、`app/api/licenses/[name]/route.ts`、`apps/native/src/settings-storage.tsx`、`settings-about.tsx`）：本地存储展示真实已用空间、数据库与配额比例；分段条以实色、斜纹、点状三种形状和带数值的图例共同表示资料、封面、其他数据，不靠颜色单独区分。刷新统计有加载/忙碌/失败重试，卸载与请求代次保护避免过期结果；残留清理经产品内模态二次确认，失败保留弹窗并重试，成功展示真实清理数量与「无残留」。关于页显示打包图标、根 `package.json` 真实版本与本地离线定位，无隐私卡、更新检查或外链；许可证通过本地 `/api/licenses/[name]` 在点击查看或下载时才读取，加载中、失败重试、正文查看与下载均可用；原生通过动态导入许可证文本，并复用原生临时文件与保存对话框写出许可证。
- **验证**：`packages/storage/tests/settings-center.test.ts` 覆盖五分类、地址往返、960px 布局与返回、摘要、AI 条目脱敏、存储分段边界、版本及恢复默认不触及单本设置；`packages/appearance/tests/appearance.test.ts` 覆盖选择摘要与真实生效；`apps/web/tests/settings-route.test.ts`、`apps/native/tests/settings-navigation.test.ts` 与 `apps/native/tests/license-text.test.ts` 锁定 Web/原生路由返回、发布版本与许可证同步；`apps/web/scripts/settings-smoke.mjs`（`pnpm test:web:settings`）覆盖五分类地址/刷新/后退/跨断点、壳复用与标记移动、Hub 滚动焦点恢复、迟到响应竞态、三张外观预览与保存失败、阅读预览/防抖/重试/默认确认/减弱降级、模型对话框脱敏与失败保留、存储分段/配额/刷新竞态/清理失败重试、许可证懒加载失败与下载、390–1440 × 双风格/明暗/动效矩阵及 200% 文本。既有 `smoke.mjs`、`foundation-smoke.mjs`、`ai-smoke.mjs`、`assistant-smoke.mjs` 已适配分类子地址与模型对话框；CI 已运行专项冒烟，原生 Android/Windows 冒烟同步 Hub/分类与清理流程并由 CI 复验。

## 阅读器与视频外壳（#68 as-built）

- **共享外壳模型与令牌**（`packages/design/src/reader-shell.ts`、`tokens.ts`、`css.ts`）：`styleTokens[style].reader` 定义圆润/紧凑侧栏宽度 352/320px、停靠断点 900px、圆润底部抽屉断点 700px 与 78dvh 最大高度；`readerPanelPresentation()` 统一宽屏 `docked` 侧栏、圆润窄屏底部 `sheet`、紧凑窄屏 `modal` 侧边抽屉及其停靠边、role、遮罩与安全区；`readerPanelFocusPolicy()` 区分模态/未固定面板的画布隔离与固定停靠侧栏的非模态策略；`readerPageTurnMotion()` 组合阅读偏好「平滑滑动/无动画」与有效应用动效，明确 `disabled / appearance-reduced / enabled`；`readerFullscreenCapability()` 返回原生、平台沉浸、应用内伪全屏或不可用原因；`scopedDesignTokenCss('.reading')` 输出仅作用于阅读器根节点的语义变量、风格组合与减弱时全零规则。
- **共享阅读器内核增强**（`reader/core.js`、`reader/styles.js`）：保留 PDF/EPUB 排版、纸面与用户主题色以及 HTML5 `<video controls>` 解码播放能力，外壳工具栏、目录/设置/标注/搜索、选区菜单、笔记对话框、Toast、字幕逐字稿与视频控制条只消费共享语义令牌与字体/间距/圆角/动效角色。`data-style/theme/motion/page-animation/page-animation-reason` 实时反映有效外观；面板用共享 `createPresence` 和停靠边 CSS 关键帧执行可中断进出场，`data-panel-state` 在退场中保持内容、`inert` 禁用退场面板、重开清除旧计时器，离开阅读器 dispose 全部控制器并恢复应用壳。打开面板时焦点进入并由 `Tab`/`Shift+Tab` 约束，`Escape` 依次关闭笔记对话框、选区菜单、最上层/固定面板、全屏，最后退出；关闭归还保存的触发元素，应用壳沿祖先链临时 `inert` 防止误触，恢复时还原。打开面板/全屏只更新外壳与视口布局，不重建 PDF 页、不改电子书 CFI 或缩放。
- **全屏与视频外壳**：工具栏与视频壳都有可发现的「全屏 / 退出全屏」入口和固定退出按钮，优先原生 Fullscreen API、其次原生沉浸回调、最后应用内全屏；不可用环境显示「全屏不可用」并在标题/读屏名称给出原因。视频字幕/逐字稿为可关闭内联 `<details>` 面板，播放列表与倍速/前后跳转控制自动换行，不遮挡播放/暂停/进度核心控件；加载失败进入具名宿主错误（或壳内 alert 卡片）并提供重试/退出，不伪造播放状态。书签用 `aria-pressed` +「书签/已书签」+ live toast；高亮/笔记失败保留文本选区或草稿、原位显示失败原因，成功后才更新列表与徽标，颜色/删除失败回滚控件值。
- **跨端实时同步与原生壳**：Web `source-reader-host.tsx` 通过 `MutationObserver` 将根节点有效外观送入 `setAppearance`；原生 `reader-bridge.ts` 接收实时 `appearance` getter，`ready` 消息发送当前有效值，Android WebView 随 prop 注入、Windows 独立阅读窗口由主窗口 `postMessage` 接收。Android `video.tsx` 接收 `App` clone 注入的实时 `appearance`，以 `nativeColors`/`styleTokens`/`FeedbackPressable` 重建响应式视频外壳（宽屏分栏、窄屏堆叠、系统字号缩放、加载/失败重试退出），不替换 `react-native-video` 播放与原生控件。`scripts/smoke-native-windows.ps1` 与 `scripts/smoke-native-android.py` 增加阅读导航/全屏/返回路径断言。
- **验证**：`packages/design/tests/reader-shell.test.ts`、`apps/native/tests/reader-bridge.test.ts` 与 `node apps/web/scripts/reader-shell-smoke.mjs`（`pnpm test:web:reader-shell`，已接入 CI）覆盖面板形态/焦点/退场重开、全屏恢复与降级、翻页语义矩阵、PDF/EPUB/视频真实流程、实时主题/风格/动效同步、标注失败保留与成功反馈、390/1440 × 两风格/明暗/动效、200% 文本及既有冒烟回归。

## 三端视觉与动效验收基线（#69 as-built）

- **可重复 Web 入口**：`pnpm acceptance:web`（源码 `apps/web/scripts/acceptance.mjs`、`acceptance-matrix.mjs` 与纯计划 `lib/acceptance-plan.mjs`）要求先存在 `apps/web/.next/BUILD_ID`，默认基于该生产构建在随机回环端口启动 Next 生产请求处理器（也支持 `ZHIYU_URL` 复用已启动服务），按顺序执行完整状态矩阵与 12 个既有冒烟的回归复跑。每个步骤写入 `.artifacts/acceptance/summary.json`、`matrix.json`、`logs/*.log` 与 `screenshots/*.png`；`ZHIYU_ACCEPTANCE_OUT` 可指定输出目录，`.artifacts/` 已被忽略。失败信息固定包含屏幕、状态、宽度、风格（圆润/紧凑对应 `md3/winui`）、主题、动效、文本放大比例与失败类型（横向溢出、关键文字截断、命中区、可访问名称、控件越界、标题/主操作/角色/焦点/语义数量等）。
- **完整矩阵与状态分层**：矩阵固定为 11 个宽度 `390/412/600/601/720/820/900/1008/1200/1280/1440` × `md3/winui` × `light/dark` × `standard/reduced` × `normal/200`，共 176 格。所有状态都在同一生产包和同一真实 OPFS 仓储上先通过 UI 建立固定数据，再对每个状态跑满 176 格；覆盖项目总览空/有数据、项目首页空/进行中/完成、目录三级树/折叠/重排后、资料生成占位/导入 busy/封面错误/有数据、卡片空/到期/暂停、复习正面/答案评分/失败保留/完成、测验作答/漏答/失败/错误结果解析/历史、AI 空对话/对话/待确认/请求失败（每态随宽度验证全屏/模态抽屉/非模态停靠）、五类设置（外观/阅读偏好/模型接口/本地存储残留/关于）、PDF 阅读器外壳/导航面板/视频控制层，以及项目、项目设置、卡片、题目、移除资料、清理残留六类共享弹窗/底部表单。200% 文本同时放大全部 8 个共享字号与行高角色，而非只放大正文。
- **外部行为与角色断言**：每格检查根节点有效外观与令牌完整（颜色、圆角、按压/动效时长、主题画布色、字号）、文档无横向溢出、标题/按钮/页签无文字范围或滚动宽度截断、可见交互目标 ≥44×44 且不越出视口、交互控件具备可访问名称、全局导航唯一 `aria-current` 与预期底栏/88px 导轨/248px 展开骨架、项目页签 `aria-selected` 与 `tabpanel` 关联、设置分类面板存在。弹窗校验原生 `<dialog>` 的 `:modal`/`aria-modal`、焦点进入、内部溢出与圆润 `<600` 底部表单/其余居中几何；AI 面板校验停靠态不谎称模态且背景可聚焦、模态/全屏态背景被约束且焦点在面板内。剩余高风险外部行为由同一入口中的冒烟复跑证明：保存/评分/判分/清理失败不改状态且可原位重试、忙碌防重、返回滚动与焦点恢复、刷新/深链仅恢复页面、Toast 单实例不接收焦点不拦截指针、旧 `standard` 存档迁移与三档真值表。
- **动效与减弱模式**：矩阵逐格验证标准模式 `--motion-duration-enter/exit` 与按压缩放非零/非一、减弱模式全部为 0/1；标准动作确实发生且可被新操作/减弱切换中断由专项冒烟覆盖：页签胶囊与路由内容（`workspace-smoke`）、目录折叠高度过渡与 WAAPI 重排/快速队列（`outline-smoke`）、复习同帧揭晓与重叠换卡（`cards-smoke`）、测验漏答脉冲与得分条/错峰标记（`quizzes-smoke`）、AI 面板退场中重开/模态约束/返回守卫（`assistant-smoke`）、共享弹窗/底部表单退场与 Toast（`projects-smoke`）、设置选中标记与方向过渡（`settings-smoke`）、阅读器面板退场中重开/全屏/标注与视频控制层进入过渡及字幕面板过渡（`reader-shell-smoke`，`reader-video-controls-in` / `reader-video-panel-in`，减弱模式均为 `none`）。减弱动效对同一组动作立即到终态并保留静态高亮、文字、焦点与形状线索；未引入第三方运行时动画库。
- **原生验收与留档**：`scripts/smoke-native-android.py` 在 API 36 模拟器上先清空测试数据，再以确定像素/密度覆盖 411dp 手机底栏与 640dp 平板 88dp 导轨，覆盖圆润/紧凑、浅/深、标准/减弱、1.5× 系统字号、强杀重启持久化、底部表单/居中弹窗、校验错误保留弹窗、字段焦点、返回键逐级路由/设置 Hub、未配置模型状态与可选 PDF 阅读流程；输出 `.artifacts/native-android/{results.json,*.png,*.xml}`。`scripts/smoke-native-windows.ps1` 在 800px（48px 图标轨）与 1400px（约 248px 展开侧栏）窗口、圆润/紧凑、浅/深、标准/减弱、150% 系统文字缩放、键盘 Escape 关闭弹窗、字段键盘焦点、校验错误不误报、清理残留、独立阅读窗口实时同步、无模型 AI 草稿、删除后状态恢复等路径上断言真实控件与命中区，并输出 `.artifacts/native-windows/{results.json,*.png,*.txt}`。Android 与 Windows 原生构建/运行由 CI 复验；本机非 ASCII 路径与无桌面会话限制不作为通过依据。
- **#69 发现并修复的阻断**：验收基线实际发现两处视觉/无障碍缺陷并已最小修复：`shell.css` 的跳过导航链接与 600–1007px 图标轨品牌入口宽度不足 44px，现分别使用 `min-height: var(--min-target)` 与 `min-width: var(--nav-min-target)`；`shell.css` 旧的 `.workspace strong { flex: 1; min-width: 120px }` 泄漏到按钮内部，使 720px 复习四档评分按钮内容溢出并被裁切，现对 `.workspace button strong/small` 复位 `flex: none; min-width: 0`，并让 `.review-rating-copy` 受按钮内容宽度约束。两处均已在矩阵实跑中复验通过。
- **已知限制**：Web 200% 文本放大通过同一组共享排版 CSS 变量模拟（与浏览器文字缩放同源的布局输入），不改变视口 CSS 像素宽度；原生实机矩阵只能在 CI 的模拟器/桌面 runner 完成，本地以脚本语法、纯函数、类型检查与构建门禁验证；Android 仅存在底栏/导轨两种骨架，展开侧栏由 Web 与 Windows 覆盖；Windows 原生圆润风格不伪造 Material 任意原点涟漪，Android 圆润涟漪为原生有界 `android_ripple`。除这些平台边界外没有未关闭的 0.6.1 阻断缺陷。

## 测试与验证

- #69 验收基线：`pnpm acceptance:web` 的 176 格 × 42 状态矩阵与 12 个既有 Web 冒烟全部实跑通过，`tests/acceptance-plan.test.js`、`tests/native-acceptance.test.js` 与 `tests/release-version.test.js` 锁定矩阵、原生脚本能力与版本；`pnpm test` 共 381 项通过。原生脚本完成 Python `py_compile`、PowerShell AST 与静态能力检查，实机结果由 CI artifacts 留存；详见 [docs/agents/release-0.6.1.md](./release-0.6.1.md)。
- 共享层：`pnpm test` 现会先构建 `@zhiyu/design`、`@zhiyu/appearance`、`@zhiyu/storage`，并运行 `packages/design/tests/*.test.ts`、`packages/appearance/tests/*.test.ts`、既有 storage/native 测试与旧回归测试。
- `packages/design/tests/tokens.test.ts`：令牌在每个风格/明暗组合下完整，实际前景/背景对比度达 AA 4.5:1，控件边界对相邻表面 ≥3:1，动效角色/减弱归零，圆润涟漪/紧凑缩放与 3px 强调条，涟漪几何（指针实际坐标、键盘中心覆盖最远角），列表错峰，导航骨架各平台断点，CSS 变量生成。`packages/design/tests/presence.test.ts`：生命周期、退场中断/旧回调隔离、销毁清理、减弱立即结束、三种角色策略/焦点归还。
- `packages/appearance/tests/appearance.test.ts`：三档选项/默认 auto、真值表、主题解析、v1→v2 迁移（旧 reduced 保留、旧 standard→auto、v2 显式 standard 保留）、容错、序列化往返、bootstrap 在假 DOM 中的有效根属性与 v1 写回、bootstrap 与共享解析矩阵一致。
- Web：`pnpm build:web` 后在 `pnpm --filter @zhiyu/web start` 上运行 `node apps/web/scripts/foundation-smoke.mjs`，覆盖系统默认、真值表/持久化/迁移、无客户端脚本首屏、实时系统与跨标签页同步、存储失败提示、圆润指针/键盘涟漪与清理、紧凑无涟漪/强调条/缩放变量、减弱零过渡与选中保留、390/600/1008/1440 × 浅深 × 标准/减弱 × 两风格矩阵的无横向溢出与命中区、200% 字号令牌放大。既有 `apps/web/scripts/smoke.mjs` 的外观选项已更新为「圆润/紧凑」并按 fieldset 分组定位。
- #60 Web：`node apps/web/scripts/projects-smoke.mjs`（同一生产服务）覆盖：加载骨架/空态唯一主按钮、初始读取失败与重试、字段校验 `aria-invalid/aria-describedby`、键盘新建/重命名/删除、弹窗焦点进入/Tab 循环/关闭归还触发元素、Escape 退场存在中间态、圆润窄屏底部表单（把手/贴底/整宽）与紧凑/宽屏居中弹窗、保存失败保留输入并重试、忙碌禁用 + `aria-busy` + 进度文案 + 同一表单重复提交仅一次写入、级联删除清单/勾选门槛/删除后焦点回到标题、成功 Toast 与刷新错误并存、Toast 单实例/不拦截/不抢焦点、减弱动效零动画且不经过退场中间态、390/720/1008/1440 × 圆润/紧凑 × 浅/深 × 标准/减弱 矩阵的列数/无横向溢出/命中区 ≥44/无卡片入场动画/无上浮，以及 200% 文本放大。`packages/storage/tests/overview.test.ts` 覆盖相对时间边界、任务/资料/章节/暂停与非到期卡片的派生、活动时间、顺序、空项目与删除后的总览；`packages/design/tests/tokens.test.ts` 增加 `dialogPlacement` 与 `onDanger` 对比度断言。
- #61 Web/共享：`node apps/web/scripts/workspace-smoke.mjs` 覆盖真实项目地址、刷新/后退/分享、页头与页签实例保持、tab 键盘语义、下一项任务完整目标、更多三卡摘要、设置名称/权限的失败/忙碌/成功、滚动与焦点恢复、缺失测验/项目具名状态、快速切换无残留、390/720/1008/1440 × 两风格/明暗/标准与减弱矩阵和 200% 文本放大。`packages/storage/tests/project-home.test.ts`、`apps/web/tests/project-route.test.ts` 与 `apps/native/tests/workspace-navigation.test.ts` 分别锁定派生文案、URL 往返与原生逐级返回。
- #62 Web/共享：`packages/storage/tests/outline.test.ts` 覆盖真实仓库上的三级编号、分支完成数、资料/牌组/测验摘要、缺失关联文字状态和删除级联文案；`node apps/web/scripts/outline-smoke.mjs` 覆盖空目录三路径、资料导入前后引导、对话框校验/失败重试、三级嵌套、跨父编辑、快速重排后的最终顺序与焦点/高亮、`inert` 折叠与会话范围、刷新清除草稿/折叠、减弱动效、删除确认与失败重试、地址返回、390/600/900/1440 × 两风格/明暗/标准与减弱矩阵和 200% 文本放大。目录地址与原生根级返回另由 `project-route.test.ts`、`workspace-navigation.test.ts` 锁定。
- #64 Web/共享：`packages/storage/tests/cards-page.test.ts` 覆盖牌组摘要、状态、主操作和删除后果；`apps/web/tests/project-route.test.ts` 锁定复习刷新回落。`node apps/web/scripts/cards-smoke.mjs` 覆盖失败重试、防重评分、专注壳、揭晓稳定、换卡清理、Anki 导入失败保留与重试、响应式矩阵和 200% 文本；`ai-smoke.mjs` 与 `workspace-smoke.mjs` 同步新卡片行与入口名称。
- #65 Web/共享/原生：`packages/storage/tests/quizzes-page.test.ts` 覆盖测验摘要、空态主操作、最高/最近区分与结果序号；`apps/web/tests/project-route.test.ts` 锁定测验刷新仍保留同一项目/测验上下文。`node apps/web/scripts/quizzes-smoke.mjs` 覆盖题目领域校验与失败保留、原生确认禁令、专注态不泄漏答案、漏答定位与有限提示、减弱静态反馈、判分失败重试/防重、成功后才揭晓、逐题双重编码、转卡去重、无错题/无牌组下一步、返回滚动焦点、32 组外观矩阵和 200% 文本；既有 `smoke.mjs`、`workspace-smoke.mjs` 与 `ai-smoke.mjs` 已适配新的测验入口、题目管理、作答/结果标签与缺失测验专注页。
- #66 Web/共享/原生：`packages/design/tests/assistant.test.ts` 覆盖助手空间态纯函数、平台/实测导航宽度、圆润/紧凑阈值两侧、主列 ≥700 与 CSS 变量；`node apps/web/scripts/assistant-smoke.mjs`（`pnpm test:web:assistant`）覆盖 390/720/900/1100/1280/1440 与阈值两侧 × 两风格 × 明暗 × 标准/减弱、固定全高停靠栏与主列几何、模态遮罩/背景 inert/焦点循环/关闭归还、Escape 与浏览器返回守卫、退场中断、空态唯一入口与无资料禁用、目录弹窗、消息气泡层级、失败保留输入、长对话不被抢滚动与「有新消息」、同气泡撤销/取消、权限标题同步、历史不重播、减弱终态和 200% 文本。既有 `ai-smoke.mjs` 改用 1440 停靠流程及产品内目录/改名/删除对话框，`workspace-smoke.mjs` 改用草稿跨页签/重开与空间态切换断言；Windows 原生冒烟同步权限模式、模型未配置与关闭按钮。
- #67 Web/共享/原生：`packages/storage/tests/settings-center.test.ts` 与 `apps/web/tests/settings-route.test.ts` 覆盖五分类、`/settings/<category>` 地址、960px 两侧布局、摘要、AI 脱敏、存储分段与版本；`packages/appearance/tests/appearance.test.ts` 覆盖有效主题/动效摘要；`apps/native/tests/settings-navigation.test.ts` 覆盖窄屏二级分类返回 Hub。`node apps/web/scripts/settings-smoke.mjs`（`pnpm test:web:settings`）覆盖分类地址恢复与后退、宽屏壳复用/标记移动、窄屏方向过渡、Hub 滚动焦点恢复、快速切换迟到响应、外观三卡预览与保存失败、阅读预览/滑块防抖/失败重试/默认确认/减弱降级、模型条目脱敏/对话框/删除确认/代理限制、存储分段条/配额/竞态/清理、真实版本/许可证失败重试与下载、390–1440 外观矩阵与 200% 文本。既有 `smoke.mjs`、`foundation-smoke.mjs`、`ai-smoke.mjs`、`assistant-smoke.mjs` 已适配；CI 已增加专项冒烟，Android/Windows 原生冒烟改为 Hub/分类切换流程。
- #68 Web/共享/原生：`packages/design/tests/reader-shell.test.ts` 覆盖面板矩阵、焦点策略、翻页动画真值表、全屏能力与作用域令牌；`apps/native/tests/reader-bridge.test.ts` 覆盖实时外观 getter；`node apps/web/scripts/reader-shell-smoke.mjs`（`pnpm test:web:reader-shell`）覆盖命名加载宿主、PDF/EPUB/视频真实流程、实时外观与系统减弱、宽屏侧栏/圆润底部抽屉/紧凑侧边抽屉、退场中重开与离开清理、Escape/Tab/焦点归还、底层 inert、全屏进入/退出/不支持原因、标注失败保留与成功反馈、视频字幕/选集/控件/全屏/失败、390/1440 × 双风格/明暗/双动效及 200% 文本；Windows/Android 原生冒烟脚本增加阅读面板、全屏与返回键路径检查并由 CI 复验。既有 11 个 Web 冒烟与 372 项 `pnpm test` 全部通过。
- 原生探针与降级记录见 [docs/agents/motion-probe.md](./motion-probe.md)；Android/Windows 冒烟脚本外观选项已更新为新标签，并补充总览数字摘要（「已完成 0 / 0 个任务点」「资料 0」「章节 0」「到期卡片 0」/真实资料后的「已完成 1 / 1 个任务点」等）、关键按钮/卡片入口命中区 ≥44、圆润窄屏底部表单与紧凑居中表单的几何断言、删除级联清单文本。Windows 本地 `pnpm build:windows` 与 `scripts/smoke-native-windows.ps1` 已通过；Android 构建/模拟器复验受本机非 ASCII 路径的 `react-native-video` prefab 限制（见 `docs/agents/motion-probe.md`），由 CI 复验。
