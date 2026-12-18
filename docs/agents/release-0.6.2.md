# 知屿 0.6.2 发布验收说明

> 本文记录 0.6.2 相对 0.6.1 的发布范围、版本同步规则与已执行的验收。0.6.1 的完整三端验收历史保留在 [release-0.6.1.md](./release-0.6.1.md)。

## 发布范围

- 原生设置分类移除紧凑模式的行内强调条，圆润与紧凑均使用有界控件圆角、16 横向留白、12 纵向留白和 4 的标题摘要间隔；文字随字号与摘要长度换行增高。
- Web 设置分类同步使用控件圆角、16 横向留白与完整描边，紧凑选中态不再出现行首竖条。主导航的胶囊与强调条保持原规则。
- 原生「项目 / 设置」图标直接绘制 `ink` / `accent` 语义色，不再依赖运行时给白色透明位图着色；品牌彩色位图不变。

## 版本元数据

0.6.2 以根 `package.json` 为发布版本来源：

- 根包、Web、原生、设计、外观与存储包统一为 `0.6.2`。
- Android `versionName` 读取根包版本，`versionCode` 递增为 `13`。
- Windows Turso crate 的 `Cargo.toml` 与 `Cargo.lock` 同步为 `0.6.2`；原生关于页继续读取原生包版本。
- `tests/release-version.test.js` 锁定上述版本、当前发布说明入口与 Android 版本码。

## 验收记录

- 全仓单元与集成测试、Web 设置专项冒烟、原生类型与表现契约测试通过。
- Android release APK 在只读 AVD 实例上完成完整冒烟：19 项检查、5 个模式，以及两风格 × 两主题 × 外观/模型接口和 150% 字号的 12 张宽布局截图。
- Windows 原生冒烟在 PR #72 的 GitHub Actions Windows runner 上通过，包含展开侧栏宽布局、150% 文本、源文件导入、独立阅读窗口、AI 草稿与最终持久化。
- PR #72 的 Web、Android、Windows 检查全部通过；合并到 `master` 后的 Build 工作流同样三端全部成功。

## 发布流程

版本收口 PR 合并到 `master` 后，Build 工作流验证主分支合并提交；Release 工作流读取根包版本 `0.6.2`，在 `v0.6.2` 标签尚不存在时创建正式标签与 GitHub Release，并构建 Web 验收、Windows ZIP、Android APK 及对应原生验收产物。

## 已知边界

- Android 在 Windows 上的中文路径限制通过短 ASCII 工作树复制同一组改动完成构建；正式发布由 Linux runner 构建 Android。
- 本机 Windows 桌面为 200% 缩放，完整通用桌面冒烟中按 100% 缩放设计的物理窗口尺寸断言不适用；Windows runner 的 Actions 冒烟是发布依据。
