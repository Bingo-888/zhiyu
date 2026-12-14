import {
  buildAiTestRequest,
  readAiHttpResponse,
  responseText,
  type AiChatRequest,
  type AiProvider,
  type AssistantTransport,
} from '@zhiyu/storage';

const REQUEST_TIMEOUT_MS = 120000;

type DirectRequestInit = RequestInit & { redirect: 'error' };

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
      return await readAiHttpResponse(response);
    } finally {
      clearTimeout(timer);
    }
  };
}

export async function testAiProvider(provider: AiProvider): Promise<string> {
  const data = await createDirectTransport()(buildAiTestRequest(provider));
  return responseText(provider.kind, data);
}
