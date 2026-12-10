# 知屿

以**项目**为中心的本地学习应用。

- [更新日志](./docs/CHANGELOG.md)
- [开源许可证](LICENSE)
- [第三方组件](THIRD-PARTY.md)

## 开发与打包

- **基础：Node.js 24 & npm**
- Android 构建：Java 17 & Android SDK Platform 34 & Build Tools 34.0.0。
- 应用支持 Android 8.0 及以上，运行时需使用已更新的 Android System WebView。
- 参考：
    - [文档](./docs/)
    - [领域词汇](./GLOSSARY.md)
    - [架构决策](./docs/adr/)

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
npm run audit:ui       # 视觉审计矩阵（自行构建）
npm run test:ui:electron  # 针对 release/win-unpacked 的冒烟
```