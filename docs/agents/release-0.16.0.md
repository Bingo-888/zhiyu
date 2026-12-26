# 知屿 0.16.0 验收

本版覆盖 Web、Android、Windows 的学习复盘直达条目与返回恢复。版本基线为 `master` 的 `392c7e6`。见 [计划](./plan-0.16.0.md) 与 [ADR 0026](./adr/0026-insights-entry-arrival-and-return.md)。

## 本地验收

| 检查 | 结果 |
| --- | --- |
| `pnpm test` | 337 项通过，0 项失败（含零注释与 0.16.0 版本门禁） |
| `pnpm -r run typecheck` | 5 个包通过，含 Web 与原生类型检查 |
| `pnpm --filter @zhiyu/web build` | Next.js 生产构建通过 |
| `pnpm acceptance:web` | 42 个状态 × 176 个单元格（7,392 格）通过；18/19 项冒烟首轮通过 |
| `insights-smoke` 专项 | 通过（测验/错题定位抵达、后退恢复焦点、17 组外观/200% 文本、缺失返回回退与删除题目后的快照提示） |
| `reader-shell-smoke` 复跑 | 通过（30s；首轮在完整矩阵后出现一次初始焦点时序波动） |
| Android 冒烟脚本 | `python -m py_compile scripts/smoke-native-android.py` 通过 |
| Windows 冒烟脚本 | UTF-8 `Parser::ParseInput` 0 错误 |

完整 Web 验收记录位于 `.artifacts/acceptance-0.16.0/summary.json`，专项记录位于 `.artifacts/acceptance-0.16.0-insights-check/summary.json` 与 `.artifacts/acceptance-0.16.0-reader-recheck/summary.json`。

## PR 与 Build CI

[PR #87](https://github.com/Bingo-888/zhiyu/pull/87) 已 squash 合并到 `master`，合并提交为 `eae72fb06e856f3c7541e5b92da900560015db5a`。合并前核验了同一 PR 提交 `caed305a98325a3821eb9bef71e0eb39511ca123` 的 [Build CI](https://github.com/Bingo-888/zhiyu/actions/runs/51781287803)（Android 仅重跑一次后通过）。

| 平台 | 验收结果 | GitHub 产物 |
| --- | --- | --- |
| Web | 20 项通过，含 42 × 176 单元格与 19 项生产冒烟 | [验收归档](https://github.com/Bingo-888/zhiyu/actions/runs/51781287803/artifacts/17847598361) |
| Android | API 36 模拟器，6 个模式，53 项通过 | [验收归档](https://github.com/Bingo-888/zhiyu/actions/runs/51781287803/artifacts/17856021145) |
| Windows | 5 个模式，59 项通过 | [验收归档](https://github.com/Bingo-888/zhiyu/actions/runs/51781287803/artifacts/17847272185) |

## 正式发布

[Release CI](https://github.com/Bingo-888/zhiyu/actions/runs/51901688504) 第 2 次尝试全部通过（首次运行时 Windows 在缩放至 800×820 时遇到瞬时旧宽度测量、Android 在 5 次空根节点后触及 90 分钟超时；仅重跑失败任务后均在同一提交上通过）。[GitHub Release v0.16.0](https://github.com/Bingo-888/zhiyu/releases/tag/v0.16.0) 于 2026-12-26 08:49:34 UTC 发布，远端 tag 指向合并提交 `eae72fb06e856f3c7541e5b92da900560015db5a`。

| 平台 | 发布验收 | GitHub 产物 |
| --- | --- | --- |
| Web | 20 项通过，7,392 个矩阵断言格 | [验收归档](https://github.com/Bingo-888/zhiyu/actions/runs/51901688504/artifacts/17894232378) |
| Android | API 36 模拟器，6 个模式，53 项通过 | [验收归档](https://github.com/Bingo-888/zhiyu/actions/runs/51901688504/artifacts/17902029333) |
| Windows | 5 个模式，59 项通过 | [验收归档](https://github.com/Bingo-888/zhiyu/actions/runs/51901688504/artifacts/17899657407) |

公开下载包的字节数和 SHA-256 已与 GitHub 发布元数据比对：

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| `Zhiyu-0.16.0-x64.zip` | 75,361,940 | `15896f9e35141bcb5f83689c2422d347b77a92c492f4970e5952f7f2d459ed0a` |
| `Zhiyu-0.16.0-android.apk` | 137,074,645 | `7dd7a9620822862e457ffbaab19ce3bd476a9c51efd39b538283daf05ee2771b` |
