import { timeLabel, readSubtitles, subtitleTranscript } from './subtitles.js';
import { get } from './store.js';
import { onAppearanceChange } from './appearance.js';
import { button, notice, report, options } from './ui.js';
import {
  READER_FONTS, READER_FONT_SIZE, READER_MODES, normalizeReaderPreferences, readerStyleText,
} from './reader-preferences.js';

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

function chapterList(toc, indent = 0) {
  return (toc ?? []).flatMap(item => [
    { ...item, label: '　'.repeat(indent) + (item.label || item.title || '未命名章节') },
    ...chapterList(item.subitems ?? item.items, indent + 1),
  ]);
}

export async function mountResource(container, resource, handlers, signal) {
  const file = await get('files', resource.id);
  if (signal.aborted) return;
  if (!file) throw new Error('找不到本地文件，请重新导入');
  if (resource.kind === 'video') return mountVideo(container, resource, file, handlers, signal);
  if (resource.kind === 'pdf') return mountPdf(container, resource, file, handlers, signal);
  return mountBook(container, resource, file, handlers, signal);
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

const READER_COLOR_FALLBACKS = Object.freeze({
  paper: '#ffffff',
  ink: '#141c17',
  link: '#4f378b',
  selectionBg: '#eaddff',
  selectionInk: '#21005d',
});
const READER_COLOR_FALLBACKS_DARK = Object.freeze({
  paper: '#141218',
  ink: '#e6e0e9',
  link: '#d0bcff',
  selectionBg: '#4a4458',
  selectionInk: '#e6e0e9',
});

function readerColorTokens() {
  const root = typeof document === 'undefined' ? null : document.documentElement;
  const mode = root?.dataset?.mode === 'dark' ? 'dark' : 'light';
  const fallback = mode === 'dark' ? READER_COLOR_FALLBACKS_DARK : READER_COLOR_FALLBACKS;
  if (typeof getComputedStyle !== 'function' || !root) return { ...fallback, colorScheme: mode };
  const style = getComputedStyle(root);
  const read = name => style.getPropertyValue(name).trim();
  return {
    paper: read('--reader-paper') || fallback.paper,
    ink: read('--reader-paper-ink') || fallback.ink,
    link: read('--reader-link') || fallback.link,
    selectionBg: read('--reader-selection-bg') || fallback.selectionBg,
    selectionInk: read('--reader-selection-ink') || fallback.selectionInk,
    colorScheme: mode,
  };
}

async function mountBook(container, resource, file, { update, study, reader }, signal) {
  await import('../vendor/foliate/view.js');
  if (signal.aborted) return;
  let preferences = normalizeReaderPreferences(reader?.preferences);
  let customized = Boolean(reader?.customized);
  let saveQueue = Promise.resolve();
  const bar = document.createElement('div');
  bar.className = 'player-bar book-controls';
  bar.innerHTML = '<div class="reader-control-row reader-control-primary">'
    + '<select class="chapters" aria-label="章节目录"></select>'
    + '<span class="reader-location muted smaller" aria-live="polite"></span>'
    + '<div class="reader-turn"><button type="button" class="button small" data-turn="-1">上一页</button>'
    + '<button type="button" class="button small" data-turn="1">下一页</button></div></div>'
    + '<div class="reader-control-row reader-appearance">'
    + '<div class="segmented" role="group" aria-label="阅读方式">'
    + READER_MODES.map(([id, label]) => '<button type="button" class="button small" data-reading-mode="'
      + id + '" aria-label="' + label + '" aria-pressed="false">' + (id === 'paginated' ? '分页' : '滚动')
      + '</button>').join('') + '</div>'
    + '<label class="reader-font-field">字体<select class="reader-font" aria-label="阅读字体">'
    + options(READER_FONTS.map(font => [font.id, font.label]), preferences.fontFamily) + '</select></label>'
    + '<div class="font-stepper" role="group" aria-label="字号">'
    + '<button type="button" class="button small" data-font-size="-1" aria-label="缩小字号">−</button>'
    + '<output class="reader-font-size" aria-label="当前字号"></output>'
    + '<button type="button" class="button small" data-font-size="1" aria-label="增大字号">＋</button></div>'
    + '<details class="reader-more"><summary class="button small">更多</summary>'
    + '<div class="reader-more-panel"><p class="reader-scope muted smaller" aria-live="polite"></p>'
    + '<div class="actions"><button type="button" class="button small" data-reader-reset>跟随全局</button>'
    + '<button type="button" class="button small" data-reader-global>设为全局默认</button></div>'
    + '<div class="actions reader-ai-actions"><button type="button" class="button small" data-reader-excerpt>'
    + '总结摘录</button><button type="button" class="button primary small" data-reader-chapter>用 AI 学习本章</button>'
    + '</div></div></details></div>';
  const select = bar.querySelector('.chapters');
  const location = bar.querySelector('.reader-location');
  const fontSelect = bar.querySelector('.reader-font');
  const fontSizeOutput = bar.querySelector('.reader-font-size');
  const scope = bar.querySelector('.reader-scope');
  const resetButton = bar.querySelector('[data-reader-reset]');
  const modeButtons = [...bar.querySelectorAll('[data-reading-mode]')];
  const turnButtons = [...bar.querySelectorAll('[data-turn]')];
  const sizeButtons = [...bar.querySelectorAll('[data-font-size]')];
  const readerElement = document.createElement('div');
  readerElement.className = 'reader book-reader';
  const view = document.createElement('foliate-view');
  readerElement.append(view);
  container.append(bar, readerElement);
  let opened = false;
  let chapter = 0;
  let highlight = '';
  let rendererReady = false;
  let interactive = false;
  let fixedLayout = false;
  const captureSelection = doc => {
    highlight = doc.getSelection()?.toString().trim() || '';
  };
  view.addEventListener('load', event => {
    const { doc } = event.detail;
    doc.addEventListener('selectionchange', () => captureSelection(doc));
  });
  view.addEventListener('external-link', event => event.preventDefault());
  view.addEventListener('relocate', ({ detail }) => {
    chapter = detail.section?.current ?? view.renderer.getContents()[0]?.index ?? chapter;
    const fraction = Number.isFinite(detail.fraction) ? Math.round(detail.fraction * 100) : 0;
    location.textContent = fraction + '%';
    if (detail.tocItem?.href && select.querySelectorAll('option').length) {
      const option = [...select.options].find(item => item.value === detail.tocItem.href);
      if (option) select.value = option.value;
    } else if ([...select.options].some(option => option.value === String(chapter))) {
      select.value = String(chapter);
    }
    if (detail.cfi) update({ position: detail.cfi, percent: fraction });
  });
  function syncControls() {
    fontSelect.value = preferences.fontFamily;
    fontSizeOutput.value = preferences.fontSize + ' px';
    fontSizeOutput.textContent = preferences.fontSize + ' px';
    fontSizeOutput.setAttribute('aria-label', '当前字号 ' + preferences.fontSize + ' 像素');
    for (const button of modeButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.readingMode === preferences.mode));
    }
    const scrolling = preferences.mode === 'scroll';
    turnButtons[0].textContent = scrolling ? '上一章' : '上一页';
    turnButtons[0].setAttribute('aria-label', scrolling ? '上一章' : '上一页');
    turnButtons[1].textContent = scrolling ? '下一章' : '下一页';
    turnButtons[1].setAttribute('aria-label', scrolling ? '下一章' : '下一页');
    select.disabled = !interactive;
    turnButtons.forEach(button => { button.disabled = !interactive; });
    fontSelect.disabled = !interactive || fixedLayout;
    modeButtons.forEach(button => { button.disabled = !interactive || fixedLayout; });
    sizeButtons[0].disabled = !interactive || fixedLayout || preferences.fontSize <= READER_FONT_SIZE.min;
    sizeButtons[1].disabled = !interactive || fixedLayout || preferences.fontSize >= READER_FONT_SIZE.max;
    scope.textContent = fixedLayout
      ? '固定版式书籍保留原页面布局，不能调整字体或阅读方式。'
      : customized ? '本书使用独立设置。' : '本书跟随全局阅读设置。';
    resetButton.disabled = !customized;
  }
  syncControls();
  function applyStyle() {
    if (rendererReady && !view.isFixedLayout) {
      view.renderer.setStyles?.(readerStyleText(preferences, readerColorTokens()));
    }
  }
  const stopAppearance = onAppearanceChange(() => {
    if (rendererReady && !view.isFixedLayout) applyStyle();
  });
  signal.addEventListener('abort', stopAppearance, { once: true });
  function queueSave(next) {
    customized = true;
    syncControls();
    if (!reader?.save) return;
    saveQueue = saveQueue.then(() => reader.save(next)).then(saved => {
      if (!saved) return;
      preferences = normalizeReaderPreferences(saved);
      syncControls();
    }).catch(report);
  }
  function changeAppearance(changes) {
    preferences = normalizeReaderPreferences({ ...preferences, ...changes });
    applyStyle();
    queueSave(preferences);
  }
  function changeMode(mode) {
    if (mode === preferences.mode || !rendererReady || view.isFixedLayout) return;
    preferences = normalizeReaderPreferences({ ...preferences, mode });
    view.renderer.setAttribute('flow', mode === 'scroll' ? 'scrolled' : 'paginated');
    syncControls();
    queueSave(preferences);
  }
  bar.addEventListener('click', event => {
    const mode = event.target.closest('[data-reading-mode]')?.dataset.readingMode;
    const size = event.target.closest('[data-font-size]')?.dataset.fontSize;
    const turn = event.target.closest('[data-turn]')?.dataset.turn;
    if (mode) changeMode(mode);
    else if (size) {
      changeAppearance({
        fontSize: Math.min(READER_FONT_SIZE.max, Math.max(READER_FONT_SIZE.min,
          preferences.fontSize + Number(size) * READER_FONT_SIZE.step)),
      });
    } else if (turn) {
      const action = Number(turn) < 0
        ? (preferences.mode === 'scroll' ? view.renderer.prevSection() : view.prev())
        : (preferences.mode === 'scroll' ? view.renderer.nextSection() : view.next());
      Promise.resolve(action).catch(report);
    } else if (event.target.closest('[data-reader-excerpt]')) {
      Promise.resolve().then(() => excerpt(true)).catch(report);
    } else if (event.target.closest('[data-reader-chapter]')) {
      Promise.resolve().then(() => excerpt(false)).catch(report);
    } else if (event.target.closest('[data-reader-reset]')) {
      if (!reader?.reset) return;
      saveQueue = saveQueue.then(() => reader.reset()).then(saved => {
        if (!saved) return;
        preferences = normalizeReaderPreferences(saved);
        customized = false;
        view.renderer.setAttribute('flow', preferences.mode === 'scroll' ? 'scrolled' : 'paginated');
        applyStyle();
        syncControls();
      }).catch(report);
    } else if (event.target.closest('[data-reader-global]')) {
      if (!reader?.makeGlobal) return;
      saveQueue = saveQueue.then(() => reader.makeGlobal(preferences)).then(saved => {
        if (!saved) return;
        preferences = normalizeReaderPreferences(saved);
        customized = false;
        syncControls();
        notice('已设为所有电子书的全局阅读默认');
      }).catch(report);
    }
  });
  fontSelect.addEventListener('change', () => changeAppearance({ fontFamily: fontSelect.value }));
  const close = () => {
    if (opened) view.close();
    view.book?.destroy?.();
  };
  signal.addEventListener('abort', close, { once: true });
  await view.open(file);
  opened = true;
  if (signal.aborted) { close(); return; }
  const chapters = chapterList(view.book.toc);
  select.innerHTML = chapters.length
    ? options(chapters.map(item => [item.href, item.label]))
    : options(view.book.sections.map((_, index) => [index, '第 ' + (index + 1) + ' 节']));
  select.addEventListener('change', () => view.goTo(chapters.length ? select.value : Number(select.value)).catch(report));
  async function excerpt(selectionOnly) {
    if (selectionOnly) {
      if (!highlight) throw new Error('请先在书页中选中文字');
      study(highlight, resource.title + ' · 摘录');
      return;
    }
    const doc = await view.book.sections[chapter]?.createDocument?.();
    if (!doc) throw new Error('该章节没有可提取的文字');
    for (const element of doc.querySelectorAll('script, style, nav')) element.remove();
    const blocks = [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,blockquote,pre')];
    const text = (blocks.length ? blocks.map(node => node.textContent.trim()).filter(Boolean).join('\n\n')
      : (doc.body ?? doc.documentElement).textContent).trim();
    if (!text) throw new Error('该章节没有可提取的文字');
    study(text, resource.title + ' · ' + (select.selectedOptions[0]?.text.trim() || '当前章节'));
  }
  rendererReady = true;
  fixedLayout = view.isFixedLayout;
  if (!fixedLayout) {
    view.renderer.setAttribute('flow', preferences.mode === 'scroll' ? 'scrolled' : 'paginated');
    applyStyle();
  }
  syncControls();
  await view.init({ lastLocation: resource.position || null, showTextStart: true });
  if (signal.aborted) return;
  interactive = true;
  syncControls();
}

