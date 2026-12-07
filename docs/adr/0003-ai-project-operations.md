# AI 通过项目操作层修改项目

AI 不直接写本地存储，也不实现 MCP。模型每轮返回“回复 + 一组**项目操作**”，应用校验操作名、参数、目标和**权限模式**后顺序执行，再把执行结果回给模型，直到模型给出最终回复。界面按钮走同一套**项目操作**。这样任意 OpenAI 兼容、Anthropic、Gemini 端点都能用，不依赖原生 function calling。

## Considered Options

- 各家原生 function calling：模型支持时更可靠，但用户可能接任意端点，很多模型没有 tools。
- 统一 JSON 项目操作：选定。

## Consequences

- 需要一套操作 schema、参数校验和执行结果格式。
- 模型输出不合规时要能重试或报错。
- 原生 tool calling 以后可以作为传输层优化，不改变操作语义。
