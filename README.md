# 知屿

以**项目**为中心的本地学习应用。

- [更新日志](./docs/CHANGELOG.md)
- [开源许可证](LICENSE)
- [第三方组件](THIRD-PARTY.md)

> 注：以下部分为AI生成并整合

## 0.10.1：阅读器打开后，焦点真正进入阅读面

独立对抗审校在出处回查与可访问性复验中发现：Web 阅读器的载入对话框退场后，浏览器把焦点落回了页面 `body`；虽然键盘仍可通过 Tab/inert 约束到达控件，但打开 PDF、电子书或视频后，键盘与读屏用户不会立即进入真实阅读上下文。本补丁在阅读器挂载完成、开始播报后，用一次性可取消帧把焦点交给 PDF/电子书的阅读区域或视频原生控件；若焦点已进入阅读器（用户、面板或笔记弹窗），绝不抢回，失败态不聚焦，重试成功后重新获得初始焦点。退出后仍回到原来的打开按钮，不改变所选资料、页码、阅读偏好、标注或任何存储格式。真实生产构建冒烟已覆盖 PDF、电子书、视频、失败后重试、主动聚焦不被抢回与退出归还。原生阅读器焦点和原生单步撤销 UI 不在本补丁范围，见 [0.10.1 验收记录](./docs/agents/release-0.10.1.md)。

## 0.10.0：只撤回刚提交的那一次评分

项目专注复习与跨项目「今日复习」现在有了误触安全网：一次评分保存成功后，当前卡和本轮完成页出现低权重「撤回上一张评分」。撤回必须经过真实仓储校验并在一个事务里精确恢复评分前的 FSRS 排期、旧日志与牌组任务点完成状态，随后回到上一张的**正面未揭晓**状态，让你看清题目后重新选择档位。进度、完成提示和本轮摘要只计算真正已提交的评分；重新评分只追加一条新日志，若再次满足牌组任务自动完成条件，任务点只重新完成一次。查看或撤回动作本身不伪造评分，无需刷新一整轮。

这个安全网只覆盖**当前复习会话里紧邻刚保存的一张**：新的成功评分替换上一次待撤机会，成功撤回或退出/刷新后按钮消失，不能连续退回更早评分，也没有跨设备的撤销历史。它不逆推 FSRS，不使用客户端传来的旧值：仓储签发不透明内存能力并保存事务内的前后原始行，撤回前验证卡片、牌组、任务点与同牌组全部卡片仍是评分后的精确状态；编辑、暂停、删除、同牌组增删改或其它并发写入导致冲突时不会覆盖新状态，临时错误则可以重试。全部细节与边界见 [ADR 0020](./docs/agents/adr/0020-single-step-review-undo.md)、[0.10.0 计划](./docs/agents/plan-0.10.0.md) 与 [0.10.0 验收记录](./docs/agents/release-0.10.0.md)。

构建并启动 Web 后可用 `pnpm test:web:review-undo` 单独运行单步撤回专项冒烟，它已接入 `pnpm acceptance:web` 发布门禁，覆盖项目与今日复习之间的会话保持、真实日志与任务点恢复、重新评分、冲突/临时失败、防重、刷新清除，以及慢撤回后快速后退回根页仍能自动刷新真实概览。Android/Windows 原生撤销界面属于后续独立切片，本版不先放占位按钮；原生既有评分继续正常工作，CI 仅验证既有功能没有回归。

## 0.9.0：从复习卡片回到原文

摘录本转出的卡片现在能把出处带回复习现场。只有带有**真实、仍存活且属于同项目**的摘录关联的卡片，才在依据旁显示低权重「查看原文」；手写卡、AI 卡、错题转卡或 Anki 卡不会仅凭「依据」文案伪造链接。入口覆盖三处：项目「卡片」列表、项目专注复习答案揭晓后，以及跨项目「今日复习」揭晓后。卡片列表可直接核对原文；项目复习与今日复习用阅读器模态叠层打开，关闭后仍是同一张卡、同一游标、同一已揭晓答案，本轮进度不重置，查看动作本身不写 FSRS；只有用户点击评分才按原规则写回一次真实复习日志。

