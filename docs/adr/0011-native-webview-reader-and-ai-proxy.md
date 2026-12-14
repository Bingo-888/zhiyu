# 原生阅读器采用 WebView 宿主，Web AI 请求提供受控代理

0.6.0 保持与 0.5.2 全量功能对齐。电子书（EPUB/MOBI/AZW3，vendored Foliate）与 PDF（`pdfjs-dist`）在 Web 端直接挂载渲染；在 RN Android 与 RN Windows 上通过 `react-native-webview` v15+（WinUI 3 WebView2 `XamlIsland` / Android WebView）托管本地阅读器宿主复用同一套内核与选区/CFI/搜索/文本提取能力。为避免百兆级**资料**经 JS Bridge 传 Base64 引发 OOM，原生阅读器必须通过受控本地只读通道（Windows WebView2 虚拟主机目录映射、Android 本地受控只读 Range 服务或 AssetLoader）流式读取**项目**沙盒文件。视频播放按端适配（Web 用 HTML5 `<video>`，Android 用 `react-native-video` v7+，Windows 因 `react-native-video` 在 Fabric 下尚不成熟而采用 WebView2 `<video>` 或轻量 C++/WinRT `MediaPlayerElement` 原生视图）。原生端 Anki `.apkg` 导入导出直接复用本地 Turso/SQLite 引擎读取内嵌数据库文件，不再打入 `sql.js`；RN Windows 保留桌面独立阅读器窗口，通过进程内事件总线同步进度与 AI 摘录。Next.js 采用标准服务端运行时，提供受严格 HTTPS 或 loopback HTTP 校验保护的同源 `/api/ai-proxy` 代理接口（并保留前端直连开关）。此外，三端基于 React / React Native 组件树与系统减弱动效设置实现转场与状态更新，不再沿用 0.5.2 绑定 Chrome 107 WebView 与 `innerHTML` 的手动外壳复用与轻量 FLIP 方案。

## Considered Options

- 沿用 0.5.2 的外壳复用 + 轻量 FLIP + Chrome 107 WebView `innerHTML` 局部替换方案（原 ADR-0007，历史记录见 Git）：我们在 0.5.2 采用了该方案，但在 0.6.0 放弃它，因为三端全面转向 React 19 / React Native 原生组件树，状态驱动的增量协调已原生替代手动 `innerHTML` 外壳复用。
- 在 Android 与 Windows 原生端分别用平台原生 PDF/EPUB SDK 重写阅读器：难以保持 EPUB/MOBI/AZW3、CFI 精确定位与逐页/逐章 AI 文本提取在三端的行为一致。
- 仅做 Next.js 静态导出（`output: 'export'`）：无法解决浏览器端调用不支持 CORS 的用户自配模型 API 问题，也需依赖外部静态托管配置 COOP/COEP 头。
- WebView 宿主复用阅读器内核 + 本地只读流式读取 + 原生端复用 SQLite 解析 Anki + Next.js 受控代理：选定。

## Consequences

- 需维护一层跨 Web 挂载与原生 `react-native-webview` `postMessage` 的统一阅读器桥接协议，用于同步阅读进度、目录（`source.outline`）、**标注**与 AI 摘录。
- Windows 端视频方案待 `react-native-video` 完整稳定支持 RN Windows Fabric 后再评估切换。
