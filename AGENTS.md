# AGENTS.md

知屿（Zhiyu）是以「项目」为中心的本地学习应用：导入本地视频、PDF 与电子书资料，用 AI 生成学习目录和任务点，通过 FSRS 抽认卡与测验学习。当前 0.15.0：pnpm workspace，Next.js Web（`apps/web`）与 React Native Android/Windows（`apps/native`）共享 TypeScript 领域层和阅读器内核。使用 Node >= 24、pnpm 11.25.0，schema v5；界面用简体中文。

## 基本原则

- 严禁修改AGENTS.md的【基本原则】部分及其子部分，如有必要应当给予用户修改建议；用户可选择接受或不接受建议，最终决定以用户意见为准。
- 严禁修改README，如有必要应当给予用户修改建议；用户可选择接受或不接受建议，最终决定以用户意见为准。
- AI编程遵循零注释原则，即所有AI编写的源码文件严禁出现说明性注释（功能指令、程序自动生成的注释、第三方模板等除外）。

### 子迭代工作流

当用户对AI提出【自行迭代产品】等类似要求时，请按照工作流进行：
确定选题 => 规划方案 => 开启工作分支 => 完成工作 => 创建PR => 等待Build CI 全绿 => 合并PR => 等待Release CI 全绿

- 若 Build CI 未全绿，继续修改并提交到该PR中，检查Build CI状态直到全绿为止。
- 若 Release CI 未全绿，继续修改并创建新PR，新PR Build CI 全绿后合并，检查Release CI状态直到全绿为止。

## 目录结构

- `apps/web/`：Next.js 16.5.1 + React 19.2 App Router；`app/` 页面/组件/样式，`app/lib/` 适配，`app/ui/` 原语，`scripts/` 19 个冒烟与验收，`tests/` 纯逻辑。
- `apps/native/`：RN 0.85.3 / RNW 0.85.4；`src/` 共享界面与平台文件，`android/` Gradle，`windows/` C++ 壳与 `windows/turso/` Rust crate，`specs/` TurboModule 声明，`reader-dist/` 构建产物（gitignore），`tests/` 纯逻辑/契约。
- `packages/design`：令牌与无障碍交互纯模型；`packages/appearance`：主题/风格/动效真值表、迁移与首屏脚本；`packages/storage`：唯一领域真源（仓储/事务/迁移/模型/AI/备份）。
- `reader/`：两端共用阅读/视频内核；`vendor/foliate/` 内置电子书引擎；`patches/react-native-webview.patch` 唯一 pnpm patch。
- `scripts/`：`build-reader.mjs`（Vite 仅打包原生 `reader-dist`）、`build-native-android.mjs`、`epub-fixture.mjs`、`smoke-native-android.py`、`smoke-native-windows.ps1`。
- 0.5.x 旧栈（根 `src/` SPA、`desktop/` Electron、根 `android/` Capacitor、`public/`、`branding/`、`dist-debug/` 与旧入口/脚本）已在 0.14.0 移除；`cover-engine.js`→`apps/web/app/lib/`，TOC→`reader/toc.js`。勿恢复旧路径/脚本；历史 `release-*.md`/ADR 的旧路径保持原样。

## 常用命令

本机用仓库固定 pnpm：先把 `.tools/pnpm-bin` 置于 PATH 前部，再调用 `.tools/pnpm-bin/pnpm.cmd`（PowerShell：`$env:Path = "$PWD\.tools\pnpm-bin;$env:Path"; pnpm ...`）；根脚本会嵌套调用 `pnpm`，否则会落到损坏的全局 shim。

