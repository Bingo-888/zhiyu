export const APP_LICENSE_TEXT = "MIT License\n\nCopyright (c) 2026 知屿 contributors\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the \"Software\"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.";

export const THIRD_PARTY_LICENSE_TEXT = "# 第三方组件\n\n知屿源码使用 MIT 许可证。第三方组件保留各自的许可证和版权声明，构建后的应用随附许可证。\n\n- Foliate.js · MIT。保留上游源码与许可证。版本见 [UPSTREAM-COMMIT](vendor/foliate/UPSTREAM-COMMIT)。知屿独立接入 PDF.js，并给 ZIP 和 zlib 解压接入 npm 模块。\n- ts-fsrs · MIT。复习调度由开源 FSRS 实现提供。\n- PDF.js · Apache-2.0。PDF 渲染与文本提取。\n- sql.js · MIT。Anki SQLite 读写。\n- Turso 0.8.4 · MIT。Windows 本地嵌入式数据库。Rust 桥接层还使用 Tokio（MIT）与 serde_json（MIT 或 Apache-2.0），依赖版本见 [Cargo.lock](apps/native/windows/turso/Cargo.lock)。\n- base64-js · MIT。原生电子书封面二进制数据转换。\n- fflate、fzstd、zip.js · MIT、MIT、BSD-3-Clause。Anki 和电子书压缩数据。\n- Electron · MIT。Windows 应用运行时及附带的 Chromium 等组件保留原始声明。\n- Capacitor · MIT。Android 应用桥接。\n- React Native Android 工程基于 `@react-native-community/template` 0.85.3。MIT，Copyright (c) 2018 react-native-community。\n- React Native Windows 工程基于 `react-native-windows` 0.85.4 的 `cpp-app` 模板。MIT，Copyright (c) Microsoft Corporation and contributors。部分源码源自 React Native，Copyright (c) 2015-present, Facebook, Inc.。两套工程模板均适用 [MIT 许可证全文](LICENSE)。\n- Next.js 16.5.1 与 React 19.2 · MIT。Web 端应用框架与界面库，构建产物随附其许可证声明。";

export const DEPENDENCY_LICENSE_BUNDLE = [
  '知屿开源许可证汇编',
  '',
  '【应用许可证】',
  APP_LICENSE_TEXT,
  '',
  '【第三方组件声明】',
  THIRD_PARTY_LICENSE_TEXT,
  '',
  '【说明】',
  '各依赖的完整许可证原文随对应发行包与仓库中的许可证文件一并保留。',
].join('\n');
