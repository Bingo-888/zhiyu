# 知屿

知屿是一款面向 Windows 和 Android 的本地学习应用。可以整理视频与电子书，用 FSRS 复习抽认卡，并接入自己的模型 API 生成总结和问答卡。

## 使用

1. 在 Windows 解压 ZIP 并运行 `知屿.exe`。在 Android 安装 APK。
2. 在「资料库」导入本地文件。用分组、类型和搜索整理资料，进度会保存在设备上。
3. 在「抽认卡」新建问答卡或导入 Anki 文件。显示答案后选择「重来」「困难」「良好」或「简单」。
4. 在「设置」添加模型接口。打开资料后可以把当前页、章节、摘录或视频逐字稿送到「AI 工作台」，生成结果后可编辑卡片并保存。

| 功能 | 支持范围 |
| --- | --- |
| 视频 | 本地播放、续播、跳转、倍速、系统全屏、SRT/VTT 字幕和逐句定位。推荐 H.264/AAC 的 MP4 或 VP8/VP9 的 WebM，其他容器和编码取决于平台解码能力。 |
| PDF | 页码跳转、目录、缩放、恢复进度和提取文字层。扫描版可先 OCR，再把文字粘贴到工作台。 |
| 电子书 | EPUB 和无 DRM 的 MOBI、AZW、AZW3，支持目录、续读、字体与字号调节，以及分页、滚动两种阅读方式。 |
| Anki | 导入传统及现代 APKG、TSV、CSV，导出 APKG 和 TSV。基础、反向和填空卡会转成文本问答卡。APKG 迁移牌组、标签、历史评分和常见到期状态。富媒体、自定义模板和自定义调度参数不在交换范围内。 |
| 模型 API | 直接支持 OpenAI 兼容协议、Anthropic Messages 和 Gemini generateContent。可配置自定义基础地址、模型名和密钥，兼容相应协议的厂商可自行接入。 |
| 视频总结 | 支持字幕、手动导入文本逐字稿、OpenAI 兼容语音转写。小型 MP4 和 WebM 可直接提交。大视频会在本机播放并分段提取音轨，期间请保持应用在前台。 |

资料与复习记录存放在各自的应用数据中。AI 生成和视频转写会向用户所选 API 发送对应的文字、视频或音轨。默认仅在本次运行中持有 API 密钥。勾选保存后，密钥会保存在本机应用数据中。开发模式需要 API 允许浏览器跨域请求。

## 开发与打包

使用 Node.js 24 和 npm。Android 构建另需 Java 17、Android SDK Platform 34 和 Build Tools 34.0.0。应用支持 Android 8.0 及以上，运行时需使用已更新的 Android System WebView。

```powershell
npm ci
npm test
npm run desktop
```

```powershell
npm run package:windows
npm run package:android
```

Windows ZIP 输出到 `release/`。Android 使用 `ANDROID_HOME` 或 `android/local.properties` 中配置的 SDK，调试 APK 输出到 `android/app/build/outputs/apk/debug/`。生产分发可通过 Gradle 配置自己的发布签名。

使用 `npm run build` 生成前端资源。安装 Edge 和 FFmpeg 后可运行 `npm run test:ui`，它会在本机生成测试资料，启动模拟模型服务，并验证导入、阅读、视频进度、AI 和复习。使用 `npm run test:ui:electron` 可对 `release/win-unpacked` 执行同一组交互检查；若安装目录受系统策略限制，可用 `ZHIYU_ELECTRON_PATH` 指向解压后的可执行文件。

## 0.2.0

- Android 采用 Material 3、Windows 采用 WinUI 3 界面重构，覆盖首页、资料库、抽认卡、AI 工作台与设置。
- 设置新增「外观」：可在跟随系统、浅色、深色之间即时切换并持久化，应用会在界面绘制前应用所选模式。
- 阅读器重做：双主题工具栏、深色 EPUB 纸面、PDF 白纸配深色外框，以及横屏、全屏和「更多」面板。
- 现有资料、抽认卡、AI 配置与 Anki 数据及操作保持不变，无需迁移。

## 0.1.2

- 修复 Android 端 0.1.1 更新后全屏阅读失效的问题：系统 WebView 无法真正进入全屏时，阅读器改用原生沉浸式全屏，并为旧版 WebView 补充视口高度回退。

## 0.1.1

- 手机打开电子书或 PDF 时进入占满视口的沉浸式阅读，桌面端从资料库打开时使用独立阅读窗口。
- 电子书可切换宋体、黑体、楷体和系统默认字体，并可在 14–32 像素之间调整字号。
- 电子书支持逐页翻动和按章节连续滚动；阅读器可覆盖当前书籍，设置页可修改所有书籍的全局默认。

## 许可证

知屿源码采用 [MIT](LICENSE) 许可证。第三方组件及版权声明见 [THIRD-PARTY.md](THIRD-PARTY.md)。