- `pnpm typecheck`：`turbo run typecheck`（各包 `tsrs`）。
- `pnpm test`：先构建 `@zhiyu/design`、`@zhiyu/appearance`、`@zhiyu/storage`，再 `node --test` 跑 `tests/*.test.js`、`packages/{storage,design,appearance}/tests/*.test.ts`、`apps/{native,web}/tests/*.test.ts`。不构建 Next、不跑 Web 冒烟、不编译原生。
- `pnpm build:web`：typecheck + Next 生产构建（`apps/web/.next`）；`pnpm dev:web` 启动 `127.0.0.1:3000` 开发服务器。
- `pnpm build:android` / `pnpm build:windows`：typecheck + `build-reader.mjs` + 原生 Release。产物为 `apps/native/android/app/build/outputs/apk/release/app-release.apk` 与 `apps/native/windows/bin/x64/Release/Zhiyu.exe`。`build-native-android.mjs` 支持 `ZHIYU_ANDROID_ARCHITECTURES`。
- `pnpm test:web:<name>`：在已构建生产包上跑单个 Web 冒烟。需 `.next/BUILD_ID` 并由 `pnpm --filter @zhiyu/web start` 提供服务（默认 `127.0.0.1:3000`，可用 `ZHIYU_WEB_ORIGIN`/`ZHIYU_URL` 覆盖）；名单见 `apps/web/scripts/acceptance.mjs` 的 `SMOKES`。
- `pnpm acceptance:web`（= `test:web:acceptance` = `audit:ui`）：先 `pnpm build:web`。默认在随机回环端口用构建产物启动进程内 Next 生产服务（也可用 `ZHIYU_URL` 复用），依次跑 176 格矩阵与全部 19 个 Web 冒烟，输出 `.artifacts/acceptance/`。定向：`ZHIYU_ACCEPTANCE_SKIP_MATRIX`/`SKIP_SMOKES`/`MATRIX_ONLY=1`、`ZHIYU_ACCEPTANCE_SMOKES=...`、`ZHIYU_ACCEPTANCE_STATES=...`、`ZHIYU_ACCEPTANCE_OUT=...`。
- 原生设备冒烟：`python3 scripts/smoke-native-android.py <apk>`、`./scripts/smoke-native-windows.ps1 -Executable apps/native/windows/bin/x64/Release/Zhiyu.exe -ArtifactDir .artifacts/native-windows`。本机常因非 ASCII 路径、无桌面会话或缺 SDK 无法构建/运行原生；本机可跑 `pnpm --filter @zhiyu/native typecheck` 与 `node --test apps/native/tests/*.test.ts`，设备结果只以真实 CI artifacts 为准，不得把纯测试或静态检查写成设备通过。

## 工程约定

- **零注释**：一切活跃源码、测试与验收脚本不写注释（含 TS/JS、CSS、`reader/`、Android Kotlin、Windows C++/Rust、Python、PowerShell 与根脚本）。`tests/release-version.test.js` 用 Babel/PostCSS 扫描活跃 JS/TS/CSS 作门禁，唯一例外是 `apps/web/app/api/licenses/[name]/route.ts` 中构建器要求的 `/* turbopackIgnore: true */` 功能指令；`vendor/foliate` 等第三方与生成文件除外；解释写 `docs/agents/` 或 ADR。
- **`README.md` 由用户维护，AI 不得修改**。`apps/native/src/license-text.ts` 须与根 `LICENSE`、`THIRD-PARTY.md` 同步（有测试）；增删依赖同步 `THIRD-PARTY.md`、许可文本与 `pnpm-lock.yaml`。
- **术语**遵循 `docs/agents/GLOSSARY.md`（项目/资料/标注/学习目录/章节/任务点/牌组/抽认卡/测验/作答记录/复习），不要用资源、素材、闪卡、考试、刷题等禁词。冒烟按可见中文可访问名称定位，改界面文案/`aria-label`/`accessibilityLabel` 时同步冒烟。
- **设计令牌**：组件与 CSS 不得新增颜色、圆角、动效时长/曲线、间距、字号字面量；一律来自 `@zhiyu/design`（Web `designTokenCss()` 输出的 CSS 变量，`reader/core.js` 用 `scopedDesignTokenCss`，原生经 `theme.ts`/`feedback.tsx`/`ui.tsx` 映射同一令牌）。布局、弹窗、反馈、presence 与阅读面板等真值只取共享纯模型。
- **外观真值表**（`@zhiyu/appearance`）：主题跟随系统/浅/深；风格圆润（`md3`）/紧凑（`winui`）；动效 `auto / standard / reduced`（默认 `auto`）。显式 `reduced`→减弱；显式保存的 `standard`→标准；`auto` 跟随系统减弱。记录 `version: 2` 标记显式选择；旧记录中 `reduced` 保留、`standard` 归一为 `auto`。Web 由 `appearanceBootstrapScript()` 绘制前设置 `html[data-style/data-theme/data-motion/...]`，`appearance-store.ts` 监听系统媒体查询与 `storage`，减弱时结束在途动画/涟漪。原生 `app.tsx` 用同一 `resolveAppearance` 写回 v2 并同步已打开阅读器；不得另立真值表。
- **降级与可访问性**：有效减弱动效下无涟漪/缩放/自动动画，但保留文字、图标、选中形状、静态高亮等线索，不得只靠颜色。命中区 ≥44×44，200% 文本不溢出/裁切；每页/专注视图只保留一个实心主操作。
- **写入与反馈**：写入用同步 `ref` 防重，忙碌时保留可访问名称并显示进度；失败保留草稿/输入/选择/确认弹窗并可原位重试，成功写入后才更新界面、推进游标或关弹窗；级联删除用共享 `Dialog`/`AppModal` 并勾选确认，禁用浏览器 `confirm`/`prompt`/`alert`。异步挂载用 `mounted`/请求代次/epoch 防迟到，退出/卸载清理计时器、动画与在途任务；关闭浮层/阅读器归还触发焦点，缺失则落稳定标题并播报。
- **生成文件**：`apps/web/public/{pdf-assets,anki-assets}/`、`apps/native/reader-dist/`、`.artifacts/`、根 `dist/`、`release/` 均忽略，不入库、不手改。

