# 知屿

本地学习应用。集成视频/电子书/抽认卡/AI功能。

- [更新日志](./docs/CHANGELOG.md)
- [开源许可证](LICENSE)
- [第三方组件](THIRD-PARTY.md)

## 开发与打包

- **基础：Node.js 24 & npm**
- Android 构建：Java 17 & Android SDK Platform 34 & Build Tools 34.0.0。
- 应用支持 Android 8.0 及以上，运行时需使用已更新的 Android System WebView。

### 开发
```powershell
npm ci
npm test
npm run desktop
```

### 打包
```powershell
npm run package:windows
npm run package:android
```

### Windows
- Windows ZIP 输出到 `release/`。

### Android
- Android 使用 `ANDROID_HOME` 或 `android/local.properties` 中配置的 SDK
- 调试 APK 输出到 `android/app/build/outputs/apk/debug/`。
- 生产分发需要通过 Gradle 配置自己的发布签名。

### UI测试
- `npm run build`
- `npm run test:ui`
- `npm run test:ui:electron`
