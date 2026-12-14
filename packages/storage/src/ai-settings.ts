// 纯函数层：地址校验、设置规范化与三家协议的请求/回复映射。

export const AI_PROVIDER_KINDS = ['openai', 'anthropic', 'google'] as const;
export type AiProviderKind = (typeof AI_PROVIDER_KINDS)[number];

export const AI_PROVIDER_KIND_LABELS: Record<AiProviderKind, string> = {
  openai: 'OpenAI 兼容',
  anthropic: 'Anthropic',
  google: 'Google Gemini',
};

export const AI_PROVIDER_PRESETS: Record<AiProviderKind, { baseUrl: string; model: string }> = {
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  anthropic: { baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5' },
  google: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash' },
};

export const AI_TRANSPORT_MODES = ['proxy', 'direct'] as const;
export type AiTransportMode = (typeof AI_TRANSPORT_MODES)[number];

export interface AiProvider {
  id: string;
  name: string;
  kind: AiProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface AiSettings {
  providers: AiProvider[];
  activeProviderId: string;
  mode: AiTransportMode;
}

export const AI_SETTINGS_KEY = 'ai-providers';
export const DEFAULT_AI_SETTINGS: AiSettings = { providers: [], activeProviderId: '', mode: 'proxy' };
export const MAX_AI_PROVIDERS = 8;
export const MAX_AI_PROVIDER_NAME_LENGTH = 40;
export const MAX_AI_MODEL_LENGTH = 120;
export const MAX_AI_API_KEY_LENGTH = 500;
export const MAX_AI_BASE_URL_LENGTH = 300;
export const MAX_AI_PROXY_BODY_BYTES = 1_000_000;
export const AI_PROXY_ALLOWED_HEADERS = [
  'content-type',
  'authorization',
  'x-api-key',
  'x-goog-api-key',
  'anthropic-version',
  'anthropic-dangerous-direct-browser-access',
] as const;

export type AiEndpointFailureCode =
  | 'INVALID_ENDPOINT'
  | 'UNSUPPORTED_PROTOCOL'
  | 'CREDENTIALS'
  | 'INSECURE_TARGET'
  | 'PRIVATE_TARGET';

export type AiEndpointResult =
  | { ok: true; url: string }
  | { ok: false; code: AiEndpointFailureCode; error: string };

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function isLoopbackAddress(host: string): boolean {
  if (!/^127(?:\.\d{1,3}){3}$/.test(host)) return false;
  return host.split('.').every((part) => Number(part) >= 0 && Number(part) <= 255);
}

export function isLoopbackHost(hostname: string): boolean {
  const host = String(hostname || '').trim().toLowerCase();
  return LOOPBACK_HOSTS.has(host) || isLoopbackAddress(host);
}

interface ParsedHttpUrl {
  protocol: 'http:' | 'https:';
  hostname: string;
  port: string;
  pathname: string;
  href: string;
  credentials: boolean;
  search: boolean;
  hash: boolean;
}

const HTTP_URL_PATTERN = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/;

// 保守解析 http(s) 绝对地址：React Native 的 URL 实现不完整。
function parseHttpUrl(raw: string): ParsedHttpUrl | null {
  if (/[\\\s]/.test(raw)) return null;
  const match = HTTP_URL_PATTERN.exec(raw.trim());
  if (!match) return null;
  const protocol = match[1].toLowerCase() + ':';
  if (protocol !== 'http:' && protocol !== 'https:') return null;
  const authority = match[2];
  const pathname = match[3] ?? '';
  const credentials = authority.includes('@');
  let hostname = '';
  let port = '';
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']');
    if (end < 0) return null;
    hostname = authority.slice(0, end + 1).toLowerCase();
    const rest = authority.slice(end + 1);
    if (rest) {
      if (!rest.startsWith(':')) return null;
      port = rest.slice(1);
    }
  } else {
    const colon = authority.lastIndexOf(':');
    if (colon >= 0) {
      if (authority.indexOf(':') !== colon) return null;
      hostname = authority.slice(0, colon).toLowerCase();
      port = authority.slice(colon + 1);
    } else {
      hostname = authority.toLowerCase();
    }
  }
  if (!hostname || /[\s@]/.test(hostname)) return null;
  if (port && (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)) return null;
  if (hostname.startsWith('[')) {
    if (!/^\[[0-9a-f:.]+\]$/.test(hostname)) return null;
  } else if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(hostname) || hostname.length > 253) {
    return null;
  }
  return {
    protocol: protocol as ParsedHttpUrl['protocol'],
    hostname,
    port,
    pathname,
    href: (protocol + '//' + hostname + (port ? ':' + port : '') + pathname).replace(/\/+$/, ''),
    credentials,
    search: Boolean(match[4]),
    hash: Boolean(match[5]),
  };
}

