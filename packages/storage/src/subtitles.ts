/**
 * 本地 SRT/VTT 字幕的共享解析与轨道生成逻辑。
 * Web 与 Windows WebView2 播放器把 cues 转回 VTT `<track>`；
 * Android 播放器用同一份 cues 渲染字幕轨与逐字稿列表。
 */
export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

export const VIDEO_PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export type PlaybackRate = (typeof VIDEO_PLAYBACK_RATES)[number];

const TIMING = /^([\d:]+[.,]\d{3})\s+-->\s+([\d:]+[.,]\d{3})(?:\s.*)?$/;

function absolute(value: string): number {
  return value.split(':').reduce((total, part) => total * 60 + Number(part.replace(',', '.')), 0);
}

export function parseSubtitles(raw: string): SubtitleCue[] {
  const source = String(raw).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const cues: SubtitleCue[] = [];
  for (const block of source.trim().split(/\n[\t ]*\n/)) {
    const lines = block.split('\n').map((line) => line.trim());
    if (/^(NOTE|STYLE|REGION)(\s|$)/.test(lines[0] ?? '')) continue;
    const at = lines.findIndex((line) => TIMING.test(line));
    if (at === -1) continue;
    const match = lines[at].match(TIMING);
    if (!match) continue;
    const start = absolute(match[1]);
    const end = absolute(match[2]);
    const text = lines.slice(at + 1).join('\n').replace(/<[^>]+>/g, '').trim();
    if (!text || !(end > start)) continue;
    cues.push({ start, end, text });
  }
  return cues.sort((a, b) => a.start - b.start);
}

function vttTimestamp(seconds: number): string {
  const total = Math.round(Math.max(0, seconds || 0) * 1000);
  const pad = (part: number, width = 2) => String(part).padStart(width, '0');
  const hours = Math.floor(total / 3600000);
  const minutes = Math.floor(total / 60000) % 60;
  const secs = Math.floor(total / 1000) % 60;
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}.${pad(total % 1000, 3)}`;
}

export function cuesToVtt(cues: readonly SubtitleCue[]): string {
  return (
    'WEBVTT\n\n' +
    cues.map((cue) => `${vttTimestamp(cue.start)} --> ${vttTimestamp(cue.end)}\n${cue.text}\n`).join('\n')
  );
}

export function activeCueAt(cues: readonly SubtitleCue[], at: number): SubtitleCue | null {
  return cues.find((cue) => at >= cue.start && at < cue.end) ?? null;
}

/** 当前播放位置占总时长的百分比，夹取在 0–100 之间；时长未知时为 0。 */
export function videoPercent(position: number, duration: number): number {
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return 0;
  return Math.min(100, Math.max(0, (position / duration) * 100));
}

export function timeLabel(seconds: number): string {
  const value = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor(value / 60) % 60;
  const pad = (part: number) => String(part).padStart(2, '0');
  return (hours ? hours + ':' : '') + pad(minutes) + ':' + pad(value % 60);
}

export function subtitleTranscript(cues: readonly SubtitleCue[]): string {
  return cues.map((cue) => '[' + timeLabel(cue.start) + '] ' + cue.text.replaceAll('\n', ' ')).join('\n');
}
