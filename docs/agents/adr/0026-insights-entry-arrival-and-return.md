# 学习复盘直达条目与返回恢复

## 背景

0.7.0 交付的「学习复盘」是只读周账本，0.13.0 补齐了跨端 `SearchArrival` 抵达协议与原生搜索回查，但复盘页中的困难卡片、测验记录与本周可回看错题仍为纯文本，学习者需要手动返回项目并逐层翻找，且无法从项目一键回到复盘原位。

## 决策

1. 共享纯目标映射：在 `@zhiyu/storage` 新增 `insights-arrival.ts`（`insightAttentionTarget`、`insightQuizTarget`、`insightErrorFocusTarget`、`insightEntryReturnKey`），复用 `serializeSearchArrival` 与 `searchArrivalActionLabel`；无表、无迁移、无写入、不改复盘统计口径。
2. 错题快照诚实回查：错题行来自提交快照，若 `questionId` 有效则构造 `question:<quizId>:<questionId>`（否则回退 `quiz:<quizId>`）；原题若已删除或修改，抵达目标页时自然走既有缺失抵达提示与标题聚焦，不假装快照文本等于当前题库。
3. Web 语义与返回：`/insights` 使用低权重语义 `<Link>`（非 `<button>`，保持就绪页仅返回按钮、零 primary action、零动画/涟漪）；点击普通左键写入 `zhiyu:insights-return` 并清除 `zhiyu:insights-return-focus`，卸载清理仅在 `/project/` 下保留返回标记；浏览器后退重新读取账本并恢复滚动与原链接焦点，目标缺失则聚焦标题并播报。
4. 原生会话对称：新增 `apps/native/src/insights-session.ts`，在 `app.tsx` 持有 `insightsOrigin`/`insightsRestore` 并复用既有 `searchLanding`；同项目顶层返回优先回到 `NativeInsights`、重读复盘并恢复滚动与焦点；底栏、品牌、设置、搜索、今日复习与删项目等显式离开均清除来源。
