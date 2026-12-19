# ADR 0018：版本化本地整库备份与向前完成的安全恢复

- 状态：已采纳，0.8.0 第一片实现中。承接 [0008](0008-logic-first-monorepo.md) 的纯共享模型、[0015](0015-excerpt-notebook-and-source-links.md) 的真实文件归属与 [0017](0017-unified-structured-search.md) 的只读边界。
- 日期：2026-12-19。基线：`v0.7.0`，schema v5。

## 问题与不做什么

用户能看本地存储统计，但设备故障、换浏览器或误删项目时没有可恢复的整库副本。Anki 只导出卡片，不包含目录、资料任务、测验、真实来源关系、摘录与 FSRS 进度。另一方面，直接拷贝运行中的数据库或做跨表 DTO 导出会漏 WAL、丢孤儿/异常行或悄悄改变精确值，不能称为备份。

第一版做 **Web 本地整库明文备份**：一致的结构化数据库快照加受管资料/封面字节、完整性校验、导入预览和覆盖恢复。原生 Android/Windows 的备份界面、归档导入和原生 staging 属后续独立切片；不为它们放半成品按钮。Web 的浏览器/OPFS 能力直接实现并实测。

不做：云同步、跨设备合并、归档加密/签名/口令找回、压缩归档、自动定时备份、附件之外的「其他文件」、旧 schema 的即时转换、把模型接口带入另一台设备。

## 已核实的存储事实

- `@tursodatabase/database@0.8.4` 与 `database-wasm@0.8.4` 的 `serialize()`/`backup()` 均抛 `not implemented`；`VACUUM INTO ?` 两端不支持，WASM 的 `VACUUM INTO '路径'` 报 I/O；WASM 关闭连接后仍可能是小主文件加较大 WAL。故引擎备份/复制文件不是跨端方案。
- 逻辑 schema 为 14 张表、20 个显式索引、无数据库外键；`schema_migrations` 是版本真值。快照必须保留全部原值和原始行（包括残留），不读 `Workspace` DTO、不跑清理、不重算 FSRS。
- SQLite 动态类型与 JS `number` 精度：整数按十进制文本保存原存储类的精确值，real 为有限数字，blob 为十六进制，text/null 分开；恢复按固定列清单绑定，不执行归档中的 SQL。
- 真实 `settings` 只有 `ai-providers`（含明文 `apiKey`）与 `reader-preferences`；外观存在平台本地存储而非数据库。受管文件只在 `zhiyu-files/sources/<sourceId>` 与 `covers/<coverId>`（逻辑 key `thumb:<sourceId>`），顶层 `extra:` 是孤儿而不是用户资产。

## 归档决定：`.zybk` v1

无压缩顺序容器，不引入 ZIP/新依赖，不借路径解压：

```
"ZYBK" | u16 formatVersion=1 | u16 flags=0 | u32 manifestLength
manifest UTF-8 JSON | database UTF-8 JSON | 原始文件字节顺序段 | SHA-256 footer 32B
```

- manifest 严格白名单：format/version、createdAt、appVersion、schemaVersion=5、schema 指纹、scope、settings 策略、database 编码/长度/行数、文件 `{key,kind,size}`、warnings。声明的大小与哈希都需由读取器实际核算，不把 manifest 自述当证据。
- 实际 stores 的字节先经自有增量 SHA-256，最后 32 字节 footer 必须匹配；纯 TypeScript 实现以支持 Web/Node/Hermes（不依赖每个运行时都有 `crypto.subtle`）。哈希只证明字节完整，不证明来源可信，也不加密；归档明文包含资料原文、笔记与 AI 对话，UI 必须直说。
- 限制在任何大分配/写 live 之前检查：manifest ≤4 MiB、database JSON ≤64 MiB、文件数 ≤10,000、文件仅小写? 实际按固定正则 `^[A-Za-z0-9_-]{1,128}$` 的 source/cover id，总归档 ≤1 GiB。先验 footer 再解析不可信 JSON（或等价严格先界后解析）；拒绝未知字段/版本、重复 key、越界、截断、尾随、非法编码与声明溢出。固定键读取，不把归档任意对象展开/合并进运行时对象。
- 文件流按块读取/写入/哈希，不把全部 PDF/视频塞进 JS 堆；小 `bytes` helper 仅供测试/小 UI，生产 Web 以 `Blob`/`File.slice` 和 OPFS 分块流为主。

## 一致导出与设备本地消毒

