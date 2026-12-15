# 知屿 0.6.1 发布前验收结论

> 规格来源：GitHub issue #69「0.6.1-11：三端视觉与动效验收基线及发布收口」。本文只记录实际执行过的验证；未在本机执行的 Android/Windows 实机运行明确标注为 CI 复验项。

## 验收结论

0.6.1 的 Web 视觉/动效矩阵、12 个既有 Web 冒烟、共享单测、类型检查与生产构建均通过；#69 发现的两处阻断缺陷已在票内最小修复并复验。Android 与 Windows 的验收脚本已补齐宽度/导航骨架、明暗、标准/减弱、系统字号、真实点击/校验错误/返回与键盘焦点路径及截图/界面树/结果留档，本地完成语法、AST 解析与静态覆盖检查；实机运行按仓库约定由 CI 的 Android 模拟器与 Windows runner 执行并上传 artifacts。

基于当前可验证范围，**没有未解决的阻断缺陷**。发布 0.6.1 前仍需在 CI 中确认三端构建 job（含 Android/Windows 原生验收 artifacts）全绿；这些原生设备结果不在本机伪造。

## 实际通过的验收矩阵

- **Web 状态矩阵**：`pnpm acceptance:web` 的 `acceptance-matrix` 在构建后的 Next.js 生产包上完成 **42 个状态 × 176 个单元格 = 7392 格**。
  - 维度：11 个宽度 `390/412/600/601/720/820/900/1008/1200/1280/1440` × 圆润/紧凑（`md3/winui`）× 浅/深 × 标准/减弱 × 100%/200% 文本。
  - 状态：`projects-empty`、`home-empty`、`sources-placeholder`、`sources-loading`、`sources-error`、`sources-data`、`outline-tree`、`outline-collapsed`、`outline-reordered`、`cards-empty`、`dialog-card`、`cards-due`、`cards-suspended`、`review-front`、`review-answer`、`review-failure`、`review-complete`、`dialog-question`、`quiz-answering`、`quiz-missing`、`quiz-error`、`quiz-result`、`quiz-history`、`settings-appearance`、`settings-reading`、`settings-models`、`settings-storage`、`dialog-storage-cleanup`、`settings-about`、`projects-populated`、`dialog-project-create`、`home-active`、`dialog-project-settings`、`dialog-source-delete`、`reader-pdf`、`reader-panel`、`video-shell`、`ai-empty`、`ai-conversation`、`ai-pending`、`ai-error`、`home-complete`。
  - 每格断言：令牌完整与主题/圆角/按压缩放/有效动效时长、字号放大、无横向溢出、关键文字不截断、可见交互目标 ≥44×44 且不越界、可访问名称、标题/主操作数量、全局 `aria-current`、底栏/88px 导轨/248px 展开骨架、项目页签语义、弹窗 `:modal`/底部表单或居中几何与焦点、AI 三种空间态的模态/非模态互斥与背景可操作性。
- **既有 12 个 Web 冒烟**：`smoke`、`foundation-smoke`、`projects-smoke`、`workspace-smoke`、`outline-smoke`、`sources-smoke`、`cards-smoke`、`quizzes-smoke`、`assistant-smoke`、`settings-smoke`、`reader-shell-smoke`、`ai-smoke` 全部通过，日志保存于 `.artifacts/acceptance/logs/`。它们继续覆盖：#60–#68 的保存/评分/判分/清理失败不推进且原位重试、忙碌防重、Toast 单实例/不接收焦点/不拦截指针、后退滚动与焦点恢复、刷新/深链只恢复页面位置、旧 `standard`→`auto` 迁移、标准动效实际发生且可中断、减弱即时终态、AI 停靠/模态/全屏角色互斥与阅读器面板/全屏/视频壳行为。
- **共享与构建门禁**：`pnpm typecheck`、`pnpm test`、`pnpm build:web` 通过（详细命令结果见下方）。
- **原生脚本静态/语法检查**：Android 脚本 `python -m py_compile` 通过；Windows 脚本以 PowerShell AST Parser（UTF-8 文本）解析通过；`tests/native-acceptance.test.js` 锁定脚本中的宽度/导航、系统字号、返回/键盘焦点、真实错误与留档能力。
- **一次偶然失败的复盘**：首次串联执行时，`projects-smoke` 在减弱动效关闭弹窗后的单微任务边界读到原生 `<dialog>` 的 `open` 仍为 `true`（`dialog.waitFor(hidden)` 已先满足，React 关闭 effect 尚未提交）。这不是可复现的产品缺陷，也不是放宽断言：已在同一最终条件 `dialog.open !== true` 上加入有界 `waitForFunction` 收敛，保留原有最终 `false` 断言；重跑 `projects-smoke` 与完整 13 步验收均通过。没有移除断言或缩小矩阵。

