# 知屿 0.7.0 验收记录（切片 1 今日复习、切片 2 摘录本、切片 3 学习复盘、切片 4 统一检索）

> 本机阶段证据：四个切片的源码与本地验证分别在开发中累积，最终统一从发布分支提交并收口为 `0.7.0`。包版本、Android `versionCode=14`、Windows Turso crate 与发布工作流统一到 `0.7.0`；本记录不把本地定向验收写成完整发布门禁或 Android/Windows 实机通过，CI 实跑结果与 Release 产物链接在合并发布后回填。

## 当前状态

- **切片 1 已交付（首轮）**：跨项目「今日复习」入口与 `/today` 专注混排会话；共享只读队列投影、Web/原生交互、失败保留、防重、返回刷新与共享主按钮修复。首轮验证与审校记录保留在下文，不改写为当前轮结果。
- **切片 2 已交付（Round 2）**：项目内「摘录本」、搜索/来源/类型筛选、真实卡片来源关联（迁移 v5）、人工改写制卡、删除时保留复习资产，以及 Web/原生的一次性回原文定位。其下验证记录保留为当时构建事实。
- **切片 3 已交付（Round 3，保留当时验证记录）**：独立只读「学习复盘」周账本、真实应用内评分与透明困难线索、测验保留快照的口径、当前排程快照，以及 Web `/insights` 完整阅读页与原生同源文字报告。
- **切片 4 已交付（Round 4）**：跨项目、只读快照、纯内存的结构化统一检索；共享九类五组与真实全量计数、独立 Web `/search` 的键盘/IME/URL/返回恢复，以及只读原生 `NativeSearch` 与六种一次性页级 landing。
- 后续候选「备份与恢复」尚未实现；正式发布版本收口、完整 176 格矩阵与最新原生实机结果仍待 CI，不把定向验收或源码契约写成全量通过。

## 切片 4：统一结构化检索范围（已交付）

- **共享读取与纯模型**：`packages/storage/src/search-query.ts` 九组白名单批量只读查询，`repo.getSearchCorpus()` 是唯一读取入口；无表/迁移/缓存/历史/写。`search.ts` 导出 `buildUnifiedSearch()`、`clipUnifiedSearchQuery()`、`normalizeUnifiedSearchText()`、分组/上限常量、`UNIFIED_SEARCH_QUERY_RULE` 与 `buildUnifiedSearchScopeOptions()`。结果 kind 固定 `project/chapter/task/deck/card/quiz/question/source/excerpt`，五组每类上限4总20；`total/shown/truncated/countsByKind` 截断前真实。NFKC→lower→空白压缩，120 Unicode码点输入上限、字面多词AND；token跨字段不拼词，上下文只在至少一自身 token 命中时补词。稳定顺序 tier→kind→真实更新时间→Unicode码点 id；无浮点评分。标题与片段仅纯文本约120码点，按整串真实归一确认的命中映射回原始码点，不生成HTML/mark。
- **字段与隐私边界**：项目/章节/任务(仅 material)/牌组/卡片（正背依据标签逐字段）/测验/题目（题干、各选项、解析）/资料（标题、不同名文件名、类型）/摘录（引文、笔记、资料名、位置、章节、类型）。`answer_json`、作答提交快照、导入日志、调度、资料正文/字幕/元数据、AI会话、设置全部不进 DTO。题目/卡片自己的 `updated_at` 真实；quiz 行时间被作答更新，输出 `updatedAt:null` 不显示。缺项目、失联/自环/跨项目目录与任务、失联牌组卡/题目、坏来源/书签摘录被排除；真实文本为字面匹配，`%_ ' " \ [a-z]+ .*` 等非正则/LIKE 通配，输出无 HTML。
- **Web**：根工具行在 Today cue 外同时保留低权重复盘与新搜索入口，项目就绪且非空才显示，不预取、无 primary。独立 `/search` 只读一次，加载不显示旧控件、失败/重试无关旧语料，任何读取边界错误只给「搜索暂时不可用，请重试」不泄露底层。`?q=&project=` 防抖 `replaceState`；进入时 CR/LF 折空格与单行输入可见值一致，失效项目 id 回退全部并保留提示、规范化 URL。输入即纯内存派生、不逐键调用仓储，IME 组合中不改 committed/不播报/不跳转，组合结束才提交。空库/空引导/无结果/有结果分开，无 `<mark>` 或显式提交按钮；命中次字段文案为 `命中「字段」：…`，不标命中的识别摘要 `字段：…`；名称相同范围由真实更新时间与短编号消歧，口径说明可见。自然结果链接到真实所属页（测验/题目 `/quizzes` 非作答会话），每组溢出明示、所有结果带去向；新进标题焦点、Enter/ArrowDown/上下/Esc、450ms polite live、真实结果点击后返回重读语料恢复 URL/滚动/焦点及缺失提示、显式返根入口焦点、经设置清理陈旧标记。就绪页无 primary、CSS 仅令牌、标准/减弱静态。
- **原生**：`App` 独立 `searchOpen/searchCorpus/searchLoading/searchError/searchRequestRef/searchLanding`，只在打开/重试调用一次 `getSearchCorpus()`，立即清旧、成功失败与 finally 校验 mounted+最新代次，错误只写通用文案；导航 `reviewPendingRef` 锁不变，项目/品牌/设置处理搜索不碰 Today/Insights 或评分。`NativeSearch` 不接收 repo、无写/Modal/Alert/Animated/新色/圆角/手势；四态互斥，受控 TextInput 保留原文、原生 BackHandler、标题/重试焦点、共享查询口径与范围标签、选中 chips 文字线索。结果按钮保留短可见文案，另传含所属项目与标题的可访问名以区分同页多个动作；点击后消费 `searchLanding`，`Center` 初始父链路由栈只消费一次并播报页级「已打开…」，普通打开清 landing 不继承，无条目定位或答题跳转。
- **独立审校的修复**：共享及 Web/原生对抗审校由只读代理在构建上真实播种/注入。已修复：① UI 读取失败原透传原始数据库/测试错误，现 Web/原生最外层只显示通用文案；② 补词口径不可见，现共享常量在两端就绪页可见；③ 同名范围两项无法辨认，现共享纯 helper 附真实相对更新时间和短编号并单测；④ 命中片段「匹配：字段：…」叠冒号，现改清晰引号；⑤ 原生结果同名动作读屏难分，现单独 accessibilityLabel；⑥ 单行 search 吞外部 URL 换行导致显示 `zzyy` 却查 `zz yy`，现进入状态前折空格、URL/文案/结果一致并 Web 回归；⑦ 近似逐码点预览与整串真实归一不一致，NFD `café`、分解韩文与希腊词尾 sigma 会漏截命中或假居中，现以实际规范化文本定位并映射原码点，慢精确路径仅异常组合触发；⑧ tie-breaker 改真正 Unicode 码点序，重复资料 id 首条胜出。审校确认而不改 ADR 产品取舍：tier5 对项目名+常见单字可召回较宽，零宽格式字符按字面处理，3000卡合成压力输入到绘制约236ms无可承诺性能SLO；Web 前进再后退第二次保留完整 URL/结果但只恢复标题焦点，不重复滚动重放。原生真机输入法、Back与软键盘先后、TalkBack/UIA、大字号与 landing 手感未执行，留 CI。

