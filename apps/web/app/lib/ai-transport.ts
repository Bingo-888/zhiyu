'use client';

import {
  chatMessagesRequest,
  responseText,
  type AiChatRequest,
  type AiChatMessage,
  type AiProvider,
  type AiSettings,
} from '@zhiyu/storage';

export const AI_PROXY_PATH = '/api/ai-proxy';
const REQUEST_TIMEOUT_MS = 180000;

async function errorFromResponse(response: Response): Promise<string> {
  const hint = response.status === 401 || response.status === 403
    ? '，请检查 API 密钥和模型权限'
    : response.status === 429
      ? '，请稍后重试或检查用量'
      : '，请检查地址、模型名称和请求限制';
  let detail = '';
  try {
    const data = (await response.json()) as { error?: unknown; message?: unknown };
    detail = typeof data.error === 'string' ? data.error : typeof data.message === 'string' ? data.message : '';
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
    if (!response.ok) throw new Error(await errorFromResponse(response));
    return readJson(response);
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
  if (!response.ok) throw new Error(await errorFromResponse(response));
  return readJson(response);
}