打开前按需只读解析当前卡片→摘录→资料，不批量加载原文或摘录正文；只读查询不改动任何业务记录。答案揭晓前不显示入口，评分保存中禁用；关联已清除、标注/资料被删或失联时不打开无关页面，撤下入口并说明「原文摘录或资料已移除，卡片仍保留」，卡片仍可评分；真实读取失败给通用重试提示，不误报删除。回看期间删掉摘录，退出后会重新核对并把焦点落到答案区或卡片行；仍可用则焦点回触发按钮。实测并修复了回看中删除 PDF 笔记虽已落库却误报内部引擎错误的问题，现在成功显示「已删除标注」并重绘标注层。本版只交付共享只读解析与 Web 三入口，不新增表、迁移或主导航；Android/Windows 原生回看 UI 属于后续独立切片，不放占位按钮。实现约定与证据见 [ADR 0019](./docs/agents/adr/0019-review-card-provenance-lookup.md)、[0.9.0 计划](./docs/agents/plan-0.9.0.md) 与 [0.9.0 验收记录](./docs/agents/release-0.9.0.md)。

构建并启动 Web 后可用 `pnpm test:web:provenance` 单独复跑出处回查专项冒烟，它已接入 `pnpm acceptance:web` 发布门禁，覆盖真实 PDF 摘录转卡、三入口原文定位、同项目同名资料不串页、关闭后保持会话、失效与读取失败区分、删除重绘、真实评分日志计数及 390/1440/200% 文本和外观矩阵。

## 0.8.1：备份可靠性与恢复闸门加固

对刚发布的 0.8.0 Web 备份做独立对抗复验后，本补丁修复真实阻断，不增加新功能：零字节受管资料不再可能在暂存时被跳过、恢复却假报成功；提交后文件安装失败会永久锁住当前页面的仓储、模型与备份服务，SPA 侧栏往返也无法绕过，只有整页重新加载才能继续向前恢复或再次报告阻塞。恢复成功横幅现在位于视口内并把焦点交给用户；无待恢复标记的旧预览暂存超过 24 小时会在启动时清理，待恢复的暂存不会被误删；导出途中离开页面会在服务落定后回收临时文件。共享内核同时修正精确 `±2^63` REAL 边界并补齐回归。原生备份界面仍属后续切片，不因补丁版本提前出现占位入口。证据见 [0.8.1 验收记录](./docs/agents/release-0.8.1.md)。

## 0.8.0：本地整库备份与向前恢复

「设置 → 本地存储」新增「整库备份与恢复」。Web 用户可以把真实数据库快照与受管的资料原件、封面写入带校验的 `.zybk` 文件，再通过浏览器选择该文件校验、预览并覆盖恢复。归档包含项目、目录、任务点、牌组、卡片与真实 FSRS 历史、测验、摘录、AI 对话文本和阅读偏好的逻辑快照，不是运行中数据库文件的裸拷贝。归档未加密、未压缩，含明文学习内容与对话，不含模型接口、API 密钥或本机外观；恢复也不合并项目，不会继承另一台设备的模型接口、自动执行权限或待确认的写操作。

恢复先在独立 OPFS 暂存区验证哈希、版本与文件台账，确认前不触碰现有数据。数据库在一个事务中替换并写下恢复标记，提交后才幂等安装资料与封面；安装失败或刷新中断时保留阻塞标记，重新加载会继续完成，不把半恢复状态当正常数据。下载由浏览器接管保存位置；1 GiB 是本版声明上限，未做真实大文件性能承诺。Android/Windows 原生备份界面属于后续独立切片，本版不放占位按钮。架构、威胁边界与真实浏览器证据见 [ADR 0018](./docs/agents/adr/0018-versioned-local-backup-and-forward-recovery.md)、[0.8.0 计划](./docs/agents/plan-0.8.0.md) 与 [0.8.0 验收记录](./docs/agents/release-0.8.0.md)。

构建并启动 Web 后可用 `pnpm test:web:backup` 单独复跑备份专项冒烟；它已接入 `pnpm acceptance:web`，与其他现有冒烟和 176 格矩阵一起作为发布门禁。共享内核另有真实 Turso 往返、异常归档、提交前回滚与提交后向前恢复测试。