## 切片 4：本机验证（最终构建真实执行）

| 检查 | 结果 | 证据与范围 |
| --- | --- | --- |
| `node --test packages/storage/tests/search.test.ts` | **通过：9 / 9** | 纯模型+真实 Turso：归一/120码点、九类五组映射/真实计数/任务点不重复、AND与上下文、稳定tier/更新时间/tie、Unicode原码点预览（NFD/韩文/词尾sigma）、码点并列与重复资料、同名范围标签、真实只读/失联自环/书签排除/坏数据残留/错误脱敏。真实读取覆盖题目、标签、资料、高亮/笔记与删除后消失，确认corpus不带 `answer_json`/元数据/字幕/设置 sentinel。 |
| `node --test packages/storage/tests/*.test.ts` | **通过：106 / 106** | Round3 97 + 检索9；AI撤销、Anki、迁移、摘录、Today、Insights旧存储回归同时通过。 |
| `pnpm test` / `pnpm typecheck` / `pnpm build:web` | **通过：476 / 476** | 存储106 + 原生70 + 其他基线300；搜索审校修复后全仓 typecheck 8任务成功；Next 16.5.1 生产构建含 `○ /search`；源实现最后修改后重新构建，最终冒烟跑于该构建。 |
| `pnpm test:web:search` / 官方 `acceptance:web` 定向 | **通过：最终版26s，官方summary passed** | `.artifacts/acceptance-search-final/summary.json` version0.6.2，1步骤 `search-smoke` passed exit0；完整日志见 `.artifacts/search-smoke-final.log`。空库首次失败只显示通用文案→重试→空库仅返回；根有项目后两低权重入口共存、Today零到期唯一primary为新建、有到期唯一primary开始今日复习。真实 UI 建两个项目、章、牌组、六张卡、两项单选题，另用测试缝隙（`window.__zhiyuRepositoryHooks.after`）补已映射的资料、摘录、material任务以覆盖渲染；真实Turso九类测试独立覆盖数据。搜索经550ms具名loading无旧控件→就绪输入不增加读取次数；合成composition只更新草稿不展示半成品，结束才出14条/显示11条（目录2、卡片组7展示4隐藏3、测验3、资料1、摘录1）；标签/选项/解析片段、quiz无污染时间、自然落点与无mark均实查。多词全角空白/换行URL输入一致/键盘Enter与方向与Esc/清空焦点；真实UI范围过滤与改用全部、刷新回输入与范围；未知范围回退全部并有notice；真实卡片结果打开所属cards实页、浏览器back恢复query/scope/滚动与结果焦点。显式返回回根搜索链接、去设置不抢焦点；已填充读取失败不透传注入细节、延迟重试loading无旧结果。390/1280×md3/winui×light/dark×standard/reduced 16格 +390 200%文本：无溢出/越界/裁切、所有可见控件命中≥44、无primary、无自动动画/过渡、主题/风格/动效令牌真值、0个mark。 |
| 旧 Web 专项回归（同一最终生产构建） | **通过：5 个** | `insights-smoke`、`today-review-smoke`、`projects-smoke`、`workspace-smoke`、`excerpts-smoke` 均重新独立实跑通过；证实新增根入口不破坏 Today 唯一主操作、项目总览与旧返回焦点、工作区及真实PDF摘录流程。未将旧轮矩阵记录改写为当前实跑。 |
| 原生纯测试/类型检查 | **通过：70 / 70，typecheck退出0** | Round3 63 + 搜索7；覆盖新共享口径/片段/可访问动作名、输入原文与受控/即时过滤、独立请求代次与清旧/失败隔离、导航锁与页头/入口/只读无写入、BackHandler、六目的地真实页级初始栈与一次性消费、普通打开不继承。未跑设备构建/真机；静态、纯测试不代表 TalkBack/UIA、真实IME与返回先后通过。 |

### 切片 4：四路调研与两路独立审校