## 本轮发现并修复的问题

1. **跳过导航与图标轨品牌入口命中区不足 44px**：`apps/web/app/shell.css` 的 `.skip-link` 高度为 42px，600–1007px 图标轨 `.brand` 宽度为 40px。已补 `min-height: var(--min-target)` 与 `min-width: var(--nav-min-target)`，矩阵在 390–1440 × 两种风格下复验通过。
2. **旧 `.workspace strong` 规则泄漏导致复习评分按钮文字裁切**：`shell.css` 的 `.workspace strong { flex: 1; min-width: 120px }` 作用于评分按钮内的 `<strong>`，使 720px 圆润/紧凑布局下四档评分内容溢出按钮。已对 `.workspace button strong/small` 复位 `flex: none; min-width: 0` 并约束 `.review-rating-copy` 宽度，矩阵在全部宽度/风格/主题/动效/放大组合下复验通过。

## 已知限制与降级

- Web 的 200% 文本放大使用共享排版变量模拟文字缩放（不改视口 CSS 像素宽度）；实际浏览器页面缩放属于另一层视口行为，不在本矩阵声称范围。
- Android 仅有底栏（<600dp）与 88dp 导轨（≥600dp）两种骨架；展开侧栏由 Web（≥1008px）与 Windows（≥1008px）覆盖。Android 圆润风格使用原生有界 `android_ripple`，不伪造任意原点涟漪。
- Windows 圆润风格保留选中胶囊/按压反馈，不伪造 Material 任意原点涟漪；系统字号以 Windows `TextScaleFactor=150` 验证并在脚本结束时恢复。
- 目录重排在不稳定测量环境允许降级为即时归位 + 静态高亮 + 焦点保持（仍保留读屏播报），不退回整页淡入/位移。减弱动效下所有时长/位移/错峰/涟漪为零，保留文字、图标、形状与焦点线索。
- 本机未执行 Android/Windows 原生构建或实机模拟；这是仓库环境限制。CI 的三端 job 必须产出并通过 `zhiyu-android-acceptance`、`zhiyu-windows-acceptance` 与对应 APK/可执行文件 artifacts 后才能发布。

## 未解决 blocker

无。当前没有已知的 0.6.1 阻断缺陷；Android/Windows 实机验证结果以 CI 的对应构建与验收 artifacts 为准。

## 复验命令与实际记录

```powershell
pnpm.cmd typecheck
pnpm.cmd test
pnpm.cmd build:web
pnpm.cmd acceptance:web
```

- `acceptance:web` 默认要求先完成 `build:web`，基于构建产物启动生产 Next 服务（或复用 `ZHIYU_URL`），运行矩阵与 12 个冒烟；结果目录为 `.artifacts/acceptance/`，CI 同名上传 artifact。
- 原生复验：

```powershell
python scripts/smoke-native-android.py apps/native/android/app/build/outputs/apk/release/app-release.apk
pwsh ./scripts/smoke-native-windows.ps1 -Executable apps/native/windows/bin/x64/Release/Zhiyu.exe
```

本地实际结果（最终跑次）：

- `pnpm typecheck`：通过（5 个 workspace 包，turbo `8 successful`）。
- `pnpm test`：通过，**381 项测试全部通过**（含新增 `acceptance-plan`、`native-acceptance`、`release-version` 测试）。
- `pnpm build:web`：通过（Next.js 16.5.1 生产构建成功）。
- `pnpm acceptance:web`：通过；最终跑次总耗时 **724,215ms（约 12 分 04 秒）**，`summary.json` 状态 `passed`，13 个步骤（矩阵 + 12 冒烟）的 `exitCode` 全为 `0`。其中矩阵耗时 **433,072ms（约 7 分 13 秒）**，验证 42 状态、每状态 176 格、共 7,392 格，`failure: null`；12 个冒烟耗时分别约 11–41 秒。输出 84 张可人工复核截图（约 9.6MB），以及逐步骤日志与 `matrix.json`。在当前 Codex Windows 沙箱中，所有这些步骤完成并打印 `全部通过` 后，执行包装器因后代浏览器进程句柄未立即回收而保持会话；已手动结束会话，但 `summary.json` 已完整记录每个子步骤正常退出，未修改或伪造任何结果。CI Linux runner 不使用该 Windows 作业包装器。
- 原生脚本检查：`python -m py_compile scripts/smoke-native-android.py` 通过；PowerShell 5 兼容的 AST 解析命令（UTF-8 文本）解析 `scripts/smoke-native-windows.ps1` 通过；Android/Windows 真实构建、模拟器/桌面运行留待 CI 三端 job 执行并上传 artifacts。
- `git diff --check`：通过（仅有仓库既有 LF/CRLF 提示，无空白错误）。