## 0.7.0：今日复习、摘录本、学习复盘与统一检索

项目列表顶部现在会在有到期卡片时显示「今日复习」：汇总所有项目的待复习卡与新卡、标明项目分布，并提供页面上唯一的实心主操作「开始今日复习」。点击后进入 `/today` 专注混排会话，每张卡都显示来源项目与牌组以及「待复习 / 新卡片」文字徽标；四档评分仍按现有 FSRS 规则写回卡片所属项目，失败保留当前卡与答案并可重试，完成后展示本轮实际数量、项目分布与已完成牌组任务点。退出或刷新后，今日与项目到期计数会重新汇总。

没有到期卡片时，入口不显示操作按钮，而是说明下一次到期时间、已暂停或尚无卡片的状态；今日队列读取失败只在今日区域显示原因与重试，不影响项目列表。Android/Windows 原生提供相同的今日提示与专注会话，并额外处理硬件返回与评分在途保护。本切片不新增数据库表或迁移，不改变 AI 助手、阅读器、测验或 Anki 规则。技术决定、范围与后续计划见 [ADR 0014](./docs/agents/adr/0014-today-review-as-rhythm-layer.md) 与 [0.7.0 迭代计划](./docs/agents/plan-0.7.0.md)。

构建并启动 Web 后可用 `pnpm test:web:today` 单独运行今日复习专项冒烟（须先设置 `ZHIYU_URL` 或使用默认 `http://127.0.0.1:3000`）；它覆盖空态加载失败重试、两项目三张到期卡的聚合、今日读取失败隔离、答案定位、失败保留、防重、完成分布、返回焦点与计数、390/1440 全外观矩阵及 200% 文本。当前包版本仍为 `0.6.2`，正式发布版本号与原生实机验收在发布收口时统一更新。

项目「更多」现在有第四张真实入口卡「摘录本」（`/project/<id>/excerpts`），汇总当前项目内 PDF/电子书的高亮与笔记（书签留在阅读器）。摘录本可按最近修改浏览、搜索引文/笔记/章节/资料名、按来源与类型筛选，长笔记可折叠阅读；每条都能用一次性目标回到原文的所在页或 CFI，而不是只恢复上次阅读位置。转卡由共享 Dialog/原生 AppModal 完成：正面默认留空并提示改写成问题或提示，有笔记时预填背面、依据默认带资料与位置；拒绝照抄整条原文，目标牌组内同正反面或同摘录已关联时不重复写入，失败或冲突保留草稿、选择与焦点。Web 与原生共享纯模型、草稿/校验、文案与 `@zhiyu/storage` 的 `createCardFromAnnotation()`。数据库迁移 v5 为卡片增加可空且唯一的真实来源关联；卡片编辑、复习、暂停与导出 Anki 不带关系，删标注/资料只解除关系并保留卡片与复习历史。技术决定与验收边界见 [ADR 0015](./docs/agents/adr/0015-excerpt-notebook-and-source-links.md) 与 [0.7.0 验收记录](./docs/agents/release-0.7.0.md)。

构建并启动 Web 后可用 `pnpm test:web:excerpts` 单独运行摘录本专项冒烟：它通过真实 PDF 阅读生成高亮与带笔记的长笔记，再覆盖入口真实计数、空态、搜索/来源/类型、草稿预填与照抄校验、写入失败/重复冲突保留与重试、成功关联与卡片行聚焦、刷新持久性、回原文定位与返回焦点，以及标注消失叠加 Workspace 刷新失败时重读后落标题并报错。默认在 1280×900 跑通，也可设 `ZHIYU_SMOKE_WIDTH=390 ZHIYU_SMOKE_HEIGHT=844` 在手机宽度复跑完整流程。Android/Windows 原生实现与纯测试已同步，设备构建与冒烟由 CI 复验。

