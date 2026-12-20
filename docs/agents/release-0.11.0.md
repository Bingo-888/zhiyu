# 知屿 0.11.0 验收记录：Android/Windows 原生单步评分撤回

基线为正式 `v0.10.1`（`35977e3`），从干净 master 建 `dev/0.11.0-native-undo`。包版本、Android `versionCode=20`、Windows Turso crate 与文档统一为 `0.11.0`；不新增表、迁移、原生依赖或持久撤销历史。共享仓储、FSRS、Web 与既有原生功能不改语义。

## 交付范围

- **原生公共层**：新 `apps/native/src/review-undo.ts` 提供强类型待撤记录、文案、仅读 `error.code` 的分类、成功公告与纯根刷新闸门；新 `review-undo-control.tsx` 使用 `AppButton variant=text` 与共享主题 tokens 呈现低权重按钮、busy「正在撤回…」/稳定可访问名、持久行内错误/notice，不弹 Alert/Modal、不新增颜色字面量或独立动画。`AppButton` 仅增加可选 `testID`，供稳定设备定位。
- **项目专注复习**：`review-section.tsx` 内存单槽 pending；成功评分替换、失败保留旧、撤回成功/冲突/不可用清空；当前卡未揭晓/已揭晓与完成页可达撤回；成功才回退 cursor 到 submittedCursor、清 shown/swap/timer、真实进度回退、题面通过 `focusNativeView` 回焦；失败分流一致且不泄漏底层错误。任务点完成提示按 id 本地覆盖，撤回返回 `taskPointRestored.id` 标 false 并清对应提示，其他保留。返回仅 `undoing` 禁用；普通评分在途保留旧可离开行为。
- **Today**：`today-review.tsx` 同合同；评分/撤回共用 `busyRef` 与 `onPendingChange`，撤回用真实 `repo.undoLastReview`；完成后仅移除返回 id 的已完成牌组，摘要按 `snapshot.slice(0, progressDone)` 实际已提交前缀；清动画/fallback 与评分失败态；显式焦点 gate 使用 try/finally 复位并修完成→末卡/第二张→首卡（cursor→0），题面/答案 accessible wrapper 提供稳定焦点/标签。onReviewPersisted 在 mounted 早退前调用，App 在活跃 Today 会话中 no-op，不重载冻结队列。
- **返回与根数据**：Center/App 只对 `kind==='undo'` 同步 ref 锁 Android Back、页头返回、底栏/品牌导航；普通评分不进入该锁。项目评分或撤回落盘通知 App `refreshProjectData`；新增纯 `ProjectReviewRefreshGate` 修复审校 P2：评分在途离开根页时使旧概览请求失效、清空并 loading、defer 真正读取，写入 finally 在成功/失败/卸载都平衡通知，最后 settle 后读真实新/失败状态；撤回提交后正常刷新，不能误计数。

## 本机验证

- `pnpm --filter @zhiyu/native typecheck` 通过；根 `pnpm test` **529 项通过**，其中原生新 `review-undo.test.ts` 的纯 helper/文案/code 分类/根刷新闸门单测，以及项目/Today 状态机、同步锁、焦点、摘要、任务点、App/Workspace 接线契约；原 518 项回归保持。纯逻辑/源码契约不等同设备实测，下文明确边界。
- `python -m py_compile scripts/smoke-native-android.py` exit 0；`scripts/smoke-native-windows.ps1` 以 UTF-8 读入后 PowerShell AST 解析 0 错；`git diff --check` 干净。Android 设备脚本新流程增至真实播种类/专注闭环/Today 闭环；Windows 脚本对应新增，原流程与断言保留，CI native job timeout 由 45 提到 60 分钟容纳真实操作。
- 本机 Android SDK/AVD 可启动（emulator-5554 实际 boot 完成），但新 0.11.0 APK 因本机 Windows 中文项目路径阻断 AGP override/CMake prefab（尝试 JDK17、x64、subst ASCII 盘与清理 native caches 仍未成功，已移除 subst）；只能在机器现有旧缓存 APK(v0.6.1，无新功能)上真实验证部分 UI 播种/定位 helper（新建独立项目/章节/牌组/第一张卡成功），不能声称撤回/Today 新功能通过。未修改产品逻辑以绕过构建环境。
- Windows 原生构建/UI 自动化本机未执行。因此 **Android/Windows 真实设备通过与否以分支 PR Build 和合并 Release 的 CI artifacts 为准**；不预填成功。失败注入（CONFLICT/UNAVAILABLE/TEMP、撤回中返回锁、双击并发）在 release 设备构建没有现成测试缝，由共享真实 Turso 11 项撤销回归 + 原生纯分类/闸门真单测 + 源码接线契约 + 真机正常评分/撤回/重评/完成/重启闭环联合覆盖；未宣称这些失败分支已在设备 UI 全量注入。

