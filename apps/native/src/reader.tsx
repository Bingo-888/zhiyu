import { useEffect, useRef, useState } from 'react';
import { DeviceEventEmitter, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { normalizeReaderStore, type ProjectRepository, type ReaderPreferencesStore, type VideoPlaylistItem, type Workspace } from '@zhiyu/storage';
import NativeZhiyuReader from '../specs/NativeZhiyuReader';
import { buildReaderHashPayload, createReaderMessageHandler, type NativeReaderAppearance } from './reader-bridge';
import { nativeColors } from './theme';

type Source = Workspace['sources'][number];

let openSequence = 0;

export function Reader({
  source,
  repo,
  project,
  appearance,
  preferencesStore,
  playlist,
  onOpenSource,
  onSync,
  onPreferencesSynced,
  onAssistantExcerpt,
  close,
}: {
  source: Source;
  repo: ProjectRepository;
  project: string;
  appearance: NativeReaderAppearance;
  preferencesStore?: ReaderPreferencesStore | null;
  playlist?: VideoPlaylistItem[];
  onOpenSource?: (id: string) => void;
  onSync?: () => void;
  onPreferencesSynced?: (store: ReaderPreferencesStore) => void;
  onAssistantExcerpt: (draft: string) => void;
  close: () => void;
}) {
  const webRef = useRef<{ injectJavaScript?: (script: string) => void } | null>(null);
  const appearanceRef = useRef(appearance);
  appearanceRef.current = appearance;

  const [error, fail] = useState('');
  const [resolvedStore, setResolvedStore] = useState<ReaderPreferencesStore | null>(preferencesStore ?? null);
  const [session] = useState(() => String(++openSequence));
  const [initialUri, setInitialUri] = useState('');
  const handlerRef = useRef<ReturnType<typeof createReaderMessageHandler> | null>(null);

  useEffect(() => {
    if (preferencesStore) {
      setResolvedStore(preferencesStore);
      return;
    }
    let active = true;
    repo.getReaderPreferences()
      .then((store) => { if (active) setResolvedStore(store); })
      .catch(() => { if (active) setResolvedStore(normalizeReaderStore(null)); });
    return () => { active = false; };
  }, [repo, preferencesStore]);

  useEffect(() => {
    if (!resolvedStore || initialUri) return;
    setInitialUri(
      `https://reader.invalid/index.html?open=${session}#`
      + encodeURIComponent(buildReaderHashPayload(source, resolvedStore, appearanceRef.current, playlist)),
    );
  }, [resolvedStore, initialUri, source, playlist, session]);

  // Windows independent native reader window path
  useEffect(() => {
    if (Platform.OS !== 'windows' || !initialUri || !NativeZhiyuReader) return;
    let active = true;
    let excerptDraft: string | undefined;
    const handler = createReaderMessageHandler({
      source,
      project,
      repo,
      appearance: appearanceRef.current,
      sendToReader: (payload) => {
        if (active) NativeZhiyuReader?.postMessage(JSON.stringify(payload));
      },
      onSync,
      onPreferencesSynced,
      onOpenSource,
      excerptSession: session,
      onAssistantExcerpt: (draft) => {
        if (!active) return;
        excerptDraft = draft;
        NativeZhiyuReader?.closeWindow();
      },
      onExit: () => {
        NativeZhiyuReader?.closeWindow();
      },
      onError: (msg) => {
        if (active) fail(msg);
      },
    });
    handlerRef.current = handler;

    const msgSub = DeviceEventEmitter.addListener('zhiyuReaderMessage', (raw: string) => {
      if (active) handler.handleMessage(raw);
    });
    const closeSub = DeviceEventEmitter.addListener('zhiyuReaderClosed', () => {
      if (!active) return;
      void handler.flush().then(() => {
        if (!active) return;
        if (excerptDraft) onAssistantExcerpt(excerptDraft);
        else close();
      });
    });

    const windowTitle = `${source.title || source.filename} · 知屿阅读`;
    NativeZhiyuReader.openWindow(windowTitle, initialUri).catch(() => {
      if (active) fail('无法打开独立阅读窗口');
    });

    return () => {
      active = false;
      handlerRef.current = null;
      msgSub.remove();
      closeSub.remove();
    };
  }, [initialUri, source, project, repo, onSync, onPreferencesSynced, onOpenSource, onAssistantExcerpt, session, close]);

  // Live appearance sync into open Android WebView (Windows receives updates from App)
  useEffect(() => {
    if (!initialUri || Platform.OS === 'windows') return;
    if (webRef.current) {
      const serialized = JSON.stringify({ type: 'appearance', appearance });
      webRef.current.injectJavaScript?.(
        `window.__zhiyuReceive&&window.__zhiyuReceive(${JSON.stringify(serialized)});true;`,
      );
    }
  }, [appearance, initialUri]);

  if (Platform.OS === 'windows' && NativeZhiyuReader) {
    if (error) {
      return (
        <View style={{ padding: 12 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${error}，返回项目`}
            onPress={close}
          >
            <Text>{error}，返回项目</Text>
          </Pressable>
        </View>
      );
    }
    return null;
  }

  // Android (or fallback if NativeZhiyuReader unavailable)
  const sendToWebView = (payload: Record<string, unknown>) => {
    const serialized = JSON.stringify(payload);
    webRef.current?.injectJavaScript?.(
      `window.__zhiyuReceive&&window.__zhiyuReceive(${JSON.stringify(serialized)});true;`,
    );
  };

  if (!handlerRef.current) {
    handlerRef.current = createReaderMessageHandler({
      source,
      project,
      repo,
      appearance: appearanceRef.current,
      sendToReader: sendToWebView,
      onSync,
      onPreferencesSynced,
      onOpenSource,
      excerptSession: session,
      onAssistantExcerpt: (draft) => {
        void handlerRef.current?.flush().then(() => onAssistantExcerpt(draft));
      },
      onExit: close,
      onError: fail,
    });
  }

  const exit = () => {
    void handlerRef.current?.flush().then(close);
  };

  const content = (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: nativeColors(appearance.style, appearance.theme).canvas }]}>
      {error ? (
        <Pressable accessibilityRole="button" onPress={exit}>
          <Text>{error}，返回项目</Text>
        </Pressable>
      ) : initialUri ? (
        <WebView
          {...({ ref: webRef } as object)}
          source={{ uri: initialUri }}
          allowFileAccess={false}
          originWhitelist={['https://reader.invalid', 'blob:https:']}
          onShouldStartLoadWithRequest={({ url }: { url: string }) =>
            url === 'about:blank'
            || url.startsWith('https://reader.invalid/')
            || url.startsWith('blob:https://reader.invalid/')}
          onError={() => fail('无法打开阅读器')}
          onMessage={({ nativeEvent }: { nativeEvent: { data: string } }) => handlerRef.current?.handleMessage(nativeEvent.data)}
        />
      ) : null}
    </View>
  );

  return Platform.OS === 'windows' ? content : <Modal visible onRequestClose={exit}>{content}</Modal>;
}