## 存储与领域不变量（`@zhiyu/storage`）

- **唯一入口与迁移**：持久化只经 `createProjectRepository(db, options)`，业务层不写 SQL；`DEFAULT_MIGRATIONS` v1–v5 每版独立事务原子执行并记入 `schema_migrations`，只能追加；v5 增 `cards.source_annotation_id` 与唯一索引 `(project_id, source_annotation_id)`（多 NULL 合法）。
- **改 schema 须同步**：迁移、`rowTo*`/insert 列、`ai-undo.ts` 的 `TABLES`、`backup-schema.ts` 白名单与指纹/`BACKUP_SCHEMA_VERSION`、`backup-db.ts` 恢复及真实 Turso 升级/备份测试；备份拒绝未知列/表/迁移。
- **只读模型**：`workspace.ts`、`overview.ts`、`cards-page.ts`、`quizzes-page.ts`、`sources.ts`、`excerpts.ts`、`today*.ts`、`insights*.ts`、`search*.ts`、`provenance.ts`、`settings-center.ts` 等只读模型只从现有数据派生，不建表/迁移/缓存/写库；纯模型不读时钟、不改入参；改卡片日志/导入/schema 时同步检查投影与备份。
- **AI 批次与撤销**：`PROJECT_ASSISTANT_OPERATION_TYPES` 完整白名单，`SAFE_ASSISTANT_OPERATION_TYPES` 更窄默认集合；权限 `confirm/review/trust`（默认 `confirm`）。`recordAiBatch` 同事务执行变更、写助手消息、更新 `projects.ai_undo_message_id` 并校验权限未变；`undoAiMessage` 只撤销最近一批已执行、未待确认、未撤销且有 `undo` 步骤者；`source.read` 用预加载快照。`applyAiUndo` 逆序核对写入后原值，不一致抛 `UNDO_CONFLICT` 整体回滚；恢复被删卡片时，关联标注已不存在则置空后恢复，仍在但被其它卡占用则 `UNDO_CONFLICT`；章节删除快照含全部后代/关联行。
- **AI 设置与传输**：`settings.ai-providers` 存供应商/密钥/模式 `proxy/direct`（`ai-settings.ts` 唯一校验）；Web `/api/ai-proxy` 仅 POST、不跟随重定向、白名单头、限响应体；密钥不回显。
- **摘录与真实来源**：摘录只含 `highlight/note`（书签留在阅读器）。`createCardFromAnnotation` 单事务校验同项目归属/非书签/草稿，按 `qaSignature` 去重并拒绝同摘录重复关联，成功才写 `source_annotation_id`。编辑/暂停/复习不改关系；删标注/移资料/孤儿清理前先置空关联卡该列，保留卡片与 FSRS，绝不级联删卡；删卡/牌组/章节后可重转；不要去掉唯一索引或允许多卡无幂等方案。
- **今日复习**（`today*.ts`）：`readTodayReviewQueue(db, now)` 仅批量读项目/牌组/卡片/存活出处联结生成瞬时队列，不建表/缓存；仅到期且未暂停卡，先列已有应用内复习的到期卡再列新卡，组内 `dueAt→createdAt→id`，已删项目残留忽略。项目页使用完整队列，专注页经共享 `buildTodayReviewRound` 取前 20 张，显示进入时未纳入的张数；返回项目时重新读取队列。评分仍逐张调 `repo.reviewCard`；`summarizeTodayReviewItems` 两端共用，活跃会话摘要只计已提交前缀，撤回只移除本次恢复任务点。
- **学习复盘**（`insights*.ts`）：只读投影，不建表/迁移/缓存/写库；范围为设备本地周一 00:00 至 `nowMs+1` 的自然周，不按 UTC/他时区回放。应用内复习只计现存项目卡片 `imported !== true`、评分 1–4、日志在区间内者（Anki 导入历史不计，之后应用内评分照计）；`INSIGHT_RATING_DEFS` 与 `FSRS_GRADES` 一致，`MAX_QUIZ_ATTEMPTS=20` 唯一来源。注意力线索仅 `totalReviews>=3 && again+hard>=2`，按重来/困难/最近重来/困难/id 取前 5 并报总候选；不读 `schedule.reps/lapses`。到期复用 `dueCards`/`cardDueState`，`laterToday` 单列、`upcomingDays` 为明天起 7 个本地日历日、暂停排除；不做负荷预测。
- **统一检索与抵达**（`search*.ts`）：`readSearchCorpus` 只读白名单 SQL；`buildUnifiedSearch` 纯内存：NFKC→小写→压缩空白、查询/预览按码点截 120；字面多词 AND，至少一个自身 token 命中才允许上下文补全；九类分五组、每组最多 4 条，计数为全量；排序按 `updatedAt` 降序、码点 id 升序（quiz 为 `null`），不读正文/字幕/答案下标/日志/AI 设置。`SearchArrival` 仅八类（题目 `parentId` 为所属 quizId）。Web `?focus=` 两端都校验、重复参数无效；就绪后定位，缺失聚焦标题并播报；旧返回快照优先；抵达不得自动作答/复习/编辑/弹窗/开阅读器，高亮只用 accent 令牌。原生 `searchLanding.arrival` 一次性落地、不进 `routeStack`；顶层返回恢复查询/范围/滚动/原焦点，显式离开清来源。
- **单步复习撤回**（`review-undo.ts`、`decks-repo.ts`）：不建持久撤销历史；`reviewCard` 成功后返回冻结的不透明内存 `undo` 句柄，仓储单槽，新评分替换，成功撤回/确定性冲突/不可用后失效。`undoLastReview` 同事务按原始 `SELECT *` 行逐列比对该次评分后的目标卡、所属牌组、任务点与同牌组全部卡片，全一致才恢复原 `due_at/reps/lapses/state_json/logs_json`，仅在本次自动完成任务点时恢复该任务点；任何变化抛 `REVIEW_UNDO_CONFLICT` 零写入。两端仅可撤回当前会话紧邻一张，回到该卡正面未揭晓，重评追加日志。
- **卡片出处回查**（`provenance.ts`）：`getCardProvenance` 只读实时同项目联结：仅 `source_annotation_id` 真实指向同项目非书签摘录与存活来源时 `available`，否则 `unavailable`；不按 `basis` 猜测、不写库。阅读经 `focusAnnotationId→openAnnotationId`，不改复习现场；结束后重查，失效则撤入口并落回卡面。原生 Today 在独立阅读窗口/出处回查期间锁定评分/撤回/返回/导航。
- **备份与恢复**（`backup-*.ts`）：`.zybk` v1 = `ZYBK` 头 + manifest + schema v5 原值 JSON + 受管文件 + SHA-256 footer；保留受支持表原始行，不清理/不读 Workspace DTO/不重算 FSRS。`ai-providers` 永不入归档、恢复保留本机行；`reader-preferences` 规范化；恢复时 `permission_mode` 降为 `confirm`，未完成待确认/可撤销 AI 消息与 `ai_undo_message_id` 被消毒。受管文件仅现存资料 `sources/<id>` 与就绪封面 `covers/<coverId>`，孤儿 DB 行不打包无主文件，缺失/大小不符即报错。Web 在 OPFS `zhiyu-backup-work/<token>` 暂存封存 → 显式覆盖确认 → 单事务白名单恢复并写 `settings.__zhiyu_restore__` 标记 → 幂等安装文件 → 清标记；启动发现标记须向前完成，staging 丢失/失败则阻塞报错。明文不加密，UI 须明示；原生 UI 未实现，不放半成品入口。

