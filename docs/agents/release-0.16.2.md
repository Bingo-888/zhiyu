# 0.16.2 验收

## 发布修复

[PR #88 第二轮 Build](https://github.com/Bingo-888/zhiyu/actions/runs/52988818512) 三端通过。归档显示 Android 6 个模式 53 项、Windows 5 个模式 59 项、Web 20 步通过。合并提交为 6994936823eb1f924a80ae014252949ce36e5891。

[0.16.1 发布校验](https://github.com/Bingo-888/zhiyu/actions/runs/53086797016) 的 Web 复盘冒烟只接受同年格式，拒绝了 2026 年 12 月 28 日至 2027 年 1 月 1 日的正确标题。0.16.2 保留搜索预览修复并覆盖跨年日期。未改变复盘计算、界面和数据格式。

## 本地验证

- `pnpm typecheck`、`pnpm build:web` 通过，`pnpm test` 337 项通过。
- `pnpm acceptance:web` 定向运行 insights-smoke 通过，包含上海时区普通周、跨年周和下一周周一零点。
- `pnpm acceptance:web` 全量通过，42 个状态 × 176 格共 7,392 格，19 项冒烟全部通过。

## 发布核验

[PR #89](https://github.com/Bingo-888/zhiyu/pull/89) 的 [Build](https://github.com/Bingo-888/zhiyu/actions/runs/53089123071) 和合并后的 [Release](https://github.com/Bingo-888/zhiyu/actions/runs/53097938514) 均通过。两轮下载的三端验收归档均记录 Web 20 步、Android 6 个模式 53 项、Windows 5 个模式 59 项通过。

[v0.16.2](https://github.com/Bingo-888/zhiyu/releases/tag/v0.16.2) 于 2027-01-01 07:31:31 UTC 发布。远端标签指向合并提交 `1627f0fa0693e84b5e177cf2eec25fd9437af029`。下载两个附件后，本地计算的字节数和 SHA-256 均与 GitHub 元数据一致。

| 附件 | 字节 | SHA-256 |
| --- | ---: | --- |
| Zhiyu-0.16.2-android.apk | 137074817 | `ad4b115d78d5d0b8ffdfe4e2b92815987b83ea52caccc6043efacb35b53b1b21` |
| Zhiyu-0.16.2-x64.zip | 75361976 | `fb272a45c5aeaf76b3f396f6069bbee65fda0943b0acf1c674ac83c90b6a7bcd` |
