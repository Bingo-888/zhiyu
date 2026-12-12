/**
 * 知屿 0.3.0 — PDF 阅读器。
 *
 * mountPdfReader(shell, { resource, file, update, study, reader, signal })
 *
 * 连续滚动 / 单页、虚拟化 canvas、目录、进度、按页书签、全文搜索、缩放与 AI。
 */
import {
  createAnnotation, findBookmark, normalizeAnnotation, sortAnnotations,
} from './annotations.js';
import {
  DEFAULT_PDF_SETTINGS, READER_PAGE_ANIMATIONS, normalizeReaderPreferences,
  readerSettingsFor, resolveReaderPageAnimation, watchReaderSettings,
} from '../reader-preferences.js';
import { isReducedMotion } from '../appearance.js';
import { createMotionScope } from '../motion.js';
import { computePdfTurnDirection } from '../motion-state.js';
import { android } from '../platform.js';
import { icon, notice, report } from '../ui.js';

const PROGRESS_DELAY = 500;
const SEARCH_LIMIT = 500;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const clean = (value, max = 500) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const errorText = error => (error?.message ? String(error.message).trim() : '未知错误');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, className = 'button small', glyph = '') {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  if (glyph) node.innerHTML = icon(glyph);
  if (label) node.append(document.createTextNode(label));
  return node;
}

function flattenOutline(items, depth = 0, output = []) {
  if (!Array.isArray(items)) return output;
  for (const item of items) {
    if (!item) continue;
    output.push({ title: clean(item.title || '未命名章节', 240), dest: item.dest, depth });
    flattenOutline(item.items || item.subitems, depth + 1, output);
  }
  return output;
}