## Web（`apps/web`）

- `app/layout.tsx` 内联 `designTokenCss()` 与 `appearanceBootstrapScript()`；全局导航仅「项目」「设置」。`app/page.tsx`→`projects-panel.tsx`；`project/[id]/[[...section]]/page.tsx` 经 `project-page.tsx`→`workspace.tsx`；独立页 `today/`、`insights/`、`search/`、`settings/`、`settings/[category]/`；API 仅 `api/ai-proxy` 与 `api/licenses/[name]`。
- `workspace.tsx` 为项目壳与焦点/滚动恢复中心：路由（home/outline/more/sources/cards/quizzes/review/excerpts）由 `lib/project-route.ts` 编解码；页签切换用 History API 保留同一 React 实例，后退/前进恢复滚动与触发焦点，目标缺失落页面标题并播报。全新加载 `/project/<id>/review[/<deckId>]` 由 `restoreProjectRoute()` 回落 `/cards`，不恢复游标、未提交答案、结果或弹窗；复习/作答渲染专注壳并隐藏页签与 AI 助手。返回快照与 `?focus=` 定位在 `lib/workspace-return.ts`、`lib/search-arrival.ts`、`use-search-arrival-focus.ts`。
- 面板位于 `app/`：`project-home`、`project-more`、`outline-panel`、`sources-panel`、`cards-section`、`review-section`、`quizzes-section`、`excerpts-panel`、`today-review`、`insights-view`、`search-view`；`source-reader-host.tsx` 用共享 `usePresence` + 原生 `<dialog>` 托管命名资料的加载/失败/重试与阅读器；`assistant-panel.tsx` + `assistant-layout.ts` 实现 AI 工作栏停靠/模态/全屏；`settings/settings-center.tsx` 加五类面板（外观、阅读偏好、模型接口、本地存储、关于与许可）。
- `app/ui/` 为只消费 CSS 变量的共享原语；页面样式在 `app/*.css` 与 `settings/settings.css`。`lib/storage.ts` 提供 `getWebStorage()`/`getWebRepository()`（OPFS `zhiyu.db` + `zhiyu-files`）与启动向前恢复；冒烟只能经 `window.__zhiyuRepositoryHooks` 注入失败/延迟。适配在 `lib/`：`appearance-store`、`ai-transport`、`backup-files`、`reader-preferences`、`pending-reviews`、`review-undo`、`source-text`、`materials`、`cover-engine.js` 等。
- `next.config.ts` 构建时把 pdf.js 的 worker/cmaps/standard_fonts/wasm 复制到 `apps/web/public/pdf-assets`、`sql-wasm-browser.wasm` 到 `apps/web/public/anki-assets`，设 COOP/COEP 头；均为生成物。`typescript.ignoreBuildErrors` 为 true，但 `build:web` 先 typecheck，不靠 Next 查类型。

