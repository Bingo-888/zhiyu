// The web host passes an OPFS File. Native supplies the same slice API over HTTP ranges.
export function mount(root, file, source, report, exit) {
  const abort = new AbortController();
  const { signal } = abort;
  const style = document.createElement('style');
  style.textContent = `
    .reading { position:fixed; inset:0; z-index:9999; background:#fff; color:#222;
      display:flex; flex-direction:column; padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom); }
    .reading header,.reading footer { display:flex; align-items:center; justify-content:center;
      flex-wrap:wrap; gap:6px; padding:8px; background:#f2f3f6; }
    .reading button,.reading select { color:#222; background:white; border:1px solid #ccc;
      font-size:15px; min-height:44px; padding:6px 10px; border-radius:10px; max-width:40vw; }
    .reading main { flex:1; min-height:0; overflow:auto; margin:0; padding:0; width:100%; max-width:none; }
    .reading canvas { display:block; margin:auto; }
    .reading foliate-view { display:block; width:100%; height:100%; }
  `;
  root.className = 'reading';
  root.innerHTML = '<header><button>退出阅读</button><select aria-label="阅读目录"><option>目录</option></select>' +
    '<button aria-label="缩小">−</button><button aria-label="放大">＋</button></header>' +
    '<main></main><footer><button>上一页</button><output>正在打开…</output><button>下一页</button></footer>';
  root.append(style);
  const [close, minus, plus, prev, next] = root.querySelectorAll('button');
  const stage = root.querySelector('main');
  const status = root.querySelector('output');
  const menu = root.querySelector('select');
  let zoom = 1, dispose;
  close.onclick = exit;
  function failed(error) {
    if (signal.aborted) return;
    console.error(error);
    status.textContent = '无法阅读，请检查文件是否完整或受 DRM 保护';
    if (error?.message) status.textContent += '（' + error.message.slice(0, 160) + '）';
  }
  function controls(step, resize, jump) {
    const run = action => () => Promise.resolve().then(action).catch(failed);
    prev.onclick = run(() => step(-1));
    next.onclick = run(() => step(1));
    const scale = delta => run(() => {
      zoom = Math.min(3, Math.max(.5, zoom + delta));
      return resize();
    });
    minus.onclick = scale(-.25);
    plus.onclick = scale(.25);
    menu.onchange = run(() => {
      const target = menu.selectedIndex - 1;
      menu.selectedIndex = 0;
      if (target >= 0) return jump(target);
    });
  }
  function outline(items, children, label) {
    const targets = [];
    function add(rows, depth) {
      for (const item of rows || []) {
        menu.add(new Option('　'.repeat(depth) + label(item), String(targets.length)));
        targets.push(item);
        add(item[children], depth + 1);
      }
    }
    add(items, 0);
    return targets;
  }
  async function pdf() {
    const js = await import('pdfjs-dist/legacy/build/pdf.mjs');
    signal.throwIfAborted();
    const base = new URL('/pdf-assets/', location.href).href;
    const worker = base + 'legacy/build/pdf.worker.min.mjs';
    // Android WebView intercepts page requests but worker scripts can bypass its asset handler.
    let workerURL;
    if (location.hostname === 'reader.invalid' && /Android/.test(navigator.userAgent)) {
      const response = await fetch(worker, { signal }).catch(() => { throw Error('无法请求 PDF 阅读组件'); });
      if (!response.ok) throw Error('无法加载 PDF 阅读组件');
      const script = await response.blob();
      signal.throwIfAborted();
      workerURL = URL.createObjectURL(script);
    }
    js.GlobalWorkerOptions.workerSrc = workerURL ?? worker;
    const range = new js.PDFDataRangeTransport(file.size, new Uint8Array());
    range.requestDataRange = (start, end) => {
      file.slice(start, end).arrayBuffer().then(bytes => {
        if (!signal.aborted) range.onDataRange(start, new Uint8Array(bytes));
      }).catch(failed);
    };
    const loading = js.getDocument({
      range, disableStream: true, disableAutoFetch: true, rangeChunkSize: 262144,
      cMapUrl: base + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/', wasmUrl: base + 'wasm/',
    });
    dispose = () => {
      if (workerURL) URL.revokeObjectURL(workerURL);
      return loading.destroy();
    };
    const doc = await loading.promise;
    let page = Number(source.position) || 1, revision = 0, task;
    const canvas = document.createElement('canvas');
    stage.append(canvas);
    async function render(target) {
      const current = ++revision;
      task?.cancel();
      page = Math.min(doc.numPages, Math.max(1, target));
      const sheet = await doc.getPage(page);
      if (signal.aborted || revision !== current) return;
      const size = sheet.getViewport({ scale: 1 });
      const scale = zoom * Math.min(stage.clientWidth / size.width, stage.clientHeight / size.height);
      const resolution = Math.min(scale * devicePixelRatio, Math.sqrt(8000000 / (size.width * size.height)));
      const viewport = sheet.getViewport({ scale: resolution });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.style.width = size.width * scale + 'px';
      canvas.style.height = size.height * scale + 'px';
      task = sheet.render({ canvas, viewport });
      try { await task.promise; }
      catch (e) { if (e.name === 'RenderingCancelledException') return; throw e; }
      if (signal.aborted || revision !== current) return;
      sheet.cleanup();
      stage.scrollTop = 0;
      status.textContent = '第 ' + page + ' / ' + doc.numPages + ' 页';
      report(page, page / doc.numPages * 100);
    }
    const items = outline(await doc.getOutline(), 'items', x => x.title);
    if (!items.length) {
      for (let i = 1; i <= doc.numPages; i++) menu.add(new Option('第 ' + i + ' 页'));
    }
    controls(n => render(page + n), () => render(page), async i => {
      if (!items.length) return render(i + 1);
      const dest = items[i].dest;
      const ref = (typeof dest === 'string' ? await doc.getDestination(dest) : dest)?.[0];
      if (ref != null) await render(1 + (typeof ref === 'number' ? ref : await doc.getPageIndex(ref)));
    });
    await render(page);
  }
  async function book() {
    await import('../vendor/foliate/view.js');
    signal.throwIfAborted();
    const view = document.createElement('foliate-view');
    view.addEventListener('external-link', e => e.preventDefault());
    stage.append(view);
    await view.open(file);
    dispose = () => { view.close(); view.book?.destroy?.(); };
    if (signal.aborted) return dispose();
    const fractions = view.getSectionFractions().map(x => Math.round(x * 1e8) / 1e6);
    const targets = outline(view.book.toc, 'subitems', x => x.label);
    const indices = [];
    for (const target of targets) {
      signal.throwIfAborted();
      const resolved = await view.resolveNavigation(target.href);
      const index = resolved?.index ?? resolved;
      indices.push(Number.isInteger(index) && index >= 0 ? index : indices.at(-1) ?? 0);
    }
    const starts = targets.length ? indices.map(i => fractions[i]) : fractions.slice(0, -1);
    const titles = targets.map(item => item.label);
    if (!targets.length) starts.forEach((_, i) => menu.add(new Option('第 ' + (i + 1) + ' 章')));
    let previous;
    view.addEventListener('relocate', ({ detail: { section, fraction, cfi, tocItem, range } }) => {
      // During pagination Foliate can emit a transient invalid or overshooting fraction.
      if (!Number.isFinite(fraction) || !section || !cfi) return;
      const percent = Math.min(fractions[section.current + 1], Math.round(fraction * 1e8) / 1e6);
      let chapter = section.current + 1;
      if (targets.length) {
        const end = range?.cloneRange();
        end?.collapse(false);
        const visible = end && view.getProgressOf(section.current, end).tocItem;
        chapter = (visible?.id ?? tocItem?.id ?? indices.findLastIndex(i => i <= section.current)) + 1;
      }
      const key = [chapter, percent, cfi].join('|');
      if (key === previous || !Number.isFinite(percent)) return;
      previous = key;
      status.textContent = chapter ? '第 ' + chapter + ' / ' + starts.length + ' 章 · ' + Math.round(percent) + '%' : '前言';
      report(chapter, percent, { cfi, starts, titles });
    }, { signal });
    controls(n => n > 0 ? view.next() : view.prev(),
      () => view.isFixedLayout ? view.renderer.setAttribute('zoom', String(zoom))
        : view.renderer.setStyles('html { font-size:' + zoom * 100 + '% !important }'),
      i => view.goTo(targets[i]?.href ?? i));
    await view.init({ lastLocation: JSON.parse(source.position || '{}').cfi, showTextStart: true });
  }
  (source.kind === 'pdf' ? pdf() : book()).catch(failed);
  return () => { abort.abort(); dispose?.(); root.replaceChildren(); };
}
