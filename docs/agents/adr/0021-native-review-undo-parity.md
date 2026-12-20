# ADR 0021：Android/Windows 原生复习会话的单步撤回

- 状态：已采纳并实现，设备验收由 0.11.0 分支真实 CI 执行。扩展 [ADR 0020](0020-single-step-review-undo.md) 的 Web 单步安全网，不改仓储、表或 FSRS。
- 日期：2026-12-20。基线：`v0.10.1`（`35977e3`），schema v5。

## 决定

- **复用共享能力，不复制事务逻辑**：原生 `repo.reviewCard()` 已返回内存能力 `undo`；撤回调用同一 `repo.undoLastReview(projectId, cardId, handle)`。不新增表、迁移、持久撤销历史、原生加密令牌或 FSRS 逆推；共享存储已证明的原始行闭包、单槽替换、冲突零写入、临时错误重试与响应丢失后不双撤语义在两端一致。
- **原生合同对齐 Web**：项目专注复习与 Today 各自仅在组件内存保存一个待撤能力；只有新的成功评分替换它，成功撤回/确定性冲突或不可用/卸载后消失；不写 AsyncStorage、URL、DB、原生持久层或全局全局单例。当前卡（未揭晓/已揭晓）与完成页可达「撤回上一张评分」，成功后仅退到该卡正面未揭晓、题面获得焦点、冻结队列和已提交前缀不变。重新作答评分才生成新能力；不能连续退更早评分。
- **原生呈现独立**：共享仓储能力以外，原生 UI 不使用 DOM、CSS、Web helper 或 `zhiyu:reviews-updated` 自定义事件。`apps/native/src/review-undo.ts` 提供可纯测的类型/文案/错误分类；`review-undo-control.tsx` 复用 `AppButton variant=text` 与主题 tokens，不弹 Alert/Modal、不新增配色或动画。错误分类只看可读取的 `error.code`，临时错误保留可重试，冲突/不可用清 pending 并保留当前屏/答案，焦点落稳定区域。
- **返回与刷新**：项目专注中仅撤回在途锁返回/Android Back/底栏导航，普通评分在途保留原有可离开语义；Today 评分或撤回在途均由 `onPendingChange`/App 同步 ref 保护会话。项目评分或撤回落盘后在组件卸载判断之前调用 `onReviewPersisted`，App 刷新根概览、Today、insights 真实数据，避免退出后根页留旧计数；Today 活跃会话内刷新回调 no-op，不重载冻结队列/重置游标，退出后正常重新汇总。Android BackHandler 与 Center/导航按钮三层共同拦撤回在途。
- **评分在途离开的根刷新闸门（审校 P2 补强）**：项目普通评分允许离开，但根页不能在慢事务落盘前立即读取旧计数。App 用同步 `ProjectReviewRefreshGate` 跟踪项目评分在途数：`refreshProjectData` 遇到在途写入时使此前概览请求失效、清空旧概览并进入加载，仅标记 deferred；`onPendingChange(false,'rate')` 在成功/失败/卸载的 finally 中结算，若仍有挂起需求才真实读取一次（失败则进入可重试错误，不会卡 loading 或回显旧值）。撤回不纳入评分 pending，提交后可正常刷新；Today 该回调在活跃会话内 no-op。
- **任务点与摘要**：按 taskPoint id 维护本地覆盖与完成提示映射；前向成功标 true，撤回返回 `taskPointRestored` 标 false 并清该提示，其他牌组保留。Today 完成摘要只用 `snapshot.slice(0,cursor)` 实际已提交前缀，`completedDecks` 仅移除恢复 id；再次评分真实重新完成时只加入一次。题面/答案 wrapper 提供稳定可聚焦目标，Today 修复完成→末卡、第二张→首卡（cursor→0）的焦点门。
- **验证边界**：共享事务回归已在 0.10.0 完成；本片新增原生纯 helper/源码集成契约测试，且必须在 Android 与 Windows 的真实设备/模拟器冒烟中覆盖真实播种、项目专注/Today 评分→撤回→重评→完成页撤回闭环。设备脚本可用稳定 `testID` 定位但不改 Release 构建逻辑、不写库快捷方式。CI artifacts 才能证明设备通过，Windows 本机不冒充实测；失败注入等无 native 运行时缝隙的分支由共享真实事务测试 + 原生纯分类测试 + 真机正常成功闭环联合证明，并诚实记录覆盖限制。
- **真实设备冒烟（静态已锁定，结果以 CI 为准）**：Android/Windows smoke 末尾新增真实 UI 播种与项目专注/Today 撤回流程，旧流程保留；Android 新 APK 本机因非 ASCII 路径阻断原生 CMake 未能构建，仅旧缓存 APK 实际验证播种 helper，不能当作新功能通过；Windows 本机仅 AST。真实 CI artifacts 才是设备结果，若失败继续修复，不把脚本存在当已验证。

## 后果

- 手机端误触也能立即纠正，且已有 Web 能力在原生真正可用；版本作为独立小步发布，旧有原生功能回归仍必须通过 CI。
- 原生出处回查与原生整库备份仍需各自独立切片；本 ADR 不把它们混进撤销发布。