## 原生（`apps/native`）

- `src/app.tsx` 是根协调器：项目/工作区、Today、Insights、Search、设置、AI 助手与 Reader 的状态和写入锁；`workspace.tsx` + `workspace-navigation.ts` 维护子路由栈与父级返回；面板（`project-home`、`project-more`、`outline-section`、`sources-section`、`cards-section`、`review-section`、`quizzes-section`、`excerpts-section`、`today-review`、`insights`、`search`、`assistant-panel`、`settings-section` 等）复用共享模型与 `ui.tsx` 原语。`theme.ts`、`feedback.tsx`、`navigation.tsx`、`sheet-safe-area*.tsx` 只消费 `@zhiyu/design` 与外观真值表。
- 平台差异：Android `BackHandler` 逐级弹栈（子路由/弹窗/专注/设置回 Hub），圆润用有界 `android_ripple`、紧凑用 `Animated` 缩放；Windows 紧凑用 `Animated` 缩放 + 选中强调条，圆润保留选中胶囊与缩放降级，不伪造涟漪。Windows 新架构下 `AccessibilityInfo.setAccessibilityFocus` 不稳定：`focusNativeView`（`accessibility-focus.ts`）在 Windows 调宿主 `.focus()` 并在随后 4 个动画帧重申，目标首次渲染须带 `focusable`；Windows 冒烟用 `Wait-ElementFocused`（`HasKeyboardFocus`），不只等隐藏 live 文案。
- 存储与原生桥：Android `src/storage.ts` 经 `@tursodatabase/sync-react-native` 的 `connect` 打开 `zhiyu.db`，用 `adaptTursoDatabase` + `createProjectRepository` 并 `migrate()`，文件桥 `NativeZhiyuFiles`；Windows `src/storage.windows.ts` 经 `NativeZhiyuStorage` TurboModule 提供同一接口并用 `storage-contract.windows.ts` 跑共享契约。原生实现在 `android/app/src/main/java/org/zhiyu/study/`、`windows/Zhiyu/` 与 `windows/turso/src/lib.rs`；TurboModule 声明在 `specs/`。`reader.tsx`/`reader-bridge.ts` 是 WebView 宿主桥：Android 用应用内 `Modal` WebView，Windows 用 `NativeZhiyuReader.openWindow` 独立窗口并 `postMessage` 同步实时外观；两侧都从 `reader-dist` 加载内核，处理命名加载、错误重试、退出与摘录转交 AI。
- `android/app/build.gradle` 从根 `package.json` 读取 `releaseVersion` 为 `versionName`，并把 `reader-dist` 打入阅读器资源；Windows 把 `reader-dist/reader` 放到 exe 旁 `reader/`。`scripts/build-reader.mjs` 用 Vite（`target: 'chrome107'`，不要随意提高）由 `reader/index.html` 与 `extract.html` 生成 `reader-dist`，不入库。`extract-bridge.tsx` 用隐藏提取页抽取文字；`video.tsx`/`video.windows.tsx` 用 `react-native-video` 与共享字幕解析；平台分支用 `.android.tsx`/`.windows.ts`/`.windows.tsx`。写入只经 `@zhiyu/storage`，不新增 SQL 或本地持久化旁路。

