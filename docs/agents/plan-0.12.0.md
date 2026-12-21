# 知屿 0.12.0 计划：原生卡片出处回查

基线为已发布 `v0.11.0`（`e8be21c`）。本片继续复用 [ADR 0019](adr/0019-review-card-provenance-lookup.md) 的共享只读契约与 [ADR 0022](adr/0022-native-card-provenance-parity.md) 的原生落点，不改 schema，不重写 FSRS，不把归档加密或原生整库备份混入本轮。

## 切片

1. 原生纯收口与共享控件：`provenance-native.ts`、`card-provenance.tsx`，严格区分 available / unavailable / 读取失败，覆盖按需读取、关闭复核、忙碌防重、焦点回退与惰性入口。
2. 三入口：卡片列表、项目专注揭晓后、今日复习揭晓后；今日项用真实 `projectId`，以 `shown` 为门控，不创建假链接。
3. 根宿主：`Center`/`App` 独立持有 Reader 叠层与 Promise；不卸载复习组件或冻结队列，不污染摘录本返回；Windows 主窗口非模态所以在出处阅读期间统一锁定评分、撤回、返回、导航与重复入口。
4. 加固与验收：独立审校确认的可访问结构、Windows 独立窗口打开失败与退出回收、同步锁与单飞；补齐 Android/Windows 真实设备冒烟，推独立 PR 依据真实 CI 首错停反复复验。
5. 发布收口：版本号、CHANGELOG、README、验收记录、发布门禁与标签资产，全绿后删分支。
