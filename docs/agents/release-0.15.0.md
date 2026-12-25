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

## 待验证

- Android APK、Windows Release 构建与设备冒烟待 CI 验证。
