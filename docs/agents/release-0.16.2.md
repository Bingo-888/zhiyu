# 0.16.2 验收

## 发布修复

[PR #88 第二轮 Build](https://github.com/Bingo-888/zhiyu/actions/runs/52988818512) 三端通过。归档显示 Android 6 个模式 53 项、Windows 5 个模式 59 项、Web 20 步通过。合并提交为 6994936823eb1f924a80ae014252949ce36e5891。

[0.16.1 发布校验](https://github.com/Bingo-888/zhiyu/actions/runs/53086797016) 的 Web 复盘冒烟只接受同年格式，拒绝了 2026 年 12 月 28 日至 2027 年 1 月 1 日的正确标题。0.16.2 保留搜索预览修复并覆盖跨年日期。未改变复盘计算、界面和数据格式。

## 本地验证

- `pnpm typecheck`、`pnpm build:web` 通过，`pnpm test` 337 项通过。
- `pnpm acceptance:web` 定向运行 insights-smoke 通过，包含上海时区普通周、跨年周和下一周周一零点。
- Web 全量验收、三端 Build、原生设备与发布结果待回填。