- **实现前只读调研**：产品UX建议低权重文字链到独立页而非命令面板/根输入/新底栏，冻结“五组九类、一次快照即时过滤、纯文本字段片段、每组上限但真实全量、只到真实页”；架构代理核对真实schema归属、`quiz.updated_at`不纯、章节残留与标注位置 helper；Web审计确认现有真实路由与返回挑战；原生审计给出独立状态代次、只读组件与一次性页级 landing 栈。主代理结合审计写 ADR0017 后才并行实现 Web/原生，共享字段/计数/权限先落盘并按单测锁。
- **UX/无障碍只读审校**：独立 context/构建实测无P0/P1；账页视觉非仪表盘、14/11与7/4/余3清楚、h1/返回/输入Tab序与键盘/焦点环/稳定数量live/失效范围/通用alert/IME/长无空格英文与字面HTML安全、390/1280紧凑深色/200%均无溢出，抽检浅色最低对比度5.51、深色6.52；根入口透明文字链120×44不抢Today。报告列出的错误原文透传、补词说明、同名范围、原生动作名、冒号叠加全部修入最终构建（原生为静态/纯测）；真机边界继续列未验。
- **对抗/数据/竞态只读审校**：模型/Turso对畸形、Unicode、字面通配、残留/隐私、query_only与更新后重取均核验；真实Turso `query_only`读取成功且 `total_changes`不变，12类隐私sentinel不含不出；Web慢读离开/重试双击只读一次/同task改query与scope后立即点结果返回恢复新状态/IME乱序与组合键/特殊URL/重复project/30项目与390布局、原生静态请求代次/landing/只读无确证缺口。确认的换行输入不一致、NFD/韩文/词尾sigma预览定位、非BMP tie与重复资料key已修为回归；剩余产品语义/延迟与第二次前进后退观察如实记录，不改写为通过。审校报告/脚本/修复后模型重跑探针在 `.artifacts/search-ux-audit/` 与 `.artifacts/search-adversary/`（后者 `probe-model-after.json` 为修复后模型输出）。

## 切片 3：学习复盘范围

- **共享纯模型与口径**：`packages/storage/src/insights.ts` 的 `resolveInsightRange(nowMs)` 固定设备本地自然周周一 00:00 至 `nowMs + 1` 的半开区间，用本地 `Date` 构造器处理周边界/跨年；`buildLearningInsights(facts, range)` 无 IO、不改输入、不读时钟。`formatInsightRange` / `formatInsightDateLabel` 提供两端一致日期文案，`INSIGHT_RATING_DEFS` 与 `FSRS_GRADES` 一致（重来/困难/良好/简单），`insightShare` 分母 0 返回 `percent:null`。`repo.getLearningInsights(preset='thisWeek')` 注入 `now()`；`MAX_QUIZ_ATTEMPTS=20` 移至 `quizzes.ts` 并由仓储/模型共用，避免 UI、仓储、复盘三处漂移。
- **应用内复习与线索**：只对现存项目内卡片统计 `log.imported !== true`、实际评分 1–4 且 `review` 在区间内的日志；`totalReviews` 按事件、`distinctCards` 按去重、`byProject` 按真实项目 id，不按同名标题合并。导入路径在仓储落库时标 `imported:true`；导入卡之后在应用内评分追加无标日志只计新评分，旧评分和 `schedule.reps/lapses` 不作为活动。透明提示阈值 `totalReviews>=3 && (again+hard)>=2`，按重来降序、困难降序、最近困难时间降序、id 升序取前 5 并给总数；不输出掌握度、易忘排名或惩罚性颜色。旧版本库未回填导入标记，页脚明示只能统计未标记为导入的当前记录。
- **到期快照**：`dueCards()` + `cardDueState()` 与今日队列同口径，当前到期拆待复习/新卡；`laterToday` 为 `(now, 明日本地 00:00)`；`upcomingDays` 是明天起 7 个本地日历日的逐日桶与总数；暂停卡全部单列排除；未来新卡按其真实 `due_at`，不假定创建即到期；`neverReviewedInAppCount` 只是非暂停且无任何非导入日志的解释性库存，不用于排名。只描述当前静态排程，不把 FSRS 间隔相加当未来负荷。
- **测验与快照**：`insights-query.ts` 批量只读活跃项目、牌组、卡片、保留的 `quiz_submissions` 联结 `quizzes/projects`（仅要标题与累计 `attempt_count`，不读当前题目作为判分依据）。一份测验只有本周至少一条保留作答才进入报告；`latest` 取保留记录最大真实序号（时间稳定兜底），`best` 与现有最佳语义一致（正确率优先、同率原始分、仍同保留较新）并可能早于本周；`historyIncomplete = attemptCount > retainedCount` 只在真实裁剪时触发，准确说明早期记录未保留。正确/作答按本周期保留提交的列快照合计，比例为空时 `null`；错误项按 `quizId + 题目 id + 提交时题型/题干/选项/答案指纹` 合并且仅用结果里的选中下标与正确性，输出误选文案次数和提交时正确项；不把多选题答对视为错题，不将改前/改后版本混为一道。UI 如实报告错误项总数、仅列前 5 时给省略数。无迁移、无新表、无缓存，不扩 Workspace 或任何写路径。
- **Web**：`projects-panel.tsx` 在项目就绪且非空时、Today cue 与错误区之外渲染真实 `a.insights-entry[data-insights-entry][href="/insights"]`，`prefetch={false}`，文案「学习复盘 · 本周至今」，命中高≥44。`/insights` 是独立路由，不新增导航/项目页签；`insights-view.tsx` 以 mounted/request/inFlight 防迟到和重复，进入、成功重试和失败恢复的标题焦点，加载清旧数字，失败 `role=alert` + 独立重试。`recent/latest/best` 两列 `dl/dt/dd`、日期 `<time>`、四档纹理由中性令牌/透明度/条纹/点阵区分、图例可读；就绪页仅一个返回按钮、无 primary，内容标准与减弱都静态，返回根恢复入口焦点并一次性消费 `sessionStorage` 标记。策略文案始终可读，不用「本周最高/平均/共提交/较上次提高/学习时长/连续打卡/掌握度总分」。
- **原生**：`app.tsx` 增加独立 `insightsData/insightsLoading/insightsError/insightsRequestRef/insightsOpen`，`loadInsights` 启动清旧值、代次 + mounted 保护、失败隔离且不写 Today 状态；接入 boot、`refreshProjectData`、`exitTodayReview`、项目重试与 unavailable 清理，正常 Today 逐卡不刷新。`openInsights/exitInsights/retryInsights` 与导航优先处理同页/品牌/设置、`reviewPendingRef` 首行保护不变；页头隐藏条件含 `insightsOpen`，进入聚焦报告标题、返回/Android 硬件返回回项目并恢复标题。`projects-section.tsx` 的薄 `InsightsCue` 位于 TodayCue 之后，只有项目 ready 且非空才显示，入口 `variant="text"`，加载/失败/空/就绪均可发现与重试、不抢 primary。`insights-copy.ts` + `insights.tsx` 用同一 DTO 输出纯文字四档与所有语义节（无图形仪表盘、无 AppModal、无第三底栏、无写入/手势/新动画/新颜色字面量），所有分区可访问标题、长文本换行、只用现有 SurfaceCard/AppButton/Badge/States。真机/读屏待 CI。
- **文档/注册**：新增 ADR 0016，更新滚动计划、验收记录、README、CHANGELOG、AGENTS、ui.md 与版本仍保留 0.6.2 的说明；根 `package.json` 增 `test:web:insights`，`acceptance.mjs` 冒烟清单增至 15 个。

