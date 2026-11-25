let source = null;

export function rememberCoverFrame(id, element) {
  if (!id || !element) return;
  const rect = element.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  source = { id, rect, aspect: rect.width / rect.height };
}

export function animateCoverToDetail(element, id) {
  if (!element || !source || source.id !== id) return;
  const from = source;
  source = null;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const target = element.getBoundingClientRect();
  if (!target.width || !target.height) return;
  const easing = 'cubic-bezier(.05, .7, .1, 1)';
  const targetAspect = target.width / target.height;
  if (Math.abs(targetAspect - from.aspect) > 0.08) {
    element.animate([
      { opacity: 0, transform: 'scale(.98)' },
      { opacity: 1, transform: 'none' },
    ], { duration: 220, easing });
    return;
  }
  const dx = from.rect.left - target.left;
  const dy = from.rect.top - target.top;
  const sx = from.rect.width / target.width;
  const sy = from.rect.height / target.height;
  element.animate([
    { transformOrigin: 'top left', transform: 'translate(' + dx + 'px, ' + dy + 'px) scale(' + sx + ', ' + sy + ')' },
    { transformOrigin: 'top left', transform: 'none' },
  ], { duration: 260, easing });
}

export function clearCoverSource() {
  source = null;
}
