# 知屿 0.13.0 验收记录：检索抵达条目、原生回查保留与手机提交条修复

- 版本：`0.13.0`；基线正式 `v0.12.0`（`80d3d32`），schema v5 不变，Android `versionCode=22`。
- 设计：[ADR 0023](adr/0023-search-result-arrival-and-native-search-return.md)、[计划](plan-0.13.0.md)。
- 状态：共享、Web 与原生实现、三轮独立审校及复核修复、本机全量回归/生产构建冒烟完成；PR #84 的 `e8ce89a` 已通过 Web 完整验收（176 格矩阵 + 19 冒烟）与 Windows 真机冒烟；Android 暴露既有撤回脚本的时间依赖隔离问题，已改为在 A 段结束后清空模拟器数据并重新播种 Today 两项，待最新 CI 全部通过后合并与发布。

## 本机与生产构建已验证

- 全仓回归：版本、测试与文档落定后执行 `pnpm test`，**565/565 通过，0 失败**（`.artifacts/root-test-0.13.0-final5.log`）。包含新增共享 5 项抵达协议用例、Web 6 项纯函数/抵达用例、原生新增纯规则/源码约定用例及 0.13.0 版本门禁。修复前测量基线为 541 项。
- 共享搜索：`search-arrival.test.ts` 覆盖八类编解码/特殊字符/非法 token/256 码点上限往返对称/结果逐一携带；`search.test.ts` 全部保留，证明不改匹配、排序、计数与只读边界。
- Web 类型/构建：`.tools/pnpm-bin/pnpm.cmd --filter @zhiyu/web typecheck` 退出 0；`.tools/pnpm-bin/pnpm.cmd --filter @zhiyu/web build` 在最终代码/版本上退出 0（`.artifacts/web-build-0.13.0-r2.log`）。`build:web` 脚本里的 turbo 仍会调用宿主全局 pnpm 12 而报版本切换；以仓库固定 pnpm 11.25.0 执行 workspace build 通过，这是既有工具链环境限制，非代码失败。
- Web 专项冒烟（当前构建、临时生产服务）：
  - `acceptance.mjs` 定向运行 `search-smoke` **通过**（`.artifacts/acceptance-0.13.0-targeted-r5/summary.json`，最终版脚本连跑通过）：真实 UI 播种三级章节与 PDF 摘录，八类目标、折叠祖先展开、题目管理区展开且不进入作答、摘录读取失败重试与清除隐藏筛选、缺失回退与无假高亮、非法/不匹配 focus 拒绝（重复 focus 参数与协议边界由共享/Web 纯测试锁定）、刷新/复制地址/新标签（先释原标签 OPFS 句柄）/浏览器后退恢复搜索/前进重定位、旧 `quiz:start` 返回兼容、390/1440 外观矩阵、200% 文本下重新加载并抵达、390×420 短视口长牌组对齐标题（先断言牌组卡高于 72% 视口）；高亮逐项比对解析后的 accent/accent-soft/2px 实线，不再以“背景非透明”充数；保存到达态截图 `.artifacts/search-smoke-arrival-*.png`，并捕获 console error。
  - 最终构建上通过 `ZHIYU_ACCEPTANCE_SKIP_MATRIX=1` 的 **19 项 Web 冒烟全量复跑**，结果见 `.artifacts/acceptance-0.13.0-smokes/summary.json`（总状态 `passed`，其中包含 `search-smoke` 与 `quizzes-smoke`；后者修复前真实命中为 `nav.navigation`、`hitIsSubmit=false`、提交条高 398px、按钮底 811 与固定底栏 777–844 重叠；修复后 390×844 真实 `elementFromPoint` 命中提交按钮，未答点击出现「还有 3 道题未作答」并聚焦第一道漏题，答完再次真实点击得到 `1 / 3` 结果，200% 文本与 1280×800 桌面单行保持通过）。本机跳过完整 176 格矩阵；该矩阵由 PR #84 的 Web CI 全量执行并通过（见下）。
- 原生本机：`.tools/pnpm-bin/pnpm.cmd --filter @zhiyu/native typecheck` 退出 0；`node --test apps/native/tests/*.test.ts` **103/103 通过**（含 Android 冒烟等待真实目标行的防回归断言）；`node --test tests/native-acceptance.test.js` **2/2 通过**。Android 冒烟脚本 `py_compile` 通过；Windows 设备脚本以 UTF-8 `Parser::ParseInput` 校验 0 语法错误；`git diff --check` 无输出。

## 独立审校与修复