## 切片 3：本机验证（已真实执行）

| 检查 | 结果 | 证据与范围 |
| --- | --- | --- |
| `node --test packages/storage/tests/insights.test.ts` | **通过：7 / 7** | 纯模型：设备本地周一 00:00/周日归类/下一周一/跨年文案、四档标签与 FSRS 一致、空分母 null、应用内事件/卡片去重/排除导入与区间外/线索阈值与排序/同名项目不合并、当前到期与各桶一致性/当天稍后/明天起七日/第八日排除/暂停/未来新卡、测验最近最佳与保留下界、错误项版本指纹与真实选中项、空事实零值。真实 Turso：上周日志与导入内嵌的“本周日期”历史均排除，导入卡事后应用评分只计一条且工作区仍两卡；实际提交 22 次仅留 20 行并保留第 1 次最佳、改当前题干并删除多选后历史错题仍是原始快照且 19 次误选聚合准确。 |
| `node --test packages/storage/tests/*.test.ts` | **通过：97 / 97** | 新切片前 90，本轮 +7；AI 撤销、Anki、迁移、摘录、Today 等存储旧回归同时通过。 |
| `pnpm test` | **通过：460 / 460** | 441 基线 + 共享 7 + 原生 12；包含原生 63 项（旧 51 + Insights 12），旧 Today 源码契约仅适配合法新调用顺序并保留实质断言。 |
| `pnpm typecheck` / `pnpm --filter @zhiyu/native typecheck` | **通过** | 全 workspace 8 任务成功；Web 与原生 typecheck 在本轮代码上 cache miss 实跑，原生由实现代理在同文件 final 上单独运行退出 0，主代理全仓门禁再次覆盖。 |
| `pnpm build:web` | **通过** | Next 16.5.1 生产构建，路由清单含新 `○ /insights`；最终冒烟与回归都跑在最新生产构建 `next start`。 |
| `pnpm test:web:insights` / 官方 `acceptance:web` 定向 | **通过（1280×900 与 390×844）** | 直接 `/insights` 空库首次读取失败 → 具名错误且无旧账本 → 重试无项目事实/无空图/仅返回 → 返回根落标题并消费焦点标记；空态就绪验证聚焦标题为可见的文字下划线而非整栏轮廓，正向 Tab 首站即「返回项目」。真实 UI 新建项目、章、牌组和四卡，以重来/困难/良好/简单各评一次并完成 Today；真实新建一份单选提交错选 A。独立审校后最终版还注入 Today 延迟 1800ms：项目列表先就绪，标题/项目卡/新建项目与复盘入口可见且可操作，无 Today cue、唯一 primary 是新建项目；Today 落定后 cue 与入口共存。打开账本叙事 4 次/4 卡/1 项目/1 条测验，四段宽度近等且图例各 1 次 25%，无线索候选给透明阈值说明，测验最近/保留最高同次 0/1 与 0%、错题原题干/单选/误选 A ×1/正确 B、接下来与完整口径。失败响应清空账本；延迟 450ms 重试显示加载无旧数字，成功恢复、焦点回可访问 h1、Tab 首站返回且只剩返回按钮。经主导航去设置再到项目：卸载后撤销陈旧标记，不抢当前导航焦点、不播报「已返回项目列表」。再次进复盘后浏览器后退回项目：真实入口恢复焦点；浏览器前进回复盘：h1 恢复焦点。390/1280 × md3/winui × light/dark × standard/reduced 16 格 + 390 200% 文本：无横向溢出/元素越界/关键文字裁切、按钮≥44、无 primary、内容无自动动画或过渡、主题风格动效令牌生效。官方 acceptance 在最终重建上定向生成 `.artifacts/acceptance-insights-final/summary.json`，`insights-smoke: passed`（26s）。 |
| 旧 Web 专项回归（最终构建） | **通过：4 个** | 独立审校修复并最终重建后，`today-review-smoke`（今日汇总、入口隔离、失败重试、防重、完成分布与矩阵）、`projects-smoke`（项目列表/弹窗/读写与矩阵）、`workspace-smoke`、`excerpts-smoke` 均再次实跑退出 0；覆盖 Today 独立延迟后主操作与旧返回焦点、项目就绪门槛、工作区与摘录本关联，不把旧轮摘录 1280/390 证据改写为本轮结果。 |
| 原生纯测试 | **通过：63 / 63** | 新增 `insights.test.ts` 12 项覆盖入口四态/零活动摘要、叙事与四档比例、阈值说明、测验保留口径、未来排程句、禁止压力/伪趋势词，以及 App 独立请求代次/状态清空、boot/refresh/exit/retry 接入、导航/header/焦点、NativeInsights 只读/无 Modal/无动画写操作、BackHandler 与系统文字增长源码契约。审校后补重试 pending 只在读取落定且本组件点击重试时聚焦可访问标题，未来排程文案统一「7 个本地日历日」、页脚标题对齐「统计口径与限制」；单文件 12/12 与全仓 460 再次通过。未启动 Android/Windows 构建，静态与纯行为不能代替真机。 |

