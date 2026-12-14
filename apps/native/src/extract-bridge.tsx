import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { ReadRequest, ReadResult, Workspace } from '@zhiyu/storage';

type Source = Workspace['sources'][number];

let openSequence = 0;

const EXTRACT_TIMEOUT_MS = 90000;

export function SourceExtractor({
  source,
  request,
  onResult,
}: {
  source: Source;
  request: ReadRequest;
  onResult: (result: ReadResult) => void;
}) {
  const [{ uri, requestId }] = useState(() => {
    let pages = 0;
    try {
      const meta = JSON.parse(source.meta_json || '{}') as { pages?: unknown };
      pages = Number(meta.pages) || 0;
    } catch {
      pages = 0;
    }
    const payload = {
      id: source.id,
      title: source.title,
      filename: source.filename,
      kind: source.kind,
      size: Number(source.size_bytes),
      pages,
    };
    const seq = ++openSequence;
    return {
      uri: `https://reader.invalid/extract.html?open=${seq}#`
        + encodeURIComponent(JSON.stringify(payload)),
      requestId: 'read-' + seq,
    };
  });
  const webRef = useRef<{ injectJavaScript?: (script: string) => void } | null>(null);
  const settled = useRef(false);
  const requestRef = useRef(request);
  requestRef.current = request;

  function finish(result: ReadResult) {
    if (settled.current) return;
    settled.current = true;
    onResult(result);
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      finish({ ok: false, code: 'READ_FAILED', error: '读取资料超时，请稍后重试' });
    }, EXTRACT_TIMEOUT_MS);
    return () => clearTimeout(timer);
    // 结果由 timeout 与页面消息共同结算，只注册一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleMessage(raw: string) {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    if (message.type === 'ready') {
      const payload = JSON.stringify({ type: 'read', requestId, request: requestRef.current });
      webRef.current?.injectJavaScript?.(`window.__zhiyuExtract(${payload});true;`);
      return;
    }
    if (
      message.type === 'result'
      && message.requestId === requestId
      && message.result
      && typeof message.result === 'object'
    ) {
      finish(message.result as ReadResult);
    }
  }

  return (
    <View style={{ position: 'absolute', left: 0, top: 0, width: 1, height: 1, opacity: 0 }} pointerEvents="none">
      <WebView
        {...({ ref: webRef } as object)}
        source={{ uri }}
        allowFileAccess={false}
        originWhitelist={['https://reader.invalid', 'blob:https:']}
        onShouldStartLoadWithRequest={({ url }: { url: string }) =>
          url === 'about:blank'
          || url.startsWith('https://reader.invalid/')
          || url.startsWith('blob:https://reader.invalid/')}
        onError={() => finish({ ok: false, code: 'READ_FAILED', error: '无法启动资料提取器' })}
        onHttpError={() => finish({ ok: false, code: 'READ_FAILED', error: '无法打开资料提取页' })}
        onMessage={({ nativeEvent }: { nativeEvent: { data: string } }) => handleMessage(nativeEvent.data)}
        style={{ width: 1, height: 1 }}
      />
    </View>
  );
}
