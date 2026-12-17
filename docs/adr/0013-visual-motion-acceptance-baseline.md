# 0013：共享令牌、平台化动效原语与三端验收基线

> 状态：已采纳（0.6.1 / #69）。本 ADR 复核并收口 [0012-shared-design-tokens-and-native-motion-primitives.md](./0012-shared-design-tokens-and-native-motion-primitives.md) 的架构决定，并记录它与 [0007-motion-architecture-and-shell-reuse.md](./0007-motion-architecture-and-shell-reuse.md)（0.5.2 历史方案）的真实差异。

## 背景

0.6.1 的 #59–#68 已把视觉与动效基础分散落地到设计令牌、React/React Native 组件树和阅读器外壳中，但验收仍主要依赖各切片的专用冒烟。发布前需要证明：Web/Android/Windows 消费同一份语义令牌与有效动效规则，标准模式的关键动效真实发生且可中断，减弱模式即时到终态，页面与弹窗在约定的宽度/风格/主题/放大矩阵中不溢出、不截断、不破坏焦点与语义，且失败路径不会伪造成功。

## 决策

1. **继续以 `@zhiyu/design` + `@zhiyu/appearance` 作为唯一语义来源**。Web 在根节点内联 `designTokenCss()`，原生在 `theme.ts` 映射同一份令牌；`auto / standard / reduced` 的有效值由 `resolveAppearance()` 解析，v1→v2 迁移与显式 `standard` 语义保持不变。
2. **不新增运行时动画库**。Web 只用 CSS 过渡/关键帧、Web Animations API（仅目录重排等需要测量的平移）与共享 `createPresence` 状态机；Android/Windows 只用 React Native `Animated`、`LayoutAnimation`、原生有界 `android_ripple` 与共享 `useNativePresence`。动效参数（时长、曲线、位移、缩放、错峰）只从共享令牌读取；减弱模式下零时长/零位移/归一缩放，并保留文字、图标、形状与焦点线索。
3. **与 0.5.2 的“内联 DOM + 全量重建 + 手动 FLIP”明确分界**。0.6.1 不再通过 `innerHTML` 后手动复用外壳或依赖 Chrome 107 兼容路径；React 19 状态驱动增量更新与原生组件树负责外壳保持，`createPresence` 统一处理模态/非模态/Toast 的退场、重开中断与焦点策略。旧 ADR 0007 的 DOM 测量/FLIP 只作为历史参考，目录重排保留局部 WAAPI 平移，而不是恢复整页手动 DOM 替换。
4. **验收基线属于架构的一部分**。`pnpm acceptance:web` 在构建后的 Next.js 生产包上跑 176 格矩阵（11 宽度 × 两风格 × 明暗 × 标准/减弱 × 100%/200% 文本）覆盖规定的页面/状态/浮层，并复跑 12 个既有冒烟；Android/Windows 脚本覆盖原生外壳宽度、外观、系统字号、真实错误/返回/键盘焦点，并把截图、界面树与 JSON 结果作为 CI artifacts 留存。失败信息必须包含屏幕、状态、宽度、风格、主题、动效、放大与失败类型。
5. **以行为断言而非私有状态或整树快照作为门禁**。矩阵和冒烟检查外部可见行为：无溢出/截断、主操作唯一、命中区 ≥44、可访问名称、焦点进入/陷阱/归还、滚动恢复、模态与非模态互斥、Toast 不拦截指针、标准动效实际发生且可被打断、减弱即时终态、保存/评分/提交/清理失败不推进并可重试。

## Considered Options

- **引入 GSAP / Motion 等跨端动画库**：能提供统一时间线，但增加 Web 与原生包体、平台桥接和许可证维护，也与“状态驱动 + 平台原生反馈”的方向冲突；0.6.1 的动效复杂度不需要通用时间线。
- **把全部动效改成 Web Animations API / JS 时间线**：能显式控制打断，但会绕开 CSS 令牌、原生平台无障碍减弱设置与输入反馈，增加布局抖动和测试专用的实现量。
- **共享令牌 + 平台原生原语 + 分层验收基线**：选定。保留三端各自的原生输入/渲染能力，通过共享语义和同一组行为断言保证一致性。

## Consequences

- 新组件必须先使用共享令牌与 `controlFeedback`/`createPresence`，不得新增颜色、时长、圆角或退场计时字面量；否则矩阵/共享测试会失败。
- 标准动效的可中断性不能再靠单个切片的临时断言证明；它由冒烟矩阵与 `createPresence` 单测共同锁定，减弱模式的零时长规则由共享令牌与运行时矩阵双重检查。
- 视觉回归若由矩阵发现阻断（例如 #69 实际修复的跳过链接/图标轨品牌 44px 命中区与工作区 `strong{min-width:120px}` 泄漏到复习评分按钮），必须先最小修复并把原因写入验收结论，不能通过删除断言或缩小矩阵让门禁变绿。
- 本机没有桌面/模拟器时只能声明语法、纯函数、类型与 Web 生产构建验证；Android/Windows 原生实跑必须由 CI runner 的 artifacts 证明，文档不得把未跑项写成通过。
