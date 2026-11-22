import { CapacitorHttp } from '@capacitor/core';
import { android, readBase64 } from './platform.js';
import { endpoint } from './ai.js';

export async function requestProvider({ url, headers, body, file }) {
  let status, data;
  if (window.zhiyu) {
    const result = await window.zhiyu.request(url, {
      headers, body: file ? body : JSON.stringify(body),
      file: file && { name: file.name, type: file.type, bytes: await file.arrayBuffer() },
    });
    ({ status, text: data } = result);
  } else if (android) {
    const dataType = file ? 'formData' : undefined;
    if (file) {
      headers = { ...headers, 'Content-Type': 'multipart/form-data; boundary=Zhiyu' + crypto.randomUUID() };
      body = [
        ...Object.entries(body).map(([key, value]) => ({ key, value, type: 'string' })),
        { key: 'file', type: 'base64File', value: await readBase64(file), fileName: file.name,
          contentType: file.type },
      ];
    }
    const result = await CapacitorHttp.post({
      url, headers, data: body, dataType, responseType: 'text',
      connectTimeout: 20000, readTimeout: 180000, disableRedirects: true,
    });
    ({ status, data } = result);
  } else {
    let payload = JSON.stringify(body);
    if (file) {
      payload = new FormData();
      for (const [key, value] of Object.entries(body)) payload.append(key, value);
      payload.append('file', file, file.name);
    }
    const result = await fetch(url, {
      method: 'POST', headers, body: payload, redirect: 'error', signal: AbortSignal.timeout(180000),
    });
    status = result.status;
    data = await result.text();
  }
  if (typeof data === 'string') {
    try { data = JSON.parse(data); }
    catch { data = { text: data }; }
  }
  if (status < 200 || status >= 300) {
    const hint = status === 401 || status === 403 ? '，检查 API 密钥和模型权限'
      : status === 429 ? '，请稍后重试或检查用量' : '，检查地址、模型名称和请求限制';
    throw new Error('API 请求失败（HTTP ' + status + '）' + hint);
  }
  return data;
}

export async function transcribe(profile, file) {
  if (!profile?.speechModel) throw new Error('请在设置中配置转写 API 和模型');
  const { speechEndpoint, speechKey, speechModel, endpoint: base, key } = profile;
  const limit = 24 * 1024 * 1024;
  if (file.size > limit) throw new Error('单个转写文件需在 24 MB 以内，请分段或导入字幕');
  const sameHost = !speechEndpoint || new URL(speechEndpoint).origin === new URL(base).origin;
  const token = speechKey || (sameHost ? key : '');
  const data = await requestProvider({
    url: endpoint(speechEndpoint || base) + '/audio/transcriptions',
    headers: token ? { Authorization: 'Bearer ' + token } : {},
    body: { model: speechModel, response_format: 'json' },
    file,
  });
  if (typeof data?.text !== 'string' || !data.text.trim()) throw new Error('转写服务没有返回文字');
  return data.text.trim();
}

