import { normalizeAiProxyRequest } from '@zhiyu/storage';

export const runtime = 'nodejs';

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

function jsonError(code: string, error: string, status: number): Response {
  return Response.json({ error, code }, { status, headers: { 'Cache-Control': 'no-store' } });
}

// 目标与请求头由 normalizeAiProxyRequest 约束；不跟随重定向。
export async function POST(request: Request): Promise<Response> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return jsonError('INVALID_JSON', '代理请求不是合法 JSON', 400);
  }
  const checked = normalizeAiProxyRequest(raw);
  if (!checked.ok) {
    return jsonError(checked.code, checked.error, checked.code === 'BODY_TOO_LARGE' ? 413 : 400);
  }

  let upstream: Response;
  try {
    upstream = await fetch(checked.request.url, {
      method: 'POST',
      headers: checked.request.headers,
      body: JSON.stringify(checked.request.body),
      redirect: 'error',
      signal: AbortSignal.timeout(120000),
      cache: 'no-store',
    });
  } catch {
    return jsonError('UPSTREAM_UNREACHABLE', '无法连接模型接口，请检查地址与网络', 502);
  }

  let body: ArrayBuffer;
  try {
    body = await upstream.arrayBuffer();
  } catch {
    return jsonError('UPSTREAM_READ_FAILED', '模型接口响应读取失败', 502);
  }
  if (body.byteLength > MAX_RESPONSE_BYTES) {
    return jsonError('UPSTREAM_TOO_LARGE', '模型接口响应过大', 502);
  }
  const contentType = upstream.headers.get('content-type') || '';
  return new Response(body, {
    status: upstream.status,
    headers: {
      'Content-Type': contentType.includes('json') ? 'application/json' : 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export function GET(): Response {
  return jsonError('METHOD_NOT_ALLOWED', 'AI 代理只支持 POST 请求', 405);
}
