import { transcribe } from './provider.js';
import { timeLabel } from './subtitles.js';

const MAX_DIRECT = 24 * 1024 * 1024;
const directFormats = new Set(['mp4', 'm4v', 'webm']);

function eventOnce(target, event, signal, failEvent = 'error') {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const scope = new AbortController();
    const options = { once: true, signal: scope.signal };
    const finish = callback => value => {
      scope.abort();
      callback(value);
    };
    target.addEventListener(event, finish(resolve), options);
    target.addEventListener(failEvent, finish(() => reject(new Error('无法读取视频音轨'))), options);
    signal.addEventListener('abort', finish(() => reject(signal.reason)), options);
  });
}

async function recordPart(video, stream, mime, signal, progress) {
  const recorder = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 64000 });
  const chunks = [];
  const completed = eventOnce(recorder, 'stop', signal);
  const chunkEnd = video.currentTime + 480;
  function stop() {
    if (recorder.state !== 'inactive') recorder.stop();
    video.pause();
  }
  const scope = new AbortController();
  const options = { signal: scope.signal };
  recorder.addEventListener('dataavailable', event => {
    if (event.data.size) chunks.push(event.data);
  });
  video.addEventListener('ended', stop, options);
  video.addEventListener('timeupdate', () => {
    progress(video.currentTime, video.duration);
    if (video.currentTime >= chunkEnd) stop();
  }, options);
  video.addEventListener('error', stop, options);
  signal.addEventListener('abort', stop, options);
  recorder.start();
  try {
    await Promise.all([video.play(), completed]);
    if (video.error) throw new Error('播放音轨失败');
    const extension = mime.startsWith('audio/mp4') ? '.mp4' : '.webm';
    return new File(chunks, 'zhiyu-audio' + extension, { type: mime });
  } finally {
    stop();
    scope.abort();
  }
}

export async function transcribeVideo(profile, { file, url, signal }, status) {
  const extension = file.name.split('.').at(-1).toLowerCase();
  if (file.size <= MAX_DIRECT && directFormats.has(extension)) {
    status('正在上传视频并转写…');
    const type = extension === 'webm' ? 'video/webm' : 'video/mp4';
    return transcribe(profile, new File([file], 'zhiyu-video.' + (extension === 'webm' ? 'webm' : 'mp4'), { type }));
  }
  if (typeof AudioContext === 'undefined' || typeof MediaRecorder === 'undefined') {
    throw new Error('当前设备无法提取音轨。请添加 SRT/VTT 或转写文件。');
  }
  const mime = ['audio/webm;codecs=opus', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
  if (!mime) throw new Error('当前设备没有可用的音频编码器');
  const audio = new AudioContext();
  const video = document.createElement('video');
  video.playsInline = true;
  try {
    const resume = audio.resume();
    const ready = eventOnce(video, 'loadedmetadata', signal);
    video.src = url;
    await Promise.all([resume, ready]);
    if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error('无法识别视频时长');
    video.playbackRate = 1.5;
    const destination = audio.createMediaStreamDestination();
    const node = audio.createMediaElementSource(video);
    node.connect(destination);
    const parts = [];
    while (!video.ended) {
      signal.throwIfAborted();
      const at = video.currentTime;
      const clip = await recordPart(video, destination.stream, mime, signal, (time, end) => {
        status('正在提取音轨 ' + timeLabel(time) + ' / ' + timeLabel(end) + '，请停留在此页面');
      });
      if (video.currentTime <= at || !clip.size) throw new Error('未能提取到音轨');
      status('正在转写 ' + timeLabel(at) + ' 起的音轨…');
      parts.push('[' + timeLabel(at) + '] ' + await transcribe(profile, clip));
    }
    return parts.join('\n\n');
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    await audio.close();
  }
}
