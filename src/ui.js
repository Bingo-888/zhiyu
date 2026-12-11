import { isReducedMotion } from './appearance.js';
import { createExitController } from './motion.js';

let modalSequence = 0;

const icons = {
  home: '<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 21v-7h6v7"/>',
  library: '<path d="M4 4h4v16H4zm6 0h4v16h-4zm6 1 3-1 4 15-4 1z"/>',
  cards: '<rect x="5" y="7" width="14" height="13" rx="2"/><path d="M8 3h8M9 12h6m-6 4h4"/>',
  ai: '<path d="m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3zM20 3v4m-2-2h4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m9 3-.6 2.3L6.4 6.5 4 6l-2 3.4 1.8 1.7v1.8L2 14.6 4 18l2.4-.5 2 1.2L9 21h4l.6-2.3 2-1.2 2.4.5 2-3.4-1.8-1.7v-1.8L20 9.4 18 6l-2.4.5-2-1.2L13 3z" transform="translate(1)"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M5 12h13m-5-5 5 5-5 5"/>',
  book: '<path d="M4 6c4-2 6-1 8 0v14c-2-1-5-2-8 0zM20 6c-4-2-6-1-8 0v14c2-1 5-2 8 0z"/>',
  video: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>',
  pdf: '<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 13h6m-6 4h4"/>',
  upload: '<path d="M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5m-8 2V4M7 9l5-5 5 5"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  moreVertical: '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.9-3.9"/>',
  toc: '<path d="M4 6h2m4 0h10M4 12h2m4 0h10M4 18h2m4 0h10"/>',
  bookmark: '<path d="M6 4h12v16l-6-4-6 4z"/>',
  bookmarkFilled: '<path fill="currentColor" stroke="none" d="M6 4h12v16l-6-4-6 4z"/>',
  highlight: '<path d="M14.5 4.5 19.5 9 10 18.5H5.5V14z"/><path d="M4 21h16"/>',
  note: '<path d="M5 4h14v12l-4 4H5z"/><path d="M15 20v-4h4M8 8h8M8 12h5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15.5 5.5A2.5 2.5 0 0 0 13 3H6a3 3 0 0 0-3 3v7a2.5 2.5 0 0 0 2.5 2.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  chevronLeft: '<path d="m14.5 5-7 7 7 7"/>',
  chevronRight: '<path d="m9.5 5 7 7-7 7"/>',
  chevronDown: '<path d="m5 9.5 7 7 7-7"/>',
  arrowUp: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  arrowDown: '<path d="M12 5v14m-6-6 6 6 6-6"/>',
  fullscreen: '<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>',
  fullscreenExit: '<path d="M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5"/>',
  sliders: '<path d="M4 7h8M18 7h2M4 12h2M12 12h8M4 17h8M18 17h2"/>',
  panelLeft: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  panelRight: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  zoomIn: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2M11 8.5v5M8.5 11h5"/>',
  zoomOut: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2M8.5 11h5"/>',
  fitWidth: '<path d="M3 5v14M21 5v14"/><path d="M7 12h10M10 9l-3 3 3 3M14 9l3 3-3 3"/>',
  fitPage: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8v8H8z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
  edit: '<path d="M4 20h4L20 8l-4-4L4 16z"/><path d="m14 6 4 4"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  download: '<path d="M12 4v11m-4-4 4 4 4-4M4 19h16"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  listView: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  undo: '<path d="m9 14-5-5 5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  quiz: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="m8.5 12 2.2 2.2 4.8-5"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2a10 10 0 0 0 0 20 1.7 1.7 0 0 0 1.7-1.7c0-.4-.2-.8-.4-1.1a1.7 1.7 0 0 1 1.2-2.8H16a6 6 0 0 0 6-6c0-4.4-4.5-8.4-10-8.4z"/>',
  storage: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
};

export const icon = name => '<span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false">'
  + icons[name] + '</svg></span>';

export const html = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function options(items, selected) {
  return items.map(([value, label]) => '<option value="' + html(value) + '"'
    + (String(value) === String(selected) ? ' selected' : '') + '>' + html(label) + '</option>').join('');
}

export function button(label, variant = '', glyph = '') {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'button ' + variant;
  if (glyph) element.innerHTML = icon(glyph);
  element.append(document.createTextNode(label));
  return element;
}

export function action(label, command, variant = '', glyph = '', attributes = '') {
  return '<button type="button" class="button ' + variant + (glyph ? ' has-icon' : '')
    + '" data-command="' + html(command) + '"' + (attributes ? ' ' + attributes : '')
    + ' title="' + html(label) + '">'
    + (glyph ? icon(glyph) : '') + '<span class="action-label">' + html(label) + '</span></button>';
}

export function link(label, href, variant = '', glyph = '', attributes = '') {
  return '<a class="button ' + variant + (glyph ? ' has-icon' : '') + '" href="#' + html(href)
    + '" ' + attributes + ' title="' + html(label) + '">' + (glyph ? icon(glyph) : '')
    + '<span class="action-label">' + html(label) + '</span></a>';
}

export function iconButton(label, glyph, attributes = '', className = '') {
  return '<button type="button" class="icon-button' + (className ? ' ' + className : '') + '" ' + attributes
    + ' aria-label="' + html(label)
    + '" title="' + html(label) + '">' + icon(glyph) + '</button>';
}

export function progressBar(value, label) {
  const percent = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  return '<span class="progress" role="progressbar" aria-label="' + html(label)
    + '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + percent
    + '" aria-valuetext="' + percent + '%"><span style="width: ' + percent + '%"></span></span>';
}

