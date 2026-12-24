# 知屿 0.14.0 验收记录：结构精简、零注释与冗余代码清理

- 版本：`0.14.0`；基线正式 `v0.13.0`（`c0b4731`），schema v5 与业务行为不变，Android `versionCode=23`。
- 设计：[ADR 0024](adr/0024-remove-legacy-stack-and-enforce-zero-comments.md)、[计划](plan-0.14.0.md)。
- 状态：**本地回归完成，待 PR CI 与 Release 结果回填**。

## 已完成

- 删除 0.5.x 旧栈：根 `src/`、`desktop/`、`android/`、`public/`、`branding/`、`dist-debug/`、旧入口/构建配置/锁文件、旧脚本与旧根测试。
- 仍在使用的模块已迁移：`apps/web/app/lib/cover-engine.js`（封面生成）与 `reader/toc.js`（目录扁平化），引用方改为直接相对导入。
- 根脚本与依赖裁剪：移除 `dev`、`build`、`desktop`、`package:windows`、`android:sync`、`package:android`、`test:ui`、`test:ui:electron`、`audit:ui:legacy`，移除 Capacitor/Electron 依赖与 electron-builder 配置；锁文件重新生成。
- 许可证清理：根 `THIRD-PARTY.md` 与原生 `license-text.ts` 移除 Electron/Capacitor 条目并保持同步。
- 发布元数据：根与 workspace 包、`Cargo.toml`/`Cargo.lock` 统一为 `0.14.0`，Android `versionCode` 由 22 递增为 23。
- 零注释：活跃 TS/JS/CSS、原生自有源码、`reader`、根活跃脚本与测试的注释已清除；`tests/release-version.test.js` 新增零注释、版本、清理结果门禁。
- `AGENTS.md` 精简重写；README 未修改（由用户维护）。

## 本机已验证

- 全仓回归（`pnpm test`）：**329/329 通过，0 失败**（`.artifacts/root-test-0.14.0.log`）；包含新增/重写的 0.14.0 版本同步、旧栈移除与零注释门禁，以及原生 103 项、Web/共享包 212 项、根验收/AI 代理/原生契约 14 项。
- 类型检查：`@zhiyu/web`、`@zhiyu/native`、`@zhiyu/storage` 的 `tsrs --noEmit` 均退出 0；`@zhiyu/design`、`@zhiyu/appearance`、`@zhiyu/storage` 构建均退出 0。`pnpm build:web` 的 turbo 外层在本机因宿主全局 pnpm shim 版本切换失败（非代码失败），按等价流程分别执行各包构建、`@zhiyu/web` typecheck 与 `@zhiyu/web` Next 生产构建均成功（`.artifacts/web-next-build-0.14.0.log`），CI 使用 `pnpm/action-setup` 提供的 pnpm 11.25.0 运行根脚本。
- Web 验收：`pnpm acceptance:web` 在本机最终构建上运行 176 格矩阵与全部 19 个 Web 冒烟（进行中/结果见下）。
- 原生本机：`node --test apps/native/tests/*.test.ts` 103/103 通过；`pnpm --filter @zhiyu/native typecheck` 退出 0；Android 冒烟脚本 `python -m py_compile` 通过；Windows 冒烟脚本以 UTF-8 `Parser::ParseInput` 校验 0 语法错误、0 注释 token。原生 Android/Windows 构建与设备冒烟由 PR CI 证明。
- `git diff --check` 无空白错误；`pnpm install --frozen-lockfile --lockfile-only` 报告 Already up to date。

## 待回填

- 本机 `pnpm acceptance:web` 的最终 176 格矩阵与 19 冒烟结果；
- PR 三端 CI 结果与 Release 产物核验。
