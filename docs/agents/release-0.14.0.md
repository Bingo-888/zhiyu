# 知屿 0.14.0 验收记录：结构精简、零注释与冗余代码清理

- 版本：`0.14.0`；基线正式 `v0.13.0`（`c0b4731`），schema v5 与业务行为不变，Android `versionCode=23`。
- 设计：[ADR 0024](adr/0024-remove-legacy-stack-and-enforce-zero-comments.md)、[计划](plan-0.14.0.md)。
- 状态：**0.14.0 验收完成并已正式发布**（2026-12-24）。本地回归、PR 三端 CI 与 Release 工作流全部通过，GitHub Release `v0.14.0` 与产物、验收 artifacts 已核验。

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
- Web 验收：本机最终生产构建上执行 `pnpm acceptance:web` **全部通过，20/20 步骤**（`.artifacts/acceptance/summary.json` 状态 `passed`，总耗时 855554ms，`.artifacts/acceptance-0.14.0.log`）：`acceptance-matrix` 176 格 × 42 状态全部通过（318070ms），随后 19 个 Web 冒烟全部通过：`smoke`、`foundation-smoke`、`projects-smoke`、`workspace-smoke`、`outline-smoke`、`sources-smoke`、`cards-smoke`、`today-review-smoke`、`excerpts-smoke`、`insights-smoke`、`search-smoke`、`quizzes-smoke`、`assistant-smoke`、`settings-smoke`、`reader-shell-smoke`、`ai-smoke`、`backup-smoke`、`provenance-smoke`、`review-undo-smoke`。重点回归了迁移后的封面生成（`sources-smoke` 等）与阅读器文本抽取/TOC（`reader-shell-smoke`、`ai-smoke`）。
- 原生本机：`node --test apps/native/tests/*.test.ts` 103/103 通过；`pnpm --filter @zhiyu/native typecheck` 退出 0；Android 冒烟脚本 `python -m py_compile` 通过；Windows 冒烟脚本以 UTF-8 `Parser::ParseInput` 校验 0 语法错误、0 注释 token。原生 Android/Windows 构建与设备冒烟由 PR CI 证明。
- `git diff --check` 无空白错误；`pnpm install --frozen-lockfile --lockfile-only` 报告 Already up to date。

## PR 三端 CI（run 51551565326）

- PR [#85](https://github.com/Bingo-888/zhiyu/pull/85)，head `3a197c90b50b623d48f17188ee6258ce668cce6e`；`Build` workflow run [51551565326](https://github.com/Bingo-888/zhiyu/actions/runs/51551565326) **结论 success**，三端 job 全部成功；PR 状态 `CLEAN`，已于 2026-12-24T10:28:55Z 合并为 `b923e83132f692b205115f6a221318506362a53f`。
- **Web · Next.js**（09:04:26Z–09:23:13Z，约 18m47s）**通过**：artifact `zhiyu-web-acceptance`；`summary.json` 状态 `passed`、版本 `0.14.0`、**20/20 步骤**（`acceptance-matrix` 176 格 × 42 状态 + 19 个 Web 冒烟全部 passed），归档在 `.artifacts/ci-run-51551565326-web/`。
- **Windows · React Native Windows**（09:04:25Z–09:16:50Z，约 12m25s）**通过**：artifact `zhiyu-windows-acceptance`、`zhiyu-windows`；`results.json` 状态 `passed`、**59/59 checks 通过**（0 失败），归档在 `.artifacts/ci-run-51551565326-windows/`。
- **Android · React Native**（09:04:40Z–10:27:51Z，约 1h23m11s）**通过**：artifact `zhiyu-android-acceptance`、`zhiyu-android`；`results.json` 状态 `passed`、**6 个设备模式、53/53 checks 通过**（0 失败），归档在 `.artifacts/ci-run-51551565326-android/`。
- 本机未构建/运行 Android APK 与 Windows 桌面新构建，设备结论以上述真实 CI artifacts 为准。

## 正式发布（Release run 51565775083）

- `Release` workflow run [51565775083](https://github.com/Bingo-888/zhiyu/actions/runs/51565775083) **结论 success**：`计算发布版本与 Tag`、`全仓测试与 Web 构建校验`（10:29:18Z–10:47:00Z）、`Windows ZIP`（10:29:14Z–10:44:13Z）、`Android APK`（10:29:18Z–11:58:07Z）、`发布 GitHub Release`（11:58:13Z–11:58:49Z）全部成功。
- GitHub Release [知屿 v0.14.0](https://github.com/Bingo-888/zhiyu/releases/tag/v0.14.0) 已发布（非草稿、非预发布，`publishedAt=2026-12-24T11:58:47Z`）；tag `v0.14.0` 经 `git ls-remote` 核对指向合并提交 `b923e83132f692b205115f6a221318506362a53f`。
- 发布附件与校验：
  - `Zhiyu-0.14.0-x64.zip`：75,395,239 字节，`sha256:b21b72b5d57d995a8760f5aa784d523650af6cd8b733cb48543dd43d5bd0e992`（Windows 免安装压缩包）。
  - `Zhiyu-0.14.0-android.apk`：137,066,905 字节，`sha256:1eabacfe91890a5c3d95e91e26305103617dfce051d8a70566b078ee056c51f3`（正式发布签名 APK；文件名无 `-debug` 后缀）。
- Release artifacts 核验：`release-web-acceptance` 的 `summary.json` 状态 `passed`、版本 `0.14.0`、**20/20 步骤**；`release-windows-acceptance` 的 `results.json` 状态 `passed`、**59/59 checks**；`release-android-acceptance` 的 `results.json` 状态 `passed`、**6 模式 53/53 checks**。下载归档在 `.artifacts/release-run-51565775083-web/`、`.artifacts/release-run-51565775083-windows/`、`.artifacts/release-run-51565775083-android/`。

## 已知边界

- 旧 Vite/Electron/Capacitor 应用不再提供构建入口；0.5.x IndexedDB 数据不提供向当前存储的自动迁移（沿用 ADR 0008）。
- 零注释门禁仅自动扫描活跃 JS/TS/CSS；Python、PowerShell、Kotlin、C++、Rust 等由本次逐语言词法校验与原生 CI 构建验证，`tests/release-version.test.js` 以静态清单锁定旧栈路径与发布门禁。
- `apps/web/app/api/licenses/[name]/route.ts` 保留 12 处 `turbopackIgnore` 构建指令；第三方 AOSP 模板 XML 与生成文件未改。
