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

export function action(label, command, variant = '', glyph = '') {
  return '<button type="button" class="button ' + variant + '" data-command="' + html(command) + '">'
    + (glyph ? icon(glyph) : '') + html(label) + '</button>';
}

export function link(label, href, variant = '', glyph = '') {
  return '<a class="button ' + variant + '" href="#' + html(href) + '">'
    + (glyph ? icon(glyph) : '') + html(label) + '</a>';
}

let noticeTimer;
export function notice(message, error = false) {
  const toast = document.getElementById('toast');
  clearTimeout(noticeTimer);
  toast.classList.toggle('error', error);
  toast.textContent = message;
  noticeTimer = setTimeout(() => { toast.textContent = ''; }, error ? 8500 : 3800);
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

export function modal(title, content, submit, handle) {
  const dialog = document.getElementById('dialog');
  if (dialog.open) dialog.close();
  const titleId = 'dialog-title-' + (++modalSequence);
  dialog.innerHTML = '<form class="form"><h2 id="' + titleId + '">' + html(title) + '</h2>' + content
    + '<p class="error-text" role="alert" hidden></p><footer class="actions">'
    + '<button type="button" class="button" data-close>取消</button><button type="submit" class="button primary">'
    + html(submit) + '</button></footer></form>';
  dialog.setAttribute('aria-labelledby', titleId);
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  const form = dialog.querySelector('form');
  form.onsubmit = async event => {
    event.preventDefault();
    const control = form.querySelector('[type=submit]');
    if (control.disabled) return;
    control.disabled = true;
    const error = form.querySelector('.error-text');
    error.hidden = true;
    try {
      await handle(new FormData(form));
      if (dialog.querySelector('form') === form) dialog.close();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally { control.disabled = false; }
  };
  dialog.showModal();
}