### 切片 3：独立调研与审校

- **实现前四路只读调研**：数据口径审计、共享数据/模型设计、原生接入审计、产品 UX 调研。数据审计核对了 `CardReviewLog` 的真实 `review` Date 与 `due` 旧快照区别、导入标记只由仓储落库写入且旧库无回填、测验裁剪实际 20 而非 21、最佳可在近期之外、提交快照保留完整题；促成本轮只认真实应用内日志、区分次数与张数、只用快照、不声称完整长期趋势、不读 `schedule.reps/lapses`、到期复用 Today 分类。模型/原生调研促成固定本地自然周、显式注入 now、薄查询不进 Workspace、无新迁移、独立请求代次和回退走标题焦点。UX 调研明确独立低权重根入口、固定本周至今不做好坏不明的周期切换/周环比、一页叙事而非 KPI 墙、四档「简单」用中性纹理、只有部分数据不画空图、就绪页无 primary、内容零自动动画；原生用文字报告而非复刻图形。
- **独立审校记录（只读审校，修复后由主代理最终构建复验）**：
  - **UX/无障碍独立代理**：真实 Playwright 独立 context 经 UI 播种并真实完成 12 次复习（5 张卡、长题面含无空格英文）及 1 次错答，额外轮次确实填出 3 条符合阈值的困难线索；1280×900 与 390×844、md3/winui、明暗与减弱抽检无溢出/裁切/越界，正文最低对比度 4.94:1，焦点与纹理图形 >3:1，四档实心/135°斜纹/竖纹/圆点可区分且中性。200% 文本语义令牌与 640 CSS 宽页面缩放等价均无溢出，长英文可完整断行；h1 唯一、dt/dd、日期 time、无 primary、ready 仅返回、alert/status 与重试不抢主动移走焦点等通过。发现并修为：① 程序聚焦 h1 原用整栏 2px 绿框像输入框，改为仅标题文本宽度的焦点色下划静态线，并改用 `:focus` 保证指针重试后回焦也可见；② 返回按钮原在 h1 之前 DOM，h1 正向 Tab 首步落 body，已移 DOM 到 h1 之后并用 header grid 保持右上视觉，Tab 首站即返回；③ 原生重试按钮卸载缺焦点兜底，已加仅重试触发的落定后标题焦点 pending；④ ADR 旧错误保留措辞与实际 loading 清旧错误对齐，原生七日文案与页脚标题对齐。修后未整轮重跑该代理的大审计脚本，但以上 Web 行为已进入最终专项冒烟实跑；原生为源码/纯测试修复，仍待真机。
  - **独立对抗代理**：共享模型与真实 Turso 对抗通过——NY/Berlin/Auckland 23h/25h DST 跨周、7 个 now×300 随机卡到期桶与 Today 深等、坏 JSON/null/越界选项/重复选中不抛错且不补伪标签、真实 20/21/22/25/40/41 次提交核对最佳保留与严格同率语义、连续读取 `total_changes` 不变。Web 侧确认并修复两个真实问题：① 复盘挂载即写返回焦点标记，经「设置→项目」后陈旧标记把主导航「项目」焦点抢到复盘入口；现仅在非根/非复盘落点卸载后撤销标记，新增设置往返冒烟断言。② 原 `Promise.allSettled` 等 Today 完成才置项目 ready，Today 读慢 5s 时项目卡/新建/复盘入口全部消失；现项目列表先落定即 ready，Today 自身独立成功/失败/代次更新，仅控制自己 cue，不改持久化语义；新增延迟 1800ms 冒烟实测列表和入口先可发现，旧 Today/项目回归再次通过。主代理另补最终冒烟验证显式返回、浏览器后退到根恢复入口焦点、前进回复盘聚焦 h1。其余 Web 直接访问/中途移焦/防重/清旧数据/卸载/超长压力探针通过。原生静态核对请求代次、失败隔离、导航锁、四态入口、无写入/新动画等无确证缺口；设备与读屏仍未验。

## 切片 2：摘录本范围

