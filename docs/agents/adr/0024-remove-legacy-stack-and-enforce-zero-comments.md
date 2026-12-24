# 0.14.0 移除旧技术栈冗余代码并固化零注释约束

0.6.0 的逻辑共享优先 Monorepo（见 ADR 0008）已经用 Next.js、React Native 与共享 TypeScript 包替代 0.5.x 的单一 Vite SPA + Electron + Capacitor 架构，但仓库仍保留整套旧入口、旧测试、旧构建脚本与仅被旧栈引用的依赖。0.14.0 正式删除这些冗余代码，并把项目长期执行的零注释原则变成可重复执行的门禁。

## 决策

- 删除根 `src/`、`desktop/`、`android/`、`public/`、`branding/`、`dist-debug/`、旧入口与构建配置、旧锁文件、旧脚本与旧测试；不再维护第二个可构建的旧应用。
- 仅被当前栈引用的旧模块迁入各自归属：`src/cover-engine.js` → `apps/web/app/lib/cover-engine.js`，`src/reader/toc.js` → `reader/toc.js`；引用方同步改为相对导入，不保留兼容转发层。
- 根 `package.json` 只保留当前工作流脚本与依赖；移除 Capacitor/Electron 依赖与旧脚本；`pnpm-lock.yaml` 重新生成；`pnpm-workspace.yaml`、`.gitignore`、`.gitattributes`、`THIRD-PARTY.md` 与原生内置许可证文本同步清理。
- 所有活跃源码、测试与验收脚本保持零注释；仅 `reader`、`packages`、`apps` 等当前代码，第三方 `vendor/foliate` 与其上游许可证注释不动。
- `tests/release-version.test.js` 锁定 0.14.0 版本同步、发布文档/CI 入口、遗留路径不存在与活跃源码零注释（使用 Babel/PostCSS 解析器检查，不做会误伤字符串/正则的正则剥离）。README 由用户维护，测试不再断言 README 内容。
- `AGENTS.md` 从逐版本切片累积的历史文档改写为当前架构、命令、核心不变量、测试与发布流程的精简指南；历史验收记录与 ADR 保留为历史资料。

## 影响

- 旧 Vite/Electron/Capacitor 应用不再能从本仓库构建；0.6.0 起已不提供 0.5.x IndexedDB 数据向当前存储的直接迁移，本决策不新增迁移。
- Web、Android、Windows 三端与共享 `reader` 内核行为不变；`cover-engine` 与 `toc` 仅改变文件归属与导入路径。
- 依赖图与锁文件变小，CI 安装与审计只需当前工作区；许可证不再列出已移除的 Electron 与 Capacitor。
- 零注释门禁让后续改动在测试阶段即可发现误加的注释；需要解释设计时写入 `docs/agents/` 或 ADR，而不是源码注释。
