# 第三方组件

知屿源码使用 MIT 许可证。第三方组件保留各自的许可证和版权声明，构建后的应用随附许可证。

- Foliate.js · MIT。保留上游源码与许可证。版本见 [UPSTREAM-COMMIT](vendor/foliate/UPSTREAM-COMMIT)。知屿独立接入 PDF.js，并给 ZIP 和 zlib 解压接入 npm 模块。
- ts-fsrs · MIT。复习调度由开源 FSRS 实现提供。
- PDF.js · Apache-2.0。PDF 渲染与文本提取。
- sql.js · MIT。Anki SQLite 读写。
- Turso 0.8.4 · MIT。Windows 本地嵌入式数据库。Rust 桥接层还使用 Tokio（MIT）与 serde_json（MIT 或 Apache-2.0），依赖版本见 [Cargo.lock](apps/native/windows/turso/Cargo.lock)。
- base64-js · MIT。原生电子书封面二进制数据转换。
- fflate、fzstd、zip.js · MIT、MIT、BSD-3-Clause。Anki 和电子书压缩数据。
- Electron · MIT。Windows 应用运行时及附带的 Chromium 等组件保留原始声明。
- Capacitor · MIT。Android 应用桥接。
- React Native Android 工程基于 `@react-native-community/template` 0.85.3。MIT，Copyright (c) 2018 react-native-community。
- React Native Windows 工程基于 `react-native-windows` 0.85.4 的 `cpp-app` 模板。MIT，Copyright (c) Microsoft Corporation and contributors。部分源码源自 React Native，Copyright (c) 2015-present, Facebook, Inc.。两套工程模板均适用 [MIT 许可证全文](LICENSE)。
- Next.js 16.5.1 与 React 19.2 · MIT。Web 端应用框架与界面库，构建产物随附其许可证声明。