## 独立对抗审校（已修复）

- **无 P0/P1**；核心同步锁、回调、pending、任务点覆盖、Today 前缀/焦点 gate、错误分流与主题无障碍正确。
- **P2 根刷新旧值窗口**：项目普通评分在途允许离开，但根页可能先读到旧概览，等落盘后回调才修正。已实现上述 `ProjectReviewRefreshGate`：挂起并失效旧请求，settle 后自动读真实状态，失败进入可重试错误；补纯测试覆盖单/多评分重叠、成功/失败、persisted 在 finally 前调用、撤回不误计数。
- **P3 三项**：两组件只写不读 `undoingRef` 删除并更新契约测试为真实保护证据；Today explicitFocus gate 改 try/finally 且 `focusNativeView` 兜底捕获平台抛错；`onPendingChange` 通过 `notifyPending` 安全 try/catch，finally 先释放 busyRef 再无条件平衡通知（含卸载）。均已修并原生测试/typecheck 通过。
- 审校报告 `.artifacts/native-undo-audit/report.md`；设备冒烟只覆盖正常成功闭环与重启持久，失败分支的设备注入留作后续增强，不用源码正则冒充真机。

## 真实设备验收范围（待 CI 执行）

- 两端真实 UI 创建独立 ASCII 项目/章节/牌组任务点/到期卡，**项目专注**：首卡未揭晓无撤回 → 评良好后第二卡见撤回且命中区 ≥44 → 撤回回第一卡正面/答案隐藏/0/2/无按钮 → 重评完成见任务点提示一次/完成页可撤 → 完成页撤回回第二卡正面未揭晓、完成标题/提示/汇总消失、1/2/无按钮 → Again 重评仅一次完成提示、卡片页待复习0已复习2；追加卡退出/强杀重进新会话无旧撤回并独立完成。
- **Today 跨项目**：两项目各一张到期卡 → 评分实际首张后下一张来自另一项目并见撤回 → 撤回回正确首张正面未揭晓/来源/0/2/无按钮 → 重评并完成 → 汇总 2 张/2 项目/两牌组提示各一次且可撤 → 完成页撤回末张只移除本次恢复牌组、保留先完成牌组，回第二张正面/1/2/汇总消失 → 再次评分恢复完成提示各一次 → 退出和强杀重启后 Today 无到期入口、项目概览已完成持久、无撤回入口。
- Windows 本机未跑；Android 本机新 APK 未跑；最终日志/截图/结果（test artifact `results.json`）由真实 CI 输出。若 CI 失败，继续在独立功能分支修复并重跑，直到三端真实通过才合并发布。

### CI 首轮实跑与修复记录

