import {
  colors,
  fontFamilies,
  layout,
  motionTokens,
  shape,
  space,
  spacing,
  styleTokens,
  typography,
  type ColorScheme,
  type DesignStyle,
} from './tokens.js';

function px(value: number): string {
  return `${value}px`;
}

function ms(value: number): string {
  return `${value}ms`;
}

function colorVariables(scheme: ColorScheme): Record<string, string> {
  const palette = colors[scheme];
  return {
    '--color-canvas': palette.canvas,
    '--color-nav': palette.nav,
    '--color-surface': palette.surface,
    '--color-inset': palette.inset,
    '--color-ink': palette.ink,
    '--color-ink-secondary': palette.inkSecondary,
    '--color-ink-tertiary': palette.inkTertiary,
    '--color-line': palette.line,
    '--color-control-border': palette.controlBorder,
    '--color-accent': palette.accent,
    '--color-on-accent': palette.onAccent,
    '--color-accent-soft': palette.accentSoft,
    '--color-buoy': palette.buoy,
    '--color-buoy-soft': palette.buoySoft,
    '--color-danger': palette.danger,
    '--color-danger-soft': palette.dangerSoft,
    '--color-on-danger': palette.onDanger,
    '--color-hover': palette.hover,
    '--color-pressed': palette.pressed,
    '--color-scrim': palette.scrim,
    '--color-ripple': palette.ripple,
    '--color-focus': palette.accent,
  };
}

function typographyVariables(): Record<string, string> {
  const result: Record<string, string> = { '--font-sans': fontFamilies.web };
  for (const [role, token] of Object.entries(typography)) {
    const kebab = role.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    result[`--font-size-${kebab}`] = px(token.size);
    result[`--line-height-${kebab}`] = px(token.lineHeight);
    result[`--font-weight-${kebab}`] = String(token.weight);
  }
  return result;
}

function layoutVariables(): Record<string, string> {
  const result: Record<string, string> = {
    '--content-max-width': px(layout.contentMaxWidth),
    '--reading-max-width': px(layout.readingMaxWidth),
    '--form-max-width': px(layout.formMaxWidth),
    '--nav-icon-size': px(layout.navigation.iconSize),
    '--nav-icon-size-compact': px(layout.navigation.compactIconSize),
    '--nav-brand-size': px(layout.navigation.brandSize),
    '--nav-brand-bar-height': px(layout.navigation.brandBarHeight),
    '--nav-min-target': px(layout.navigation.minTarget),
    '--nav-android-min-target': px(layout.navigation.androidMinTarget),
    '--nav-web-rail-width': px(layout.navigation.web.railWidth),
    '--nav-web-expanded-width': px(layout.navigation.web.expandedWidth),
    '--nav-web-bottom-height': px(layout.navigation.web.bottomHeight),
    '--nav-android-rail-width': px(layout.navigation.android.railWidth),
    '--nav-windows-rail-width': px(layout.navigation.windows.compactRailWidth),
    '--nav-windows-expanded-width': px(layout.navigation.windows.expandedWidth),
    '--radius-none': px(shape.none),
    '--radius-checkbox': px(shape.checkbox),
    '--radius-circle': shape.circle,
  };
  for (const [name, value] of Object.entries(space)) result[`--space-${name}`] = px(value);
  result['--spacing-scale'] = spacing.map(px).join(' ');
  return result;
}

function declarationBlock(selectors: readonly string[], variables: Record<string, string>): string {
  const body = Object.entries(variables)
    .map(([name, value]) => `  ${name}: ${value};`)
    .join('\n');
  return `${selectors.join(',\n')} {\n${body}\n}`;
}

function styleVariables(style: DesignStyle, scheme: ColorScheme): Record<string, string> {
  const tokens = styleTokens[style];
  const motion = motionTokens(style, 'standard');
  const elevation = tokens.elevation[scheme];
  return {
    '--radius-card': px(tokens.radii.card),
    '--radius-inset': px(tokens.radii.inset),
    '--radius-control': px(tokens.radii.control),
    '--radius-pill': px(tokens.radii.pill),
    '--radius-nav-item': px(tokens.radii.navItem),
    '--selection-indicator-width': px(tokens.selection.barWidth),
    '--control-height': px(tokens.density.controlHeight),
    '--min-target': px(tokens.density.minTarget),
    '--page-gap': px(tokens.density.pageGap),
    '--card-padding': px(tokens.density.cardPadding),
    '--assistant-width': px(tokens.assistant.width),
    '--assistant-min-main-width': px(tokens.assistant.minMainWidth),
    '--assistant-gap': px(tokens.assistant.gap),
    '--assistant-page-inset': px(tokens.assistant.pageInset),
    '--assistant-fullscreen-breakpoint': px(tokens.assistant.fullscreenBreakpoint),
    '--reader-panel-width': px(tokens.reader.panelWidth),
    '--reader-docked-breakpoint': px(tokens.reader.dockedBreakpoint),
    '--reader-sheet-max-height': `${tokens.reader.sheetMaxHeight}dvh`,
    '--shadow-card': elevation.card,
    '--shadow-raised': elevation.raised,
    '--shadow-overlay': elevation.overlay,
    '--motion-duration-response': ms(motion.durations.response),
    '--motion-duration-state': ms(motion.durations.state),
    '--motion-duration-enter': ms(motion.durations.enter),
    '--motion-duration-exit': ms(motion.durations.exit),
    '--motion-duration-spatial': ms(motion.durations.spatial),
    '--motion-duration-ripple': ms(motion.durations.ripple),
    '--motion-stagger': ms(motion.durations.stagger),
    '--motion-ease-standard': motion.easings.standard,
    '--motion-ease-emphasized': motion.easings.emphasized,
    '--motion-ease-decelerate': motion.easings.decelerate,
    '--motion-ease-accelerate': motion.easings.accelerate,
    '--motion-ease-spring': motion.easings.spring,
    '--motion-offset-sm': px(motion.offsets.small),
    '--motion-offset-md': px(motion.offsets.medium),
    '--motion-offset-lg': px(motion.offsets.large),
    '--motion-scale-press-button': String(tokens.feedback.pressScaleButton),
    '--motion-scale-press-icon': String(tokens.feedback.pressScaleIcon),
    '--motion-scale-enter': String(motion.scales.enter),
    '--motion-scale-exit': String(motion.scales.exit),
    '--duration': ms(motion.durations.state),
  };
}

