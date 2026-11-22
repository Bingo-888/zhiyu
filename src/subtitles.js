export function readSubtitles(raw) {
  const source = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = source.trim().split(/\n[\t ]*\n/);
  const cues = [];
  const timing = /^([\d:]+[.,]\d{3})\s+-->\s+([\d:]+[.,]\d{3})(?:\s.*)?$/;
  const absolute = value => value.split(':').reduce((total, part) => total * 60 + Number(part.replace(',', '.')), 0);
  for (const block of blocks) {
    const lines = block.split('\n').map(line => line.trim());
    if (/^(NOTE|STYLE|REGION)(\s|$)/.test(lines[0])) continue;
    const at = lines.findIndex(line => timing.test(line));
    if (at === -1) continue;
    const [, start, end] = lines[at].match(timing);
    const text = lines.slice(at + 1).join('\n').replace(/<[^>]+>/g, '').trim();
    if (!text || absolute(end) <= absolute(start)) continue;
    cues.push({ start: absolute(start), end: absolute(end), text });
  }
  return cues.sort((a, b) => a.start - b.start);
}

export function timeLabel(seconds) {
  const value = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor(value / 60) % 60;
  const pad = part => String(part).padStart(2, '0');
  return (hours ? hours + ':' : '') + pad(minutes) + ':' + pad(value % 60);
}

export const subtitleTranscript = cues => cues.map(cue =>
  '[' + timeLabel(cue.start) + '] ' + cue.text.replaceAll('\n', ' ')).join('\n');
