# 知屿 0.16.0 验收

本版覆盖 Web、Android、Windows 的学习复盘直达条目与返回恢复。见 [计划](./plan-0.16.0.md) 与 [ADR 0026](./adr/0026-insights-entry-arrival-and-return.md)。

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

注：本机未构建和运行 Android APK 与 Windows EXE，设备结果以 PR Build CI 与 Release CI artifacts 为准。

## PR 与 Build CI

待推送并创建 PR。

## 正式发布

待合并后核验 Release CI 与公开产物。