- **交付评审**（通过前须补证）确认原 P0 已实质修复，指出并发新标签承诺、AGENTS 返回快照优先级文案、显式删除来源、真实目标态截图与证据归档不足；均已按下述修复/改写，未删减测试或缩小承诺。
- **Web 对抗审校**：发现 P1 高容器目标（长牌组/长摘录/测验卡）无条件居中会把标题滚出视口——已新增纯 `searchArrivalScrollBlock`（>72% 视口对齐 `start`）并在 390×420 长牌组真实浏览器验证标题完整可见；发现 P2 编解码声明上限不对称——改为可证明的 8192 原始串上界并加 256 码点中文/emoji 往返测试；发现 P2 重复 `focus` 服务端/客户端规则不一致——统一为“多于一个即无效”；发现 P2 模态打开期间异步摘录抵达会被误报缺失——hook 在 `dialog:modal` 打开时暂缓计时，关闭后继续；发现 P2 背景断言假阳性——改为真实解析 accent/accentSoft 与 2px 实线并对比高亮元素。复核后又把整棵章节子树与摘录父子双描边改为仅强调可识别行/对象头。
- **原生对抗审校**：发现 P1 本机锁定 RNW Fabric 的 `schedulerDidSendAccessibilityEvent` 为 `assert(false)`/Release 空操作，原 `focusNativeView` 在 Windows 上并不真正移动焦点——已改为 Windows 宿主 `focus()` 命令，抵达标题/行与搜索恢复按钮标记可聚焦，并在 Windows 设备冒烟加入 `Wait-ElementFocused`/`HasKeyboardFocus`。PR #84 首轮 Windows CI 真实通过，证明卡片抵达与返回原结果按钮焦点路径在 RNW 0.85.4 生效。发现 P1 返回搜索时原结果已消失仍先恢复旧滚动，标题可能在屏外——现在先复位顶部、提示并聚焦标题；发现 P2 延迟测量无取消、旧回调可能滚新页面——新增代次/计时器取消并接入切页、返回、层级导航与卸载；发现显式删除当前项目可能误返搜索——增加 `onProjectDeleted` 清来源、收概览并回列表。
- **复核追加加固**：独立复核发现 Windows 缺失回退的通用标题（项目标题、搜索页标题）仍走辅助技术入口；现已让 `focusWorkspaceHeading`、初始项目标题兜底与搜索缺失恢复优先调用 `focusNativeView`（Windows 走宿主 `focus`，Android 保持辅助技术路径）。`focusNativeView` 对宿主 `.focus()` 的“命令已派发”仍是异步尽力而为，JS 侧无法同步读取原生键盘焦点；Windows 实机断言目前覆盖卡片抵达与原结果按钮，其余目标/缺失回退由纯测试与后续真机矩阵补强，不把它们写成已真机验证。
- **Windows 第二轮 CI 暴露真实竞态并再修**（run `51501256418`，提交 `ceb635d`）：把项目/搜索标题改成永久 `focusable` 后，Windows 冒烟 `Wait-ElementFocused SearchTargetCard` 超时；artifact 显示目标已滚入并静态高亮，但没有键盘焦点。根因是两条竞态：抵达目标的 `focusable` 由本地 `arrivalTarget` 二次状态提交，早于原生属性落地的首帧 `host.focus()` 会空派发却返回成功；永久可聚焦的项目/搜索标题还会在同一次挂载/返回时成为自动焦点候选。修正为：① 目标面板在首次渲染的 `arrival` prop 上就带 `focusable`（本地 `arrivalTarget` 只负责成功后保持）；② Windows 宿主 `focus` 按代次取消，在随后 4 个动画帧重申，覆盖 RNW `focusable` 与命令的跨线程提交；③ 项目标题、搜索标题仅在确实需要落标题的兜底/普通进入时才临时 `focusable`，抵达成功与返回恢复原结果时不进入焦点顺序。修正提交 `e8ce89a` 的 Windows CI **已再次通过**（13m37s），包括新增的按需标题与卡片/恢复按钮真实焦点断言；Android 新脚本与 Web 完整验收在该提交上的结果待补记，不提前写成通过。
- **未关闭的已知边界**：同一浏览器同时打开两个项目标签仍受既有 OPFS 独占句柄限制（文档已明确，新标签测试是顺序释放句柄后再直达）；Android/Windows 新增设备冒烟只覆盖卡片抵达、顶层返回搜索与显式离开，其余七类抵达/折叠/题目展开/摘录失败重试/缺失回退仍待真机矩阵或后续设备强化；200% 手机测验提交条较高但真实命中不重叠；Windows 原生 `.focus()` 命令的“已派发”不等于同步可查的焦点状态，因此以多帧重申兜底，设备证据仅覆盖已断言的卡片与恢复按钮。
- **PR #84 首轮真实 CI**（run `51370579087`，提交 `f1c3536`）：Web 通过（完整 176 格矩阵 + 19 冒烟，18m21s）；Windows 通过（13m10s，含 `Wait-ElementFocused`/`HasKeyboardFocus` 卡片抵达与返回原结果断言，证明 Windows 宿主 `focus` + `focusable` 路径在 RNW 0.85.4 真实运行生效）。Android 失败于 `check_search_arrival_android`：artifact `failure.png` 显示 `SearchTargetCard` 已滚入底栏上方并呈静态高亮，日志显示隐藏 live 文案因滚出视口被 `AccessibilityNodeInfoDumper` 跳过；错误是冒烟在抵达后等待已滚出可见树的页头「按牌组整理，再专注复习」/隐藏 live 文案。已修正为等待真实目标行出现并校验 bounds、保存真实截图，三次硬件返回后先校验原结果按钮在可视区并截图，再真实上滑回顶校验受控查询值；不以隐藏节点作为 Android 可见证据。该次 Android 失败是断言对象错误，不是已证实的 Android 产品回归；修正后结果待最新 CI，不提前写成通过。
- **提交 `e8ce89a` 的真实 CI**（run `51504134316`）：Web **通过**（15m21s；`summary.json` 状态 `passed`、20 步：176 格矩阵 `acceptance-matrix` 425936ms 与全部 19 冒烟，含 `search-smoke` 44808ms、`quizzes-smoke` 17274ms）；Windows **通过**（13m37s；包含按需标题竞态修正后的卡片抵达 `Wait-ElementFocused`、滚动与不自动打开编辑/复习、返回原结果按钮焦点、显式离开清来源）。Android 在更早的既有 `check_review_undo_android` 的 B 段失败于找不到「有 2 张卡片等你复习」：artifact 显示 `UndoFocus` 仍有到期卡 1 张。根因是真实 FSRS 学习步骤——新卡按「良好」后 10 分钟会再次到期；慢模拟器上 A 段评完到创建 Today 两项耗时超过该窗口，`UndoFocus` 的卡合法重新到期进入 Today 队列（预期 2 变 3），并非产品写入或队列错误，也尚未运行到本轮新增的搜索抵达断言。修正：A 段持久性/撤回/重启检查全部完成后执行模拟器 `pm clear` 隔离旧学习卡，再重新播种 `UndoTodayA/B`；A 段收尾的独立卡改为「简单」使该卡立即进入数天后的复习态，降低跨段干扰。与既有出处段/检索段开始前清数据的隔离方式一致，不写数据库、不改产品 Release 逻辑。最新 CI 结果待补记，不提前写成 Android 通过。

