import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useEvent, useVideoPlayer, VideoView } from 'react-native-video';
import { toByteArray } from 'base64-js';
import {
  space,
  styleTokens,
  typography,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import {
  activeCueAt,
  MAX_SUBTITLE_BYTES,
  parseSubtitles,
  timeLabel,
  videoPercent,
  VIDEO_PLAYBACK_RATES,
  type ProjectRepository,
  type SubtitleCue,
  type VideoPlaylistItem,
  type Workspace,
} from '@zhiyu/storage';
import { FeedbackPressable } from './feedback';
import type { NativeReaderAppearance } from './reader-bridge';
import { material } from './storage';
import { nativeColors } from './theme';
import { AppButton } from './ui';

type Source = Workspace['sources'][number];

export interface VideoPlayerProps {
  source: Source;
  project: string;
  repo: ProjectRepository;
  playlist: VideoPlaylistItem[];
  /** Effective appearance kept live by App while the player is open. */
  appearance: NativeReaderAppearance;
  onSync?: () => void;
  close: () => void;
  onOpenSource: (id: string) => void;
}

interface LoadedTrack {
  key: string;
  label: string;
  type: 'srt' | 'vtt';
  uri: string;
  cues: SubtitleCue[];
}

async function readSubtitleText(key: string, size: number): Promise<string> {
  const base64 = await material('readTemp', key, `0,${size}`);
  return decodeUtf8(toByteArray(base64));
}

/** Hermes 运行时缺少 TextDecoder 固化类型；字幕为 UTF-8 文本，手写解码足够。 */
function decodeUtf8(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length;) {
    const first = bytes[i++];
    if (first < 0x80) {
      text += String.fromCharCode(first);
    } else if ((first & 0xe0) === 0xc0 && i < bytes.length) {
      text += String.fromCharCode(((first & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if ((first & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      text += String.fromCharCode(
        ((first & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f),
      );
    } else if ((first & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const code =
        ((first & 0x07) << 18)
        | ((bytes[i++] & 0x3f) << 12)
        | ((bytes[i++] & 0x3f) << 6)
        | (bytes[i++] & 0x3f);
      text += String.fromCharCode(
        0xd800 + ((code - 0x10000) >> 10),
        0xdc00 + ((code - 0x10000) & 0x3ff),
      );
    } else {
      text += '�';
    }
  }
  return text;
}

/**
 * Android/Windows native video shell（Android 使用 react-native-video 原生播放，
 * Windows 由共享 WebView 阅读器承载）。原生播放、拖动、全屏与系统控件保持不变；
 * 外壳消费共享语义令牌，并在加载/失败时提供命名状态、重试与返回入口。
 */
export function VideoPlayer({
  source,
  project,
  repo,
  playlist,
  appearance,
  onSync,
  close,
  onOpenSource,
}: VideoPlayerProps) {
  const { width: measuredWidth } = useWindowDimensions();
  const appearanceStyle: DesignStyle = appearance.style;
  const motion: DesignMotion = appearance.reducedMotion ? 'reduced' : 'standard';
  const colors = nativeColors(appearanceStyle, appearance.theme);
  const tokens = styleTokens[appearanceStyle];
  const title = source.title?.trim() || source.filename?.trim() || '未命名资料';
  const [uri, setUri] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hint, setHint] = useState('');
  const [hintError, setHintError] = useState(false);
  const [rate, setRate] = useState(1);
  const [tracks, setTracks] = useState<LoadedTrack[]>([]);
  const [selected, setSelected] = useState(-1);
  const [position, setPosition] = useState(0);
  const [busy, setBusy] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  const rateRef = useRef(1);
  const positionRef = useRef(0);
  const durationRef = useRef(0);
  const resumeSeconds = useRef(Number(source.position) || 0);
  const lastSaved = useRef(-1);
  const ended = useRef(false);
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const tempKeys = useRef<string[]>([]);
  const syncRef = useRef(onSync);
  syncRef.current = onSync;

  useEffect(() => {
    let active = true;
    setLoading(true);
    material('path', source.id)
      .then((value) => {
        if (!active) return;
        if (!value) {
          setLoading(false);
          setError(`无法打开《${title}》：本地视频文件不可用。`);
          return;
        }
        setUri(value);
      })
      .catch(() => {
        if (!active) return;
        setLoading(false);
        setError(`无法打开《${title}》：找不到本地视频文件或文件不可读取。`);
      });
    return () => {
      active = false;
    };
  }, [source.id, title, retryToken]);

  const selectedTrack = tracks[selected];
  const config = useMemo(
    () =>
      uri
        ? {
            uri,
            startPosition: resumeSeconds.current > 0 ? Math.round(resumeSeconds.current * 1000) : undefined,
            externalSubtitles: selectedTrack
              ? [{
                  uri: selectedTrack.uri,
                  label: selectedTrack.label,
                  type: selectedTrack.type,
                  language: 'und' as const,
                }]
              : undefined,
          }
        : { uri: '', initializeOnCreation: false },
    [uri, selectedTrack],
  );
  const player = useVideoPlayer(config, (p) => {
    p.progressUpdateInterval = 1000;
    p.rate = rateRef.current;
    if (uri) p.play();
  });

  function persist(at: number, dur: number) {
    if (!Number.isFinite(at) || at < 0) return;
    lastSaved.current = at;
    writes.current = writes.current
      .then(() => repo.progress(project, source.id, at, videoPercent(at, dur)))
      .then(() => syncRef.current?.())
      .catch(() => setHint('播放进度保存失败，稍后会重试。'));
  }

  useEvent(player, 'onLoad', (data) => {
    setLoading(false);
    setError('');
    if (Number.isFinite(data.duration) && data.duration > 0) durationRef.current = data.duration;
    positionRef.current = data.currentTime;
    setPosition(data.currentTime);
  });
  useEvent(player, 'onProgress', (data) => {
    positionRef.current = data.currentTime;
    setPosition(data.currentTime);
    const dur = durationRef.current || player.duration;
    if (Math.abs(data.currentTime - lastSaved.current) >= 4) persist(data.currentTime, dur);
  });
  useEvent(player, 'onSeek', (seekTime) => {
    positionRef.current = seekTime;
    setPosition(seekTime);
    persist(seekTime, durationRef.current || player.duration);
  });
  useEvent(player, 'onEnd', () => {
    if (ended.current) return;
    ended.current = true;
    const dur = durationRef.current || player.duration;
    persist(dur, dur);
    const index = playlist.findIndex((item) => item.id === source.id);
    const next = index >= 0 ? playlist[index + 1] : undefined;
    if (next) void writes.current.then(() => onOpenSource(next.id));
  });
  useEvent(player, 'onError', (data) => {
    try { player.pause(); } catch { /* player may already be released */ }
    setLoading(false);
    const detail = (data as { error?: { message?: string } } | undefined)?.error?.message?.trim();
    const reason = detail && detail.length <= 160
      ? detail
      : '请检查封装和编码，或尝试 H.264/AAC 的 MP4。';
    setError(`无法播放《${title}》：${reason}`);
  });

  useEffect(() => {
    return () => {
      persist(positionRef.current, durationRef.current);
      for (const key of tempKeys.current) {
        void material('deleteTemp', key).catch(() => {});
      }
      tempKeys.current = [];
    };
    // 仅在卸载时补写最后一次进度
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const exit = () => {
    persist(positionRef.current, durationRef.current || player.duration);
    void writes.current.then(close);
  };

  function retryPlayback() {
    setError('');
    setHint('');
    setHintError(false);
    setLoading(true);
    if (uri) {
      resumeSeconds.current = positionRef.current || 0;
      void player.replaceSourceAsync(config)
        .then(() => {
          player.rate = rateRef.current;
          player.play();
        })
        .catch(() => {
          setLoading(false);
          setError(`无法播放《${title}》：重试后仍无法读取视频文件。`);
        });
      return;
    }
    setRetryToken((value) => value + 1);
  }

  function seekBy(delta: number) {
    const dur = durationRef.current || player.duration || Number.POSITIVE_INFINITY;
    const target = Math.min(dur, Math.max(0, (positionRef.current || player.currentTime) + delta));
    player.seekTo(target);
    persist(target, Number.isFinite(dur) ? dur : 0);
  }

  function changeRate(value: number) {
    setRate(value);
    rateRef.current = value;
    try { player.rate = value; } catch { /* 播放器尚未就绪时由 setup 补设 */ }
    persist(positionRef.current, durationRef.current || player.duration);
  }

  function chooseTrack(index: number) {
    resumeSeconds.current = positionRef.current || player.currentTime;
    setSelected(index);
  }

  async function importSubtitles() {
    if (busy) return;
    setBusy(true);
    setHint('');
    setHintError(false);
    let pickedKey = '';
    try {
      const key = 'sub-' + source.id + '-' + Date.now().toString(36);
      const picked = await material('pickTemp', key);
      if (!picked) return;
      pickedKey = key;
      const meta = JSON.parse(picked) as { filename: string; size: number };
      if (!meta.filename || !Number.isFinite(meta.size) || meta.size <= 0) {
        throw new Error('字幕文件无效');
      }
      if (meta.size > MAX_SUBTITLE_BYTES) {
        setHintError(true);
        setHint('字幕文件过大，无法加载。');
        return;
      }
      const [text, trackUri] = await Promise.all([
        readSubtitleText(key, meta.size),
        material('tempPath', key),
      ]);
      const cues = parseSubtitles(text);
      if (!cues.length) {
        setHintError(true);
        setHint('字幕中没有可识别的 SRT 或 VTT 时间轴。');
        return;
      }
      tempKeys.current.push(key);
      pickedKey = '';
      resumeSeconds.current = positionRef.current || player.currentTime;
      setTracks((previous) => [...previous, {
        key,
        label: meta.filename,
        type: /\.vtt$/i.test(meta.filename) ? 'vtt' : 'srt',
        uri: trackUri,
        cues,
      }]);
      setSelected(tracks.length);
      try {
        await repo.saveSourceSubtitles(project, source.id, cues);
        setHint('字幕已保存，AI 助手可以按时间点读取这份字幕。');
      } catch {
        setHintError(true);
        setHint('字幕已加载，但保存失败，AI 助手暂时无法读取这份字幕。');
      }
    } catch (cause) {
      setHintError(true);
      const detail = cause instanceof Error && cause.message ? `：${cause.message}` : '';
      setHint(`字幕加载失败${detail}`);
    } finally {
      if (pickedKey) void material('deleteTemp', pickedKey).catch(() => {});
      setBusy(false);
    }
  }

  function control(
    text: string,
    press: () => void,
    active = false,
    label = text,
    disabled = false,
  ) {
    return (
      <FeedbackPressable
        feedbackStyle={appearanceStyle}
        motion={motion}
        rippleColor={colors.ripple}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: active, disabled }}
        disabled={disabled}
        onPress={disabled ? undefined : press}
        style={[
          styles.control,
          {
            minHeight: tokens.density.minTarget,
            minWidth: tokens.density.minTarget,
            borderRadius: tokens.radii.control,
            borderColor: active ? colors.accent : colors.controlBorder,
            backgroundColor: active ? colors.accentSoft : colors.surface,
          },
        ]}
        contentStyle={styles.controlContent}
      >
        <Text
          style={[
            styles.controlText,
            { color: active ? colors.accent : colors.ink },
          ]}
        >
          {text}
        </Text>
      </FeedbackPressable>
    );
  }

  const wide = measuredWidth >= tokens.reader.dockedBreakpoint;
  const activeCue = selectedTrack ? activeCueAt(selectedTrack.cues, position) : null;
  const surface = {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderRadius: tokens.radii.card,
  };

  return (
    <Modal visible onRequestClose={exit}>
      <View style={[styles.fill, { backgroundColor: colors.canvas }]}>
        <View
          style={[
            styles.header,
            {
              backgroundColor: colors.surface,
              borderBottomColor: colors.line,
              padding: tokens.density.cardPadding,
              gap: space.sm,
            },
          ]}
        >
          {control('退出播放', exit, false, '退出播放')}
          <Text style={[styles.title, { color: colors.ink }]}>{title}</Text>
        </View>

        {!!error ? (
          <ScrollView contentContainerStyle={styles.errorScroll}>
            <View
              style={[
                styles.errorCard,
                {
                  backgroundColor: colors.dangerSoft,
                  borderColor: colors.danger,
                  borderRadius: tokens.radii.card,
                  padding: tokens.density.cardPadding,
                  gap: space.sm,
                },
              ]}
            >
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
                style={[styles.errorTitle, { color: colors.danger }]}
              >
                视频播放失败
              </Text>
              <Text style={[styles.body, { color: colors.ink }]}>{error}</Text>
              <View style={styles.row}>
                <AppButton
                  label="重试播放"
                  variant="primary"
                  onPress={retryPlayback}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
                <AppButton
                  label="返回项目"
                  onPress={exit}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
              </View>
            </View>
          </ScrollView>
        ) : loading ? (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel={`正在打开《${title}》`}
            style={[styles.loading, { gap: space.sm, padding: tokens.density.cardPadding }]}
          >
            <ActivityIndicator color={colors.accent} />
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.body, { color: colors.inkSecondary, textAlign: 'center' }]}
            >
              正在打开《{title}》…
            </Text>
          </View>
        ) : (
          <View style={[styles.fill, wide && styles.wideLayout]}>
            <View style={[styles.videoPane, wide && styles.videoPaneWide]}>
              <VideoView player={player} controls style={styles.video} />
            </View>
            <ScrollView
              style={[styles.fill, wide && styles.sidePane]}
              contentContainerStyle={[
                styles.bodyScroll,
                {
                  padding: tokens.density.cardPadding,
                  gap: space.sm,
                  backgroundColor: colors.canvas,
                },
              ]}
            >
              <View style={styles.row}>
                <Text style={[styles.section, { color: colors.inkSecondary }]}>播放倍速</Text>
                {VIDEO_PLAYBACK_RATES.map((value) => (
                  <View key={value}>
                    {control(
                      value + '×',
                      () => changeRate(value),
                      rate === value,
                      '倍速 ' + value + '×',
                    )}
                  </View>
                ))}
              </View>
              <View style={styles.row}>
                {control('后退 10 秒', () => seekBy(-10))}
                {control('前进 10 秒', () => seekBy(10))}
                {control(
                  busy ? '正在加载字幕…' : '导入字幕',
                  () => void importSubtitles(),
                  false,
                  busy ? '正在加载字幕…' : '导入字幕',
                  busy,
                )}
              </View>
              <View style={styles.row}>
                {control('关闭字幕', () => chooseTrack(-1), selected === -1, '关闭字幕')}
                {tracks.map((track, index) => (
                  <View key={track.key}>
                    {control(
                      track.label,
                      () => chooseTrack(index),
                      selected === index,
                      '字幕 ' + track.label,
                    )}
                  </View>
                ))}
              </View>
              {activeCue && (
                <View
                  style={[
                    styles.activeCue,
                    {
                      backgroundColor: colors.accentSoft,
                      borderColor: colors.accent,
                      borderRadius: tokens.radii.inset,
                      padding: space.sm,
                    },
                  ]}
                >
                  <Text style={[styles.body, { color: colors.ink }]}>{activeCue.text}</Text>
                </View>
              )}
              {!!hint && (
                <Text
                  accessibilityLiveRegion="polite"
                  accessibilityRole={hintError ? 'alert' : undefined}
                  style={[
                    styles.body,
                    { color: hintError ? colors.danger : colors.inkSecondary },
                  ]}
                >
                  {hint}
                </Text>
              )}
              {playlist.length > 1 && (
                <View
                  style={[
                    styles.sectionCard,
                    surface,
                    { padding: space.sm, borderRadius: tokens.radii.inset, gap: space.xs },
                  ]}
                >
                  <Text style={[styles.section, { color: colors.ink }]}>播放列表</Text>
                  <View style={styles.row}>
                    {playlist.map((item) => (
                      <View key={item.id}>
                        {control(
                          item.title,
                          () => {
                            if (item.id === source.id) return;
                            persist(positionRef.current, durationRef.current || player.duration);
                            void writes.current.then(() => onOpenSource(item.id));
                          },
                          item.id === source.id,
                          item.title,
                        )}
                      </View>
                    ))}
                  </View>
                </View>
              )}
              <View
                style={[
                  styles.sectionCard,
                  surface,
                  { padding: space.sm, borderRadius: tokens.radii.inset, gap: space.xs },
                ]}
              >
                <Text style={[styles.section, { color: colors.ink }]}>字幕与逐字稿</Text>
                {selectedTrack ? (
                  selectedTrack.cues.map((cue, index) => (
                    <View key={`${selectedTrack.key}-${index}`}>
                      {control(
                        timeLabel(cue.start) + '　' + cue.text.replaceAll('\n', ' '),
                        () => {
                          player.seekTo(cue.start);
                          persist(cue.start, durationRef.current);
                        },
                        cue === activeCue,
                        '跳到 ' + timeLabel(cue.start),
                      )}
                    </View>
                  ))
                ) : (
                  <Text style={[styles.body, { color: colors.inkSecondary }]}>
                    导入 SRT 或 VTT 字幕后，可以按时间点跳转。
                  </Text>
                )}
              </View>
            </ScrollView>
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: {
    flex: 1,
    minWidth: 120,
    fontSize: typography.cardTitle.size,
    lineHeight: typography.cardTitle.lineHeight,
    fontWeight: '600',
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorScroll: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: space.lg,
  },
  errorCard: { borderWidth: 1 },
  errorTitle: {
    fontSize: typography.section.size,
    lineHeight: typography.section.lineHeight,
    fontWeight: '600',
  },
  body: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.xs,
    minWidth: 0,
  },
  control: {
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderWidth: 1,
    flexShrink: 1,
    maxWidth: '100%',
  },
  controlContent: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 0,
  },
  controlText: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
    textAlign: 'center',
    flexShrink: 1,
  },
  wideLayout: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  videoPane: {
    width: '100%',
  },
  videoPaneWide: {
    flex: 1,
    width: 'auto',
    minWidth: 0,
    justifyContent: 'center',
  },
  video: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#000000',
  },
  sidePane: {
    borderLeftWidth: StyleSheet.hairlineWidth,
  },
  bodyScroll: {
    paddingBottom: space.xxl,
  },
  activeCue: { borderWidth: 1 },
  sectionCard: {
    borderWidth: StyleSheet.hairlineWidth,
    minWidth: 0,
  },
  section: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
});