const reducedMotionVariables: Record<string, string> = {
  '--motion-duration-response': '0ms',
  '--motion-duration-state': '0ms',
  '--motion-duration-enter': '0ms',
  '--motion-duration-exit': '0ms',
  '--motion-duration-spatial': '0ms',
  '--motion-duration-ripple': '0ms',
  '--motion-stagger': '0ms',
  '--motion-offset-sm': '0px',
  '--motion-offset-md': '0px',
  '--motion-offset-lg': '0px',
  '--motion-scale-press-button': '1',
  '--motion-scale-press-icon': '1',
  '--motion-scale-enter': '1',
  '--motion-scale-exit': '1',
  '--duration': '0ms',
};

/**
 * Complete stylesheet for Web. The same token objects also feed the native
 * StyleSheet/Animated parameters, so Web has no hand-maintained palette.
 */
export function designTokenCss(): string {
  const blocks: string[] = [];
  blocks.push(
    declarationBlock([':root'], {
      ...typographyVariables(),
      ...layoutVariables(),
    }),
  );
  blocks.push(declarationBlock([":root,\n:root[data-theme='light']"], { ...colorVariables('light'), 'color-scheme': 'light' }));
  blocks.push(declarationBlock([":root[data-theme='dark']"], { ...colorVariables('dark'), 'color-scheme': 'dark' }));

  // Compact (winui) is the default base; the rounded style only overrides
  // shape, density, elevation and motion, never the navigation skeleton.
  blocks.push(declarationBlock([':root'], styleVariables('winui', 'light')));
  for (const style of ['md3', 'winui'] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      blocks.push(declarationBlock([`:root[data-style='${style}'][data-theme='${scheme}']`], styleVariables(style, scheme)));
    }
  }
  const reducedRootSelectors = [":root[data-motion='reduced']"];
  for (const style of ['md3', 'winui'] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      reducedRootSelectors.push(
        `:root[data-style='${style}'][data-theme='${scheme}'][data-motion='reduced']`,
      );
    }
  }
  blocks.push(declarationBlock(reducedRootSelectors, reducedMotionVariables));
  blocks.push(
    [
      ":root[data-motion='reduced'] *,",
      ":root[data-motion='reduced'] *::before,",
      ":root[data-motion='reduced'] *::after,",
      ":root[data-motion='reduced'] *::backdrop {",
      '  animation: none !important;',
      '  transition: none !important;',
      '  scroll-behavior: auto !important;',
      '}',
    ].join('\n'),
  );
  return blocks.join('\n');
}

/**
 * Scoped token variables for an embedded surface such as the shared reader
 * shell (which also runs in a standalone WebView document without the app
 * layout head). Selectors stay scoped so the reader's paper/PDF themes remain
 * independent from the app chrome.
 */
export function scopedDesignTokenCss(scope: string): string {
  const blocks: string[] = [];
  blocks.push(
    declarationBlock([scope], {
      ...typographyVariables(),
      ...layoutVariables(),
    }),
  );
  blocks.push(
    declarationBlock([`${scope},\n${scope}[data-theme='light']`], {
      ...colorVariables('light'),
      'color-scheme': 'light',
    }),
  );
  blocks.push(
    declarationBlock([`${scope}[data-theme='dark']`], {
      ...colorVariables('dark'),
      'color-scheme': 'dark',
    }),
  );
  blocks.push(declarationBlock([scope], styleVariables('winui', 'light')));
  for (const style of ['md3', 'winui'] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      blocks.push(
        declarationBlock(
          [`${scope}[data-style='${style}'][data-theme='${scheme}']`],
          styleVariables(style, scheme),
        ),
      );
    }
  }
  const reducedScopeSelectors = [`${scope}[data-motion='reduced']`];
  for (const style of ['md3', 'winui'] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      reducedScopeSelectors.push(
        `${scope}[data-style='${style}'][data-theme='${scheme}'][data-motion='reduced']`,
      );
    }
  }
  blocks.push(declarationBlock(reducedScopeSelectors, reducedMotionVariables));
  blocks.push(
    [
      `${scope}[data-motion='reduced'],`,
      `${scope}[data-motion='reduced'] *,`,
      `${scope}[data-motion='reduced'] *::before,`,
      `${scope}[data-motion='reduced'] *::after,`,
      `${scope}[data-motion='reduced'] *::backdrop {`,
      '  animation: none !important;',
      '  transition: none !important;',
      '  scroll-behavior: auto !important;',
      '}',
    ].join('\n'),
  );
  return blocks.join('\n');
}