let noticeTimer = 0;
let toastController = null;
let toastUpdateAnimation = null;

function ensureToastController() {
  const toast = document.getElementById('toast');
  if (!toast) return null;
  if (!toastController || toastController.element !== toast) {
    toastController = createExitController(toast, {
      attr: 'data-toast-state',
      openValue: 'open',
      closingValue: 'closing',
      fallbackMs: 220,
    });
  }
  return toast;
}

function hideToast({ immediate = false } = {}) {
  const toast = ensureToastController();
  if (!toast) return;
  clearTimeout(noticeTimer);
  noticeTimer = 0;
  toastUpdateAnimation?.cancel();
  toastUpdateAnimation = null;
  if (!toast.textContent) {
    toastController.cancel();
    toast.classList.remove('error');
    return;
  }
  toastController.exit({
    immediate,
    onComplete: () => {
      toast.textContent = '';
      toast.classList.remove('error');
    },
  });
}

export function notice(message, error = false) {
  const text = String(message ?? '');
  const toast = ensureToastController();
  if (!toast) return;
  if (!text) {
    hideToast({ immediate: true });
    return;
  }
  const wasOpen = Boolean(toast.textContent.trim()) && toastController.state() === 'open';
  clearTimeout(noticeTimer);
  noticeTimer = 0;
  toastUpdateAnimation?.cancel();
  toastUpdateAnimation = null;
  toast.classList.toggle('error', Boolean(error));
  toast.textContent = text;
  if (wasOpen) {
    if (!isReducedMotion() && typeof toast.animate === 'function') {
      toastUpdateAnimation = toast.animate(
        [
          { opacity: 0.72, transform: 'scale(0.985)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 140, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
      );
      toastUpdateAnimation.finished?.catch(() => {}).finally(() => {
        toastUpdateAnimation = null;
      });
    }
  } else {
    toastController.enter();
  }
  noticeTimer = setTimeout(() => { hideToast(); }, error ? 8500 : 3800);
}

export function report(error) {
  if (error?.name === 'AbortError') return;
  notice(error?.message || String(error), true);
}

export function heading(title, detail = '', actions = '', leading = '') {
  return '<header class="page-heading"><div>' + leading + '<h1>' + html(title) + '</h1>'
    + (detail ? '<p>' + html(detail) + '</p>' : '') + '</div>'
    + (actions ? '<div class="actions">' + actions + '</div>' : '') + '</header>';
}

export function empty(title, description, glyph, control = '') {
  return '<div class="surface empty"><span class="tile">' + icon(glyph) + '</span><h3>' + html(title)
    + '</h3><p>' + html(description) + '</p>' + control + '</div>';
}

let boundDialog = null;
let dialogController = null;

function ensureDialogController() {
  const dialog = document.getElementById('dialog');
  if (!dialog) return null;
  if (boundDialog !== dialog) {
    boundDialog = dialog;
    dialogController = createExitController(dialog, {
      attr: 'data-dialog-state',
      openValue: 'open',
      closingValue: 'closing',
      fallbackMs: 220,
    });
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      closeModal();
    });
    dialog.addEventListener('close', () => {
      // 原生 dialog.close() 异步派发 close 事件；若期间已重新打开新弹窗，旧事件不应重置当前状态。
      if (!dialog.open) dialogController?.cancel();
    });
  }
  return dialog;
}

export function closeModal({ immediate = false } = {}) {
  const dialog = ensureDialogController();
  if (!dialog || !dialog.open) return Promise.resolve(false);
  if (dialogController.state() === 'idle') dialogController.enter();
  return dialogController.exit({
    immediate,
    onComplete: () => {
      if (dialog.open) dialog.close();
    },
  });
}

export function modal(title, content, submit, handle, { danger = false, closeOnly = false } = {}) {
  const dialog = ensureDialogController();
  if (!dialog) return;
  const wasActive = dialog.open || dialogController.state() !== 'idle';
  dialogController.cancel();
  if (dialog.open) dialog.close();
  if (wasActive) void dialog.offsetWidth;
  const titleId = 'dialog-title-' + (++modalSequence);
  const footerActions = closeOnly
    ? '<button type="button" class="button primary" data-close>关闭</button>'
    : '<button type="button" class="button" data-close>取消</button><button type="submit" class="button '
      + (danger ? 'danger-solid' : 'primary') + '">'
      + html(submit) + '</button>';
  dialog.innerHTML = '<form class="form"><header class="dialog-head"><h2 id="' + titleId + '">' + html(title)
    + '</h2><button type="button" class="icon-button" data-close aria-label="关闭" title="关闭">'
    + icon('close') + '</button></header><div class="dialog-body">' + content
    + '<p class="error-text" role="alert" hidden></p></div><footer class="actions">'
    + footerActions + '</footer></form>';
  dialog.setAttribute('aria-labelledby', titleId);
  for (const control of dialog.querySelectorAll('[data-close]')) {
    control.onclick = () => closeModal();
  }
  const form = dialog.querySelector('form');
  form.onsubmit = async event => {
    event.preventDefault();
    if (closeOnly) {
      closeModal();
      return;
    }
    const control = form.querySelector('[type=submit]');
    if (!control || control.disabled) return;
    control.disabled = true;
    const error = form.querySelector('.error-text');
    error.hidden = true;
    try {
      await handle(new FormData(form));
      if (dialog.querySelector('form') === form) closeModal();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally { control.disabled = false; }
  };
  dialogController.enter();
  dialog.showModal();
  const first = form.querySelector('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea, select');
  (first || form.querySelector('[data-close]'))?.focus();
}
