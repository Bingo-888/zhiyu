export const presets = {
  compatible: { label: 'OpenAI 兼容 / 自定义', endpoint: 'https://api.openai.com/v1', model: '' },
  anthropic: { label: 'Anthropic', endpoint: 'https://api.anthropic.com/v1', model: '' },
  google: { label: 'Google Gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta', model: '' },
};

export function endpoint(value) {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
    throw new Error('请输入 HTTPS API 基础地址。本机服务可使用 HTTP。');
  }
  return url.href.replace(/\/+$/, '');
}

/**
 * 多轮对话请求：三种协议的请求构造由调用方给出的消息驱动
 * （项目 AI 助手用它把历史消息和执行结果回填给模型）。
 */
export function chatMessagesRequest(profile, systemText, messages) {
  const base = endpoint(profile.endpoint);
  const { model, key } = profile;
  const json = { 'Content-Type': 'application/json' };
  if (profile.kind === 'anthropic') {
    return {
      url: base + '/messages',
      headers: { ...json, 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: { model, max_tokens: 4000, system: systemText, messages },
    };
  }
  if (profile.kind === 'google') {
    return {
      url: base + '/models/' + encodeURIComponent(model.replace(/^models\//, '')) + ':generateContent',
      headers: { ...json, 'x-goog-api-key': key },
      body: {
        systemInstruction: { parts: [{ text: systemText }] },
        contents: messages.map(message => ({
          role: message.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: message.content }],
        })),
      },
    };
  }
  return {
    url: base + '/chat/completions',
    headers: key ? { ...json, Authorization: 'Bearer ' + key } : json,
    body: {
      model,
      messages: [{ role: 'system', content: systemText }, ...messages],
    },
  };
}

export function responseText(kind, data) {
  const text = kind === 'anthropic'
    ? data?.content?.map(part => part.text ?? '').join('')
    : kind === 'google'
      ? data?.candidates?.[0]?.content?.parts?.map(part => part.text ?? '').join('')
      : data?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) throw new Error('模型没有返回正文，请检查模型和内容设置');
  return text.trim();
}
