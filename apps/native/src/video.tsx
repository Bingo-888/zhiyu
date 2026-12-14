import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useEvent, useVideoPlayer, VideoView } from 'react-native-video';
import { toByteArray } from 'base64-js';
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
import { material } from './storage';
import type { ThemeColors } from './theme';

type Source = Workspace['sources'][number];

export interface VideoPlayerProps {
  source: Source;
  project: string;
  repo: ProjectRepository;
  playlist: VideoPlaylistItem[];
  colors: ThemeColors;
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
      text += String.fromCharCode(((first & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
    } else if ((first & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const code = ((first & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
      text += String.fromCharCode(0xd800 + ((code - 0x10000) >> 10), 0xdc00 + ((code - 0x10000) & 0x3ff));
    } else {
      text += '�';
    }
  }
  return text;
}

/**
 * Android 视频播放器（react-native-video v7）：原生控件播放，倍速、选集、
 * 本地 SRT/VTT 外挂字幕与逐字稿，进度经统一仓储层回写并断点续播。
 */
export function VideoPlayer({ source, project, repo, playlist, colors, onSync, close, onOpenSource }: VideoPlayerProps) {
  const [uri, setUri] = useState('');
  const [error, setError] = useState('');
  const [hint, setHint] = useState('');
  const [rate, setRate] = useState(1);
  const [tracks, setTracks] = useState<LoadedTrack[]>([]);
  const [selected, setSelected] = useState(-1);
  const [position, setPosition] = useState(0);
  const [busy, setBusy] = useState(false);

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
    material('path', source.id)
      .then((value) => { if (active) setUri(value); })
      .catch(() => { if (active) setError('无法打开视频文件'); });
    return () => { active = false; };
  }, [source.id]);

  const selectedTrack = tracks[selected];
  const config = useMemo(
    () =>
      uri
        ? {
            uri,
            startPosition: resumeSeconds.current > 0 ? Math.round(resumeSeconds.current * 1000) : undefined,
            externalSubtitles: selectedTrack
              ? [{ uri: selectedTrack.uri, label: selectedTrack.label, type: selectedTrack.type, language: 'und' as const }]
              : undefined,
          }
        : { uri: '', initializeOnCreation: false },
    [uri, selectedTrack],
  );
  const player = useVideoPlayer(config, (p) => {
    p.progressUpdateInterval = 1000;
    p.rate = rateRef.current;
    p.play();
  });

  function persist(position: number, dur: number) {
    if (!Number.isFinite(position) || position < 0) return;
    lastSaved.current = position;
    writes.current = writes.current
      .then(() => repo.progress(project, source.id, position, videoPercent(position, dur)))
      .then(() => syncRef.current?.())
      .catch(() => setError('播放进度保存失败'));
  }

  useEvent(player, 'onLoad', (data) => {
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
  useEvent(player, 'onError', () => {
    setError('无法播放此文件。请检查封装和编码，或尝试 H.264/AAC 的 MP4。');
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
    setError('');
    setHint('');
    let pickedKey = '';
    try {
      const key = 'sub-' + source.id + '-' + Date.now().toString(36);
      const picked = await material('pickTemp', key);
      if (!picked) return;
      pickedKey = key;
      const meta = JSON.parse(picked) as { filename: string; size: number };
      if (!meta.filename || !Number.isFinite(meta.size) || meta.size <= 0) throw new Error('字幕文件无效');
      if (meta.size > MAX_SUBTITLE_BYTES) {
        setError('字幕文件过大，无法加载');
        return;
      }
      const [text, trackUri] = await Promise.all([
        readSubtitleText(key, meta.size),
        material('tempPath', key),
      ]);
      const cues = parseSubtitles(text);
      if (!cues.length) {
        setError('字幕中没有可识别的 SRT 或 VTT 时间轴');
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
        setHint('字幕已加载，但保存失败，AI 助手暂时无法读取这份字幕。');
      }
    } catch {
      setError('字幕加载失败');
    } finally {
      if (pickedKey) void material('deleteTemp', pickedKey).catch(() => {});
      setBusy(false);
    }
  }

  const ink = { color: colors.ink };
  function button(text: string, press: () => void, active = false, label = text) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={press}
        accessibilityState={{ selected: active }}
        style={{
          minHeight: 44,
          justifyContent: 'center',
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: colors.line,
          backgroundColor: active ? colors.selected : colors.surface,
        }}
      >
        <Text style={{ color: colors.accent }}>{text}</Text>
      </Pressable>
    );
  }

  const activeCue = selectedTrack ? activeCueAt(selectedTrack.cues, position) : null;

  return (
    <Modal visible onRequestClose={exit}>
      <View style={[styles.fill, { backgroundColor: colors.canvas }]}>
        <View style={styles.header}>
          {button('退出播放', exit)}
          <Text numberOfLines={1} style={[ink, styles.title]}>{source.title}</Text>
        </View>
        {!!error && (
          <Pressable accessibilityRole="button" accessibilityLabel={error + '，返回项目'} onPress={exit} style={styles.errorRow}>
            <Text style={{ color: colors.danger }}>{error}，返回项目</Text>
          </Pressable>
        )}
        <VideoView player={player} controls style={styles.video} />
        <ScrollView contentContainerStyle={styles.body}>
          <View style={styles.row}>
            {VIDEO_PLAYBACK_RATES.map((value) => (
              <View key={value}>{button(value + '×', () => changeRate(value), rate === value, '倍速 ' + value + '×')}</View>
            ))}
          </View>
          <View style={styles.row}>
            {button('后退 10 秒', () => seekBy(-10))}
            {button('前进 10 秒', () => seekBy(10))}
            {button(busy ? '正在加载字幕…' : '导入字幕', () => void importSubtitles())}
          </View>
          <View style={styles.row}>
            {button('关闭字幕', () => chooseTrack(-1), selected === -1, '关闭字幕')}
            {tracks.map((track, index) => (
              <View key={track.key}>
                {button(track.label, () => chooseTrack(index), selected === index, '字幕 ' + track.label)}
              </View>
            ))}
          </View>
          {activeCue && <Text style={[ink, styles.cueNow]}>{activeCue.text}</Text>}
          {!!hint && (
            <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>{hint}</Text>
          )}
          {playlist.length > 1 && (
            <>
              <Text style={[ink, styles.section]}>播放列表</Text>
              <View style={styles.row}>
                {playlist.map((item) => (
                  <View key={item.id}>
                    {button(item.title, () => {
                      if (item.id === source.id) return;
                      persist(positionRef.current, durationRef.current || player.duration);
                      void writes.current.then(() => onOpenSource(item.id));
                    }, item.id === source.id, item.title)}
                  </View>
                ))}
              </View>
            </>
          )}
          <Text style={[ink, styles.section]}>字幕与逐字稿</Text>
          {selectedTrack ? (
            selectedTrack.cues.map((cue, index) => (
              <View key={index}>
                {button(
                  timeLabel(cue.start) + '　' + cue.text.replaceAll('\n', ' '),
                  () => { player.seekTo(cue.start); persist(cue.start, durationRef.current); },
                  cue === activeCue,
                  '跳到 ' + timeLabel(cue.start),
                )}
              </View>
            ))
          ) : (
            <Text style={ink}>导入 SRT 或 VTT 字幕后，可以按时间点跳转。</Text>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  title: { flex: 1, fontSize: 17, fontWeight: '600' },
  errorRow: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  video: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000000' },
  body: { padding: 12, gap: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  section: { fontSize: 15, fontWeight: '600', marginTop: 6 },
  cueNow: { fontSize: 15 },
});
