# 知屿

以**项目**为中心的本地学习应用。把视频、PDF 和电子书导入项目，用 AI 生成最多三级的**学习目录**，按**任务点**阅读、看视频、复习**抽认卡**和做**测验**。全部数据保存在本机，AI 请求由你主动发起并可使用任意兼容的模型接口。

- [更新日志](./docs/CHANGELOG.md)
- [实现与验收](./docs/implementation.md)
- [视觉系统](./docs/ui.md)
- [领域词汇](./GLOSSARY.md)
- [架构决策](./docs/adr/)
- [开源许可证](LICENSE)
- [第三方组件](THIRD-PARTY.md)

## 功能

- **项目**：项目是学习的唯一边界。项目列表显示进度与最近活动；项目内分为首页、目录和更多（资料 / 卡片 / 测验）。删除项目会级联清理它的全部数据，删除前需要勾选二次确认。
- **资料**：视频、PDF、无 DRM 的 EPUB/MOBI/AZW/AZW3 作为项目内独立拷贝导入，同一文件导入不同项目互不影响。资料页显示类型、大小、学习进度、封面和被任务点引用的情况。
- **学习目录**：最多三级章节；任务点可以是资料（PDF 页码范围、电子书章节、视频时间或百分比并声明完成标准）、牌组或测验。读到范围末尾、牌组全部卡片至少复习一次、提交一次测验都会自动完成任务点。
- **AI 学习助手**：项目内常驻面板，用自然语言创建和调整目录、按选中资料生成学习计划、创建牌组与测验并批量生成卡片和题目。项目可设置逐次确认（默认）、自动审核、完全信任三档权限，最近一批操作支持一步撤销。
- **卡片与复习**：牌组属于 deck 任务点，卡片按 FSRS 调度，项目或牌组范围内复习；支持按项目或牌组导入、导出 Anki。
- **测验**：单选题、多选题和判断题，作答时隐藏答案与解析，提交后显示总分、逐题对错、正确答案和解析；可重做并保留最高分与最近成绩，错题可以加入指定牌组。
- **离线与 AI**：除 AI 请求外全部离线可用。模型密钥只保存在本机应用数据中，接口地址只接受 HTTPS 或本机 HTTP。

## 开发与打包

- **基础：Node.js 24 & npm**
- Android 构建：Java 17 & Android SDK Platform 34 & Build Tools 34.0.0。
- 应用支持 Android 8.0 及以上，运行时需使用已更新的 Android System WebView。

### 开发

```powershell
npm ci
npm test
npm run dev
```

`npm run dev` 在 `127.0.0.1` 启动浏览器开发模式；浏览器直连 AI 接口，因此接口需要允许 CORS。桌面外壳用 `npm run desktop`（构建后启动 Electron）。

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
npm run audit:ui       # 视觉审计矩阵（自行构建）
npm run test:ui:electron  # 针对 release/win-unpacked 的冒烟
```

0.5.0 起数据库不再保留 0.4.x 的全局资料库：首次打开会按新 schema 重建，旧数据不迁移。
