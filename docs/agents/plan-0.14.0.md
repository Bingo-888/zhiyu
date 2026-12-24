# 知屿 0.14.0 计划：精简结构、零注释与冗余代码清理

基线为正式 `v0.13.0`（`c0b4731`）。本轮不新增功能或存储结构，聚焦项目卫生与发布流程，设计取舍见 [ADR 0024](adr/0024-remove-legacy-stack-and-enforce-zero-comments.md)。

## 切片

1. **旧栈清理**：删除根 `src/` 旧 SPA、`desktop/`、`android/` Capacitor 工程、根 `public/`、`branding/`、`dist-debug/`、`index.html`、`vite.config.js`、`capacitor.config.json`、`package-lock.json`；删除旧脚本 `scripts/android.mjs`、`scripts/smoke.mjs`、`scripts/ui-audit.mjs`、`scripts/workspace-smoke.mjs` 与其 fixtures 和旧根测试。
2. **迁移仍在使用的旧模块**：`cover-engine.js` 迁入 `apps/web/app/lib/`，`reader/toc.js` 迁入根 `reader/`，更新调用方与 `reader/text-extract.js`；不保留转发层。
3. **元数据与依赖清理**：根 `package.json` 移除旧脚本、Capacitor/Electron 依赖与 electron-builder 配置；重新生成 `pnpm-lock.yaml`；清理 workspace 的 electron allowBuilds、gitignore/gitattributes、根许可证与原生内置许可证文本。
4. **零注释**：用 Babel/PostCSS/各语言安全词法工具去除活跃 TS/TSX/JS/MJS/CSS、Android/Windows 自有原生代码、`reader`、根活跃脚本与测试中的全部注释；沙箱/自动生成/第三方文件不改。
5. **精简 AGENTS.md**：重写为当前架构、命令、核心不变量、测试与发布流程的精简指南，并修正过时文档引用。
6. **发布收口**：根/workspace 包、Cargo.toml/Cargo.lock、Android versionCode 递增为 23；`tests/release-version.test.js` 改为 0.14.0 版本同步、发布门禁、清理结果与零注释检查，不再依赖用户维护的 README；同步 CHANGELOG、本计划与验收记录。

## 状态

- 切片 1–3 已完成：旧目录/脚本/旧测试移除，迁移模块与调用方已更新，根依赖与锁文件已裁剪，许可证同步。
- 切片 4–5 已完成：解析器驱动的零注释清理（JS/TS/CSS 1,276 条 + 原生/脚本等语言 582 条等，保留 12 处 `turbopackIgnore` 构建指令、第三方与生成文件）与 AGENTS.md 重写（约 102KB → 约 25KB）；零注释门禁通过。
- 切片 6 已完成：`pnpm test` 329/329、typecheck、Web 生产构建与完整 `acceptance:web`（20/20）通过；PR #85 三端 CI run 51551565326 全绿并合入 master（`b923e83`）；Release run 51565775083 全绿，GitHub Release `v0.14.0`（`Zhiyu-0.14.0-x64.zip`、签名 `Zhiyu-0.14.0-android.apk`）与三端 release artifacts 已核验并回填 [验收记录](release-0.14.0.md)。
