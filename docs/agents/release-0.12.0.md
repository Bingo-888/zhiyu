# 知屿 0.12.0 验收记录：原生卡片出处回查

- 版本：`0.12.0`；基线 `v0.11.0`（`e8be21c`），schema v5 不变。
- 设计：[ADR 0022](adr/0022-native-card-provenance-parity.md)、[计划](plan-0.12.0.md)。
- 状态：实现、单元/契约回归与独立审校已完成；真实 CI 与正式发布结果在收口后补录。

## 已完成证据（本机）

- 原生类型检查：`pnpm --filter @zhiyu/native typecheck` 通过。
- 原生回归：`apps/native/tests/*.test.ts` 91/91 通过；新增 `provenance-native.test.ts` 11 项。
- 全仓回归：`pnpm test` 541/541 通过（含 0.12.0 版本门禁与文档契约）。
- 脚本语法：Android Python 编译、Windows PowerShell UTF-8 解析与 `git diff --check` 通过。真实设备上的 Android 与 Windows 仍以 CI artifacts 为准。

## 审校与修复

- 第一轮核对指出：答案父节点合并可访问性导致出处按钮/失效播报可能不可达；Windows 独立窗口期间主窗口可能推进复习或离开会话；`openWindow` 失败可能使按钮长期忙碌。已拆分独立答案节点并保留 live 区域，增加根级与组件同步锁及 Reader 窗口失败处理。
- 第二轮核对指出：从出处 Reader 把摘录交给 AI 不经过 `close`，会遗留根锁；独立窗口下卡片管理/已停靠助手仍可写；迟到 `openWindow` 成功可能关闭新窗口；并发被拒绝的请求可能在关闭后抢焦点。已用幂等 `finish(draft?)` 收口全部退出路径、禁用卡片管理并收起停靠助手、为原生窗口回调加所有者令牌，并以 `'opened' | 'busy'` 让被拒绝的请求立即结束。
- 未以静态契约冒充真机失败注入：标注删除、读取失败、硬件返回/读屏与原生窗口竞态最终依赖共享真实 Turso 回归和真实 CI 冒烟能覆盖的路径；未覆盖项在发布收口明确记录。

## 真实设备冒烟设计

- 设备脚本为 `scripts/smoke-native-android.py` 与 `scripts/smoke-native-windows.ps1`，不写数据库、不改 Release 逻辑、不新增测试钩子。安卓与 Windows 都通过真实系统文件选择器导入自造两页 PDF，长按或鼠标拖选第一页锚点并保存真实高亮，切到第二页留下阅读位置，退出后从摘录本转为卡片。
- 每端独立项目：`ProvFocus` 含普通卡与链接卡；`ProvTodayA`/`ProvTodayB` 各有一张链接卡，两份同名 `SharedBook.pdf` 第 1 页锚点不同。
- 覆盖：普通卡无入口；链接卡未揭晓不显示、揭晓后仅一个入口；卡片列表/项目专注/跨项目 Today 打开对应资料并定位第 1 页摘录（保存位置原为第 2 页）；关闭后保持同一卡、答案、进度、完成摘要与撤回能力，真正评分后才完成。
- 该脚本能证明真实成功回路与关键可见性负例；故障注入/竞态由前述共享事务、纯逻辑和静态契约联合覆盖，真实 CI 结果记录如下。

## 真实 CI 与发布

待 PR Build、合并后 Release 完成后补录 run id、三端结论、APK/ZIP 字节数与最终全仓测试计数。
