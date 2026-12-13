import {
  chatMessagesRequest,
  responseText,
  type AiChatRequest,
  type AiProvider,
  type AssistantTransport,
} from '@zhiyu/storage';

const REQUEST_TIMEOUT_MS = 120000;

type DirectRequestInit = RequestInit & { redirect: 'error' };

async function errorFromResponse(response: Response): Promise<string> {
  const hint = response.status === 401 || response.status === 403
    ? '，请检查 API 密钥和模型权限'
    : response.status === 429
      ? '，请稍后重试或检查用量'
      : '，请检查地址、模型名称和请求限制';
  let detail = '';
  try {
    const data = (await response.json()) as { error?: unknown; message?: unknown };
    detail = typeof data.error === 'string'
      ? data.error
      : typeof data.message === 'string'
        ? data.message
        : '';
  } catch {
    detail = '';
  }
  return `模型接口请求失败（HTTP ${response.status}）${hint}${detail ? '：' + detail : ''}`;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { text };
  }
}

export function createDirectTransport(timeoutMs = REQUEST_TIMEOUT_MS): AssistantTransport {
  return async (request: AiChatRequest) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const init: DirectRequestInit = {
        method: 'POST',
        headers: request.headers,
        body: JSON.stringify(request.body),
        redirect: 'error',
        signal: controller.signal,
      };
      const response = await fetch(request.url, init).catch((error: unknown) => {
        if (controller.signal.aborted) {
          throw new Error(`模型接口在 ${Math.round(timeoutMs / 1000)} 秒内没有响应，请检查网络后重试`);
        }
        throw new Error(
          '无法直连模型接口：'
            + (error instanceof Error ? error.message : '网络错误')
            + '；请确认设备能访问该接口，或检查网络与证书。',
        );
      });
      if (!response.ok) throw new Error(await errorFromResponse(response));
      return readJson(response);
    } finally {
      clearTimeout(timer);
    }
  };
}

export async function testAiProvider(provider: AiProvider): Promise<string> {
  const request = chatMessagesRequest(provider, '你是 API 连通性测试助手。', [
    { role: 'user', content: '只回复 OK。' },
  ]);
  const data = await createDirectTransport()(request);
  return responseText(provider.kind, data);
}