// 只按字面量拦截私网/链路本地 IP。
function isPrivateIpHost(hostname: string): boolean {
  if (hostname.startsWith('[')) return !isLoopbackHost(hostname);
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return false;
  const parts = hostname.split('.').map(Number);
  if (parts.some((part) => part < 0 || part > 255)) return false;
  if (isLoopbackAddress(hostname)) return false;
  const [a, b] = parts;
  return (
    a === 0
    || a === 10
    || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || a >= 224
  );
}

// 整数、八进制、十六进制 IP 字面量在不同运行时可能解析到同一内网地址。
function isAmbiguousIpHost(hostname: string): boolean {
  if (hostname.startsWith('[')) return false;
  if (/^\d+$/.test(hostname) || /(?:^|\.)0x[0-9a-f]+$/i.test(hostname)) return true;
  if (!/^[\d.]+$/.test(hostname)) return false;
  const parts = hostname.split('.');
  if (parts.length !== 4) return true;
  return parts.some((part) => !/^(?:0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255);
}

// 只允许 HTTPS；HTTP 仅限本机回环。
export function normalizeAiEndpoint(raw: unknown): AiEndpointResult {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, code: 'INVALID_ENDPOINT', error: '请输入 API 基础地址' };
  }
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(raw.trim());
  if (scheme && scheme[1].toLowerCase() !== 'http' && scheme[1].toLowerCase() !== 'https') {
    return { ok: false, code: 'UNSUPPORTED_PROTOCOL', error: '只支持 HTTPS 或本机 HTTP 地址' };
  }
  const authority = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#]*)/.exec(raw.trim());
  if (authority?.[1]?.includes('@')) {
    return { ok: false, code: 'CREDENTIALS', error: '地址里不要包含用户名或密码' };
  }
  const url = parseHttpUrl(raw);
  if (!url) {
    return { ok: false, code: 'INVALID_ENDPOINT', error: 'API 基础地址格式无效' };
  }
  if (url.credentials) {
    return { ok: false, code: 'CREDENTIALS', error: '地址里不要包含用户名或密码' };
  }
  if (url.search || url.hash) {
    return { ok: false, code: 'INVALID_ENDPOINT', error: '地址里不要包含查询串或片段' };
  }
  if (isAmbiguousIpHost(url.hostname)) {
    return { ok: false, code: 'INVALID_ENDPOINT', error: '请使用标准域名或点分十进制 IP 地址' };
  }
  if (url.protocol === 'http:' && !isLoopbackHost(url.hostname)) {
    return {
      ok: false,
      code: 'INSECURE_TARGET',
      error: '请输入 HTTPS API 基础地址；本机服务可使用 HTTP 回环地址',
    };
  }
  if (isPrivateIpHost(url.hostname) && !isLoopbackHost(url.hostname)) {
    return { ok: false, code: 'PRIVATE_TARGET', error: '不能把内网或链路本地地址作为模型入口' };
  }
  return { ok: true, url: url.href };
}

export function validateAiProxyTarget(raw: unknown): AiEndpointResult {
  const checked = normalizeAiEndpoint(raw);
  if (!checked.ok && checked.code === 'INSECURE_TARGET') {
    return { ...checked, error: '代理目标必须是 HTTPS 地址或本机回环地址' };
  }
  return checked;
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function clampText(value: unknown, max: number): string {
  return text(value).trim().slice(0, max);
}

function normalizeKind(value: unknown): AiProviderKind | null {
  return typeof value === 'string' && (AI_PROVIDER_KINDS as readonly string[]).includes(value)
    ? (value as AiProviderKind)
    : null;
}

export function normalizeAiProvider(raw: unknown): AiProvider | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const id = clampText(row.id, 80);
  const kind = normalizeKind(row.kind);
  if (!id || !kind) return null;
  const endpoint = normalizeAiEndpoint(row.baseUrl);
  if (!endpoint.ok) return null;
  const model = clampText(row.model, MAX_AI_MODEL_LENGTH);
  if (!model) return null;
  return {
    id,
    name: clampText(row.name, MAX_AI_PROVIDER_NAME_LENGTH) || AI_PROVIDER_KIND_LABELS[kind],
    kind,
    baseUrl: endpoint.url.slice(0, MAX_AI_BASE_URL_LENGTH),
    model,
    apiKey: clampText(row.apiKey, MAX_AI_API_KEY_LENGTH),
  };
}