- 导出只接受确切 schema v5 指纹、迁移 `[1..5]` 和已知 settings；未知列/表/迁移直接报错，迫使未来每次迁移同步更新备份契约，而不是静默漏备。数据库在一个 `db.transaction` 内仅用 `tx` 读取；在取得一致快照的同一维护流程中流式读受管文件。Web/Node 的 immediate transaction 下其他同连接写排队；应用备份维护态禁用同时清理、导入等变更。
- `ai-providers` **绝不进入归档**，恢复时保留本机当前整行（没有则没有）；不导入归档声称的该 key 或恶意 baseUrl，避免窃取凭据或把未知接口设为默认。`reader-preferences` 可导出，但导入时拒绝危险原型键并由既有规范化函数重建。其他未知 settings 拒绝；事务内部恢复标记是保留 key，不是用户设置。
- 项目 AI 权限不跨设备继承：恢复出的 `projects.permission_mode` 一律降为 `confirm`。恢复的 AI 未完成待确认/可撤销状态不得直接变成可执行动作：恢复前消毒这些消息与 `ai_undo_message_id`，完成/失败的历史文字可保留。具体字段规则由共享恢复纯函数与真实测试锁定。
- 仅导出「现存项目下、真实 sources 行且非 deleting」的源文件与「ready 且 thumb_bytes>0」的封面；文件缺失或 size 不一致则报出具名错误，不生成带病归档。数据库中的孤儿/失联行原样快照，其无主文件不打包。恢复时 live 受管 sources/covers 与归档集合一致；不触碰 `extra:` 顶层文件。

## Web 恢复：验证、提交标记与向前完成

数据库与多个文件不是同一原子事务，不能宣称断电时二者同时原子提交。采用有界 journal：

1. **预览先在 staging**：读取 `File.slice()`，校验 footer/manifest/DB/文件表及受管文件一致性；把文件字节按块写入 OPFS 独立 `zhiyu-backup-work/<token>/`，`seal`。数据库连接与 live 文件完全未改。取消/校验失败只丢 staging。
2. **显式覆盖确认**：共享 Destructive Dialog 说明将覆盖当前项目的数据库、资料与封面，不合并；模型接口/密钥/外观保留本机；归档未加密。非空或空目标都要求用户知道这是恢复而非合并（可按风险设置必勾选）。确认前不会清 live。
3. **唯一提交点**：`db.transaction` 保留本机 `ai-providers` 行，逆序清空 14 张白名单表，正序参数化插入，消毒，放回本机 AI 行，并写 `settings['__zhiyu_restore__'] = {version,token,...安全元数据}`，核对行数后提交。任何 SQL/绑定/校验失败整体回滚，旧库与旧 live 文件不变；归档不得伪造保留标记。
4. **提交后幂等安装**：调用 staging 的 `installManagedFiles()` 重建受管 sources/covers，只从已 seal staging 拷贝；可重复执行。成功后小事务清标记、丢弃 staging、刷新页面。若安装失败/中断，保留标记并显示阻塞错误与重试，不开放把混合状态当正常数据的界面。
5. **启动向前恢复**：Web `getWebStorage()` 在迁移后、向 UI 返回 repo 前检查保留标记。无标记时若发现孤立 staging 可在不触碰 live 的前提下清理；有标记必须打开对应 staging 继续 install（幂等），成功后清标记；staging 丢失/再次失败报告具名阻塞错误，不回退声称恢复成功。

因此：提交前失败 → 旧库旧文件保持；提交后安装失败/崩溃 → DB 已是新库且有 durable 标记，启动/重试完成安装，不静默进入半恢复态；清标记后 → 新库新文件一致。进程终止与存储硬件谎报仍需设备/浏览器实践，不夸大为事务级原子文件系统。恢复后 Web 重新加载页面，清掉所有旧只读快照和内存里的 provider/key 状态。

## 状态、无障碍与测试门槛

- UI 入口放在「设置 → 本地存储」现有一页的备份卡片，不增第六设置分类或主导航。导出显示范围与「下载已发起；保存位置由浏览器决定」，不伪造完成路径；恢复选择后先预览（创建时间、应用/schema 版本、项目/卡片/资料数量、文件字节），错误为通用可操作说明且不泄露底层；全过程同步 busy/ref 防重、取消安全、卸载后不落状态。
- 共享 `@zhiyu/storage` 拥有格式/哈希/固定 schema/数据库捕获与恢复/消毒/恢复协调模型和真实失败注入测试；Web 拥有 OPFS staging adapter、Blob 下载/文件选择、Dialog 和真实生产构建冒烟。原生本片明确未提供 UI，不把源码契约或静态检查写成真机通过。
- 负例至少覆盖：魔数/版本/长度/footer任一字节翻转、截断/尾随、重复成员、路径名、超限、`__proto__` 设置、伪 ai key；导入只读校验不写 live。真实 Turso 覆盖全部表原始往返、保留本地 key、权限/待处理消毒、并发写不切半、提交前失败回旧库、提交后安装失败保留标记且刷新幂等完成。Web 真实下载并独立重算 SHA-256、真上传、取消/无效包/覆盖确认/恢复后刷新持久及刷新中断续作。
- 体积性能与浏览器支持只承诺实测范围；OPFS 能力缺失明确不可用，不退回裸 DB 拷贝。若后续需要加密、签名或原生导出，必须另立版本/ADR，不改写 v1 已发布字节语义。

## 本片与后续

- **0.8.0 第一片**：共享内核 + Web OPFS/设置页真实闭环 + 专项冒烟 + 本文档。版本按小步发布收口，不再把多个未交付切片堆在 0.7.0。
- **后续候选**：Android/Windows 分块归档 I/O/选择与保存/原生恢复刷新；归档加密与口令策略；多版本迁移影子恢复；备份保留管理与校验提醒。每一项独立分支、测试和发布，不预埋假按钮。
