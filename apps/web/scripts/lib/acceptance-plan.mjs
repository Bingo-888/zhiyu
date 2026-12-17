/**
 * Pure acceptance-matrix planning shared by the Web audit and its Node tests.
 * Keep browser/server concerns out of this module so the matrix stays cheap to
 * verify before the production bundle is launched.
 */

export const ACCEPTANCE_WIDTHS = Object.freeze([
  390, 412, 600, 601, 720, 820, 900, 1008, 1200, 1280, 1440,
]);

export const ACCEPTANCE_GRID = Object.freeze({
  styles: Object.freeze(['md3', 'winui']),
  themes: Object.freeze(['light', 'dark']),
  motions: Object.freeze(['standard', 'reduced']),
  zooms: Object.freeze(['normal', '200']),
});

/**
 * Simulates 200% text scaling through the same shared typography variables the
 * browser layout consumes. Layout pixels and viewport width stay unchanged, so
 * overflow and target-size rules are exercised as text-only zoom.
 */
export const TEXT_ZOOM_CSS = [
  ':root{',
  '--font-size-display:68px;--line-height-display:84px;',
  '--font-size-display-small:56px;--line-height-display-small:72px;',
  '--font-size-page-title:48px;--line-height-page-title:64px;',
  '--font-size-section:40px;--line-height-section:56px;',
  '--font-size-card-title:32px;--line-height-card-title:48px;',
  '--font-size-body:30px;--line-height-body:48px;',
  '--font-size-label:26px;--line-height-label:40px;',
  '--font-size-meta:24px;--line-height-meta:36px;',
  '}',
].join('');

export function buildAcceptanceCells() {
  const cells = [];
  for (const width of ACCEPTANCE_WIDTHS) {
    for (const style of ACCEPTANCE_GRID.styles) {
      for (const theme of ACCEPTANCE_GRID.themes) {
        for (const motion of ACCEPTANCE_GRID.motions) {
          for (const zoom of ACCEPTANCE_GRID.zooms) {
            const id = `${width}-${style}-${theme}-${motion}-${zoom}`;
            cells.push(
              Object.freeze({
                id,
                width,
                height: width <= 412 ? 844 : width === 600 ? 900 : 900,
                style,
                theme,
                motion,
                zoom,
                label: `${width}px · ${style} · ${theme} · ${motion} · ${zoom === '200' ? '200% 文本' : '100% 文本'}`,
              }),
            );
          }
        }
      }
    }
  }
  return cells;
}

export function expectedNavigationSkeleton(width) {
  if (width < 600) return 'bottom';
  if (width < 1008) return 'rail';
  return 'expanded';
}

export function expectedAssistantSurface(width, style) {
  if (width < 720) return 'fullscreen';
  const nav = width < 600 ? 0 : width < 1008 ? 88 : 248;
  const gap = style === 'md3' ? 24 : 20;
  const readable = width - nav;
  return readable >= 700 + 420 + gap ? 'docked' : 'modal';
}

export function expectedDialogPlacement(width, style) {
  return style === 'md3' && width < 600 ? 'sheet' : 'centered';
}

export function describeAcceptanceFailure({
  screen,
  state,
  cell,
  type,
  detail,
}) {
  const where = cell
    ? `${cell.width}px/${cell.style}/${cell.theme}/${cell.motion}/${cell.zoom === '200' ? '200% 文本' : '100% 文本'}`
    : '共享检查';
  return `[${screen}/${state}] ${where} — ${type}: ${detail}`;
}

export const NATIVE_ACCEPTANCE_MATRIX = Object.freeze({
  android: Object.freeze([
    Object.freeze({
      id: 'android-phone-bottom',
      label: 'Android 手机底栏 · 圆润 · 浅色 · 标准动效',
      shell: 'bottom',
      style: 'md3',
      theme: 'light',
      motion: 'standard',
      fontScale: 1,
      widthDp: 411,
    }),
    Object.freeze({
      id: 'android-tablet-rail',
      label: 'Android 平板导轨 · 紧凑 · 深色 · 减弱动效',
      shell: 'rail',
      style: 'winui',
      theme: 'dark',
      motion: 'reduced',
      fontScale: 1,
      widthDp: 640,
    }),
    Object.freeze({
      id: 'android-font-scale-150',
      label: 'Android 150% 系统字号 · 圆润 · 深色 · 减弱动效',
      shell: 'bottom',
      style: 'md3',
      theme: 'dark',
      motion: 'reduced',
      fontScale: 1.5,
      widthDp: 411,
    }),
  ]),
  windows: Object.freeze([
    Object.freeze({
      id: 'windows-compact-rail',
      label: 'Windows 图标轨 · 圆润 · 浅色 · 标准动效',
      shell: 'compactRail',
      style: 'md3',
      theme: 'light',
      motion: 'standard',
      fontScale: 1,
      width: 800,
    }),
    Object.freeze({
      id: 'windows-expanded-sidebar',
      label: 'Windows 展开导航 · 紧凑 · 深色 · 减弱动效',
      shell: 'expandedSidebar',
      style: 'winui',
      theme: 'dark',
      motion: 'reduced',
      fontScale: 1,
      width: 1400,
    }),
    Object.freeze({
      id: 'windows-font-scale-150',
      label: 'Windows 系统字号 150% · 圆润 · 深色 · 减弱动效',
      shell: 'compactRail',
      style: 'md3',
      theme: 'dark',
      motion: 'reduced',
      fontScale: 1.5,
      width: 800,
    }),
  ]),
});