export function normalizeAiSettings(raw: unknown): AiSettings {
  const row = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  const providers: AiProvider[] = [];
  const seen = new Set<string>();
  for (const candidate of Array.isArray(row.providers) ? row.providers : []) {
    const provider = normalizeAiProvider(candidate);
    if (!provider || seen.has(provider.id)) continue;
    seen.add(provider.id);
    providers.push(provider);
  }
  const requested = text(row.activeProviderId).trim();
  return {
    providers,
    activeProviderId: providers.some((provider) => provider.id === requested)
      ? requested
      : providers[0]?.id ?? '',
    mode: row.mode === 'direct' ? 'direct' : 'proxy',
  };
}

export interface AiProviderDraft {
  name: string;
  kind: AiProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
}

export type SaveAiProviderResult =
  | { ok: true; settings: AiSettings; message: string }
  | { ok: false; error: string };

export function saveAiProviderDraft(
  settings: AiSettings,
  draft: AiProviderDraft,
  editingId = '',
  createId: () => string = () => {
    const webCrypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    return webCrypto?.randomUUID?.() ?? `provider-${Date.now().toString(36)}`;
  },
): SaveAiProviderResult {
  const endpoint = normalizeAiEndpoint(draft.baseUrl);
  if (!endpoint.ok) return { ok: false, error: endpoint.error };
  const name = draft.name.trim();
  if (!name) return { ok: false, error: '请输入接口名称' };
  const model = draft.model.trim();
  if (!model) return { ok: false, error: '请输入模型名称' };
  const provider: AiProvider = {
    id: editingId || createId(),
    name,
    kind: draft.kind,
    baseUrl: endpoint.url,
    model,
    apiKey: draft.apiKey.trim(),
  };
  const providers = editingId
    ? settings.providers.map((item) => (item.id === editingId ? provider : item))
    : [...settings.providers, provider];
  if (!editingId && providers.length > MAX_AI_PROVIDERS) {
    return { ok: false, error: `最多配置 ${MAX_AI_PROVIDERS} 个模型接口` };
  }
  return {
    ok: true,
    settings: {
      ...settings,
      providers,
      activeProviderId: settings.activeProviderId || provider.id,
    },
    message: editingId ? '模型接口已更新' : '模型接口已添加',
  };
}

export function removeAiProvider(settings: AiSettings, providerId: string): AiSettings {
  const providers = settings.providers.filter((item) => item.id !== providerId);
  return {
    ...settings,
    providers,
    activeProviderId:
      settings.activeProviderId === providerId
        ? providers[0]?.id ?? ''
        : settings.activeProviderId,
  };
}

export function activeAiProvider(settings: AiSettings): AiProvider | null {
  return settings.providers.find((provider) => provider.id === settings.activeProviderId)
    ?? settings.providers[0]
    ?? null;
}

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiChatRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

export function chatMessagesRequest(
  provider: AiProvider,
  systemText: string,
  messages: readonly AiChatMessage[],
): AiChatRequest {
  const endpoint = normalizeAiEndpoint(provider.baseUrl);
  if (!endpoint.ok) throw new Error(endpoint.error);
  const base = endpoint.url;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (provider.kind === 'anthropic') {
    if (provider.apiKey) headers['x-api-key'] = provider.apiKey;
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
    return {
      url: base + '/messages',
      headers,
      body: {
        model: provider.model,
        max_tokens: 4000,
        system: systemText,
        messages: messages.map((message) => ({ role: message.role, content: message.content })),
      },
    };
  }
  if (provider.kind === 'google') {
    if (provider.apiKey) headers['x-goog-api-key'] = provider.apiKey;
    return {
      url: base + '/models/' + encodeURIComponent(provider.model.replace(/^models\//, '')) + ':generateContent',
      headers,
      body: {
        systemInstruction: { parts: [{ text: systemText }] },
        contents: messages.map((message) => ({
          role: message.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: message.content }],
        })),
      },
    };
  }
  if (provider.apiKey) headers.Authorization = 'Bearer ' + provider.apiKey;
  return {
    url: base + '/chat/completions',
    headers,
    body: {
      model: provider.model,
      messages: [{ role: 'system', content: systemText }, ...messages],
    },
  };
}

