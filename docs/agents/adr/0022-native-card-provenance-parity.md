# ADR 0022：Android/Windows 原生卡片出处回查

- 状态：已实现，待真实 CI 设备证据后完成发布记录。扩展 [ADR 0019](0019-review-card-provenance-lookup.md) 的 Web 只读回查与 [ADR 0021](0021-native-review-undo-parity.md) 的原生根宿主边界；不改存储 schema、摘录关联、FSRS 或阅读偏好。
- 日期：2026-12-21。基线：正式 `v0.11.0`（`e8be21c`），schema v5。

## 决定

### 共享规则，不复制查询

- 原生只调用共享 `repo.getCardProvenance(projectId, cardId)` 的真实同项目联结；`basis` 文案、旧卡快照与普通手写/AI/错题/Anki 卡都不会制造入口。`apps/native/src/provenance-native.ts` 只做纯结果收口：身份或形状不符按通用读取失败，不误报已移除；`available` 才携带确切摘录 id 与资料 DTO 打开 Reader。
- 仅在卡片已有真实 `sourceAnnotationId` 时渲染控件，且不在挂载或列表加载时预查；用户开始打开时查一次，Reader 关闭后重新查一次。首次确定性失效不创建 Reader；读取异常保留可重试入口；关闭后失效则撤下入口、显示「原文摘录或资料已移除，卡片仍保留」并把焦点交还卡面；仍存活则焦点回到当前触发按钮。迟到异步结果、卸载和重入均被挂载/请求代次与 rAF 清理拦截。
- 不新增表、迁移、缓存、全局持久撤销或写方法；打开回查本身只读，Reader 中用户主动的进度/标注/偏好写入仍走既有桥与事务。摘录本「回到原文」与出处回查使用不同的 `origin`，不会把出处回查误记成摘录本返回，也不写路由焦点栈 `routeFocusKeys`。

### 原生三入口与独立控件

- `apps/native/src/card-provenance.tsx` 使用共享 `AppButton variant="text"`、主题颜色、字距与命中区；稳定可见/可访问名为「查看原文」，忙碌时保留按钮角色与名称并显示「正在核对原文…」；错误为行内 `accessibilityRole="alert"`，不可用为 polite live text，不弹系统 `Alert`、不新增设计令牌。
- 卡片列表：`cards-section.tsx` 只在真实来源字段为基础内容，按钮位于依据下方；失效兜底目标是该卡正面标题。
- 项目专注与今日复习：只在 `shown` 答案区渲染；`answerRef` 现在指向独立的可访问答案节点，出处按钮与失效/错误文本是其兄弟，避免被固定「答案…依据…」父标签吞掉。今日按当前 `TodayReviewItem.projectId/cardId` 查询与打开，不读取可能为空或不同项目的 `active`。
- 控件在父级评分/撤回或出处阅读在途时传入 `disabled`/`disabled={busy || provenanceLocked}`，保留同步 `busyRef` 防重；失败评分、错误答案与撤回能力不被出处打开/关闭修改。

### 根层 Reader、会话隔离与独立窗口闸门

- 项目工作区 `Center.setReading` 仍只创建根级 Reader，并返回一个在关闭时结算的 Promise；读者切换资料时所有等待者由共享 waiter 集合结算一次。出处 `origin='provenance'` 不设置摘录本返回焦点；普通打开、摘录本回原文与视频路径保持原行为。`openProvenance` 对同一根宿主单飞，重复调用复用活动会话；卸载时结算等待并通知 App 解除锁。
- `Center` 与 `App` 的 Today 分别以 `provenanceReading` 状态驱动 `provenanceLocked`：在独立阅读窗口存续期间，答案揭晓、评分、撤回、返回、硬件返回、顶部导航、底部导航/品牌与设置/AI 开关被锁定或吞掉，避免 Windows 主窗口在独立阅读窗口仍活动时推进游标或退出会话。关闭后解锁，仍是同一卡、同一答案、同一游标/冻结队列/完成摘要，不调用 `exitTodayReview` 或重新汇总今日队列。Android 正常返回由 Reader 先关闭面板/全屏再退出 Reader；宿主锁在 Reader 活动期间不退出 Today。
- `Reader` 在 Windows 校验原生 `openWindow` 的布尔结果与拒绝路径，失败进入既有可重试宿主错误态而不是永久忙碌；错误态「返回项目」先卸载 Reader/监听并结算等待，再请求关闭可能仍存在的独立原生窗口，避免孤儿窗口。窗口打开回调同时核对唯一所有者令牌，旧实例的迟到成功不会关闭新 Reader 已复用的原生窗口。PDF/电子书/视频的真实定位仍复用既有 `focusAnnotationId → openAnnotationId` 契约，任何失败不 dispose 正在进行的原生会话。
- 独立审校再确认两个会话缺口并已修复：从项目出处 Reader 选择「用 AI 学习」时，Android/Windows 的摘录转交不经过普通 `close`，现在共用幂等收口函数释放根锁、结算等待后再交助手；开始出处阅读时收起已停靠助手，卡片页在根锁期间禁用所有管理/开始复习/导入导出入口。宿主单飞以 `'opened' | 'busy'` 明确拒绝重复请求，被拒绝的控件立即解除忙碌且不参加关闭后的复核与归焦。

## 验证与边界

- 共享只读查询、失效/跨项目、失败上抛、查询前后零写入及 Today 指针由 0.9.0 起的真实 Turso 回归锁定；本次未改这些文件或schema。
- 新增 `apps/native/tests/provenance-native.test.ts` 覆盖身份/状态收口、焦点选择、按需查询与关闭后复核、可见性/揭晓门控、答案可访问节点分离、根级等待与单飞、会话锁、Reader 窗口失败与退出顺序。原生 `tsrs` 类型检查与全部原生测试须通过；根回归必须保持全绿。
- 设备证据：扩展 `scripts/smoke-native-android.py` 与 `scripts/smoke-native-windows.ps1`，真实 UI 构造关联卡并验证三入口/关闭保持，具体通过项只记录于 CI artifacts 与发布验收记录。TalkBack/讲述人、IME、真实网络/磁盘失败注入及独立窗口原生 API 竞态不能由静态契约替代，最终以对应真实 job 结果为准。