学习复盘是一本固定「本周至今」的只读周账：根项目页的独立文字入口打开 `/insights`，按设备本地自然周统计真实的应用内复习次数与去重卡片数、四档评分、符合透明阈值的重来/困难线索、仍保留的本周测验作答与提交时错题快照，以及当前到期与明天起七天的静态排程。Anki 导入历史不计入复习活动或线索，导入卡之后的应用内评分仍正常计入；测验只描述当前保留的记录，不把最多保留最近 20 次并另保最佳的裁剪数据包装成完整趋势。页面文字叙事优先，四档只用中性纹理区分，不输出掌握度总分、学习时长、打卡压力或未来遗忘预测；加载失败重试不复用旧数字，返回恢复根入口焦点。共享纯模型与最小只读查询（[insights.ts](./packages/storage/src/insights.ts)、[insights-query.ts](./packages/storage/src/insights-query.ts) 与 `repo.getLearningInsights()`）不扩 `Workspace`、不建表不迁移；原生 App 使用同一数据渲染只读文字报告，入口不替代 Today 主操作，Android 硬件返回与设备读屏待 CI 复验。决定与边界见 [ADR 0016](./docs/agents/adr/0016-learning-insights-as-a-ledger.md) 与 [0.7.0 验收记录](./docs/agents/release-0.7.0.md)。

统一检索把已经保存的结构化学习内容放回一个本地入口：根项目页在 Today 之外提供低权重文字链「查找学习内容」，独立 `/search` 一次读取只读快照，输入即在内存中搜索九种结果（项目、章节、资料任务点、牌组、卡片、测验、题目、资料、摘录），归并为五组账页。支持 NFKC/大小写/空白归一的字面多词 AND、项目范围、上下文辅助补词、稳定层级与真实全量计数；每组最多展示四条、全页二十条，并明说未显示数量。结果只显示纯文本匹配字段与居中的识别片段，不注入 HTML、不出现 `<mark>`，不搜索资料正文、字幕、AI 对话、答案下标、日志或作答快照。所有结果都只打开真实所属页面，不声称已定位某一行；测验与题目去测验列表而非作答会话。Web 保留 `?q=&project=` 可刷新/返回并支持 IME、键盘、读屏与结果焦点恢复；原生 `NativeSearch` 只读打开/重试一次，并把六个目的地落到一次性页级初始路由栈。不建表、不迁移、不缓存、不写搜索历史，也没有快捷键、命令面板或新主导航。技术约定与边界见 [ADR 0017](./docs/agents/adr/0017-unified-structured-search.md)、[0.7.0 验收记录](./docs/agents/release-0.7.0.md)；原生真机输入法、读屏与返回时序仍由 CI 复验。

构建并启动 Web 后可用 `pnpm test:web:insights` 单独运行复盘专项冒烟：空库读取失败重试与无项目账本、真实根页播种四张卡并用四档评分逐一完成今日复习、真实单选错题提交、叙事/纹理条/线索阈值/测验最近与最佳及错题快照、返回入口焦点、带延迟读取的重试不残留旧数据，以及 390/1280 × 圆润/紧凑 × 明暗 × 标准/减弱与 200% 文本的静态布局检查。它验证真实 UI 流程；22 次裁剪、导入混计与改删题后的快照统计由共享真实 Turso 测试锁定，普通冒烟的每卡仅一次评分不会命中困难线索正例。

## 0.6.2 开发与构建

安装 Node.js 24 和 `package.json` 中固定的 pnpm 版本，然后在仓库根目录运行：

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build:web
pnpm acceptance:web
```

`apps/web` 是 Next.js 应用，`apps/native` 共用 Android 和 Windows 的 React Native 界面，`packages/design` 提供共享设计令牌/动效原语，`packages/appearance` 提供共享外观设置。`tsrs` 检查工作区的 TypeScript 并发射共享包，Turborepo 在打包前运行相应任务。

`pnpm acceptance:web`（亦可通过 `pnpm audit:ui` 调用）在**已构建的生产包**上启动生产 Next 服务，执行 #69 验收矩阵（11 个宽度 × 圆润/紧凑 × 明暗 × 标准/减弱 × 100%/200% 文本 × 各页面状态）并依次复跑 16 个 Web 冒烟（含 0.7.0 的 `today-review-smoke`、`excerpts-smoke`、`insights-smoke` 与 `search-smoke`）。结果写入 `.artifacts/acceptance/summary.json`、`matrix.json`、`logs/` 与 `screenshots/`；失败项会记录具体屏幕、状态、宽度、风格、主题、动效、文本放大与失败类型，并保存失败截图。也可设置 `ZHIYU_URL=http://127.0.0.1:3000` 复用已启动的生产服务。

