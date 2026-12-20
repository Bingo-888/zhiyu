# 知屿 0.11.0 计划：Android/Windows 原生单步评分撤回

基线正式 `v0.10.1`（`35977e3`），干净 master 建 `dev/0.11.0-native-undo`。产品调研与只读架构审计均把原生撤销列为下一项高价值对齐：共享仓储能力已发，不改 schema，主要工作是原生状态机、返回/焦点/刷新与真实设备验收。

## 范围

- 新增原生纯 helper 与控制组件；接入项目专注复习与 Today，让评分后能撤回刚保存的一张、返回正面未揭晓再评，任务点/摘要/焦点按真实已提交状态回退。
- Android 返回、Center 返回、底栏与 App 导航在撤回在途拦截；评分在途保留既有行为。成功落盘通知 App 刷新根真实数据，Today 会话内不重载队列。
- 扩展真实 `scripts/smoke-native-android.py` 与 `smoke-native-windows.ps1` 的端到端评分→撤回→重评流程（原流程全部保留）；Android 可尝试本机 emulator，本机工具不可靠时由真实 CI artifacts 验证；Windows 由真实 CI 验证。不把纯测试当设备通过。
- 独立审校；版本/Android code/Windows crate/docs 收口；真实 PR CI 首个失败即停；全绿合并并正式 Release，删分支。

## 不做

- 不引入持久撤销历史、跨设备同步、撤销多步或逆推 FSRS；不提供原生出处回查/备份占位按钮；不改变旧有导航、AI、搜索、测验与阅读器行为。
