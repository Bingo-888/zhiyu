import { controlFeedback, motionTokens, rippleGeometry, type DesignStyle, type RippleOriginInput } from '@zhiyu/design';
import { currentDesignStyle, currentEffectiveMotion } from '../lib/appearance-store';

const INTERACTIVE_SELECTOR =
  'button, a[href], [role="button"], [role="radio"], [role="tab"], [role="checkbox"], [role="switch"], summary';

function resolveRippleHost(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const choice = target.closest('label.choice, label.check');
  if (choice) {
    const visual = choice.querySelector('span');
    return visual instanceof HTMLElement ? visual : choice instanceof HTMLElement ? choice : null;
  }
  const host = target.closest(INTERACTIVE_SELECTOR);
  if (!(host instanceof HTMLElement)) return null;
  // Larger composite targets (for example a stretched project-card title)
  // provide their own card-level press state instead of a title-only ripple.
  if (host.hasAttribute('data-no-ripple')) return null;
  if (host.matches(':disabled, [aria-disabled="true"]')) return null;
  return host;
}

/**
 * Installs the shared control feedback for the whole Web shell:
 * - rounded style: Material ripple from the real pointer position or the
 *   centre of the focused control for keyboard activation;
 * - compact style: no ripple nodes at all (press scaling is CSS driven);
 * - reduced effective motion: neither ripple nor scaling is started.
 */
export function installControlFeedback(): () => void {
  if (typeof document === 'undefined') return () => {};
  const timers = new Set<number>();

  function addRipple(host: HTMLElement, origin: RippleOriginInput) {
    const style: DesignStyle = currentDesignStyle();
    const motion = currentEffectiveMotion();
    const plan = controlFeedback(style, motion);
    if (!plan.ripple) return;
    const rect = host.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    host.classList.add('feedback-surface');
    const geometry = rippleGeometry(rect, origin);
    const ripple = document.createElement('span');
    ripple.className = 'ripple';
    ripple.setAttribute('aria-hidden', 'true');
    ripple.style.left = `${geometry.x - geometry.radius}px`;
    ripple.style.top = `${geometry.y - geometry.radius}px`;
    ripple.style.width = `${geometry.size}px`;
    ripple.style.height = `${geometry.size}px`;

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.clearTimeout(timer);
      timers.delete(timer);
      ripple.remove();
    };
    const effective = motionTokens(style, motion);
    const timer = window.setTimeout(cleanup, effective.durations.ripple + effective.durations.exit);
    timers.add(timer);
    ripple.addEventListener('animationend', cleanup, { once: true });
    host.append(ripple);
  }

  function onPointerDown(event: PointerEvent) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.pointerType !== 'mouse' && !event.isPrimary) return;
    const host = resolveRippleHost(event.target);
    if (!host) return;
    addRipple(host, { kind: 'pointer', clientX: event.clientX, clientY: event.clientY });
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const host = resolveRippleHost(event.target);
    if (!host) return;
    addRipple(host, { kind: 'keyboard' });
  }

  document.addEventListener('pointerdown', onPointerDown, { passive: true });
  document.addEventListener('keydown', onKeyDown);

  return () => {
    document.removeEventListener('pointerdown', onPointerDown);
    document.removeEventListener('keydown', onKeyDown);
    for (const timer of timers) window.clearTimeout(timer);
    timers.clear();
    document.querySelectorAll('.ripple').forEach((node) => node.remove());
  };
}