| 平台 | 构建 | 启动或产物 |
| --- | --- | --- |
| Web | `pnpm build:web` | `pnpm --filter @zhiyu/web start`，访问 `http://127.0.0.1:3000` |
| Android | `pnpm build:android` | `apps/native/android/app/build/outputs/apk/release/app-release.apk`，使用调试签名，可直接安装到模拟器 |
| Windows | `pnpm build:windows` | `apps/native/windows/bin/x64/Release/Zhiyu.exe`，从完整输出目录运行 |

Android 构建需要 JDK 17、SDK Platform 36、Build Tools 35.0.0 和 36.0.0、NDK 27.1.12297006 及 CMake 3.22.1。Windows 构建需要 Visual Studio 2026 18.6 或更高的 18.x 版本、C++ 桌面开发工具（v145）以及 Windows SDK 10.0.26100.0。三端的构建与启动冒烟由 GitHub Actions 执行。

Windows x64 还需要 Rust stable（`x86_64-pc-windows-msvc`）和 PATH 中的 Cargo。MSBuild 按 `apps/native/windows/turso/Cargo.lock` 构建本地 Turso 并把 `zhiyu_turso.dll` 放在可执行文件旁。首次构建需要下载依赖，运行时可离线使用。数据库位于 `%LOCALAPPDATA%\Zhiyu\zhiyu.db`，原文件与封面分别保存在同级的 `sources`、`covers` 目录，文件名为资料 ID。

构建后在 PowerShell 7 运行 `./scripts/smoke-native-windows.ps1 -Executable apps/native/windows/bin/x64/Release/Zhiyu.exe`。脚本在独立的 `smoke\<随机 ID>` 目录运行共享仓储契约并检查项目与设置重启后的状态。

原生验收脚本同时验证 100%/放大系统字号、圆润/紧凑、明暗、标准/减弱、手机底栏/平板导轨或 Windows 工具轨/展开侧栏、真实点击/校验错误/返回或键盘路径，并把截图、界面树与 `results.json` 写入 `.artifacts/native-android` 或 `.artifacts/native-windows`；CI 的 `zhiyu-*-acceptance` artifacts 留存这些结果。

在 Windows 上构建 Android 时，请通过仅含 ASCII 字符的路径访问仓库、SDK 和 Gradle 缓存。Android NDK 的 Prefab 会通过批处理调用原生工具。

### 项目资料与学习目录

点击项目名称进入首页，在「更多 → 资料」选择 PDF、无 DRM 的 EPUB、MOBI、AZW、AZW3 或视频。每次导入都保存独立拷贝，封面在后台生成。移除前会列出一并删除的任务点。生成失败时可在资料旁重试。

在资料旁或首页的下一项任务下点击「阅读」，可从上次位置继续。顶部可跳转目录和缩放，底部可翻页。点击「退出阅读」回到原页面。同一份资料可以关联多个任务点，读到各自的结束页或章节末尾后，目录和首页会更新完成数。

Web 直接读取 OPFS 文件。原生构建会运行 `scripts/build-reader.mjs`，将共用阅读器和 PDF 资源打入应用。`patches/react-native-webview.patch` 提供只读分段加载，每次最多 512 KiB。Windows 用 WebView2 虚拟主机加载界面，单独拦截资料地址。Android 在 WebView 内拦截本地资源和资料请求。升级 WebView 时需复测两端的正文加载、跨段翻页和退出续读。

在「目录」添加章节，最多三级。编辑时可重新选择父章节或任务所属章节。PDF 使用含首尾的页码范围（如 `1-5`），电子书填写从 1 开始的章节序号，视频填写起止秒数（如 `0-60`）或完成百分比（如 `80%`），视频留空按 90% 计算。

单个 Web 冒烟可在 `pnpm build:web` 与 `pnpm --filter @zhiyu/web start` 后运行，例如 `node apps/web/scripts/workspace-smoke.mjs`；`ZHIYU_URL` 与 `ZHIYU_BROWSER_CHANNEL` 可指定本地服务地址与浏览器通道。完整验收入口是 `pnpm acceptance:web`。