## 真实设备与发布边界

- 本机未编译/运行 Android APK 或 Windows 桌面新构建；设备上的检索抵达、滚动与可访问焦点、`AccessibilityInfo.setAccessibilityFocus`、UIA live region、`measureLayout` 落点、Android 输入法/硬件返回与 Windows 真实窗口几何只能由当前分支的真实 CI artifacts 证明。仓库纯/契约测试和脚本 AST 检查不替代真机。
- 首轮 Android 失败已由真实模拟器 artifact 定位为冒烟断言对象错误（产品抵达滚动与高亮实际出现），不是 Android 产品回归；修正后仍需等最新 Android CI 实际通过才写 Android 全流程通过。
- Web 同机同时打开两个项目标签会撞既有 OPFS 独占句柄限制，本切片不修改存储连接层；新标签行为以“原标签离开项目释放句柄后，新标签直达同一 `?focus=` 地址”验证。该既有边界在 0.13.0 保持明示。
- 真实 Windows 焦点行为依赖 `focusable` 宿主 `focus` 命令在 RNW 0.85.4 新架构上的运行时表现；首轮 CI 已实际通过卡片抵达与返回原结果按钮断言，后续提交对缺失回退标题补了同路径 `focusNativeView` 与 `focusable`，其设备行为仍需最新 CI 与后续真机矩阵；若 CI 失败须继续修复而非以静态契约放行。Android 辅助技术焦点路径与硬件返回以模拟器/真机 artifacts 为准。
- 版本、文档与 CI artifacts 更新后补记最终 PR/Release 证据；未完成项不得写成已通过。