- PR #81 首轮 Build `50593040968`：Windows 原生设备在新增 Today 流程的「已完成牌组任务点」断言处失败，Android/Web 已按首错停取消。下载真实 `zhiyu-windows-acceptance` artifact 的界面树/截图确认：项目专注评分→撤回→正面未揭晓→重评完成→完成页撤回→重评全部实际通过；Today 跨项目初始/评分/撤回/重评完成也已走到完成页，界面真实显示 `已完成牌组任务点：「DeckTodayA」、「DeckTodayB」` 且两个牌组正确。
- 失败原因在验证脚本对顺序的过严匹配：用内部推导的 `$firstDeck/$secondDeck` 顺序拼精确 wildcard，未容错实际 UI 顺序。修正为读取真实 `已完成牌组任务点：*` 控件后独立断言包含两个牌组名称各正确出现，再继续原有计数、完成页撤回、仅保留先完成牌组、重评和重启断言；未放宽产品要求、未改产品逻辑。修改后继续推送同一功能分支让真实 CI 重跑 Android/Windows；Android 尚未在新流程得出结论，不能预填通过。
- 第二轮 Build `50594499874`：Windows 的实际证据显示项目专注完整闭环、Today 评分/撤回/重评完成并真实显示两个牌组提示一次都已通过；新失败在测试误以为撤回完成页后活动题面上还会显示「已完成牌组任务点」文本。组件设计只在完成页展示该清单（Activity 题面不显示），因此测试改为断言回到活动卡时完成页提示已消失，并在随后重评再次到达完成页时精确校验两个牌组各出现一次；未改变产品与纯状态测试。Android 同步纠正相同断言。第二轮 Android 仍在运行中被首错停取消，暂无新流程最终结论。
- 第三轮 Build `50596040995`：**Windows 真实设备通过（19 项新增 `windows-review-undo-*` / `windows-today-undo-*` 全部 passed，含项目与 Today 评分→撤回→正面未揭晓→重评完成→完成页撤回→重评只列一次→退出/强杀重启清空，截图/UI树 artifacts 已核对）；Web 全量通过。** Android 实际走到项目专注撤回/完成页撤回/重评恢复/重启清空后的「追加第三张卡」播种阶段，因测试 helper 在弹窗提交时要求新卡立即可见（第三张卡已滚出首屏）而失败；产品撤回流程在失败点之前均已执行，但该轮未取得完整新 checks。已把新增卡片判据改为先等弹窗字段卸载、再 `find_with_scroll` 定位真实新卡（不改变产品逻辑或降低断言），继续推送真实 CI。
- 第四轮 Build `50599439957`（head `5f9b4ce`）：**Windows 再次全绿；Web 全绿。Android 真实 emulator 已通过新增项目专注 10 项与 Today 前 7 项（评分/撤回/重评/完成页撤回/恢复两牌组去重）全部真实记录**，最终在返回根页后错误要求全局「今天没有到期卡片」失败：真实根页显示 `UndoFocus 2 张` 再次到期（这些是较早用标准档完成、已到学习间隔的新卡，不是旧撤回能力）；此时 `UndoTodayA/B` 的撤回与完成恢复均已通过。产品行为正确，是测试把「本轮结束」误当「所有牌组永不再到期」。已改两端测试为动态断言：退出 Today 后根页无撤回/完成会话残留，若还有真实到期卡则重新进入必须从 `已完成 0 / N` 全新会话开始且无撤回按钮；无到期卡时才断言零到期文案。强杀重启只断言无旧撤回/完成会话残留并验证已完成任务点持久，不假设其他卡永不到期。继续真实 CI 复验 Android 与 Windows。
- 第五轮 Build `50604176430`（head `45c9cce`）：**Windows 与 Web 再次成功；Android 全部新增撤回检查继续通过，且成功重新进入 Today 看到全新 `已完成 0 / 2`、首张为再次到期的 UndoFocus 卡、无旧撤回按钮。** 随后测试误用了不存在的按钮文案「退出今日复习」：真实原生页头为「返回项目」。已把两端 fresh-reentry 分支的退出调用改成真实标签「返回项目」，产品不改；继续真实 CI。
- 第六轮 Build `50608842146`（head `5c2b43b`）：**Windows 与 Web 再次成功；Android 已完成全部新增撤回检查（含 fresh Today 重入 0 / 2 且无旧按钮），并实际退出 fresh Today 回到项目列表。** 新失败仅是测试回到根页后未滚动到顶部便查找「新建项目」，而列表保留了之前的滚动位置，dump 实际显示 UndoTodayB/A 已完成任务点与项目卡；产品正确。已在 fresh-session 返回根页及强杀重启后先 `scroll_to_top()` 再查按钮/概览，继续真实 CI。强杀重启后的 Android 持久断言尚未在该轮执行到，不预填通过。
- 第七轮 Build `50613999170`（head `f31ebf1`）：**三端全部成功，Android artifact `status=passed` 共 37 项，新增 10 项项目专注 + 8 项 Today 撤回检查全部通过（含强杀重启后无旧会话残留）；Windows 再次全绿；Web 全量通过。** PR #81 随即合并为 `3497739`。合并后的 master Build `50618852681` 在既有外观步骤「系统字号 150% 下选 减弱动效」偶发失败：真实界面落回项目列表，检查为旧 helper `choose_appearance` 通过通用 `tap(option)` 按文案重新找控件，可能命中同名「当前生效」摘要文本而非刚定位的精确可点击控件。已改为直接点击 `find_with_scroll(... exact=True,control=True)` 返回控件的 bounds，不改变产品逻辑/选择要求，继续真实 CI。
- 稳定性分支 PR #82 首轮 `50621528868`（head `0658890`）：Windows、Web 全绿；Android 外观步骤已越过，但新撤回播种 helper 在连续创建项目后因 `start('ProjectA-v2')` 为查找下方项目卡而滚离顶部，后续 `scroll_to_top` 在界面更新间隙未能稳定到顶，找不到根页 `有 2 张卡片等你复习`；这是新测试种子路径的滚动 flake，非撤回代码失败。已改新增流程的 `return_to_projects_android()` 与冷重启入口等待根页顶部 `新建项目`，再执行原有断言；旧流程未改。继续真实 CI 复验。
- PR #82 第二轮 `50626698290`（head `2f04a55`）：Windows、Web 全绿；Android 仍到达含多个项目的新播种阶段，但进程重启后项目列表保留先前滚动位置（实际 dump 为 UndoTodayA/UndoFocus 下方卡片，无顶部新建按钮），`start('新建项目')` 只向下滚仍找不到。已将新增测试的 `return_to_projects_android()` 改为先等待应用绘制，再显式多轮 `scroll_to_top()` 直到顶部「新建项目」真实可见；冷重启持久检查复用该 helper；产品与检查阈值不变，继续真实 CI。Android 新撤回流程在本分支前一轮 PR #81 的真实 artifact 中已完整通过，本轮修的是验证脚本在更多项目/较慢 emulator 下的导航稳定性。
- PR #82 第三轮 `50630835280`（head `7b4302d`）：Windows、Web 全绿；Android 到达 Today 播种完成后的根页断言，但重启后列表滚动有惯性/旧偏移，helper 回到顶部找到新建后，紧随的单次 `scroll_to_top()` 又遇列表刷新导致 Today 提示不在屏内。已把测试改为多次显式回顶并等待，直到真实「有 2 张卡片等你复习」可见，再读取「开始今日复习」精确可点击 bounds；不改变 Today/撤回产品断言。继续真实 CI。

## 边界

- 仍只支持当前会话紧邻刚提交的一张，单步、不可链式撤更早、不持久/不跨设备，不逆推 FSRS；Android/Windows 已支持的平台若原生查询/写入抛平台异常，由错误分流保留当前屏且不泄内部文本；真实事务不变式仍由共享仓储保证。
- Web 0.10.0/0.10.1 与原生备份/出处回查等未改动；原生整库备份、原生出处回查仍属独立后续切片。长期目标在本轮完成后按用户要求暂停，待手动继续。
