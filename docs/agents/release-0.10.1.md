# 知屿 0.10.1 验收记录：Web 阅读器初始焦点

基线是正式 `v0.10.0`（`f851290`），从干净 master 建 `dev/0.10.1-reader-focus`。这是可访问性小补丁：包版本、Android `versionCode=19`、Windows Turso crate 与文档统一 `0.10.1`，但产品源码只改 Web 阅读器宿主与对应真实冒烟，不修改原生功能、schema、复习、备份或阅读数据格式。

## 问题与修复

- **审校确证 P3**：出处回查与单步撤回两轮独立审计都报告，Web 阅读器 loading `<dialog>` 退出后焦点落回 `BODY`，`activeElement` 不在 `.reading`；读屏与键盘用户打开资料后没有立即进入阅读上下文。核心内部隔离背景 inert 与后续 Tab 可达并不能替代进入时的焦点交接。
- **真实根因**：reader/core 把宿主挂载节点本身 adopt 成 `.reading`；loading dialog 关闭与 MountedReader 挂载之间没有把初始焦点交给实际阅读面。仅在文档里声明模态或在错误分支自动聚焦不够。
- **修复**：`SourceReaderHost` 在 `payload.reader.mount` 和 `onStarted()` 后用一次性 rAF 检查 active/disposed 与现有焦点；调用 `focusReaderSurface`（兼容根自身命中 `.reading`），若焦点已在 `.reading` 内则不抢焦。PDF/电子书聚焦已有 `main.reader-stage`（tabIndex=0）；视频先聚焦原生 `video.reader-video`，若程序聚焦未成真，仅在宿主侧为 `.reader-stage` 补 `tabIndex=-1` 后回退。错误态/dispose 不聚焦，cleanup 取消未执行 frame；重试会重新挂载并获得一次机会。`preventScroll` 保持阅读位置，不改标注/进度/偏好，不改变原有退出或面板焦点归还。

## 真实生产构建验证

- 根 `pnpm test` **518 项通过**（含新增版本/文档门禁与既有共享/原生/Web 测试）；`pnpm typecheck` 通过；使用最终 0.10.1 源码 `pnpm build:web` 成功（Web BUILD_ID `CCD0wB3SYy2ytVIZz2DJJ`）。
- `reader-shell-smoke.mjs` 在已构建生产服务通过，日志 `.artifacts/reader-focus-shell-smoke.log`。新增 `waitForReaderSurfaceFocus` 真实断言：
  - PDF：活动元素 `MAIN.reader-stage`，`insideReader=true`、非 `BODY`、`tabindex=0`。
  - EPUB：活动元素 `MAIN.reader-stage`，在 reader 内、非 `BODY`。
  - 视频：活动元素 `VIDEO.reader-video`，在 reader 内、非 `BODY`（Chromium 原生可聚焦，video stage 回退分支未被实际触发，仅作兼容保留）。
  - 初始聚焦后主动把焦点移到「阅读导航」，等待后仍留在该面板，证明一次性聚焦不会在重渲染后抢回用户焦点。
  - 注入一次 `listAnnotations` 失败：错误对话框可见、`.reading` 不存在、焦点留在错误交互；点击重试成功后焦点重新进入 PDF `.reader-stage`；退出后焦点归还源按钮「阅读《阅读器样本.pdf》」。
  - 既有面板/设置关闭归还、全屏、标注反馈、实时外观、降级与响应式检查全部继续通过。
- `provenance-smoke.mjs` 在最终 0.10.1 生产构建复跑通过（出处三入口、回退与任务点评分/16格+8格检查保持），日志 `.artifacts/reader-focus-provenance-smoke.log`。该脚本复用同一宿主但未另加专属焦点断言；PDF/EPUB/视频/Retry 由 reader-shell 冒烟直接验证。
- 本机未额外执行完整 176 格矩阵与三端构建；由 PR 真实 CI 运行，不以定向结果替代。

## 独立复验（c31ccbc 生产构建）

- 由此前发现焦点缺口的同一独立审校代理重新验证，未改源码：既有完整 `reader-shell-smoke` 再次通过；补充探针 **16 项全部 PASS**，无 P0/P1/P2。证据 `.artifacts/reader-focus-reaudit/audit-summary.md`、`focus-report.json`、`focus-reaudit.log`。
- 实际验证：出处回查真实 PDF 打开焦点在 `.reading .reader-stage`、350ms 无抢焦、live region 保留「已打开《焦点资料.pdf》」、关闭回「查看原文」；在微任务阶段先聚焦「阅读导航」时宿主 rAF 不抢回；视频实际焦点为 `VIDEO.reader-video`、延迟稳定、关闭回「播放《焦点短片.webm》」；挂载后损坏 PDF 失败时 `.reading` 无残留、焦点留错误交互、重试后稳定、退出回源按钮；`.reading` 出现后同微任务退出时无迟到焦点或残留阅读面。
- 非阻断记录：挂载后错误态焦点停在返回按钮而非预设 autofocus 的重试按钮，仍在错误对话框内且键盘可达；与本次初始聚焦无关，保留为后续错误态焦点细节。原生撤销可行性审计仅作后续范围评估，不把原生 UI 记为本版已交付。

## 范围与后续

- 原生 Android/Windows 的 Reader 在 WebView/独立窗口中，其初始焦点与原生单步撤销 UI 都属于后续独立切片。本轮只读审计确认原生撤销需改 6 个产品文件并新增 Android/Windows 真实复习流程，预计至少 2–4 轮双端 CI；此补丁不发布未验证的原生按钮。
- 这不是完整无障碍认证；只关闭已由两轮真实审计确证的初始焦点缺口，不改变视觉令牌、动效、阅读器面板行为或数据。跨标签页协调、归档加密、原生备份等仍保留为独立候选。

## 合并后 CI 稳定性修正

- 首次 PR #79 的 Build `50579740812` 三端成功并合并为 `f9ba3eb`，但合并后的 Release 验证在 `reader-shell-smoke` 的全屏不支持断言语句超时：不是上方“初始焦点”断言失败，而是测试在点击 `aria-disabled` 的「全屏不可用」按钮前，没有再次确认阅读器工具栏仍可见；Release 所在 runner 较慢时工具栏自动隐藏，强制坐标点击没有命中，错误提示自然不出现。
- 已修正测试而非放宽产品断言：点击前重新沿真实指针路径使工具条可见，并将焦点移到该按钮，使工具条保持稳定，再执行原强制点击并继续等待「无法进入全屏…不支持全屏」的 `role=alert`。这是测试驱动真实可见按钮路径，不是绕过操作或改成 DOM 直接调用。
- 补丁后在本机最终 0.10.1 生产构建重新运行 `reader-shell-smoke` 通过（初始焦点/面板/全屏/标注/响应式全部保留），日志 `.artifacts/reader-focus-shell-smoke-stable.log`。后续合并触发的 Release 工作流将重新执行完整三端校验并发布正式 `v0.10.1`；若后续 CI 失败会继续首个失败即停排查，不预填通过结果。
