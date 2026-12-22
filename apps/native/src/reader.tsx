import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, DeviceEventEmitter, Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { space, typography } from '@zhiyu/design';
import { normalizeReaderStore, type ProjectRepository, type ReaderPreferencesStore, type VideoPlaylistItem, type Workspace } from '@zhiyu/storage';
import NativeZhiyuReader from '../specs/NativeZhiyuReader';
import { buildReaderHashPayload, createReaderMessageHandler, type NativeReaderAppearance } from './reader-bridge';
import { nativeColors } from './theme';
import { AppButton, AppModal } from './ui';

type Source = Workspace['sources'][number];

let openSequence = 0;
let activeNativeWindowOwner: symbol | null = null;

export function Reader({
  source,
  repo,
  project,
  appearance,
  preferencesStore,
  playlist,
  focusAnnotationId,
  windowWidth,
  windowHeight,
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
  focusAnnotationId?: string;
  windowWidth: number;
  windowHeight: number;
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
  const [session, setSession] = useState(() => String(++openSequence));
  const [initialUri, setInitialUri] = useState('');
  const handlerRef = useRef<ReturnType<typeof createReaderMessageHandler> | null>(null);
  const colors = nativeColors(appearance.style, appearance.theme);
  const motion = appearance.reducedMotion ? 'reduced' : 'standard';
  const title = source.title || source.filename || '未命名资料';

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
      + encodeURIComponent(
        buildReaderHashPayload(source, resolvedStore, appearanceRef.current, playlist, focusAnnotationId),
      ),
    );
  }, [resolvedStore, initialUri, source, playlist, focusAnnotationId, session]);

  // Windows independent native reader window path
  useEffect(() => {
    if (Platform.OS !== 'windows' || !initialUri || !NativeZhiyuReader) return;
    let active = true;
    let excerptDraft: string | undefined;
    const owner = Symbol('native-reader-window');
    activeNativeWindowOwner = owner;
    const handler = createReaderMessageHandler({
      source,
      project,
      repo,
      appearance: () => appearanceRef.current,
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
      if (activeNativeWindowOwner === owner) activeNativeWindowOwner = null;
      void handler.flush().then(() => {
        if (!active) return;
        if (excerptDraft) onAssistantExcerpt(excerptDraft);
        else close();
      });
    });

    const windowTitle = `${source.title || source.filename} · 知屿阅读`;
    NativeZhiyuReader.openWindow(windowTitle, initialUri).then(
      (opened) => {
        if (!active) {
          // 只回收自己仍持有的窗口；新 Reader 已接管复用的原生窗口时不得误关。
          if (opened && activeNativeWindowOwner === owner) {
            activeNativeWindowOwner = null;
            NativeZhiyuReader?.closeWindow();
          }
          return;
        }
        if (!opened) {
          if (activeNativeWindowOwner === owner) activeNativeWindowOwner = null;
          fail('无法打开独立阅读窗口');
        }
      },
      () => {
        if (active) {
          if (activeNativeWindowOwner === owner) activeNativeWindowOwner = null;
          fail('无法打开独立阅读窗口');
        }
      },
    );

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

  const exit = () => {
    const finish = () => {
      close();
      if (Platform.OS === 'windows' && NativeZhiyuReader) {
        try {
          NativeZhiyuReader.closeWindow();
        } catch {
          // 宿主已经退出；若独立窗口仍在，原生卸载路径也会回收它。
        }
      }
    };
    if (handlerRef.current) void handlerRef.current.flush().then(finish);
    else finish();
  };
  const requestBack = () => {
    if (!webRef.current?.injectJavaScript) {
      exit();
      return;
    }
    webRef.current.injectJavaScript(
      `(function(){if(window.__zhiyuHandleBack){window.__zhiyuHandleBack();}`
        + `else if(window.ReactNativeWebView){window.ReactNativeWebView.postMessage(JSON.stringify({type:'exit',exit:true}));}})();true;`,
    );
  };
  const retry = () => {
    fail('');
    setInitialUri('');
    handlerRef.current = null;
    setSession(String(++openSequence));
  };
  const hostModal = (
    <AppModal
      visible
      title={error ? `无法打开《${title}》` : `正在打开《${title}》`}
      onRequestClose={exit}
      appearanceStyle={appearance.style}
      motion={motion}
      theme={appearance.theme}
      colors={colors}
      windowWidth={windowWidth}
      windowHeight={windowHeight}
      actions={
        error ? (
          <>
            <AppButton
              label="返回项目"
              onPress={exit}
              appearanceStyle={appearance.style}
              motion={motion}
              colors={colors}
            />
            <AppButton
              label="重试"
              variant="primary"
              onPress={retry}
              appearanceStyle={appearance.style}
              motion={motion}
              colors={colors}
            />
          </>
        ) : (
          <AppButton
            label="返回项目"
            variant="text"
            onPress={exit}
            appearanceStyle={appearance.style}
            motion={motion}
            colors={colors}
          />
        )
      }
    >
      {error ? (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
          style={[styles.hostMessage, { color: colors.ink }]}
        >
          {error}
        </Text>
      ) : (
        <View style={[styles.hostContent, { backgroundColor: colors.inset }]}>
          <ActivityIndicator color={colors.accent} />
          <Text style={[styles.hostMessage, { color: colors.inkSecondary }]}>
            正在准备阅读器并读取本地资料…
          </Text>
        </View>
      )}
    </AppModal>
  );

  if (error || !initialUri) return hostModal;
  if (Platform.OS === 'windows' && NativeZhiyuReader) return null;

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
      appearance: () => appearanceRef.current,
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

  const content = (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.canvas }]}>
      <WebView
        key={session}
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
    </View>
  );

  return Platform.OS === 'windows' ? content : <Modal visible onRequestClose={requestBack}>{content}</Modal>;
}

const styles = StyleSheet.create({
  hostContent: {
    alignItems: 'center',
    gap: space.sm,
    padding: space.md,
  },
  hostMessage: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    textAlign: 'center',
  },
});