## 阅读器内核（`reader/`）

- `reader/core.js` 的 `mount(root, file, source, opts)` 是共享阅读/视频宿主；`styles.js` 样式，`native.js` 原生 WebView 桥，`range-file.js` 分块读文件，`toc.js` 目录辅助，`text-extract.js` 与 `extract.js`/`extract.html` 为文本抽取与无界面提取页。Web 由 `source-reader-host.tsx` 加载，原生由 `reader.tsx` 加载。
- 内核必须消费 `@zhiyu/design` 的 `readerPanelPresentation`、`scopedDesignTokenCss` 与 `createPresence`，用 `data-style/theme/motion/page-animation` 同步外观，不得引入独立配色/圆角/动效字面量。面板按 `readerPanelPresentation` 呈现宽屏侧栏/圆润底部抽屉/紧凑侧边抽屉；`Escape` 顺序为笔记→选区菜单→最上层→全屏→退出；退场中重开由 epoch 保护，离开清理在途过渡。全屏优先 Fullscreen API，其次平台沉浸回调，最后应用内伪全屏，不支持时显示「全屏不可用」与原因；切换不改页码/CFI/缩放。
- 抽取/标注/进度：`app/lib/source-text.ts` 与 `reader/text-extract.js`、`extract.js` 共享规则；只读已有文字，不做 OCR/自动转写，视频只读已导入字幕/逐字稿。`onSubtitles` 持久化字幕（`saveSourceSubtitles`），`onProgress` 写回进度（`source.position`/`percent`），标注写入走实时仓储；标注跳转只经 `initialAnnotationId` 等挂载选项消费一次，等待引擎与标注就绪，缺失仅提示，绝不把标注目标写入 `source.position` 或 locator；失败保留草稿/选区并可重试。视频保留 HTML5/`react-native-video` 控件，不伪造进度。
- `vendor/foliate` 为内置上游电子书引擎（`UPSTREAM-COMMIT` 与 `vendor/foliate/vendor/` shim），不要随意升级或改写；PDF 用 `pdfjs-dist`。`patches/react-native-webview.patch` 经 `pnpm-workspace.yaml` 的 `patchedDependencies` 生效，升级 WebView 时保持补丁有效。

## 测试与验收

