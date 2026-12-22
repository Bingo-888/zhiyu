# 知屿 0.12.0 验收记录：原生卡片出处回查

- 版本：`0.12.0`；基线 `v0.11.0`（`e8be21c`），schema v5 不变。
- 设计：[ADR 0022](adr/0022-native-card-provenance-parity.md)、[计划](plan-0.12.0.md)。
- 状态：实现、单元/契约回归、独立审校与真实 PR Build 三端验收已完成；合并后由既有 Release 工作流产出正式资产与 `v0.12.0`。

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

- 功能分支 PR [#83](https://github.com/Bingo-888/zhiyu/pull/83)，最终通过的真实 PR Build 为 [51037177776](https://github.com/Bingo-888/zhiyu/actions/runs/51037177776)，head `1d7cfe8`：
  - **Android · React Native：成功**（2026-12-22T10:43:45Z–11:55:17Z）。下载 `zhiyu-android-acceptance` artifact 核对 `results.json`：`status=passed`，**50/50**；13 项 `android-provenance-*` 全部 `passed`，旧外观/字号/返回/撤回等流程保持通过。
  - **Windows · React Native Windows：成功**（10:43:43Z–10:57:51Z）。`zhiyu-windows-acceptance` artifact：`status=passed`，**54/54**；13 项 `windows-provenance-*` 全部 `passed`，旧流程保持。
  - **Web · Next.js：成功**（10:43:47Z–11:01:25Z）；统一类型、全仓回归、Web 构建与既有验收矩阵保持通过。
- 真实设备证据来自生产 CI 构建与设备运行：两端均通过真实系统文件选择器导入自造两页 PDF、长按/鼠标拖选真实高亮、摘录本改写制卡，再验证三入口回查与关闭保持。不是脚本存在或本机静态推断。

### CI 首错停与修复轨迹

- Windows 首轮真实走到项目专注关联卡已揭晓后，因旧 helper 只认「答案：…」精确名称、而真实可访问名称已含「。依据：…」失败；读取界面树确认新答案节点与「查看原文」是两个独立节点后，将揭晓/读取断言改为真实完整名称前缀，产品不改。后续 Windows 持续全绿。
- Android 多轮均按首错停取消剩余任务：先确认 DocumentsUI 的 Recent/预览图标会进入 Drive 预览而非选择，改为 `Show roots → Downloads` 并只点文件行标题；再确认 Gboard 会改写连字符/驼峰测试词且遮住弹窗下方字段，改为纯小写测试值、在 AppModal 滚动区露出真实 EditText、保持键盘不发送 BACK，并在点击提交前重测布局。HTML 结果与截图定位到设备大字体会让可点击选项落到导航栏下方、按钮被底栏裁切，所以新增真实可见性 helper；原有「选择外观控件」契约同步改为断言这一更强条件，不是删除测试。
- Android 完整旧流程加新流程在 90 分钟预算内完成；此前受限旧 60 分钟预算已按真实耗时上调。最后通过轮 `51037177776` 的 Android 实际耗时 71 分 32 秒。

### 本机补充验证（不计为正式 Release 验收）

- 本机 Android SDK/AVD（API 37，`720×1600 @ 280dpi`）可启动但无法编译本机新 APK；为验证纯 JS 原生补丁的真实 UI，下载正式发布的 `v0.11.0` APK，仅把其中 `assets/index.android.bundle` 替换为当前分支 Metro 生成并用同版本 `hermesc` 编译的字节码，再用本机临时调试密钥重签后安装到独立测试 AVD。该调试探针不是发布构建，也不修改仓库 Release 逻辑。
- 在清空应用数据的独立探针上，直接运行同一段 `check_card_provenance_android()`：**13/13 通过**（真实 PDF 导入→长按高亮→摘录本转卡→普通卡无入口→卡片列表/项目专注/Today 回查、同名资料不串、关闭保留答案与进度）。该证据只补充证明当前 JS UI 在真实 Android WebView/原生壳交互，不替代上面的生产 CI artifact；最终发布结论以 PR Build 与合并后 Release 为准。
- Windows 本机构建/运行未执行；生产 Windows CI 真实通过为最终设备证据。TalkBack/讲述人全量手势与 IME 异常、回看中删除标注、失败注入、独立窗口 `openWindow` 失败竞态仍非本轮设备脚本的注入范围：由共享真实 Turso 回归、原生纯/契约测试、源码接线及真实正常闭环联合覆盖，不能把它们写成真机注入通过。
