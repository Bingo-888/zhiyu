# 使用 tsrs 接管全仓 TypeScript 编译与类型检查

全仓以 `oxc-project/tsrs` 全面替代 `tsc` 作为统一的类型检查器与共享 Workspace 包编译器（发射 JS 与 `.d.ts`）。由于 Next.js 应用打包依赖 SWC/Turbopack，React Native 应用打包依赖 Metro（Babel + Hermes），二者均不原生内置 `tsrs` 插件，因此 `tsrs` 负责全仓前置类型检查与共享包编译产物生成，Next.js（配置跳过内建 `tsc` 校验）与 Metro 仅负责最终应用包打包。

## Considered Options

- 沿用原生 `tsc` 做全仓类型检查与包编译：与 0.6.0 目标工具链不符，多包规模下检查与构建耗时较高。
- 强行替换 Next.js / Metro 底层打包转译器以接入自定义编译器：侵入框架内部构建链，维护成本高且易破坏 React Native Hermes / RSC 兼容。
- `tsrs` 接管类型检查与共享包发射 + 框架原生打包器打包应用：选定。

## Consequences

- CI 与本地构建门禁必须先运行 `tsrs` 全仓检查与共享包编译，再执行 Next.js / Metro 打包。
- 后续若接入 `oxlint` 类型感知规则，可直接复用 `tsrs` 后端分析结果。