function partText(parts: unknown): string {
  if (!Array.isArray(parts)) return '';
  return parts
    .map((part) => (part && typeof part === 'object' ? text((part as { text?: unknown }).text) : ''))
    .join('');
}

export function responseText(kind: AiProviderKind, data: unknown): string {
  const row = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  let raw = '';
  if (kind === 'anthropic') {
    raw = partText(row.content);
  } else if (kind === 'google') {
    const candidates = Array.isArray(row.candidates) ? row.candidates : [];
    const content = candidates[0] && typeof candidates[0] === 'object'
      ? (candidates[0] as { content?: { parts?: unknown } }).content
      : undefined;
    raw = partText(content?.parts);
  } else {
    const choices = Array.isArray(row.choices) ? row.choices : [];
    const message = choices[0] && typeof choices[0] === 'object'
      ? (choices[0] as { message?: { content?: unknown } }).message
      : undefined;
    raw = text(message?.content);
  }
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('模型没有返回正文，请检查模型与接口设置');
  return trimmed;
}

export interface AiHttpResponseLike {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export function parseAiResponseBody(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return { text: raw };
  }
}

export function formatAiHttpError(status: number, data?: unknown): string {
  const hint = status === 401 || status === 403
    ? '，请检查 API 密钥和模型权限'
    : status === 429
      ? '，请稍后重试或检查用量'
      : '，请检查地址、模型名称和请求限制';
  let detail = '';
  if (data && typeof data === 'object') {
    const row = data as { error?: unknown; message?: unknown };
    detail = typeof row.error === 'string'
      ? row.error
      : typeof row.message === 'string'
        ? row.message
        : '';
  }
  return `模型接口请求失败（HTTP ${status}）${hint}${detail ? '：' + detail : ''}`;
}

export async function readAiHttpResponse(response: AiHttpResponseLike): Promise<unknown> {
  const data = parseAiResponseBody(await response.text());
  if (!response.ok) throw new Error(formatAiHttpError(response.status, data));
  return data;
}

export function buildAiTestRequest(provider: AiProvider): AiChatRequest {
  return chatMessagesRequest(provider, '你是 API 连通性测试助手。', [
    { role: 'user', content: '只回复 OK。' },
  ]);
}

export interface AiProxyRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | unknown[];
}

export type AiProxyRequestResult =
  | { ok: true; request: AiProxyRequest }
  | { ok: false; code: string; error: string };

// 代理入参：目标走同一套校验，只转发白名单请求头。
export function normalizeAiProxyRequest(raw: unknown): AiProxyRequestResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, code: 'INVALID_REQUEST', error: '代理请求格式无效' };
  }
  const row = raw as Record<string, unknown>;
  if (typeof row.url !== 'string' || !row.url.trim()) {
    return { ok: false, code: 'INVALID_REQUEST', error: '缺少代理目标地址' };
  }
  const target = validateAiProxyTarget(row.url);
  if (!target.ok) {
    return { ok: false, code: target.code, error: target.error };
  }
  const headers: Record<string, string> = {};
  if (row.headers !== undefined) {
    if (!row.headers || typeof row.headers !== 'object' || Array.isArray(row.headers)) {
      return { ok: false, code: 'INVALID_HEADERS', error: '代理请求头格式无效' };
    }
    for (const [name, value] of Object.entries(row.headers as Record<string, unknown>)) {
      if (typeof value !== 'string') continue;
      if (!(AI_PROXY_ALLOWED_HEADERS as readonly string[]).includes(name.toLowerCase())) continue;
      if (value.length > 4000) continue;
      headers[name] = value;
    }
  }
  if (!Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
    headers['Content-Type'] = 'application/json';
  }
  if (
    !row.body
    || typeof row.body !== 'object'
    || (!Array.isArray(row.body) && Object.getPrototypeOf(row.body) !== Object.prototype)
  ) {
    return { ok: false, code: 'INVALID_BODY', error: '缺少代理请求正文' };
  }
  let serialized = '';
  try {
    serialized = JSON.stringify(row.body);
  } catch {
    return { ok: false, code: 'INVALID_BODY', error: '代理请求正文无法序列化' };
  }
  if (serialized.length > MAX_AI_PROXY_BODY_BYTES) {
    return { ok: false, code: 'BODY_TOO_LARGE', error: '代理请求正文过大' };
  }
  return {
    ok: true,
    request: { url: target.url, headers, body: row.body as Record<string, unknown> | unknown[] },
  };
}
