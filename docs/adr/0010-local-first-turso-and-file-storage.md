# 三端采用本地嵌入式 Turso 与文件系统分离存储

0.6.0 坚持「本地优先（Local-first）」定位：无需注册账号即可完整离线学习。**项目**、**学习目录**、**章节**、**任务点**、**牌组**、**抽认卡**、**测验**、**作答记录**、**对话**、**标注**与学习进度全部存入各端本地嵌入式 Turso 数据库，暂不纳入用户账号与云端同步（仅在数据层保留演进空间）。由于 `@tursodatabase/sync-react-native` 目前仅支持 Android/iOS、不支持 React Native Windows，三端通过统一的 Repository 接口与轻量强类型 SQL + 版本化 SQL 迁移脚本驱动各自本地 Turso 引擎：Web（Next.js 客户端）使用 `@tursodatabase/database-wasm`（依赖 OPFS 与 `SharedArrayBuffer`，由 Next.js 统一输出 `COOP: same-origin` 与 `COEP: credentialless` 响应头），Android 使用 `@tursodatabase/sync-react-native`，Windows 端自研 Rust `turso`（或 `libsql-c`）FFI + C++/WinRT TurboModule。**资料**原文件与封面缩略图延续**项目**内独立拷贝原则，分别落盘浏览器 OPFS 文件目录或原生应用沙盒目录，不存入 SQLite BLOB。

## Considered Options

- 引入 Drizzle / Prisma 等 ORM 运行时：增加跨 WASM、Android JSI 与自研 Windows TurboModule 三种驱动的方言与打包兼容风险，违背克制运行时依赖的约束。
- 将视频/PDF/电子书二进制存入 SQLite BLOB：会导致单库文件剧增、备份与读写阻塞。
- 统一 Repository + 轻量强类型 SQL + 版本化 SQL 迁移 + 大文件落盘文件系统：选定。

## Consequences

- 需要在 Windows 端维护一层薄 Rust `turso` FFI + C++/WinRT TurboModule，待上游 Turso 官方支持 RN Windows 后可平替。
- Next.js 服务必须稳定下发隔离响应头以启用 OPFS 同步写入通道；大文件读取与删除需保证数据库元数据与文件系统目录事务一致性。