- `pnpm test` 覆盖令牌/外观/存储模型、AI 代理、验收计划、原生冒烟契约、版本同步、旧栈移除、零注释门禁及 Web/原生纯逻辑测试；不覆盖 Next 构建、Web 生产冒烟与真机。
- Web：`pnpm build:web` 后 `pnpm acceptance:web`。矩阵 176 格（11 宽度 `390/412/600/601/720/820/900/1008/1200/1280/1440` × `md3/winui` × 浅/深 × 标准/减弱 × 100%/200% 文本）× 42 页面/状态 = 7392 断言格，随后 19 个 Web 冒烟（单项用 `pnpm test:web:<key>` 或 `ZHIYU_ACCEPTANCE_SMOKES`）；输出在 `.artifacts/acceptance/`，不要在旧构建上跑冒烟。
- 原生：本机只做 `pnpm --filter @zhiyu/native typecheck`、`node --test apps/native/tests/*.test.ts`、脚本语法检查（`py_compile`、PowerShell `Parser::ParseInput`）与静态契约；设备断言只由真实 CI artifacts 证明，未跑项如实记为未验证。
- 维护：不得删除或弱化断言。行为变更同步单元测试、Web 冒烟/矩阵状态、原生设备脚本与 `docs/CHANGELOG.md`；新增 Web 冒烟同步根 `package.json` 的 `test:web:*`、`apps/web/scripts/acceptance.mjs` 的 `SMOKES` 与 `tests/release-version.test.js` 门禁；改 UI/动效同步 `ui.md`/`motion-probe.md`；仅测试钩子不得改变生产行为。

## 发布流程（当前仓库惯例）

1. 从 `master` 开 `dev/<version>-<topic>`，小步提交且只含本次改动；未经用户明确要求不要 push、合并或发布。
2. 版本同步：根 `package.json`、`apps/web/package.json`、`apps/native/package.json`、`packages/{design,appearance,storage}/package.json` 同版本；`apps/native/windows/turso/Cargo.toml` 与 `Cargo.lock` 同步 `zhiyu_turso`；`android/app/build.gradle` 的 `versionName` 自动读根包版本，`versionCode` 必须递增（当前 24）；更新 `tests/release-version.test.js` 的版本/`versionCode`/门禁断言。
3. 文档：`docs/CHANGELOG.md` 顶部追加 `## X.Y.Z`；新增 `docs/agents/plan-X.Y.Z.md`、`release-X.Y.Z.md`；架构/工程决策新增 ADR；同步当前 `ui.md`/`motion-probe.md` 受影响事实；不改写历史 `release-*.md`/计划/ADR 旧数字与旧路径；不改 `README.md`。
4. 本地验证：`pnpm typecheck`、`pnpm test`、`pnpm build:web`、`pnpm acceptance:web` 及可跑的原生静态/纯测试；真实命令与结果写入当前 `release-X.Y.Z.md`，未跑的构建/设备标为待 CI/未验证。
5. 推送并开 PR 到 `master`。`.github/workflows/build.yml` 跑三端：Web（`pnpm test`、`build:web`、`acceptance:web`）、Android（`pnpm build:android` + API 36 模拟器 `scripts/smoke-native-android.py`）、Windows（`pnpm build:windows` + `scripts/smoke-native-windows.ps1`）。必须等三端全绿并以真实 artifacts（`summary.json`/`results.json`/截图/设备日志）为准；不把本机未跑写成通过。
6. 合并到 `master` 后 `.github/workflows/release.yml`（PR merged 或 `workflow_dispatch`）：`prepare` 按根 `package.json` version 算 tag（默认 `vX.Y.Z`；重名时按 `-pr.<PR>`/`-build.<N>` 后缀）；`verify` 重跑测试/构建/`acceptance:web`；`windows` 产出 `release/Zhiyu-X.Y.Z-x64.zip`；`android` 产出 `Zhiyu-X.Y.Z-android.apk`（缺完整签名 secrets 时回退调试签名 `-android-debug.apk`）；`release` 用 `gh release create` 发 GitHub Release 并附 ZIP/APK。
7. 发布完成前核验 tag、附件名称/大小/校验值及 `release-*-acceptance` artifacts；把 CI run、验收结果与产物回填当前 `release-X.Y.Z.md`。未核验 tag 与产物前不宣称发布完成。

## 文档指针与维护

- `README.md`：用户维护，禁止修改。`docs/CHANGELOG.md`：按版本倒序追加。`docs/agents/GLOSSARY.md`：产品术语。
- `docs/agents/ui.md`：界面/令牌/布局/控件/焦点与证据；`docs/agents/motion-probe.md`：动效探针、降级规则与验证命令；`docs/agents/adr/`：ADR 索引（`0001`–`0025`），新决策新增 ADR。
- `docs/agents/plan-<version>.md`、`release-<version>.md`：当前版本计划与验收；更早版本只作历史保留，不要重写。
- 维护：改代码同步测试、冒烟、CHANGELOG 与当前文档；历史发布记录与 ADR 保持原样；设计解释写文档不写源码注释；发布前确认当前计划、验收、ADR 与测试门禁一致。
