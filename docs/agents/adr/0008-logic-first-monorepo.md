# 0.6.0 采用逻辑共享优先的 Monorepo 架构

0.6.0 彻底脱离 0.5.x 的单一 Vite SPA + Electron + Capacitor 架构，改为 **Web（Next.js）+ Android（React Native）+ Windows（React Native Windows）** 三端并列交付；采用 `pnpm`（`node-linker=hoisted` 以兼容 RN Windows Autolinking/MSBuild）+ Turborepo 组织 Monorepo，三端统一对齐 React 19，原生双端强制启用 New Architecture（Fabric / TurboModules）。领域模型、**项目操作**、FSRS 调度、**测验**判分、AI 协议与操作循环、资料读取协议、Anki 编解码与数据库 Repository 契约沉淀为纯 TypeScript 共享包，而界面层采用 Logic-First 分工：Web 端使用标准 Next.js React DOM 界面，原生端（Android 与 Windows）共用一套 React Native 界面骨架并按平台适配 MD3 / WinUI 外观与桌面窗口能力。

## Considered Options

- 基于 `react-native-web` / Solito / NativeWind 实现三端 Universal UI：视图与样式在 Web 与 RN Windows New Architecture（Fabric）下兼容脆弱，且桌面与 Web 交互语义强耦合。
- Logic-First Monorepo（共享纯 TS 领域包 + Web UI 与原生双端共用 RN UI 各自实现）：选定。

## Consequences

- 领域规则、校验与状态机只在共享包实现一次，界面交互按端保持原生质感与独立演进能力。
- 仅交付 Web、Windows 与 Android 三端，暂不纳入 iOS / macOS / Linux 原生构建与验收。
- 0.6.0 为破坏性架构重构，不提供从 0.5.x 浏览器 IndexedDB 到新库的自动迁移工具。
