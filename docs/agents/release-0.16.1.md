# 0.16.1 验收

统一搜索预览按原文码点定位，长词与多个命中共享 120 码点预算。未修改数据库、分组、排序或路由。

## 本地验证

- 使用 Node 26.15.1 和仓库固定 pnpm 11.25.0，启动脚本旧路径失效，临时从 .artifacts 调用同一 pnpm。
- `pnpm typecheck`、`pnpm build:web` 通过，`pnpm test` 337 项通过。
- Android 冒烟脚本通过 Python py_compile，Windows 脚本通过 PowerShell Parser 语法检查。
- `pnpm acceptance:web` 已启动，待回填全量结果。

## CI 与发布

三端 Build、原生设备验收、Release 及附件校验待验证。
