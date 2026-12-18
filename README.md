# 知屿

以**项目**为中心的本地学习应用。

- [更新日志](./docs/CHANGELOG.md)
- [开源许可证](LICENSE)
- [第三方组件](THIRD-PARTY.md)

> 注：以下部分为AI生成并整合

## 0.6.2 开发与构建

安装 Node.js 24 和 `package.json` 中固定的 pnpm 版本，然后在仓库根目录运行：

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build:web
pnpm acceptance:web
```

`apps/web` 是 Next.js 应用，`apps/native` 共用 Android 和 Windows 的 React Native 界面，`packages/design` 提供共享设计令牌/动效原语，`packages/appearance` 提供共享外观设置。`tsrs` 检查工作区的 TypeScript 并发射共享包，Turborepo 在打包前运行相应任务。

`pnpm acceptance:web`（亦可通过 `pnpm audit:ui` 调用）在**已构建的生产包**上启动生产 Next 服务，执行 #69 验收矩阵（11 个宽度 × 圆润/紧凑 × 明暗 × 标准/减弱 × 100%/200% 文本 × 各页面状态）并依次复跑 12 个 Web 冒烟。结果写入 `.artifacts/acceptance/summary.json`、`matrix.json`、`logs/` 与 `screenshots/`；失败项会记录具体屏幕、状态、宽度、风格、主题、动效、文本放大与失败类型，并保存失败截图。也可设置 `ZHIYU_URL=http://127.0.0.1:3000` 复用已启动的生产服务。

| 平台 | 构建 | 启动或产物 |
| --- | --- | --- |
| Web | `pnpm build:web` | `pnpm --filter @zhiyu/web start`，访问 `http://127.0.0.1:3000` |
| Android | `pnpm build:android` | `apps/native/android/app/build/outputs/apk/release/app-release.apk`，使用调试签名，可直接安装到模拟器 |
| Windows | `pnpm build:windows` | `apps/native/windows/bin/x64/Release/Zhiyu.exe`，从完整输出目录运行 |

Android 构建需要 JDK 17、SDK Platform 36、Build Tools 35.0.0 和 36.0.0、NDK 27.1.12297006 及 CMake 3.22.1。Windows 构建需要 Visual Studio 2026 18.6 或更高的 18.x 版本、C++ 桌面开发工具（v145）以及 Windows SDK 10.0.26100.0。三端的构建与启动冒烟由 GitHub Actions 执行。

Windows x64 还需要 Rust stable（`x86_64-pc-windows-msvc`）和 PATH 中的 Cargo。MSBuild 按 `apps/native/windows/turso/Cargo.lock` 构建本地 Turso 并把 `zhiyu_turso.dll` 放在可执行文件旁。首次构建需要下载依赖，运行时可离线使用。数据库位于 `%LOCALAPPDATA%\Zhiyu\zhiyu.db`，原文件与封面分别保存在同级的 `sources`、`covers` 目录，文件名为资料 ID。

构建后在 PowerShell 7 运行 `./scripts/smoke-native-windows.ps1 -Executable apps/native/windows/bin/x64/Release/Zhiyu.exe`。脚本在独立的 `smoke\<随机 ID>` 目录运行共享仓储契约并检查项目与设置重启后的状态。

原生验收脚本同时验证 100%/放大系统字号、圆润/紧凑、明暗、标准/减弱、手机底栏/平板导轨或 Windows 工具轨/展开侧栏、真实点击/校验错误/返回或键盘路径，并把截图、界面树与 `results.json` 写入 `.artifacts/native-android` 或 `.artifacts/native-windows`；CI 的 `zhiyu-*-acceptance` artifacts 留存这些结果。

在 Windows 上构建 Android 时，请通过仅含 ASCII 字符的路径访问仓库、SDK 和 Gradle 缓存。Android NDK 的 Prefab 会通过批处理调用原生工具。

### 项目资料与学习目录

点击项目名称进入首页，在「更多 → 资料」选择 PDF、无 DRM 的 EPUB、MOBI、AZW、AZW3 或视频。每次导入都保存独立拷贝，封面在后台生成。移除前会列出一并删除的任务点。生成失败时可在资料旁重试。

在资料旁或首页的下一项任务下点击「阅读」，可从上次位置继续。顶部可跳转目录和缩放，底部可翻页。点击「退出阅读」回到原页面。同一份资料可以关联多个任务点，读到各自的结束页或章节末尾后，目录和首页会更新完成数。

Web 直接读取 OPFS 文件。原生构建会运行 `scripts/build-reader.mjs`，将共用阅读器和 PDF 资源打入应用。`patches/react-native-webview.patch` 提供只读分段加载，每次最多 512 KiB。Windows 用 WebView2 虚拟主机加载界面，单独拦截资料地址。Android 在 WebView 内拦截本地资源和资料请求。升级 WebView 时需复测两端的正文加载、跨段翻页和退出续读。