### AI 模型与项目助手

在「设置 → 模型接口」添加 OpenAI 兼容、Anthropic 或 Google 入口，填写基础地址、模型与密钥。地址只接受 HTTPS，本机服务可使用 HTTP 回环地址；Web 默认经同源 `/api/ai-proxy` 转发（服务端重复校验目标且不跟随重定向），也可切换为浏览器直连，Android 与 Windows 始终直接请求。

在项目内点击「AI 助手」打开右侧栏或窄屏全屏面板，可新建、切换、改名、删除对话。勾选资料后点击「按资料生成目录」，模型先通过 `source.read` 读取 PDF 页码、电子书章节/CFI 或已导入的视频字幕，再创建最多三级的章节与资料任务点；没有文字层或字幕的资料会被跳过，同一轮不能为它创建任务点。模型返回的 JSON 与项目操作先做不写入的校验，非法 JSON 会要求修复一次，超出单轮操作上限会要求分批，执行结果回填后继续下一轮。

AI 还可以创建牌组任务点（自动生成同名牌组）并用 `card.createMany` 批量写入抽认卡：每张卡片必须写明依据（资料页码、电子书章节或视频时间点，没有可读文本时写章节标题或任务点名称），同一牌组内正反面重复的卡片会被跳过，执行结果会回报新增与跳过数量；也可以创建测验任务点（自动生成空测验）并用 `quiz.createMany` 批量写入单选、多选、判断题，题干、选项、答案与解析缺一不可，任一题不合规整批拒绝入库，执行结果会回报题目数量与题型分布。生成的卡片与题目可在卡片页、复习页与测验页正常编辑、复习和作答。权限模式（逐次确认、自动审核、完全信任）与一步撤销对这些操作同样适用，新增操作在逐次确认模式下直接执行、不出确认卡。

启动 Web 生产服务后可运行 `ZHIYU_BROWSER_CHANNEL=chromium node apps/web/scripts/ai-smoke.mjs`：脚本启动进程内 Mock OpenAI 服务，覆盖多厂商设置、受控代理与直连、对话持久化、资料分块读取、非法 JSON 修复、按资料生成目录、AI 批量生成牌组/测验与三档权限及一步撤销。代理路由的安全拒绝行为另有 `node --test tests/ai-proxy.test.js` 覆盖。0.6.2 的全仓验收由 GitHub Actions 三端工作流执行：Web 运行全仓测试、生产构建和 `pnpm acceptance:web`（矩阵 + 13 个既有冒烟）并上传 `.artifacts/acceptance`；Android 与 Windows 构建发布产物、运行原生验收脚本并上传截图/界面树/结果。

## 0.5.2 旧版归档（仅历史源码）

以下命令对应仓库保留的 0.5.2 Vanilla JS/Electron/Capacitor 源码；0.6.2 的 Web 与原生发布、验收请使用上一节的 pnpm 命令。

- **基础：Node.js 24 & npm**
- Android 构建：Java 17 & Android SDK Platform 34 & Build Tools 34.0.0。
- 应用支持 Android 8.0 及以上，运行时需使用已更新的 Android System WebView。
- 参考：
    - [文档](./docs/)
    - [领域词汇](./docs/agents/GLOSSARY.md)
    - [架构决策](./docs/agents/adr/)

### 开发

```powershell
npm ci
npm test
npm run dev
```

- `npm run dev` 在 `127.0.0.1` 启动浏览器开发模式；
    - 接口需要允许 CORS。
- 桌面外壳用 `npm run desktop`（构建后启动 Electron）。

### 打包

```powershell
npm run package:windows
npm run package:android
```

- Windows ZIP 输出到 `release/`。
- Android 使用 `ANDROID_HOME` 或 `android/local.properties` 中配置的 SDK；调试 APK 输出到 `android/app/build/outputs/apk/debug/`。生产分发需要通过 Gradle 配置自己的发布签名。

### UI 测试

```powershell
npm run build
npm run test:ui        # 浏览器完整冒烟（Edge + FFmpeg）
npm run audit:ui:legacy # 0.5.2 Vite 视觉审计矩阵（自行构建历史源码）
npm run test:ui:electron  # 针对 release/win-unpacked 的冒烟
```
