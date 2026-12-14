# 知屿 0.6.1 视觉与动效（#59 底座 as-built）

> 状态：0.6.1 已落地共享底座（#59）；项目总览、项目工作区、目录、资料、卡片/复习、测验、AI 助手、设置五分类、阅读器/视频外壳由后续切片按同一套令牌继续重建。0.5.x 的 Vanilla JS/旧版双平台记录已由 Git 历史与 [ADR 0007](./adr/0007-motion-architecture-and-shell-reuse.md)（历史标注）保留；当前架构取舍见 [ADR 0012](./adr/0012-shared-design-tokens-and-native-motion-primitives.md)，跨端动效探针见 [docs/motion-probe.md](./motion-probe.md)。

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
- **原生控件反馈**（`apps/native/src/feedback.tsx`）：`usePressFeedback` 用共享 `controlFeedback` 返回的缩放、时长与曲线驱动 `Animated.timing(scale, { useNativeDriver: true })`；`FeedbackPressable` 在 Android 圆润风格启用 `android_ripple`（有界 `borderless: false`），紧凑风格无涟漪、启用 `Animated` 缩放，减弱时停止/复位；`App` 的新建项目主按钮与导航/品牌入口使用它。原生的 `AccessibilityInfo.reduceMotionChanged` 实时驱动 `systemReduced`，替换了旧的 140ms 全页透明度淡入（已从 App 移除）。
- **共享 presence**（`packages/design/src/presence.ts`）：`createPresence({ role, style, getMotion, scheduler?, onStateChange? })` 暴露 `open/close/toggle/finishExit/setMotion/dispose` 与 `getSnapshot/subscribe`（可直接接 `useSyncExternalStore`）。生命周期为 `closed → open → exiting → closed`；退场计时可由注入调度器驱动，清理/完成不依赖 `animationend`；退场中重开清除旧计时器并递增 epoch，旧令牌 `finishExit` 被忽略；减弱切换立即结束退场；`dispose` 清除挂起计时。角色策略：`modal`（遮罩/焦点陷阱/背景 inert/总是归还触发点/`aria-modal`）、`nonModal`（无遮罩/不困焦点/仅焦点在面板内时归还/`Escape` 关闭）、`toast`（不交互/不接收焦点/`aria-live=polite`）。`focusReturnTarget(role, focusWasInside)` 提供纯函数焦点归还判定，供后续弹窗/侧栏/Toast 切片复用。

## 测试与验证

- 共享层：`pnpm test` 现会先构建 `@zhiyu/design`、`@zhiyu/appearance`、`@zhiyu/storage`，并运行 `packages/design/tests/*.test.ts`、`packages/appearance/tests/*.test.ts`、既有 storage/native 测试与旧回归测试。
- `packages/design/tests/tokens.test.ts`：令牌在每个风格/明暗组合下完整，实际前景/背景对比度达 AA 4.5:1，控件边界对相邻表面 ≥3:1，动效角色/减弱归零，圆润涟漪/紧凑缩放与 3px 强调条，涟漪几何（指针实际坐标、键盘中心覆盖最远角），列表错峰，导航骨架各平台断点，CSS 变量生成。`packages/design/tests/presence.test.ts`：生命周期、退场中断/旧回调隔离、销毁清理、减弱立即结束、三种角色策略/焦点归还。
- `packages/appearance/tests/appearance.test.ts`：三档选项/默认 auto、真值表、主题解析、v1→v2 迁移（旧 reduced 保留、旧 standard→auto、v2 显式 standard 保留）、容错、序列化往返、bootstrap 在假 DOM 中的有效根属性与 v1 写回、bootstrap 与共享解析矩阵一致。
- Web：`pnpm build:web` 后在 `pnpm --filter @zhiyu/web start` 上运行 `node apps/web/scripts/foundation-smoke.mjs`，覆盖系统默认、真值表/持久化/迁移、无客户端脚本首屏、实时系统与跨标签页同步、存储失败提示、圆润指针/键盘涟漪与清理、紧凑无涟漪/强调条/缩放变量、减弱零过渡与选中保留、390/600/1008/1440 × 浅深 × 标准/减弱 × 两风格矩阵的无横向溢出与命中区、200% 字号令牌放大。既有 `apps/web/scripts/smoke.mjs` 的外观选项已更新为「圆润/紧凑」并按 fieldset 分组定位。
- 原生探针与降级记录见 [docs/motion-probe.md](./motion-probe.md)；Android/Windows 冒烟脚本外观选项已更新为新标签。
