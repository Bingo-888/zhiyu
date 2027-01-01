# 0.16.1 验收

统一搜索预览按原文码点定位，长词与多个命中共享 120 码点预算。未修改数据库、分组、排序或路由。

## 本地验证

- 使用 Node 26.15.1 和仓库固定 pnpm 11.25.0，启动脚本旧路径失效，临时从 .artifacts 调用同一 pnpm。
- `pnpm typecheck`、`pnpm build:web` 通过，`pnpm test` 337 项通过。
- Android 冒烟脚本通过 Python py_compile，Windows 脚本通过 PowerShell Parser 语法检查。
- `pnpm acceptance:web` 通过 42 × 176 格和 19 项冒烟。

## CI 与发布

[首轮 Build](https://github.com/Bingo-888/zhiyu/actions/runs/52975350976) 的 Web 与 Windows 通过。Android 长词预览通过，切换查询后按钮底边为 1377，超出键盘上方的 990 安全线。增加输入值校验并等待键盘收起，再按原条件检查按钮可见性。更新后待 CI。