- **共享模型**：`packages/storage/src/excerpts.ts` 的 `buildProjectExcerpts()` / `filterProjectExcerpts()` / `excerptCardDraft()` / `validateExcerptCardDraft()`；无 IO、不改输入，位置与相对时间确定，书签不进入摘录本。`excerpts-repo.ts` 的 `repo.listProjectAnnotations()` 做单条项目级来源/关联联结，`Workspace.excerptCount` 只是标量。
- **关联与迁移**：迁移 v5 仅给 `cards` 加可空 `source_annotation_id` 和 `(project_id, source_annotation_id)` 唯一索引。`Card`/`rowToCard`/`insertCardRow`/AI 撤销快照列同步。`repo.createCardFromAnnotation()` 在单事务内校验归属、草稿、同摘录已关联与目标牌组同正反面去重；冲突 `created:false` 不写。编辑、暂停、复习不改关系；Anki 导入导出不带关系；删标注、删资料、孤儿标注清理只解除关系并保留卡与 FSRS 历史；删卡可重转。AI 撤销恢复被删卡时若原标注已删则关联置空；若标注仍在但已被另一张卡重新关联，按既有 `UNDO_CONFLICT` 整体回滚，既不复活悬空关联也不覆盖新卡。
- **Web**：`/project/<id>/excerpts`（更多页二级路由，无第四顶层 tab），`project-more.tsx` 第四张真实入口卡与计数；`excerpts-panel.tsx` + `excerpts.css` 提供搜索、来源、类型、长笔记折叠、初/刷新失败与重试、真实已转卡状态、共享 Dialog 制卡与失败/冲突保留、查看卡片行聚焦、一次性回原文并恢复焦点。关闭 Reader 即递增 `readerCloseTick`，即使 Workspace 刷新失败也重读项目摘录；摘录层等最近一次重读落定后才决定恢复行内「回到原文」焦点或落标题并播报，Workspace 刷新失败可见而非静默。详见 [ADR 0015](./adr/0015-excerpt-notebook-and-source-links.md)。
- **共享 Reader**：`reader/core.js` 只在引擎与权威标注都就绪后消费一次 `initialAnnotationId`；PDF 校验有效页、到页并按 rect 滚动，EPUB 校验 cfi 后调用 `view.goTo`，仅当 Foliate 返回带非负整数 section index 的对象才认定成功，坏 CFI 不再被其内部吞错后的 `undefined` 伪装成成功；提示 toast 在底栏可见时动态抬到底栏上方，避免遮挡窄屏/桌面阅读控制。失败/缺失仅非阻断提示，不改 `source.position`/locator 或不走文件错误页。`reader/native.js` 不再用空数组冒充权威标注，等待宿主 `setAnnotations`。
- **原生**：`excerpts` 二级路由、更多页第四入口与 `N 条`；`NativeExcerptsSection` 共享纯模型/校验与既有 `SurfaceCard/AppTextField/AppButton/Badge/AppModal`，受控搜索、芯片筛选、长笔记折叠、latest-wins 重取、初/刷新失败区分、制卡忙碌/失败/冲突保留与成功焦点；校验失败 rAF 按牌组→正面→背面→依据聚焦对应可操作控件，无牌组初焦去目录主操作；Reader `focusAnnotationId → openAnnotationId`，关闭后刷新并恢复对应行焦点/播报。未在真机运行。
- **文档/注册**：ADR 0015、滚动计划与验收记录、README、CHANGELOG、AGENTS、ui.md 更新；根 `package.json` 增加 `test:web:excerpts`；`apps/web/scripts/acceptance.mjs` 冒烟清单增至 14 个；`workspace-smoke.mjs` 的更多页断言由三张改为四张并包含摘录本。

## 切片 2：本机验证（已真实执行）

| 检查 | 结果 | 证据与范围 |
| --- | --- | --- |
| `pnpm test` | **通过：441 / 441** | 首轮基线 416（旧 405 + Today 存储 4 + Today 原生 7）。本轮新增真实 Turso 摘录测试 6 项（模型/搜索/草稿校验、v4→v5 旧卡保留与唯一索引/幂等、项目联结/归属/校验/重复不写/编辑与复习保留关系/删标注、删资料、孤儿清理解关系并保留 FSRS/删卡重转，以及 AI 撤销恢复卡片关联截断与重卡冲突回滚）；原生新增 19 项纯行为与契约测试，原生共 51 项。全仓旧 AI/Anki/导入导出/撤销/存储契约回归同时通过。 |
| `pnpm typecheck` | **通过** | 7 个 workspace typecheck/构建任务成功；另独立运行 `pnpm --filter @zhiyu/native typecheck` 退出码 0。 |
| `pnpm build:web` | **通过** | Next 16.5.1 生产构建成功；之后所有专项冒烟均跑在该最终生产构建的 `next start` 上。 |
| `pnpm test:web:excerpts` / `node apps/web/scripts/excerpts-smoke.mjs` | **通过（1280×900 与 `ZHIYU_SMOKE_WIDTH=390 ZHIYU_SMOKE_HEIGHT=844` 两跑）** | 真实导入三页 PDF，从阅读器选区创建黄色高亮与带长笔记的笔记（先到第 2 页记笔记、返回第 1 页退出，保存位置为 1）；更多页先验证 0 条空入口与导流，再验证真实 2 条。摘录本验证：非第四页签、摘要/排序/页码、长笔记折叠展开且全文不丢、搜索命中与清除焦点、类型 chips、来源选项与筛选、空结果区分。制卡验证：正面空/笔记预填背面/依据可编辑、单牌组预选；长笔记下标题与主操作在首屏可见、仅中间内容滚动；空白正面与照抄原文错误聚焦；注入 `createCardFromAnnotation` 失败后字段/牌组/弹窗保留且不伪标已转卡；重试成功恰好关联并聚焦新「查看卡片」。查看卡片定位真实卡行与依据；目标牌组先放同正反面普通卡后，摘录草稿命中重复时保留字段不写，只改题面后成功；刷新后两个真实关联都保留；点击笔记「回到原文」从已保存第 1 页定位到第 2 页并出现成功 toast/目标页标记，断言 toast 矩形不与底栏相交，退出返回摘录本并恢复该行「回到原文」焦点与「已返回摘录本」播报。最后做对抗返回：再次从摘录进阅读器后注入工作区 `workspace()` 刷新失败并用 `after(listProjectAnnotations)` 模拟该标注在阅读期间被删，退出后断言列表确实重读为 1 条、焦点落 `#excerpts-page-title`、播报「原来的摘录已不存在，已返回摘录本」、可见「返回项目后刷新内容失败」错误，而不是聚焦陈旧按钮或静默保留旧列表。 |
| 旧 Web 专项回归（最终构建） | **通过：4 个** | `workspace-smoke`（已改四张入口卡，验证工作区地址、返回/焦点、全外观矩阵与 200%）、`today-review-smoke`（切片 1 全流程与 390/1440 矩阵）、`cards-smoke`（卡片页/复习/Anki 等）、`reader-shell-smoke`（PDF/EPUB/视频、标注保存与外壳）。均直接在上述最终生产服务运行并退出 0。 |
| `node --test apps/native/tests/*.test.ts` | **通过：51 / 51** | 包含新增 `excerpts-native.test.ts`/`excerpts-contracts.test.ts` 与更新后的导航/桥接测试；校验失败字段/牌组焦点顺序由契约测试锁定。只证明共享纯行为与静态接线契约，不替代原生设备测试。 |
| `git diff --check` 与 CSS 字面量审计 | **通过** | 无空白错误；`excerpts.css` 无十六进制/rgb/hsl 颜色或毫秒时长字面量，只用共享语义令牌。 |

