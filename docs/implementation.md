# 知屿实现与验收

Windows 使用 Electron，Android 使用 Capacitor。两端共用 Vite 界面和 IndexedDB，用户资料按文件导入后留在应用数据中。使用 MIT 发布项目源码。

| 模块 | 文件 | 验收 |
| --- | --- | --- |
| 应用与资料库 | src/main.js、src/store.js、desktop、android | 双端构建，通过文件选择器导入，重启后继续学习；IndexedDB 升到 v4：项目集合（projects/chapters/taskPoints/sources/decks/cards/quizzes/conversations/messages）与 resources/files/settings/annotations 并存，annotations 使用 resourceId 索引；0.4.1 起封面缩略图存放在 files 的 `thumb:<id>` 键，resources 增加 `thumb`/`thumbState`/`meta`，删除资料时同时清理缩略图 |
| 项目与学习目录 | src/projects-view.js、src/project-view.js、src/project-ops.js、src/project-store.js、src/project-sources.js、src/project-outline.js、src/outline.js、src/project-progress.js、src/project-summary.js | 项目是学习边界：新建、改名、删除（级联清理资料、章节、任务点等）项目，项目内为首页/目录/更多；资料以独立拷贝导入并写回阅读进度，移除时清理文件、封面、标注和进度；目录支持最多三级章节与章节内资料任务点（PDF 页码范围、电子书章节、视频时间或百分比，视频完成标准默认 90%），可改名、上移下移、跨父章节移动、删除，第四级被拒绝并提示，目录树显示任务点类型与学习目标；所有写入经过纯函数项目操作层（src/project-ops.js），返回结构化结果、危险标记与级联变更，并提供 `project.permission`（切换三档 AI 权限，随项目保存）与 `project.undo`（按逆变更撤销最近一批操作）；阅读器/播放器上报进度时由操作层自动完成任务点（视频达到范围进度、PDF 读到结束页、电子书读到章节末尾，同一资料被多个任务点引用时各按自己的范围判断），章节与项目进度按任务点完成度聚合，项目首页显示进度、下一个未完成任务、到期卡片与最近活动，刷新后保持 |
| 资料封面与详情 | src/covers.js、src/cover-view.js、src/library-state.js、src/detail-view.js、src/navigation.js、src/resource-actions.js、src/cover-transition.js | 导入 EPUB/MOBI/AZW3、PDF、视频后后台生成 2:3（视频 16:9 源图）缩略图与作者/简介/页数/时长；旧资料按渲染回填，失败可重试且不阻塞导入；资料库封面网格/列表、排序、类型/分组 chips 与持久化；`#detail/<id>` 详情页展示封面、进度、标注或字幕统计、AI 总结与管理；返回来源页恢复滚动位置，阅读器关闭默认回详情 |
| 界面与外观 | src/styles/*、src/ui.js、src/resource-progress.js、src/appearance.js、public/appearance-boot.js、scripts/ui-audit.mjs、docs/ui.md | MD3/WinUI 双主题、浅色/深色/自动即时切换并持久化；0.4.0 使用画布→导航→卡片→内嵌四级表面，统一页头/章节/卡片字号层级与 8/12/16/24/32 间距节奏；0.4.1 增加 2:3 封面网格（2/3/4/5/6 列）、列表模式、封面骨架与回退、筛选 chips、详情页双列/单列、封面 FLIP 与 prefers-reduced-motion 降级；视觉审计覆盖多余横向溢出、导航布局、标题层级、卡片圆角/背景分层、页头操作边界、资料库封面列数/比例/列表持久化、详情页媒体比例/统计/主操作首屏、表单/工作台列数与对话框视口边界，阅读器纸面主题与全矩阵状态仍纳入审计 |
| 阅读与播放 | src/media.js、src/reader/*、src/reader-preferences.js、src/reader-fullscreen.js、android/app/src/main/java/org/zhiyu/study、desktop | 视频进度、字幕、倍速、列表管理；电子书与 PDF 共用阅读器外壳，工具栏自动隐藏、面板可固定、手机底部面板；电子书目录、全书搜索、书签、高亮、笔记、主题/布局/字体排版与选区菜单（含 AI 入口）；PDF 连续/单页、目录、页码与进度、按页书签、全文搜索、适宽/适页与缩放；桌面独立阅读窗口与手机沉浸式阅读保留，系统全屏 API 不可用时改用原生沉浸式全屏；阅读偏好支持全局和单文件设置 |
| FSRS 与交换 | src/cards.js、src/anki.js | 四级评分推进到期时间，Anki 基础牌组可双向交换 |
| 项目 AI 助手 | src/project-assistant.js、src/project-ai.js、src/conversations.js | 项目内打开 AI 面板（桌面为右侧侧栏，窄屏全屏），可新建、切换、改名、删除多条对话；模型返回“回复 + 项目操作”，应用先做不写入的校验（操作名、字段、参数范围、目标任务归属，同一批新建章节的深度与成环），再按顺序经项目操作层执行，把成功与失败结果回填给模型继续，直到不再返回操作；「按资料生成目录」可勾选全部或部分资料，先读取再创建不超过三级的章节和带资料范围、完成标准的任务点，校验会拒绝未选中资料的读取和任务点；没有可读文本的资料读取失败后会被跳过，同一轮不再允许为它创建任务点，并在对话里说明；已有目录时按重新生成处理，删除仍先出确认卡；非法 JSON 先要求模型修复一次，仍失败显示可读错误且不写入项目；每轮操作有数量上限，超出时要求分批；项目「项目设置」可在逐次确认（默认）、自动审核、完全信任三档 AI 权限间切换，模式随项目保存：逐次确认只暂停删除、跨父章节移动等危险操作并出确认卡，自动审核在执行每批操作前用一次独立模型调用审核（结果不可读时按拒绝处理），完全信任全部直接执行；最近一批成功执行的 AI 操作批次在消息里保存逆操作，面板可一步撤销（撤销走 `project.undo` 操作，拒绝会留下孤儿的撤销，并在消息里记录撤销时间和恢复的改动数量，只覆盖最近一批，不提供版本历史）；对话、消息、操作和执行结果持久化，刷新后仍在，不同项目互不共享上下文 |
| 资料读取 | src/source-reading.js、src/reader/source-text.js、src/reader/toc.js | AI 通过 `source.read` 按范围读取项目资料：PDF 按页（一次最多 12 页，返回“[第 N 页]”与页码定位）、电子书按章节或 CFI（返回章节名与章节定位）、视频按时间段读取已导入的 SRT/VTT 字幕或逐字稿（返回时间点）；长资料按 6000 字分块并返回 `nextOffset` 供继续读取，单轮读取总量有上限；没有文字层、没有字幕/逐字稿、范围内没有内容或章节不存在时明确说明，不自动转写、不做 OCR；读取结果作为工具结果回填给模型，提示要求回答时引用页码、章节或时间点 |
| AI | src/ai.js | 按章节、字幕或转写生成总结和可编辑卡片，配置多个厂商入口；项目助手复用同一条请求路径，按协议发送多轮消息 |
| 发布 | LICENSE、README.md、.github/workflows | 可复验 Windows 制品、Android APK 和格式测试 |

产品默认使用简体中文，可离线读、看和复习，AI 请求由用户主动发起。首版视频格式受系统解码能力约束，Kindle 范围为无 DRM MOBI、AZW 和 AZW3。