async function mountPdf(container, resource, file, { update, study }, signal) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { default: worker } = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
  if (signal.aborted) return;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const base = new URL(import.meta.env.DEV ? './node_modules/pdfjs-dist/' : './pdf-assets/', location.href).href;
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/', isEvalSupported: false, useWorkerFetch: true,
    enableXfa: false,
  });
  signal.addEventListener('abort', () => { task.destroy().catch(() => {}); }, { once: true });
  if (signal.aborted) { await task.destroy(); return; }
  const pdf = await task.promise;
  if (signal.aborted) return;
  let pageIndex = Math.min(pdf.numPages, Math.max(1, Number(resource.position) || 1));
  let zoom = 1;
  let sequence = 0;
  let active;
  const bar = document.createElement('div');
  bar.className = 'player-bar';
  bar.innerHTML = '<input type="number" min="1" max="' + pdf.numPages + '" aria-label="PDF 页码">'
    + '<span class="muted smaller">/ ' + pdf.numPages + '</span>';
  const pageNumber = bar.querySelector('input');
  const reader = document.createElement('div');
  reader.className = 'reader pdf-reader';
  reader.setAttribute('aria-label', 'PDF 当前页');
  const canvas = document.createElement('canvas');
  reader.append(canvas);
  container.append(bar, reader);
  async function show(index) {
    if (!Number.isFinite(index)) return;
    pageIndex = Math.min(pdf.numPages, Math.max(1, Math.trunc(index)));
    pageNumber.value = pageIndex;
    const current = ++sequence;
    active?.cancel();
    const page = await pdf.getPage(pageIndex);
    if (signal.aborted || current !== sequence) return;
    const baseViewport = page.getViewport({ scale: 1 });
    const cssScale = Math.min(1.65, (reader.clientWidth - 24) / baseViewport.width) * zoom;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const viewport = page.getViewport({ scale: cssScale * ratio });
    canvas.style.width = Math.floor(viewport.width / ratio) + 'px';
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    canvas.setAttribute('aria-label', 'PDF 第 ' + pageIndex + ' 页');
    active = page.render({ canvas, viewport });
    try { await active.promise; }
    catch (error) {
      if (error.name === 'RenderingCancelledException' || signal.aborted) return;
      throw error;
    }
    if (!signal.aborted && current === sequence) {
      reader.scrollTop = 0;
      update({ position: pageIndex, percent: Math.round(pageIndex / pdf.numPages * 100), pageCount: pdf.numPages });
    }
  }
  const outline = chapterList(await pdf.getOutline());
  const chapterPages = [];
  for (const item of outline) {
    if (signal.aborted) return;
    try {
      const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest;
      if (!dest) continue;
      const page = typeof dest[0] === 'number' ? dest[0] + 1 : (await pdf.getPageIndex(dest[0])) + 1;
      chapterPages.push({ page, title: item.label });
    } catch { /* Skip broken outline entries. */ }
  }
  if (chapterPages.length) {
    const select = document.createElement('select');
    select.className = 'chapters';
    select.setAttribute('aria-label', 'PDF 目录');
    select.innerHTML = options([['', 'PDF 目录'], ...chapterPages.map(({ page, title }) => [page, title])]);
    select.addEventListener('change', () => select.value && show(Number(select.value)).catch(report));
    bar.append(select);
  }
  async function pageText(page) {
    const stream = page.streamTextContent().getReader();
    const lines = [];
    try {
      for (;;) {
        const { done, value } = await stream.read();
        if (done) break;
        for (const item of value.items) {
          lines.push((item.str ?? '') + (item.hasEOL ? '\n' : ' '));
        }
      }
      return lines.join('').trim();
    } finally {
      stream.releaseLock();
    }
  }
  async function excerpt(pageOnly) {
    const sorted = [...chapterPages].sort((a, b) => a.page - b.page);
    const chapter = sorted.findLast(entry => entry.page <= pageIndex);
    const next = sorted.find(entry => entry.page > pageIndex);
    const first = pageOnly ? pageIndex : chapter?.page ?? pageIndex;
    const last = pageOnly || !chapter ? first : (next?.page ?? pdf.numPages + 1) - 1;
    const parts = [];
    for (let number = first; number <= last; number++) {
      if (signal.aborted) return;
      const page = await pdf.getPage(number);
      const line = await pageText(page);
      if (line) parts.push('第 ' + number + ' 页\n' + line);
    }
    if (!parts.length) throw new Error('这个范围没有文字层，可粘贴 OCR 结果到 AI 工作台');
    study(parts.join('\n\n'), resource.title + ' · ' + (pageOnly || !chapter ? '第 ' + first + ' 页' : chapter.title.trim()));
  }
  const resize = delta => { zoom = Math.max(0.55, Math.min(2.6, zoom + delta)); return show(pageIndex); };
  addButtons(bar, [
    ['上一页', () => show(pageIndex - 1)], ['下一页', () => show(pageIndex + 1)],
    ['缩小', () => resize(-0.15)], ['放大', () => resize(0.15)],
    ['用 AI 学习本页', () => excerpt(true)],
    ...(chapterPages.length ? [['用 AI 学习本章', () => excerpt(false), true]] : []),
  ]);
  pageNumber.addEventListener('change', () => show(pageNumber.valueAsNumber).catch(report));
  const observer = new ResizeObserver(() => {
    if (!signal.aborted) show(pageIndex).catch(report);
  });
  observer.observe(reader);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  await show(pageIndex);
}