### 切片 2：独立调研、实现与审校

- **实现前四路只读调研**：产品/UX、数据架构、Reader 定位、原生结构四个独立子代理；结论促成「项目内摘录本而非全局库」「真实来源关联而非 `basis` 猜测」「正面留空改写而非原句照搬」「一次性标注目标等待引擎/权威标注」「原生复用栈路由/AppModal/焦点键」等 ADR 决策。架构调研还列出全部删除/孤儿/AI 撤销/Anki 生命周期边界，均进入实现与回归。
- **分工实现**：主代理负责共享模型、迁移、仓储、测试、Reader 定位、E2E 与文档；Web 与原生分别由两个独立开发子代理实现，主代理逐项审阅代码、真实构建并验收。Web 类型检查通过，原生类型检查与纯测试通过；未把代理自报当作最终结果，以上均在本机重跑。
- **独立 UX/无障碍审校（修复前实测 + 修复后定向复验）**：独立代理对修复前构建跑 390×844 / 768×1024 / 1280×900 × 两风格 × 明暗 × 两动效 × 100%/200% 共 48 格四态，无横向溢出/裁切，所有可见目标 ≥44px，计算对比度最低 5.07:1，键盘顺序/chips/展开/错误焦点/Escape/成功焦点与 390 回原文筛选保留均成立。发现并修复：① 长笔记制卡 Dialog 的取消/加入在首屏之外，且初焦把标题滚走 → 改为固定标题/操作栏、仅 `.ui-dialog-body` 独立滚动的 flex 布局，最终 1280 与 390 冒烟断言标题及加入按钮在视口内且正文可滚动；② 「已定位到摘录」Toast 压住阅读器底栏 → `showToast` 按真实底栏顶边与共享间距动态抬高，最终 1280/390 冒烟断言不相交，旧 `reader-shell-smoke` 回归通过；③ 无牌组 Dialog 初焦落在关闭 → 给「去目录创建牌组」加 `data-autofocus`，重跑独立 `audit-nodecks` 8/8 组合初焦均为该主操作；④ 结果数无 live → `.excerpts-result-count` 加 `role=status aria-live=polite aria-atomic`；⑤ 无结果时两个同名清除按钮 → 无结果只保留空态主清除 CTA；⑥ 成功消息两个 live region 重复播报 → inline `.excerpts-status` 只作视觉确认，由 Toast 播报；⑦ 原生校验失败不移动焦点 → 原生开发代理补 refs/rAF/first-deck-chip 焦点并有契约测试。修复后未整轮重跑 48 格（旧审校脚本硬编码无结果时工具栏清除按钮，最终选择单 CTA 后该旧步骤超时），仅以最终 1280/390 完整冒烟、无牌组 8 组复验、最终全仓回归和静态语义检查为证；不宣称真读屏实机通过。
- **独立对抗验收（只读 + 真实 Turso/Chromium 探针）**：① 确认原 EPUB 包装恒 `true`，Foliate 对坏 CFI 自吞异常返回 `undefined` → 修为检查返回对象与非负整数 index；独立代理在修复后的生产构建上用真实 EPUB 注入无效 CFI 的摘录，复验 toast 为「无法定位到这条摘录，已回到上次阅读位置」、class 为 error、仍在第一章且无 pageerror。② 动态复现 AI 撤销会在标注已删后恢复悬空 `source_annotation_id`，并指出重卡会撞唯一索引 → 主代理修为恢复卡时核验标注存在/同项目且有来源，不存在置空、被另一卡占用抛 `UNDO_CONFLICT`；真实 Turso 测试覆盖两种情形且撤销失败整体回滚，重跑对抗 `storage-probe.mjs` 恢复后的 raw `source_annotation_id:null`，workspace 卡片的 `sourceAnnotationId` 未暴露（探针归一为 null）。③ 指出 Web 返回摘录本只靠 Workspace data 变化重取且先聚焦旧 DOM；Workspace 刷新失败会遗漏阅读器内标注删除 → 加关闭 tick + 列表层等待重读落定 + 可见错误，最终两端冒烟新增对抗返回步骤真实通过。④ 独立探针确认：普通从资料页打开 PDF 不出现定位/未找到提示；仓储同摘录并发两次仅 1 个 `created:true` 另一个 `already-converted` 且仅一行；不同摘录同正反面并发仅 1 个创建另一个 `duplicate`。静态复核删除级联、孤儿清理、Anki 不携带关系、共享 reader 权威交付/清理时序。残余见下。