export async function mountPdfReader(shell, options = {}) {
  if (!shell || !shell.stage || typeof shell.setStatus !== 'function') {
    throw new TypeError('mountPdfReader 需要阅读器外壳');
  }
  const resource = isRecord(options.resource) ? options.resource : {};
  const file = options.file ?? null;
  const update = typeof options.update === 'function' ? options.update : null;
  const study = typeof options.study === 'function' ? options.study : null;
  const settingsApi = isRecord(options.reader) ? options.reader : {};
  const signal = options.signal || new AbortController().signal;
  const resourceId = typeof resource.id === 'string' ? resource.id : '';
  const title = String(resource.title || '未命名资料');
  const initial = isRecord(settingsApi.pdf) ? settingsApi.pdf : {};
  let preferences = normalizeReaderPreferences(settingsApi.preferences);
  let mode = initial.mode === 'single' ? 'single' : 'continuous';
  let fit = initial.fit === 'page' ? 'page' : 'width';
  let zoom = 1;
  let wheelFrame = 0;
  let wheelTimer = 0;
  let wheelGesture = null;
  let pinch = null;
  let pdf = null;
  let loadingTask = null;
  let scroll = null;
  let pagesElement = null;
  let pageSizes = [null];
  let numPages = 0;
  let currentPage = Math.max(1, Number(resource.position) || 1);
  let outline = [];
  let flatOutline = [];
  let annotations = [];
  let ready = false;
  let closed = false;
  let searchToken = 0;
  let searchInput = null;
  let searchNode = null;
  let searchCache = new Map();
  let scrollFrame = 0;
  let progressTimer = 0;
  let saveQueue = Promise.resolve();
  let pageObserver = null;
  let resizeObserver = null;
  let renderGeneration = 0;
  let settingsUI = null;
  let searchTabAdded = false;
  let turnAnimation = null;
  let stopReaderSettings = null;
  const renderTasks = new Map();
  const pageNodes = new Map();
  const pageScales = new WeakMap();
  const canvasScales = new WeakMap();
  const scope = createMotionScope(signal);

  const alive = () => !closed && !signal.aborted;

  function clearTurnAnimation() {
    turnAnimation?.cancel();
    turnAnimation = null;
    scroll?.removeAttribute('data-pdf-turning');
  }

  function fail(message, error) {
    if (!alive()) return;
    if (error) console.warn(message, error);
    shell.setStatus(message, { error: true });
  }

  function outlineLabel(page) {
    let label = '';
    for (const entry of flatOutline) {
      if (entry.page && entry.page <= page) label = entry.title;
    }
    return label;
  }

  function updateProgress(page = currentPage, { save = true } = {}) {
    currentPage = clamp(Math.round(page), 1, Math.max(1, numPages));
    const percent = numPages ? Math.round(currentPage / numPages * 100) : 0;
    const chapter = outlineLabel(currentPage);
    try {
      shell.setProgress({ percent, chapter, page: currentPage, total: numPages || null });
      shell.setBookmarked(Boolean(findBookmark(annotations, { page: currentPage })));
    } catch (error) { console.warn(error); }
    if (save) {
      clearTimeout(progressTimer);
      progressTimer = setTimeout(() => {
        progressTimer = 0;
        if (!alive() || !update) return;
        Promise.resolve(update({ position: currentPage, percent, pageCount: numPages })).catch(report);
      }, PROGRESS_DELAY);
    }
  }

  function fitWidth() {
    if (!scroll || !numPages) return 1;
    const available = Math.max(120, scroll.clientWidth - 24);
    const base = pageSizes[currentPage] || pageSizes[1];
    return base?.width ? available / base.width : 1;
  }

  function scaleFor(page = currentPage) {
    const base = fitWidth();
    const fitScale = fit === 'page' && mode === 'single' && scroll
      ? Math.min(base, (scroll.clientHeight - 32) / (pageSizes[page]?.height || 1))
      : base;
    return Math.max(0.2, fitScale * zoom);
  }

  function pageSize(page) {
    return pageSizes[page] || pageSizes[1] || { width: 612, height: 792 };
  }

  function cancelRender(page) {
    const render = renderTasks.get(page);
    if (!render) return;
    renderTasks.delete(page);
    render.task?.cancel();
  }

  function releasePage(page) {
    cancelRender(page);
    const node = pageNodes.get(page);
    const canvas = node?.querySelector('canvas');
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas.remove();
    }
  }

  async function renderPage(page) {
    if (!alive() || !pdf || !ready) return;
    const node = pageNodes.get(page);
    if (!node || renderTasks.has(page)) return;
    const scale = pageScales.get(node);
    const previous = node.querySelector('canvas');
    if (previous && canvasScales.get(previous) === scale) return;
    const render = { task: null };
    renderTasks.set(page, render);
    const isCurrent = () => alive() && node.isConnected && renderTasks.get(page) === render;
    try {
      const pdfPage = await pdf.getPage(page);
      if (!isCurrent()) return;
      const ratio = Math.min(devicePixelRatio || 1, 2);
      const viewport = pdfPage.getViewport({ scale: scale * ratio });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      canvas.setAttribute('aria-label', '第 ' + page + ' 页');
      render.task = pdfPage.render({ canvas, viewport });
      await render.task.promise;
      if (!isCurrent()) return;
      canvasScales.set(canvas, scale);
      if (previous) previous.replaceWith(canvas);
      else node.append(canvas);
      node.classList.add('is-rendered');
    } catch (error) {
      if (error?.name !== 'RenderingCancelledException' && alive()) console.warn('渲染 PDF 页面失败', error);
    } finally {
      if (renderTasks.get(page) === render) renderTasks.delete(page);
    }
  }

  function sizePageNode(node, page) {
    const size = pageSize(page);
    const scale = scaleFor(page);
    pageScales.set(node, scale);
    node.style.width = Math.floor(size.width * scale) + 'px';
    node.style.height = Math.floor(size.height * scale) + 'px';
  }

  function makePageNode(page, current = false) {
    const node = el('div', 'pdf-page' + (current ? ' pdf-page-current' : ''));
    node.dataset.page = String(page);
    sizePageNode(node, page);
    pageNodes.set(page, node);
    return node;
  }

  function currentPageFromScroll() {
    if (!scroll) return currentPage;
    if (mode === 'single') return currentPage;
    const nodes = [...pagesElement.querySelectorAll('.pdf-page')];
    if (!nodes.length) return currentPage;
    const center = scroll.scrollTop + scroll.clientHeight / 2;
    let best = currentPage;
    let distance = Infinity;
    for (const node of nodes) {
      const page = Number(node.dataset.page);
      const mid = node.offsetTop + node.offsetHeight / 2;
      const next = Math.abs(mid - center);
      if (next < distance) { distance = next; best = page; }
    }
    return best;
  }

  function onScroll() {
    if (!alive() || mode === 'single' || pinch || wheelGesture) return;
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if (!alive() || pinch || wheelGesture) return;
      const page = currentPageFromScroll();
      if (page !== currentPage) {
        currentPage = page;
        updateProgress(page, { save: true });
      }
    });
  }

  function animateSinglePageTurn(node, direction) {
    clearTurnAnimation();
    if (!direction || !node || scope.reduced()) return;
    const tokens = scope.tokens();
    if (scroll && scroll.scrollWidth <= scroll.clientWidth) {
      scroll.dataset.pdfTurning = 'true';
    }
    const offset = tokens.offsetLg * direction;
    const anim = scope.animate(
      node,
      [
        { opacity: 0.2, transform: 'translateX(' + offset + 'px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: tokens.durEnter, easing: tokens.easeDecel },
      {
        onFinish: () => {
          if (turnAnimation === anim) {
            turnAnimation = null;
            scroll?.removeAttribute('data-pdf-turning');
          }
        },
      },
    );
    turnAnimation = anim;
  }

  function buildPages({ preservePage = true, anchor = null, turnDirection = 0 } = {}) {
    if (!scroll) return;
    finishWheelZoom();
    clearTurnAnimation();
    const targetPage = preservePage ? currentPage : 1;
    cancelAllRenders();
    pageNodes.clear();
    pagesElement.replaceChildren();
    pagesElement.className = 'pdf-pages' + (mode === 'single' ? ' pdf-pages-single' : '');
    if (mode === 'single') {
      currentPage = clamp(targetPage, 1, numPages);
      const node = makePageNode(currentPage, true);
      pagesElement.append(node);
      restoreZoomAnchor(anchor);
      animateSinglePageTurn(node, turnDirection);
      renderPage(currentPage);
      return;
    }
    for (let page = 1; page <= numPages; page++) pagesElement.append(makePageNode(page, page === currentPage));
    const first = pageNodes.get(currentPage) || pageNodes.get(1);
    if (anchor) restoreZoomAnchor(anchor);
    else if (first) first.scrollIntoView({ block: 'start' });
    observePages();
    renderPage(1);
    for (const page of [currentPage - 1, currentPage, currentPage + 1]) {
      if (page >= 1 && page <= numPages) renderPage(page);
    }
  }

  function zoomAnchor(x, y) {
    let nearest = null;
    let distance = Infinity;
    for (const [page, node] of pageNodes) {
      const rect = node.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const pointX = clamp(x, rect.left, rect.right);
      const pointY = clamp(y, rect.top, rect.bottom);
      const next = Math.hypot(x - pointX, y - pointY);
      if (next >= distance) continue;
      distance = next;
      nearest = { page, u: (pointX - rect.left) / rect.width, v: (pointY - rect.top) / rect.height, x, y };
      if (next === 0) break;
    }
    return nearest;
  }

  function restoreZoomAnchor(anchor) {
    const rect = anchor && pageNodes.get(anchor.page)?.getBoundingClientRect();
    if (!rect) return;
    scroll.scrollLeft += rect.left + rect.width * anchor.u - anchor.x;
    scroll.scrollTop += rect.top + rect.height * anchor.v - anchor.y;
  }

  function changeZoom(value, anchor) {
    if (!alive() || !ready) return;
    const next = clamp(value, ZOOM_MIN, ZOOM_MAX);
    if (Math.abs(next - zoom) < 0.0001) return;
    if (!anchor) {
      const rect = scroll.getBoundingClientRect();
      anchor = zoomAnchor(rect.left + scroll.clientWidth / 2, rect.top + scroll.clientHeight / 2);
    }
    zoom = next;
    const redraw = new Set([currentPage, ...renderTasks.keys()]);
    cancelAllRenders();
    for (const [page, node] of pageNodes) {
      sizePageNode(node, page);
      if (node.querySelector('canvas')) redraw.add(page);
    }
    restoreZoomAnchor(anchor);
    for (const page of redraw) renderPage(page);
    // 缩放后重新检查可见范围，重试因渲染失败而没有画布的页面。
    observePages();
    syncSettings();
  }

  function finishWheelZoom({ commit = true } = {}) {
    if (!wheelGesture) return;
    const { value, anchor } = wheelGesture;
    wheelGesture = null;
    cancelAnimationFrame(wheelFrame);
    clearTimeout(wheelTimer);
    wheelFrame = 0;
    wheelTimer = 0;
    pagesElement.classList.remove('pdf-wheel-zoom');
    pagesElement.style.removeProperty('transform');
    pagesElement.style.removeProperty('transform-origin');
    if (commit) {
      if (Math.abs(value - zoom) < 0.0001) observePages();
      else changeZoom(value, anchor);
    }
  }

  function bindZoomGestures() {
    if (!android) {
      scroll.addEventListener('wheel', event => {
        if (!event.ctrlKey) {
          finishWheelZoom();
          return;
        }
        if (!event.deltaY) return;
        event.preventDefault();
        if (!ready) return;
        const value = clamp((wheelGesture?.value ?? zoom) - Math.sign(event.deltaY) * 0.1, ZOOM_MIN, ZOOM_MAX);
        if (!wheelGesture) {
          if (Math.abs(value - zoom) < 0.0001) return;
          const anchor = zoomAnchor(event.clientX, event.clientY);
          if (!anchor) return;
          const page = pageNodes.get(anchor.page).getBoundingClientRect();
          const pages = pagesElement.getBoundingClientRect();
          anchor.x = page.left + page.width * anchor.u;
          anchor.y = page.top + page.height * anchor.v;
          pagesElement.classList.add('pdf-wheel-zoom');
          pagesElement.style.transformOrigin = `${anchor.x - pages.left}px ${anchor.y - pages.top}px`;
          wheelGesture = { value, anchor };
        }
        wheelGesture.value = value;
        if (!wheelFrame) {
          wheelFrame = requestAnimationFrame(() => {
            wheelFrame = 0;
            pagesElement.style.transform = `scale(${wheelGesture.value / zoom})`;
          });
        }
        // 连续滚轮只缩放现有位图，输入停下后再重排并请求清晰画布。
        clearTimeout(wheelTimer);
        wheelTimer = setTimeout(finishWheelZoom, 120);
      }, { passive: false, signal });
      return;
    }

    scroll.classList.add('reader-pdf-touch');
    let consumed = false;
    let suppressClickUntil = -Infinity;
    const measure = ([a, b]) => ({
      x: (a.clientX + b.clientX) / 2,
      y: (a.clientY + b.clientY) / 2,
      distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
    });
    const finish = commit => {
      const active = pinch;
      clearPinchPreview();
      if (commit && active) changeZoom(active.next, active.anchor);
    };
    const options = { passive: false, signal };
    scroll.addEventListener('touchstart', event => {
      if (event.touches.length === 1) {
        // 重排会移除最初的触摸目标，剩余手指的 touchend 可能无法冒泡到滚动区。
        finish(false);
        consumed = false;
        suppressClickUntil = -Infinity;
        return;
      }
      if (event.touches.length >= 2 && (pinch || event.touches.length > 2)) {
        consumed = true;
        finish(false);
      }
      if (event.touches.length === 2 && !consumed) {
        const point = measure(event.touches);
        const anchor = zoomAnchor(point.x, point.y);
        if (anchor && point.distance > 0) {
          const pageRect = pageNodes.get(anchor.page).getBoundingClientRect();
          const rect = pagesElement.getBoundingClientRect();
          const x = pageRect.left + pageRect.width * anchor.u;
          const y = pageRect.top + pageRect.height * anchor.v;
          pagesElement.style.transformOrigin = (x - rect.left) + 'px ' + (y - rect.top) + 'px';
          pinch = { start: point, origin: { x, y }, anchor, next: zoom };
        }
        consumed = true;
      }
      if (consumed && event.cancelable) event.preventDefault();
    }, options);
    scroll.addEventListener('touchmove', event => {
      if (consumed && event.cancelable) event.preventDefault();
      if (event.touches.length > 2) finish(false);
      if (!pinch || event.touches.length !== 2) return;
      const point = measure(event.touches);
      const dx = point.x - pinch.start.x;
      const dy = point.y - pinch.start.y;
      pinch.next = clamp(zoom * point.distance / pinch.start.distance, ZOOM_MIN, ZOOM_MAX);
      Object.assign(pinch.anchor, { x: pinch.origin.x + dx, y: pinch.origin.y + dy });
      pagesElement.style.transform = `translate(${dx}px, ${dy}px) scale(${pinch.next / zoom})`;
    }, options);
    scroll.addEventListener('touchend', event => {
      if (consumed) {
        if (event.cancelable) event.preventDefault();
        suppressClickUntil = event.timeStamp + 500;
      }
      if (event.touches.length < 2) {
        consumed = false;
        if (pinch) finish(true);
      }
    }, options);
    scroll.addEventListener('touchcancel', event => {
      finish(false);
      if (consumed) suppressClickUntil = event.timeStamp + 500;
      if (event.touches.length < 2) consumed = false;
    }, options);
    scroll.addEventListener('click', event => {
      if (event.timeStamp <= suppressClickUntil && event.sourceCapabilities?.firesTouchEvents !== false) {
        event.stopPropagation();
      }
    }, { capture: true, signal });
  }

  function clearPinchPreview() {
    if (!pinch) return;
    pinch = null;
    pagesElement.style.removeProperty('transform');
    pagesElement.style.removeProperty('transform-origin');
  }

  function cancelAllRenders() {
    for (const page of [...renderTasks.keys()]) cancelRender(page);
  }

  function observePages() {
    pageObserver?.disconnect();
    if (mode !== 'continuous' || typeof IntersectionObserver !== 'function') return;
    pageObserver = new IntersectionObserver(entries => {
      if (wheelGesture) return;
      for (const entry of entries) {
        const page = Number(entry.target.dataset.page);
        if (pageNodes.get(page) !== entry.target) continue;
        if (entry.isIntersecting) renderPage(page);
        else if (!entry.target.classList.contains('pdf-page-current')) releasePage(page);
      }
    }, { root: scroll, rootMargin: '150% 0px' });
    for (const node of pagesElement.children) pageObserver.observe(node);
  }

  function buildShell() {
    shell.stage.replaceChildren();
    scroll = el('div', 'reader-pdf-scroll');
    scroll.dataset.pdfMode = mode;
    scroll.setAttribute('aria-label', mode === 'single' ? 'PDF 单页阅读区域' : 'PDF 连续滚动阅读区域');
    pagesElement = el('div', 'pdf-pages' + (mode === 'single' ? ' pdf-pages-single' : ''));
    scroll.append(pagesElement);
    shell.stage.append(scroll);
    bindZoomGestures();
    scroll.addEventListener('scroll', onScroll, { passive: true, signal });
    resizeObserver = new ResizeObserver(() => {
      if (!alive() || !ready) return;
      clearPinchPreview();
      const page = currentPage;
      buildPages({ preservePage: false });
      currentPage = clamp(page, 1, numPages);
      const node = pageNodes.get(currentPage);
      if (node) node.scrollIntoView({ block: 'start' });
      updateProgress(currentPage, { save: false });
    });
    // 缩放预览产生的滚动条会改变内容盒尺寸，但不应触发页面重建。
    resizeObserver.observe(scroll, { box: 'border-box' });
    buildPages({ preservePage: false });
  }

  async function goToPage(page, { smooth = false } = {}) {
    if (!ready || !numPages) return;
    finishWheelZoom();
    const previousPage = currentPage;
    const target = clamp(Math.round(page), 1, numPages);
    currentPage = target;
    if (mode === 'single') {
      const turnDirection = computePdfTurnDirection(previousPage, target, {
        mode,
        pageAnimation: preferences.pageAnimation,
        reducedMotion: isReducedMotion(),
      });
      buildPages({ preservePage: true, turnDirection });
      updateProgress(target);
      return;
    }
    const node = pageNodes.get(target);
    if (node) {
      node.scrollIntoView({ block: 'start', behavior: smooth && !isReducedMotion() ? 'smooth' : 'auto' });
      renderPage(target);
      updateProgress(target);
    }
  }

  function turn(direction) {
    if (!ready) return;
    if (mode === 'single') goToPage(currentPage + direction);
    else {
      finishWheelZoom();
      scroll?.scrollBy({
        top: (scroll.clientHeight * 0.85) * direction,
        behavior: isReducedMotion() ? 'auto' : 'smooth',
      });
    }
  }

  function jumpChapter(direction) {
    if (!ready) return;
    const pages = flatOutline.filter(item => item.page).map(item => item.page);
    if (!pages.length) return turn(direction);
    if (direction > 0) {
      const next = pages.find(page => page > currentPage);
      if (next) goToPage(next);
    } else {
      const previous = [...pages].reverse().find(page => page < currentPage);
      if (previous) goToPage(previous);
    }
  }

  async function loadOutline() {
    const raw = await pdf.getOutline();
    flatOutline = [];
    for (const entry of flattenOutline(raw)) {
      let page = null;
      try {
        const dest = typeof entry.dest === 'string' ? await pdf.getDestination(entry.dest) : entry.dest;
        if (Array.isArray(dest)) {
          page = typeof dest[0] === 'number' ? dest[0] + 1 : (await pdf.getPageIndex(dest[0])) + 1;
          if (!Number.isFinite(page)) page = null;
        }
      } catch { page = null; }
      flatOutline.push({ ...entry, page });
    }
    outline = flatOutline.filter(item => item.page);
    flatOutline = flatOutline.slice(0, 2000);
  }

  function buildTocNode() {
    const root = el('div', 'reader-tree');
    root.setAttribute('aria-label', '章节目录');
    if (!flatOutline.length) {
      root.append(el('p', 'reader-empty', '此 PDF 没有可用目录。'));
      return root;
    }
    const list = document.createElement('ul');
    for (const entry of flatOutline) {
      const item = document.createElement('li');
      item.style.paddingInlineStart = Math.min(entry.depth, 6) * 14 + 'px';
      const node = button(entry.title, 'reader-toc-item');
      node.setAttribute('aria-label', entry.title);
      node.addEventListener('click', () => {
        if (entry.page) goToPage(entry.page);
        if (shell.element?.dataset.panelLayout !== 'docked') shell.closePanels();
      });
      item.append(node);
      list.append(item);
    }
    root.append(list);
    return root;
  }

  function annotationRow(record) {
    const row = el('div', 'reader-annotation-row pdf-bookmark-row');
    const text = button(record.excerpt || '第 ' + record.page + ' 页', 'reader-annotation-text');
    text.setAttribute('aria-label', '跳转到第 ' + record.page + ' 页');
    text.addEventListener('click', () => {
      goToPage(record.page);
      if (shell.element?.dataset.panelLayout !== 'docked') shell.closePanels();
    });
    const meta = el('p', 'reader-annotation-meta', '第 ' + record.page + ' 页 · ' + Math.round(record.percent || 0) + '%');
    const remove = button('', 'reader-icon-button', 'trash');
    remove.setAttribute('aria-label', '删除书签');
    remove.addEventListener('click', () => {
      store.removeAnnotation(record.id).then(() => {
        annotations = annotations.filter(item => item.id !== record.id);
        renderNav();
        shell.setBookmarked(false);
      }).catch(report);
    });
    row.append(text, meta, remove);
    return row;
  }

  function buildBookmarksNode() {
    if (!annotations.length) return el('p', 'reader-empty', '还没有书签。点击顶部书签按钮保存当前页。');
    const root = el('div', 'reader-annotation-list pdf-bookmark-list');
    for (const record of sortAnnotations(annotations)) root.append(annotationRow(record));
    return root;
  }

  function renderNav() {
    if (!ready) return;
    try {
      shell.navPanel.setContent('toc', buildTocNode());
      shell.navPanel.setContent('bookmarks', buildBookmarksNode());
      shell.navPanel.setBadge('bookmarks', annotations.length ? String(annotations.length) : '');
    } catch (error) { console.warn(error); }
  }

  function buildSearchToolbar() {
    const form = document.createElement('form');
    form.className = 'reader-search';
    form.setAttribute('role', 'search');
    form.setAttribute('aria-label', 'PDF 搜索');
    const input = document.createElement('input');
    input.type = 'search';
    input.placeholder = '搜索 PDF 全文';
    input.setAttribute('aria-label', '搜索 PDF 全文');
    const submit = button('', 'button small', 'search');
    submit.setAttribute('aria-label', '搜索');
    form.append(input, submit);
    form.addEventListener('submit', event => { event.preventDefault(); startSearch(input.value); }, { signal });
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') shell.closePanels();
    }, { signal });
    searchInput = input;
    shell.navPanel.setToolbar(form);
  }

  function ensureSearchTab() {
    if (searchTabAdded) return;
    searchTabAdded = true;
    shell.navPanel.setTabs([
      { id: 'toc', label: '目录' },
      { id: 'bookmarks', label: '书签' },
      { id: 'search', label: '搜索' },
    ]);
  }

  function resetSearch() {
    searchToken++;
    try { shell.navPanel.setTabs([{ id: 'toc', label: '目录' }, { id: 'bookmarks', label: '书签' }]); } catch { /* ignore */ }
    searchTabAdded = false;
    searchNode = null;
  }

  async function startSearch(raw) {
    const query = clean(raw, 240);
    if (!query || !ready) return;
    ensureSearchTab();
    const token = ++searchToken;
    shell.navPanel.setActiveTab('search');
    shell.navPanel.setContent('search', (searchNode = el('div', 'reader-search-results')));
    searchNode.append(el('p', 'reader-empty', '正在搜索…'));
    shell.openPanel('nav', 'search');
    const groups = [];
    let total = 0;
    for (let page = 1; page <= numPages; page++) {
      if (token !== searchToken || !alive()) return;
      if (searchNode?.isConnected) searchNode.firstElementChild.textContent = '正在搜索第 ' + page + '/' + numPages + ' 页…';
      let text = searchCache.get(page);
      if (text === undefined) {
        try {
          const pdfPage = await pdf.getPage(page);
          const content = await pdfPage.getTextContent();
          text = content.items.map(item => item.str || '').join(' ').replace(/\s+/g, ' ');
        } catch { text = ''; }
        searchCache.set(page, text);
      }
      const lower = text.toLowerCase();
      const needle = query.toLowerCase();
      const items = [];
      let index = lower.indexOf(needle);
      while (index >= 0 && items.length < 50) {
        items.push({ page, snippet: clean(text.slice(Math.max(0, index - 35), index + query.length + 70), 300) });
        index = lower.indexOf(needle, index + needle.length);
      }
      if (items.length) {
        total += items.length;
        groups.push({ page, items });
        if (total >= SEARCH_LIMIT) break;
      }
    }
    if (token !== searchToken || !alive()) return;
    shell.navPanel.setBadge('search', total ? String(total) : '');
    const root = el('div', 'reader-search-results pdf-search-results');
    root.append(el('p', 'reader-search-total pdf-search-summary', total ? '共 ' + total + ' 处' : '没有找到「' + query + '」。'));
    for (const group of groups) {
      const details = document.createElement('details');
      details.open = true;
      const summary = document.createElement('summary');
      summary.textContent = '第 ' + group.page + ' 页 (' + group.items.length + ')';
      details.append(summary);
      for (const item of group.items) {
        const node = button(item.snippet, 'reader-search-result pdf-search-match');
        node.addEventListener('click', () => {
          goToPage(item.page);
          const pageNode = pageNodes.get(item.page);
          pageNode?.classList.add('is-search-hit');
          setTimeout(() => pageNode?.classList.remove('is-search-hit'), 1800);
          if (shell.element?.dataset.panelLayout !== 'docked') shell.closePanels();
        });
        details.append(node);
      }
      root.append(details);
    }
    shell.navPanel.setContent('search', root);
  }

  function focusSearch() {
    ensureSearchTab();
    shell.openPanel('nav', 'search');
    requestAnimationFrame(() => {
      try {
        searchInput?.focus({ preventScroll: true });
        searchInput?.select();
      } catch { /* ignore */ }
    });
  }

  function syncSettings() {
    if (!settingsUI) return;
    for (const [id, node] of settingsUI.modes) node.setAttribute('aria-pressed', String(mode === id));
    for (const [id, node] of settingsUI.fits) {
      node.setAttribute('aria-pressed', String(fit === id));
      node.disabled = id === 'page' && mode === 'continuous';
    }
    for (const [id, node] of settingsUI.pageAnimations || []) {
      node.setAttribute('aria-pressed', String(preferences.pageAnimation === id));
    }
    settingsUI.zoomOutput.textContent = Math.round(zoom * 100) + '%';
    settingsUI.jump.value = String(currentPage);
    settingsUI.jump.max = String(numPages || 1);
  }

  function buildPageSettings() {
    const root = el('div', 'reader-settings-group');
    const modeBlock = el('div', 'reader-setting-block');
    modeBlock.append(el('span', 'reader-setting-label', '阅读模式'));
    const modes = el('div', 'segmented');
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', '阅读模式');
    const modeButtons = new Map();
    for (const [id, label] of [['continuous', '连续滚动'], ['single', '单页']]) {
      const node = button(label, 'button small');
      node.dataset.pdfMode = id;
      node.setAttribute('aria-pressed', String(mode === id));
      node.addEventListener('click', () => {
        mode = id;
        if (scroll) {
          scroll.dataset.pdfMode = mode;
          buildPages({ preservePage: true });
          updateProgress(currentPage, { save: false });
        }
        syncSettings();
        savePdf();
      });
      modeButtons.set(id, node);
      modes.append(node);
    }
    modeBlock.append(modes);
    root.append(modeBlock);

    const fitBlock = el('div', 'reader-setting-block');
    fitBlock.append(el('span', 'reader-setting-label', '页面适配'));
    const fits = el('div', 'segmented');
    fits.setAttribute('role', 'group');
    fits.setAttribute('aria-label', '页面适配');
    const fitButtons = new Map();
    for (const [id, label] of [['width', '适宽'], ['page', '适页']]) {
      const node = button(label, 'button small');
      node.dataset.pdfFit = id;
      node.setAttribute('aria-pressed', String(fit === id));
      node.addEventListener('click', () => {
        fit = id;
        buildPages({ preservePage: true });
        syncSettings();
        savePdf();
      });
      fitButtons.set(id, node);
      fits.append(node);
    }
    fitBlock.append(fits);
    fitBlock.append(el('p', 'reader-setting-hint', '连续滚动只能适宽；切换到单页后可使用适页。'));
    root.append(fitBlock);

    const pageAnimationBlock = el('div', 'reader-setting-block');
    pageAnimationBlock.append(el('span', 'reader-setting-label', '翻页动画'));
    const pageAnimations = el('div', 'segmented');
    pageAnimations.setAttribute('role', 'group');
    pageAnimations.setAttribute('aria-label', '翻页动画');
    const pageAnimationButtons = new Map();
    for (const [id, label] of READER_PAGE_ANIMATIONS) {
      const node = button(label, 'button small');
      node.dataset.pdfPageAnimation = id;
      node.setAttribute('aria-pressed', String(preferences.pageAnimation === id));
      node.addEventListener('click', () => {
        preferences = normalizeReaderPreferences({ ...preferences, pageAnimation: id });
        syncSettings();
        saveGlobalPageAnimation(id);
      });
      pageAnimationButtons.set(id, node);
      pageAnimations.append(node);
    }
    pageAnimationBlock.append(pageAnimations);
    pageAnimationBlock.append(el('p', 'reader-setting-hint', '单页翻页提供轻量过渡；减弱动效时自动关闭。'));
    root.append(pageAnimationBlock);

    const zoomBlock = el('div', 'reader-setting-block');
    zoomBlock.append(el('span', 'reader-setting-label', '缩放'));
    const zoomRow = el('div', 'pdf-zoom-row');
    const out = button('', 'reader-icon-button', 'zoomOut');
    out.setAttribute('aria-label', '缩小');
    const zoomOutput = el('output', 'reader-setting-value', '100%');
    const into = button('', 'reader-icon-button', 'zoomIn');
    into.setAttribute('aria-label', '放大');
    out.addEventListener('click', () => { finishWheelZoom(); changeZoom(zoom - 0.1); });
    into.addEventListener('click', () => { finishWheelZoom(); changeZoom(zoom + 0.1); });
    zoomRow.append(out, zoomOutput, into);
    zoomBlock.append(zoomRow);
    root.append(zoomBlock);

    const jumpBlock = el('div', 'reader-setting-block');
    jumpBlock.append(el('span', 'reader-setting-label', '跳转页码'));
    const jump = document.createElement('input');
    jump.type = 'number';
    jump.min = '1';
    jump.max = String(numPages || 1);
    jump.value = String(currentPage);
    jump.setAttribute('aria-label', '跳转到 PDF 页码');
    jump.addEventListener('change', () => goToPage(Number(jump.value)));
    const jumpButton = button('跳转', 'button small');
    jumpButton.setAttribute('aria-label', '跳转');
    jumpButton.addEventListener('click', () => goToPage(Number(jump.value)));
    const jumpRow = el('div', 'pdf-page-jump');
    jumpRow.append(jump, jumpButton);
    jumpBlock.append(jumpRow);
    root.append(jumpBlock);
    return {
      node: root, modes: modeButtons, fits: fitButtons, pageAnimations: pageAnimationButtons,
      zoomOutput, jump,
    };
  }

  function buildMore() {
    const root = el('div', 'reader-settings-group');
    root.append(el('p', 'reader-empty',
      'PDF 连续滚动适合从第一页读到最后一页；单页模式一次显示一页，可适页显示并用左右滑动翻页。'));
    const actions = el('div', 'reader-more-actions');
    const pageButton = button('用 AI 学习本页');
    pageButton.setAttribute('aria-label', '用 AI 学习本页');
    pageButton.disabled = !study;
    pageButton.addEventListener('click', () => studyPage(false).catch(report));
    const chapterButton = button('用 AI 学习本章', 'button primary small');
    chapterButton.setAttribute('aria-label', '用 AI 学习本章');
    chapterButton.disabled = !study;
    chapterButton.addEventListener('click', () => studyPage(true).catch(report));
    actions.append(pageButton, chapterButton);
    root.append(actions);
    return { node: root, pageButton, chapterButton };
  }

  function setupSettings() {
    shell.settingsPanel.setTabs([{ id: 'page', label: '页面' }, { id: 'more', label: '更多' }]);
    const page = buildPageSettings();
    const more = buildMore();
    settingsUI = { ...page, more };
    shell.settingsPanel.setContent('page', page.node);
    shell.settingsPanel.setContent('more', more.node);
    syncSettings();
  }

  function savePdf() {
    if (typeof settingsApi.savePdf !== 'function') return;
    saveQueue = saveQueue.then(() => settingsApi.savePdf({ mode, fit })).catch(report);
  }

  function saveGlobalPageAnimation(pageAnimation) {
    const next = normalizeReaderPreferences({ ...preferences, pageAnimation });
    const persist = typeof settingsApi.saveGlobal === 'function'
      ? () => settingsApi.saveGlobal({ pageAnimation: next.pageAnimation })
      : (typeof settingsApi.save === 'function' ? () => settingsApi.save(next) : null);
    if (!persist) return;
    saveQueue = saveQueue.then(async () => {
      const saved = await persist();
      if (saved && alive()) {
        preferences = normalizeReaderPreferences(saved);
        syncSettings();
      }
    }).catch(report);
  }

  async function pageText(page) {
    const pdfPage = await pdf.getPage(page);
    const content = await pdfPage.getTextContent();
    return content.items.map(item => item.str || '').join(' ').replace(/\s+/g, ' ').trim();
  }

  async function studyPage(chapterOnly) {
    if (!study || !numPages) return;
    const chapter = outline.findLast?.(entry => entry.page && entry.page <= currentPage)
      || [...outline].reverse().find(entry => entry.page && entry.page <= currentPage);
    const first = chapterOnly && chapter?.page ? chapter.page : currentPage;
    const next = chapterOnly ? outline.find(entry => entry.page > first)?.page : null;
    const last = next ? next - 1 : (chapterOnly ? numPages : currentPage);
    const parts = [];
    for (let page = first; page <= last; page++) {
      if (!alive()) return;
      const text = searchCache.get(page) || await pageText(page);
      searchCache.set(page, text);
      if (text) parts.push('第 ' + page + ' 页\n' + text);
    }
    if (!parts.length) throw new Error('这个范围没有文字层，可粘贴 OCR 结果到 AI 工作台');
    study(parts.join('\n\n'), title + ' · ' + (chapterOnly && chapter?.title ? chapter.title : '第 ' + first + ' 页'));
  }

  function registerHandlers() {
    shell.setActionHandler(action => {
      if (action === 'back') flushProgress();
      else if (action === 'bookmark') toggleBookmark().catch(report);
    });
    shell.setShortcutHandler(action => {
      if (action === 'next') turn(1);
      else if (action === 'prev') turn(-1);
      else if (action === 'next-chapter') jumpChapter(1);
      else if (action === 'prev-chapter') jumpChapter(-1);
      else if (action === 'search') focusSearch();
      else if (action === 'toc') {
        if (shell.navPanel.isOpen) shell.closePanels(); else shell.openPanel('nav', 'toc');
      } else if (action === 'bookmark') toggleBookmark().catch(report);
    });
    shell.setTurnHandler(turn);
    shell.onProgressChange(percent => {
      if (!numPages) return;
      goToPage(Math.round(clamp(Number(percent) || 0, 0, 100) / 100 * numPages));
    });
    shell.onPanelChange(name => {
      if (name === null && searchTabAdded) resetSearch();
    });
  }

  function flushProgress() {
    if (progressTimer) { clearTimeout(progressTimer); progressTimer = 0; }
    if (!ready || !update) return;
    const percent = numPages ? Math.round(currentPage / numPages * 100) : 0;
    Promise.resolve(update({ position: currentPage, percent, pageCount: numPages })).catch(report);
  }

  function cleanup() {
    if (closed) return;
    closed = true;
    searchToken++;
    cancelAllRenders();
    clearTimeout(progressTimer);
    pageObserver?.disconnect();
    resizeObserver?.disconnect();
    if (scrollFrame) cancelAnimationFrame(scrollFrame);
    clearTurnAnimation();
    try { stopReaderSettings?.(); } catch { /* ignore */ }
    finishWheelZoom({ commit: false });
    clearPinchPreview();
    flushProgress();
    try { loadingTask?.destroy?.(); } catch { /* ignore */ }
    try {
      shell.setActionHandler(null);
      shell.setShortcutHandler(null);
      shell.setTurnHandler(null);
      shell.onProgressChange(null);
      shell.onPanelChange(null);
    } catch { /* ignore */ }
  }

  async function toggleBookmark() {
    if (!ready) return;
    const existing = findBookmark(annotations, { page: currentPage });
    if (existing) {
      await store.removeAnnotation(existing.id);
      annotations = annotations.filter(item => item.id !== existing.id);
      renderNav();
      shell.setBookmarked(false, { animate: true });
      notice('已移除书签');
      return;
    }
    const record = createAnnotation({
      resourceId, type: 'bookmark', cfi: '', page: currentPage,
      chapter: outlineLabel(currentPage), excerpt: '第 ' + currentPage + ' 页',
      percent: numPages ? Math.round(currentPage / numPages * 100) : 0,
    });
    if (!record) return;
    await store.putAnnotation(record);
    annotations = sortAnnotations([...annotations, record]);
    renderNav();
    shell.setBookmarked(true, { animate: true });
    notice('已添加书签');
  }

  shell.setMeta({ title, subtitle: 'PDF 文档' });
  shell.setStatus('正在打开…', { busy: true });
  shell.setProgress({ percent: 0, chapter: '', page: null, total: null });
  shell.setBookmarked(false);
  registerHandlers();

  if (!file) { fail('找不到本地文件，请重新导入。'); return; }

  let store;
  try {
    store = await import('../store.js');
  } catch (error) {
    fail('打开失败。无法读取本地书签。', error);
    return;
  }
  if (!alive()) return;
  try {
    annotations = sortAnnotations((await store.listAnnotations(resourceId)).map(normalizeAnnotation).filter(Boolean))
      .filter(item => item.type === 'bookmark');
  } catch (error) {
    console.warn('读取 PDF 书签失败', error);
    annotations = [];
  }
  if (!alive()) return;

  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const { default: worker } = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
    if (!alive()) return;
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
    const base = new URL(import.meta.env.DEV ? './node_modules/pdfjs-dist/' : './pdf-assets/', location.href).href;
    const data = new Uint8Array(await file.arrayBuffer());
    if (!alive()) return;
    loadingTask = pdfjs.getDocument({
      data,
      cMapUrl: base + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/',
      wasmUrl: base + 'wasm/',
      isEvalSupported: false, useWorkerFetch: true, enableXfa: false,
    });
    signal.addEventListener('abort', () => { loadingTask?.destroy?.().catch?.(() => {}); }, { once: true });
    pdf = await loadingTask.promise;
    if (!alive()) return;
    numPages = pdf.numPages;
    await loadOutline();
    if (!alive()) return;
    pageSizes = [null];
    for (let page = 1; page <= numPages; page++) {
      if (!alive()) return;
      const pdfPage = await pdf.getPage(page);
      const viewport = pdfPage.getViewport({ scale: 1 });
      pageSizes[page] = { width: viewport.width, height: viewport.height };
      if (numPages > 60 && page % 8 === 0) shell.setStatus('正在准备 PDF 页面 ' + page + ' / ' + numPages, { busy: true });
    }
    if (!alive()) return;
    currentPage = clamp(Number(resource.position) || 1, 1, numPages);
    buildShell();
    buildSearchToolbar();
    renderNav();
    setupSettings();
    stopReaderSettings = watchReaderSettings(store => {
      if (!alive()) return;
      preferences = normalizeReaderPreferences(resourceId ? readerSettingsFor(store, resourceId) : store.global);
      syncSettings();
    });
    ready = true;
    shell.setStatus('');
    renderNav();
    updateProgress(currentPage, { save: false });
    renderPage(1);
    renderPage(currentPage);
    signal.addEventListener('abort', cleanup, { once: true });
  } catch (error) {
    if (signal.aborted) return;
    fail(error?.name === 'PasswordException'
      ? '此 PDF 需要密码。请导入已解锁的文件。'
      : '打开失败。' + errorText(error), error);
  }

  // 暴露给内部闭包之外的清理路径（保持与 book 模块一致的 abort 行为）。
  if (signal.aborted) cleanup();
}

export default mountPdfReader;
