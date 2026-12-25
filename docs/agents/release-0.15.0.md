# 知屿 0.15.0 验收

本版覆盖 Web、Android、Windows 的今日复习分轮。版本基线为 `master` 的 `3ebe6d6`。见 [计划](./plan-0.15.0.md) 与 [ADR 0025](./adr/0025-today-review-rounds.md)。

## 本地验收

| 检查 | 结果 |
| --- | --- |
| `pnpm test` | 330 项通过，0 项失败 |
| `pnpm typecheck` | 8 个任务通过，含 Web 与原生类型检查 |
| `pnpm build:web` | Next.js 生产构建通过 |
| `pnpm acceptance:web` | 20 项通过。42 个状态 × 176 个单元格及全部 19 项生产冒烟 |
| 今日复习专项冒烟 | 通过。21 张到期卡片分为 20 张与 1 张，首轮最后一张可撤回重评，390px、200% 文本的余量提示完整显示 |
| Android 冒烟脚本 | `python -m py_compile scripts/smoke-native-android.py` 通过 |
| Windows 冒烟脚本 | PowerShell `Parser.ParseFile` 无语法错误 |

完整 Web 验收记录位于 `.artifacts/acceptance-0.15.0/summary.json`。专项冒烟记录位于 `.artifacts/acceptance-0.15.0-today-check/summary.json`。

## PR 与 Build CI

[PR #86](https://github.com/Bingo-888/zhiyu/pull/86) 于 2026-12-25 07:42:27 UTC 合并到 `master`，合并提交为 `1c864e6953b60231b5751f70230f7db933cd3112`。合并前核验了同一 PR 提交 `e39e105439e4569886a13bb37c6bb3aeaca0b297` 的 [Build CI 第 2 次尝试](https://github.com/Bingo-888/zhiyu/actions/runs/51731489540/attempts/2)。

| 平台 | 验收结果 | GitHub 产物 |
| --- | --- | --- |
| Web | 20 项通过，含 42 × 176 单元格与 19 项生产冒烟 | [验收归档](https://github.com/Bingo-888/zhiyu/actions/runs/51731489540/artifacts/17828043318) |
| Android | API 36 模拟器，6 个模式，53 项通过 | [验收归档](https://github.com/Bingo-888/zhiyu/actions/runs/51731489540/artifacts/17833764923) |
| Windows | 5 个模式，59 项通过 | [验收归档](https://github.com/Bingo-888/zhiyu/actions/runs/51731489540/artifacts/17830643521) |

第一次运行时，Windows 冒烟在准备测试章节时找不到输入框，Android 冒烟在软键盘遮挡下无法提交测试项目。随后只重跑两个失败任务，在同一提交上通过。

## 正式发布

[Release CI](https://github.com/Bingo-888/zhiyu/actions/runs/51749365929) 的版本准备、Web 校验、Windows ZIP、Android APK 和发布任务全部通过。[GitHub Release v0.15.0](https://github.com/Bingo-888/zhiyu/releases/tag/v0.15.0) 于 2026-12-25 09:10:18 UTC 发布，远端 tag 指向合并提交 `1c864e6953b60231b5751f70230f7db933cd3112`。

| 平台 | 发布验收 | GitHub 产物 |
| --- | --- | --- |
| Web | 20 项通过，7,392 个矩阵断言格 | [验收归档](https://github.com/Bingo-888/zhiyu/actions/runs/51749365929/artifacts/17835267690) |
| Android | API 36 模拟器，6 个模式，53 项通过 | [验收归档](https://github.com/Bingo-888/zhiyu/actions/runs/51749365929/artifacts/17838133578) |
| Windows | 5 个模式，59 项通过 | [验收归档](https://github.com/Bingo-888/zhiyu/actions/runs/51749365929/artifacts/17834882037) |

公开下载包的字节数和 SHA-256 已与 GitHub 发布元数据比对。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `Zhiyu-0.15.0-x64.zip` | 75,359,091 | `b1e5d4dc5faafea53d5b85a3d7d977b33eb9d9ae0e2ad1d997eb0685168c2fa3` |
| `Zhiyu-0.15.0-android.apk` | 137,067,417 | `fbe1cf55514aeeb8f0a4658e06bb151449b06e1ea07f66a59879979213636091` |
