# 知屿实现与验收

Windows 使用 Electron，Android 使用 Capacitor。两端共用 Vite 界面和 IndexedDB，用户资料按文件导入后留在应用数据中。使用 MIT 发布项目源码。

| 模块 | 文件 | 验收 |
| --- | --- | --- |
| 应用与资料库 | src/main.js、src/store.js、desktop、android | 双端构建，通过文件选择器导入，重启后继续学习 |
| 界面与外观 | src/styles/*、src/appearance.js、public/appearance-boot.js、scripts/ui-audit.mjs | MD3/WinUI 双主题、浅色/深色/自动即时切换并持久化，阅读器主题与视觉审计 |
| 阅读与播放 | src/media.js、src/reader-preferences.js、src/reader-fullscreen.js、android/app/src/main/java/org/zhiyu/study、desktop | 视频进度、字幕、倍速、列表管理，PDF 目录与页码，EPUB 和无 DRM Kindle 章节与进度；桌面独立阅读窗口，手机沉浸式阅读，系统全屏 API 不可用时改用原生沉浸式全屏，字体、字号及分页/滚动偏好支持全局和单文件设置 |
| FSRS 与交换 | src/cards.js、src/anki.js | 四级评分推进到期时间，Anki 基础牌组可双向交换 |
| AI | src/ai.js | 按章节、字幕或转写生成总结和可编辑卡片，配置多个厂商入口 |
| 发布 | LICENSE、README.md、.github/workflows | 可复验 Windows 制品、Android APK 和格式测试 |

产品默认使用简体中文，可离线读、看和复习，AI 请求由用户主动发起。首版视频格式受系统解码能力约束，Kindle 范围为无 DRM MOBI、AZW 和 AZW3。
