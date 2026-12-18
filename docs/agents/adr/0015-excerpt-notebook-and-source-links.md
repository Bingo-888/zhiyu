# 0015：项目级摘录本、真实来源关联与一次性原文定位

> 状态：已采纳（0.7.0 第二个切片，开发中）。承接 [0001-project-local-copies.md](./0001-project-local-copies.md) 的项目内本地所有权、[0008-logic-first-monorepo.md](./0008-logic-first-monorepo.md) 的纯模型优先与 [0014-today-review-as-rhythm-layer.md](./0014-today-review-as-rhythm-layer.md) 的「聚合层只读，写入回原所有者」原则。

## 背景

PDF/电子书的高亮与笔记已经通过共享阅读器写入 `annotations`，但只能从某份资料的阅读器侧栏看到。项目壳没有入口，用户无法跨资料搜索、回看或把阅读时留下的问题转为抽认卡；「阅读 → 标注 → 主动回忆」在标注落盘后中断。项目里也没有可验证的「这条摘录已经转卡」关系：`basis` 是可编辑的展示文本，不能充当身份；普通建卡也不去重。

本轮在项目内补上「摘录本」入口、聚合视图、回到原文与人工改写制卡，并保持项目所有权、既有 FSRS 规则与 Anki 交换语义不变。全局摘录库、批量转卡、自动出题、摘录编辑/删除/导出不在首片。

## 决策

1. **项目内聚合，读取与 Workspace 解耦。** 新路由 `/project/<id>/excerpts`（父级 more、深度 2，不成为第四个顶层页签）。`Workspace` 只增加一个 `excerptCount` 供应「更多」入口摘要；摘录页通过 `repo.listProjectAnnotations(projectId)` 读取一条项目级 `annotations ⋈ sources ← cards/decks` 视图，而不是让所有卡片、目录、测验写路径都重载完整标注。书签保留在阅读器，不进入摘录本；仅 `highlight` 与 `note` 计入，模型与更多页计数使用相同口径。
2. **纯模型负责解释与筛选。** `packages/storage/src/excerpts.ts` 的 `buildProjectExcerpts(records, now)` 从真实记录派生来源标题/类型、位置文案（PDF 页、电子书章节与约百分比）、相对时间、关联卡摘要与统计；同项目内有效关联卡存在即「已转为卡片」。`filterProjectExcerpts(items,{query,sourceId,kind})` 做 NFKC、大小写与空白归一后的多词匹配，只查引文、笔记、章节、资料名与位置，不称全文搜索。默认按 `updatedAt` 倒序，稳定 id 兜底；结果保持输入顺序。
3. **真实一摘录一卡关系，v5 最小迁移。** `cards` 增加可空 `source_annotation_id TEXT` 与 `UNIQUE(project_id, source_annotation_id)` 索引；SQLite/Turso 的多个 NULL 不冲突。`Card` 暴露可选 `sourceAnnotationId`；`insertCardRow`、`rowToCard` 与 AI 撤销快照列清单同步。普通建卡、AI 生成、错题转卡、Anki 导入不写该列；Anki 导出不携带本地关系。一张摘录首片最多关联一张卡；若未来需要一摘录多卡，应另设计幂等键并移除唯一约束，而不是偷偷放宽。删卡/删牌组/删章节后关联自然消失，可重新制卡。
4. **转卡是写回原项目的独立事务。** `repo.createCardFromAnnotation(projectId,{annotationId,deckId,front,back,basis})` 在单事务中校验标注属于本项目、不是书签、目标牌组属于本项目；按现有卡片规则校验文本，并要求非空依据。目标牌组内用现有 `qaSignature(front, back)` 去重；同摘录已有关联卡也返回既有卡而不更新。结果 `{card, created:false, reason:'already-converted'|'duplicate'}` 时 UI 保留草稿与选择并提示改题面或换牌组；成功才新增一张卡、推进牌组更新时间并显示「已转为卡片」。不自动改写、删除或同步原标注。
5. **删标注不删用户卡片。** 删除标注、移除资料或清理失去来源的标注之前，先将关联卡的 `source_annotation_id` 置 NULL；卡片正文、依据、FSRS 调度与复习历史保留，成为普通卡片。删除项目时卡片与标注一并消失；AI 删除章节后的合法撤销能恢复关联列，若用户之后修改/删除了关联卡则按既有快照冲突规则拒绝。
6. **制卡草稿拒绝原样照搬，但不假装理解。** `excerptCardDraft(item)` 默认正面为空（占位提示改写成问题或提示），背面在有笔记时预填笔记（按卡片 2000 字上限截取），依据默认 `《资料名》· 位置`（≤300 字）。`validateExcerptCardDraft(draft, quote)` 要求正背面与依据非空、长度合规，并拒绝正面与原文引文归一后完全相同；不设「必须改过多少字」的伪智能校验。单牌组可预选，多牌组必须手选。无牌组时对话框只解释原因并提供去目录创建牌组，不显示不可提交的空表单。保存由同步 `busyRef` 防重，失败或重复保留草稿，成功关闭、Toast 并刷新摘录与更多页计数。
7. **回到原文是一次性内存目标，不污染定位器。** Web `readerLaunch`/`SourceReaderHost` 与原生 Reader 哈希载荷传递可选 `initialAnnotationId`；它不写入 URL、`source.position` 或 annotation locator。共享 `reader/core.js` 在「引擎就绪」且「标注列表已由宿主权威交付」后消费一次：Web 初始 `annotations` 视作已交付，原生移除 `source.annotations || []` 假快照并等待首个 `setAnnotations`。目标按 id 精确选择，PDF 必须有有效页且不越界，电子书必须有 cfi；成功后调用既有 `jumpAnnotation` 并给出有限、减弱模式静态的定位反馈，不清空当前笔记/搜索；失败或目标已被删时留在正常恢复的旧位置，非阻断提示不进入文件错误页。沿用现有跳转触发的阅读进度保存：回到原文即用户主动把阅读位置移动到该处。原生旧版源哈希未带 `openAnnotationId` 时保持原有打开行为。
8. **跨端共享规则、原生沿用既有壳。** 搜索/筛选/草稿/校验/位置/摘要均来自 `@zhiyu/storage` 与纯函数；Web 用共享 `TextField/TextAreaField/SelectField/Button/Dialog/Toast/Badge`，原生用 `SurfaceCard/AppTextField/AppButton/AppModal/Badge` 与栈路由 `excerpts`。原生摘录读取带请求代次，失败保留已有列表并可重试；关闭 Reader、成功转卡都重取项目摘录视图与 Workspace。长笔记可折叠展示，不截断数据。列表不新增第四顶层导航，不使用 per-item 实心主按钮，不引入新设计令牌。

