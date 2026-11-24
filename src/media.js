import { timeLabel, readSubtitles, subtitleTranscript } from './subtitles.js';
import { get } from './store.js';
import { button, report, options } from './ui.js';

const videoTypes = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm',
  mov: 'video/quicktime', mkv: 'video/x-matroska', ogv: 'video/ogg',
};

export function kindOf(file) {
  const extension = file.name.split('.').at(-1).toLowerCase();
  if (extension in videoTypes || file.type.startsWith('video/')) return 'video';
  if (extension === 'pdf') return 'pdf';
  if (['epub', 'mobi', 'azw', 'azw3'].includes(extension)) return 'book';
  return null;
}

function addButtons(bar, descriptors) {
  for (const [label, handler, primary] of descriptors) {
    const control = button(label, primary ? 'primary' : 'small');
    control.addEventListener('click', event => {
      Promise.resolve().then(() => handler(event.currentTarget ?? control))
        .catch(error => {
          console.error('Command failed:', label, error);
          report(error);
        });
    });
    bar.append(control);
  }
}

export async function mountResource(container, resource, handlers, signal) {
  const file = await get('files', resource.id);
  if (signal.aborted) return;
  if (!file) throw new Error('找不到本地文件，请重新导入');
  if (resource.kind === 'video') return mountVideo(container, resource, file, handlers, signal);
  throw new Error('请使用阅读器打开此资料');
}

function mountVideo(container, resource, file, { update, study, transcribe }, signal) {
  const extension = file.name.split('.').at(-1).toLowerCase();
  const media = file.type ? file : file.slice(0, file.size, videoTypes[extension] || '');
  const url = URL.createObjectURL(media);
  const video = document.createElement('video');
  video.controls = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.setAttribute('aria-label', resource.title);
  const bar = document.createElement('div');
  bar.className = 'player-bar';
  bar.innerHTML = '<label class="field">倍速<select aria-label="播放倍速">'
    + options([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(rate => [rate, rate + '×']), resource.rate ?? 1)
    + '</select></label>';
  const panel = document.createElement('details');
  panel.className = 'surface padded';
  panel.innerHTML = '<summary>字幕与逐字稿</summary><div class="transcript"></div>';
  const transcript = panel.querySelector('.transcript');
  const initial = resource.cues ?? [];
  let cues = initial;
  let trackNode, trackUrl;
  let ready = false;
  let lastSaved = 0;
  function persist() {
    if (!ready) return;
    lastSaved = video.currentTime;
    update({ position: video.currentTime, duration: video.duration || 0, rate: video.playbackRate });
  }
  video.addEventListener('loadedmetadata', () => {
    ready = true;
    video.playbackRate = resource.rate || 1;
    if (Number.isFinite(resource.position) && resource.position < video.duration) video.currentTime = resource.position;
  }, { once: true });
  video.addEventListener('error', () => report(new Error('无法播放此文件。请检查封装和编码，或尝试 H.264/AAC 的 MP4。')));
  video.addEventListener('timeupdate', () => {
    if (Math.abs(video.currentTime - lastSaved) >= 4) persist();
  });
  for (const event of ['pause', 'seeked', 'ended', 'ratechange']) video.addEventListener(event, persist);
  bar.querySelector('select').addEventListener('change', event => { video.playbackRate = Number(event.target.value); });
  function captions() {
    trackNode?.remove();
    if (trackUrl) URL.revokeObjectURL(trackUrl);
    transcript.replaceChildren();
    if (!cues.length) {
      transcript.textContent = resource.transcript || '添加 SRT 或 VTT 字幕后，可以按时间点跳转。';
      return;
    }
    const vtt = seconds => {
      const hours = Math.floor(seconds / 3600);
      const whole = timeLabel(seconds % 3600);
      return String(hours).padStart(2, '0') + ':' + whole + '.' + String(Math.round(seconds * 1000) % 1000).padStart(3, '0');
    };
    trackUrl = URL.createObjectURL(new Blob(['WEBVTT\n\n' + cues.map(cue =>
      vtt(cue.start) + ' --> ' + vtt(cue.end) + '\n' + cue.text + '\n').join('\n')], { type: 'text/vtt' }));
    trackNode = document.createElement('track');
    trackNode.kind = 'subtitles';
    trackNode.label = '本地字幕';
    trackNode.srclang = 'und';
    trackNode.src = trackUrl;
    trackNode.default = true;
    video.append(trackNode);
    for (const cue of cues) {
      const line = document.createElement('button');
      line.type = 'button';
      line.textContent = timeLabel(cue.start) + '　' + cue.text;
      line.addEventListener('click', () => { video.currentTime = cue.start; });
      transcript.append(line);
    }
  }
  const subtitleInput = document.createElement('input');
  subtitleInput.type = 'file';
  subtitleInput.accept = '.srt,.vtt';
  subtitleInput.hidden = true;
  subtitleInput.addEventListener('change', async () => {
    try {
      const subtitle = subtitleInput.files[0];
      if (!subtitle) return;
      const loaded = readSubtitles(await subtitle.text());
      if (!loaded.length) throw new Error('字幕中没有可识别的 SRT 或 VTT 时间轴');
      cues = loaded;
      await update({ cues });
      if (!signal.aborted) { captions(); panel.open = true; }
    } catch (error) { report(error); }
    finally { subtitleInput.value = ''; }
  });
  addButtons(bar, [
    ['后退 10 秒', () => { video.currentTime = Math.max(0, video.currentTime - 10); }],
    ['前进 10 秒', () => { video.currentTime = Math.min(video.duration || 0, video.currentTime + 10); }],
    ['导入字幕', () => subtitleInput.click()],
    ['用 AI 学习', () => {
      const text = cues.length ? subtitleTranscript(cues) : resource.transcript;
      if (text) study(text, resource.title);
      else {
        video.pause();
        transcribe({ file, url, signal });
      }
    }, true],
  ]);
  video.src = url;
  container.append(video, bar, panel, subtitleInput);
  captions();
  signal.addEventListener('abort', () => {
    persist();
    ready = false;
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
    if (trackUrl) URL.revokeObjectURL(trackUrl);
  }, { once: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persist();
  }, { signal });
}
