# 知屿 0.16.0 学习复盘直达条目与回查

## 目标

打通「学习复盘发现问题 → 一键抵达真实卡片/测验/题目 → 返回复盘继续看账本」的学习闭环。沿用 0.13.0 的共享 `SearchArrival` 协议与只读统计口径，不新增表、迁移或业务写入。

## 实施

1. 在 `@zhiyu/storage` 新增纯 helper（`insights-arrival.ts`），把困难卡片、测验记录和本周可回看错题转为合法 `SearchArrival` 目标与稳定返回键；对返回键做 URI 编码以安全兼容错题聚合键中的 `\u0000` 分隔符；缺失 `questionId` 的错题回退到所属测验，非法/控制字符/超限 id 返回 `null`。
2. Web `/insights` 为三类条目添加低权重语义链接（`<a>`，保持就绪页仅返回按钮、零实心主按钮、零动画），记录返回标记并在浏览器后退时重读账本、恢复滚动与焦点；离开非项目页面时清理标记，缺失条目聚焦标题并播报。
3. 原生 `NativeInsights` 复用 `AppButton` text 形态与 `insights-session.ts`，在 `app.tsx` 接入 `insightsOrigin`/`insightsRestore`，复用既有 `searchLanding`；同项目顶层返回重新读取复盘并恢复位置与焦点，显式离开清除来源。
4. 扩展共享、Web 与原生单元测试及 `insights-smoke.mjs`；同步 workspace、Windows Turso 与 Android 版本至 `0.16.0`（`versionCode 25`）。

## 状态

代码、本地验证与文档已完成。337 项单测、5 包类型检查、Web 生产构建、7,392 格矩阵与全部 19 项冒烟（含 `insights-smoke` 抵达/返回/缺失回退与删除快照题目提示）已通过。Android 和 Windows 构建及设备冒烟待 PR Build CI 验证。见 [验收记录](./release-0.16.0.md) 与 [ADR 0026](./adr/0026-insights-entry-arrival-and-return.md)。