在「目录」添加章节，最多三级。编辑时可重新选择父章节或任务所属章节。PDF 使用含首尾的页码范围（如 `1-5`），电子书填写从 1 开始的章节序号，视频填写起止秒数（如 `0-60`）或完成百分比（如 `80%`），视频留空按 90% 计算。

单个 Web 冒烟可在 `pnpm build:web` 与 `pnpm --filter @zhiyu/web start` 后运行，例如 `node apps/web/scripts/workspace-smoke.mjs`；`ZHIYU_URL` 与 `ZHIYU_BROWSER_CHANNEL` 可指定本地服务地址与浏览器通道。完整验收入口是 `pnpm acceptance:web`。

### AI 模型与项目助手

在「设置 → 模型接口」添加 OpenAI 兼容、Anthropic 或 Google 入口，填写基础地址、模型与密钥。地址只接受 HTTPS，本机服务可使用 HTTP 回环地址；Web 默认经同源 `/api/ai-proxy` 转发（服务端重复校验目标且不跟随重定向），也可切换为浏览器直连，Android 与 Windows 始终直接请求。

在项目内点击「AI 助手」打开右侧栏或窄屏全屏面板，可新建、切换、改名、删除对话。勾选资料后点击「按资料生成目录」，模型先通过 `source.read` 读取 PDF 页码、电子书章节/CFI 或已导入的视频字幕，再创建最多三级的章节与资料任务点；没有文字层或字幕的资料会被跳过，同一轮不能为它创建任务点。模型返回的 JSON 与项目操作先做不写入的校验，非法 JSON 会要求修复一次，超出单轮操作上限会要求分批，执行结果回填后继续下一轮。

AI 还可以创建牌组任务点（自动生成同名牌组）并用 `card.createMany` 批量写入抽认卡：每张卡片必须写明依据（资料页码、电子书章节或视频时间点，没有可读文本时写章节标题或任务点名称），同一牌组内正反面重复的卡片会被跳过，执行结果会回报新增与跳过数量；也可以创建测验任务点（自动生成空测验）并用 `quiz.createMany` 批量写入单选、多选、判断题，题干、选项、答案与解析缺一不可，任一题不合规整批拒绝入库，执行结果会回报题目数量与题型分布。生成的卡片与题目可在卡片页、复习页与测验页正常编辑、复习和作答。权限模式（逐次确认、自动审核、完全信任）与一步撤销对这些操作同样适用，新增操作在逐次确认模式下直接执行、不出确认卡。

启动 Web 生产服务后可运行 `ZHIYU_BROWSER_CHANNEL=chromium node apps/web/scripts/ai-smoke.mjs`：脚本启动进程内 Mock OpenAI 服务，覆盖多厂商设置、受控代理与直连、对话持久化、资料分块读取、非法 JSON 修复、按资料生成目录、AI 批量生成牌组/测验与三档权限及一步撤销。代理路由的安全拒绝行为另有 `node --test tests/ai-proxy.test.js` 覆盖。0.6.2 的全仓验收由 GitHub Actions 三端工作流执行：Web 运行全仓测试、生产构建和 `pnpm acceptance:web`（矩阵 + 12 个既有冒烟）并上传 `.artifacts/acceptance`；Android 与 Windows 构建发布产物、运行原生验收脚本并上传截图/界面树/结果。

## 0.5.2 旧版归档（仅历史源码）

以下命令对应仓库保留的 0.5.2 Vanilla JS/Electron/Capacitor 源码；0.6.2 的 Web 与原生发布、验收请使用上一节的 pnpm 命令。

- **基础：Node.js 24 & npm**
- Android 构建：Java 17 & Android SDK Platform 34 & Build Tools 34.0.0。
- 应用支持 Android 8.0 及以上，运行时需使用已更新的 Android System WebView。
- 参考：
    - [文档](./docs/)
    - [领域词汇](./docs/agents/GLOSSARY.md)
    - [架构决策](./docs/agents/adr/)

### 开发

```powershell
npm ci
npm test
npm run dev
```

- `npm run dev` 在 `127.0.0.1` 启动浏览器开发模式；
    - 接口需要允许 CORS。
- 桌面外壳用 `npm run desktop`（构建后启动 Electron）。

### 打包

```powershell
npm run package:windows
npm run package:android
```

- Windows ZIP 输出到 `release/`。
- Android 使用 `ANDROID_HOME` 或 `android/local.properties` 中配置的 SDK；调试 APK 输出到 `android/app/build/outputs/apk/debug/`。生产分发需要通过 Gradle 配置自己的发布签名。

### UI 测试

```powershell
npm run build
npm run test:ui        # 浏览器完整冒烟（Edge + FFmpeg）
npm run audit:ui:legacy # 0.5.2 Vite 视觉审计矩阵（自行构建历史源码）
npm run test:ui:electron  # 针对 release/win-unpacked 的冒烟
```
