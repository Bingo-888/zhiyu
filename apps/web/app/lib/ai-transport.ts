'use client';

import {
  buildAiTestRequest,
  chatMessagesRequest,
  readAiHttpResponse,
  responseText,
  type AiChatRequest,
  type AiChatMessage,
  type AiProvider,
  type AiSettings,
} from '@zhiyu/storage';

export const AI_PROXY_PATH = '/api/ai-proxy';
const REQUEST_TIMEOUT_MS = 180000;

export async function sendAiChat(
  settings: AiSettings,
  provider: AiProvider,
  systemText: string,
  messages: readonly AiChatMessage[],
): Promise<string> {
  const request = chatMessagesRequest(provider, systemText, messages);
  const data = await sendAiChatRequest(settings, request);
  return responseText(provider.kind, data);
}

export async function testWebAiProvider(settings: AiSettings, provider: AiProvider): Promise<string> {
  const data = await sendAiChatRequest(settings, buildAiTestRequest(provider));
  return responseText(provider.kind, data);
}

export async function sendAiChatRequest(settings: AiSettings, request: AiChatRequest): Promise<unknown> {
  if (settings.mode === 'proxy') {
    const response = await fetch(AI_PROXY_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }).catch((error: unknown) => {
      throw new Error(
        '无法连接同源 AI 代理：' + (error instanceof Error ? error.message : '网络错误'),
      );
    });
    return readAiHttpResponse(response);
  }
  const response = await fetch(request.url, {
    method: 'POST',
    headers: request.headers,
    body: JSON.stringify(request.body),
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }).catch((error: unknown) => {
    throw new Error(
      '无法直连模型接口：'
        + (error instanceof Error ? error.message : '网络错误')
        + '；可切换到同源代理模式，或确认接口允许浏览器跨域。',
    );
  });
  return readAiHttpResponse(response);
}
