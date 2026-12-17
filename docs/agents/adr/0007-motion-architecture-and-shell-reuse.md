# 动效架构采用外壳复用与轻量 FLIP 方案

> **状态标注（已由 0.6.0 规划替代）**：本 ADR 仅适用于 `0.5.2`（基于 Vanilla JS + `innerHTML` 与 Chrome 107 WebView）。`0.6.0` 已迁移至 Next.js（React 19）+ React Native / React Native Windows 原生组件树，不再受 Chrome 107 WebView 与整页 `innerHTML` 重建约束，相关动效与渲染架构决策由 [0008-logic-first-monorepo.md](./0008-logic-first-monorepo.md) 与 [0011-native-webview-reader-and-ai-proxy.md](./0011-native-webview-reader-and-ai-proxy.md) 演进替代（待 `0.6.0` 代码落地替换 `src/` 时移除本文件）。

受限于 Android 端构建目标为 Chrome 107 WebView（原生 View Transitions API 尚不可用）且项目保持零新增运行时动画依赖，0.5.2 动效体系不引入第三方动画库，而是基于 CSS 动画、Web Animations API（WAAPI）与自研轻量 FLIP 辅助工具实现。同时将关键路由外壳、分段页签、AI 助手面板与弹窗从“每次状态变化全量覆盖 `innerHTML`”演进为“外壳复用 + 局部替换 + 延迟卸载退场”，以支撑双向转场、连贯的容器过渡与互不干扰的局部交互。

## Considered Options

- 引入第三方运行时动画库（如 GSAP / Motion）：跨端一致但增加包体积与运行时许可证维护成本，不符合纯原生轻量化约束。
- 仅依赖原生 View Transitions API 配合现有全量 `innerHTML` 重建：在目标 Android WebView（Chrome 107）上不可用，且无法解决弹窗退场与面板常驻滑动需求。
- 基于 CSS + WAAPI + 轻量 FLIP 配合外壳复用与延迟退场：选定。

## Consequences

- 开关**项目**内的 AI 助手面板、切换**项目**页签或在**学习目录**中上移/下移**章节**与**任务点**时，不再重播整页入场动画。
- 所有弹窗、抽屉面板和路由过渡都必须具备可中断的退场收尾逻辑，并在减弱动效模式下立即落至终态，确保端到端测试与 UI 审计稳定通过。