## Considered Options

- **用 `basis` 文案或卡片正反面推断「已转卡」**：零迁移但不忠实——用户可编辑依据，普通卡可能与摘录撞文本，删除/重建后无法判断；拒绝。
- **独立 `excerpt_card_links` 多对多表**：支持一摘录多卡/一卡多摘录，但每条读写、删路径、孤儿清理、撤销都要新增 join 维护，首片没有对应交互；用可空唯一列达到同等可靠度，未来有真实需求再演进。
- **每份资料循环调用 `listAnnotations` 在 UI 聚合**：来源标题关联、缺失资料过滤、转卡状态都要 N+1 查询，且不同端容易写出不同逻辑；单项目视图查询 + 纯模型更简单可测。
- **把所有标注塞进 Workspace**：每次评分/建卡/编辑目录都加载可能数千字的摘录正文，拖累无关路径；只加标量 `excerptCount`。
- **自动把高亮原文当正面或由 AI 直接出卡**：省一步却制造「原句照搬」低质量卡片，且 AI 依赖模型配置；首片由用户写问题或提示、可复用笔记作背面，保持离线可用。
- **根据 percentage 猜损坏的 page/cfi**：会跳到错误位置却显示成功；拒绝。有效主定位缺失时明确说明并用正常恢复位置。

## Consequences

- 数据迁移从 4 升到 5，仅加列与索引；旧库卡片关系为 NULL，不需重写数据。需要扩展真实 Turso 升级/唯一约束/解除级联测试，并复查所有显式 `cards` 列清单与原始插入调用。
- 现有卡片模型、AI 快照、Anki 导出、错题转卡与新卡调度必须继续通过全部回归；关联列不得成为 FSRS 或导出协议的一部分。
- 摘录页首片的「已转卡」与「查看卡片」真实持久；用户删除标注后卡片仍在复习队列，但不再显示为已关联摘录。跨端都不以标题猜测关系。
- 回原文仅支持高亮/笔记所在的 PDF/电子书；损坏定位/缺失目标属于提示与退化，不改变资料加载错误边界。原生 WebView 实机行为仍需 CI 验收，本机只证明共享模型、Web 真实流程、桥接纯测试与类型检查。