## 切片 2：已知边界与未测项

1. **真浏览器成功回跳只覆盖 PDF 高亮与笔记**。EPUB 初始目标复用既有 `view.goTo(cfi)`，独立对抗已用真实浏览器验证坏 CFI 会被识别为定位失败并留在恢复位置；未新增有效 EPUB 初始目标成功跳转的专项 E2E（现有阅读器外壳 EPUB 标注回归通过）。视频不产生摘录、不在范围。
2. **原生仅本机类型检查与纯测试**。Android WebView 权威标注后定位、输入法组合态、安全区/底部弹窗/键盘、Windows 独立阅读窗口时序、真机读屏与焦点恢复都需 CI/设备复验。没有运行 `pnpm build:android`/`pnpm build:windows` 或原生设备冒烟，也没有修改发布版原生冒烟脚本。
3. **外观矩阵未做全量**。独立 UX 修复前的 48 格矩阵及无牌组 8 格已如实记录；修复后最终构建的 `excerpts-smoke` 在 1280×900 与 390×844 两种视口各自跑通完整流程（含长笔记 Dialog 与 Toast 几何/对抗返回），但未整轮重跑 48 格或在修复后复跑 200% 深色紧凑等全部组合，也未用真实屏幕阅读器听读。本轮未将摘录状态接入 176 格 `acceptance-matrix.mjs`。
4. **未本地全量跑完整 `pnpm acceptance:web`**（42 状态 × 176 格 + 14 冒烟），只实跑最终构建的摘录本冒烟、4 个受影响旧冒烟与冒烟注册定向检查；其余旧冒烟与完整矩阵由 CI 复核。CI 发布前应全量运行并留存 summary。
5. **未正式发布**：版本号、Android `versionCode`、Windows crate 与 `tests/release-version.test.js` 等仍按 `0.6.2` 的发布收口约定保留，正式发布时统一更新。
6. **存储限制沿用既有架构**：Web 的 OPFS 单写句柄仍限制同一浏览器配置下第二标签同时写同一数据库；摘录本未改变它，也未新增跨设备同步、备份或摘录编辑/批量转卡/导出/OCR/转写。

## 切片 1：首轮范围与验证（历史记录）

> 以下是首轮结束时的事实记录，保留用于追溯；当前总数与最终构建复跑以上方切片 2 为准。

- **共享模型**：`today.ts` 的 `buildTodayReviewQueue()` / `formatUpcomingDue()` / `summarizeTodayReviewItems()`，`today-query.ts` 的 `readTodayReviewQueue()` 与 `repo.getTodayReviewQueue()`。不新增表、迁移或写路径，不改变 FSRS、Anki、AI 或任务点完成规则。
- **Web**：项目页顶部今日入口（唯一主操作/清零态/独立错误重试），`/today` 混排专注复习；焦点交接、失败保留、防重、在途写入跟踪、完成快照文案与真实返回计数；修复共享主按钮被旧 `.workspace` 规则降级。
- **原生**：App 级今日队列/专注会话状态、`ProjectsSection` 今日提示、`NativeTodayReview` 专注视图、共享纯文案与摘要、焦点交接、评分在途保护、latest-wins 与旧计数清除。
- **文档与注册**：ADR 0014、0.7.0 滚动计划、README、CHANGELOG、AGENTS、ui.md、`package.json` 的 `test:web:today` 与 `acceptance.mjs` 冒烟清单（首轮 13 个）。

| 首轮检查 | 结果 | 说明 |
| --- | --- | --- |
| `pnpm test` | **通过：416 / 416** | 旧回归 405 + 新增 Today 存储 4 + Today 原生 7。 |
| `pnpm typecheck` / `pnpm build:web` / 原生 typecheck | **通过** | 构建前 workspace 类型检查与 Next 生产构建成功；原生最终改动后单独 typecheck 通过。 |
| `pnpm test:web:today` | **通过** | 直接 `/today` 加载失败→重试→空态与焦点、UI 播种两项目三张到期卡、今日读取失败隔离、入口唯一主操作与行动色、390/1440 × 圆润/紧凑 × 明暗 × 标准/减弱矩阵、200% 文本、答案稳定与焦点、失败保留/重试与防重、延迟双击只写一次、来源文案、完成快照、返回焦点与清零/到期数刷新。 |
| 首轮 `acceptance.mjs` 注册与矩阵 | **通过** | 定向注册 `today-review-smoke: passed`；最终构建上 `projects-populated` 1 状态 × 176 格通过；首轮共跑 6 个专项/定向验证，其余留 CI。 |
| 首轮原生纯测试 | **通过：32 / 32** | `node --test apps/native/tests/*.test.ts`；Android/Windows 真机未跑。 |

- **首轮独立审校发现并修复**：在途评分时原生顶部导航可重入旧队列、旧徽标闪现、概览读取无代次、专注错误分支不可达、换卡/揭晓焦点断点、同名牌组摘要按标题合并；Web 刷新失败残留旧 CTA、加载期使用旧队列、摘要排序不一致；已改同步 ref/代次/共享摘要/焦点 refs。独立对抗 5/5 定向复验通过：评分延迟时退出禁用；评分后 70ms 后退无旧计数；在途刷新 beforeunload 提示（用户明确离开时未落盘评分仍会丢，不虚报强杀可恢复）；`aria-busy`/live；回车揭晓到答案 region、首 Tab 评分、切卡后焦点新题面。弱化/标准与 390/200% 六态无溢出、无重复写入。
- **首轮已知边界**：第二标签同时写同一 OPFS 数据库受既有独占句柄限制；在途评分刷新离开且确认丢弃时没有幂等重放日志；完整发布门禁与原生设备测试由 CI 执行。
