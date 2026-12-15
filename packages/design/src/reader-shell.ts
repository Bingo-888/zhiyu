import { styleTokens, type DesignMotion, type DesignStyle } from './tokens.js';

export type ReaderPanelSide = 'left' | 'right';
export type ReaderPanelMode = 'docked' | 'modal' | 'sheet';
export type ReaderPanelEdge = 'left' | 'right' | 'bottom';

export type ReaderPanelPresentation = {
  /** Docked wide sidebar, edge modal drawer, or rounded narrow bottom sheet. */
  readonly mode: ReaderPanelMode;
  /** Edge the panel enters from and exits to. */
  readonly edge: ReaderPanelEdge;
  readonly modal: boolean;
  readonly scrim: boolean;
  readonly role: 'dialog' | 'complementary';
  readonly safeArea: 'bottom' | 'sides' | 'all';
  readonly width: number;
};

/**
 * Reader panels follow the same viewport/style contract as the app shell:
 * wide screens use docked sidebars; rounded narrow screens use bottom sheets;
 * compact narrow screens use edge-attached side drawers.
 */
export function readerPanelPresentation(
  style: DesignStyle,
  viewportWidth: number,
  side: ReaderPanelSide = 'left',
): ReaderPanelPresentation {
  const tokens = styleTokens[style].reader;
  const width = Math.max(0, Number.isFinite(viewportWidth) ? viewportWidth : 0);
  if (width >= tokens.dockedBreakpoint) {
    return {
      mode: 'docked',
      edge: side === 'right' ? 'right' : 'left',
      modal: false,
      scrim: false,
      role: 'complementary',
      safeArea: 'sides',
      width: tokens.panelWidth,
    };
  }
  if (style === 'md3' && width < tokens.sheetBreakpoint) {
    return {
      mode: 'sheet',
      edge: 'bottom',
      modal: true,
      scrim: true,
      role: 'dialog',
      safeArea: 'bottom',
      width,
    };
  }
  return {
    mode: 'modal',
    edge: side === 'right' ? 'right' : 'left',
    modal: true,
    scrim: true,
    role: 'dialog',
    safeArea: 'all',
    width: Math.min(tokens.panelWidth, width),
  };
}

export type ReaderPanelFocusPolicy = {
  readonly trapFocus: boolean;
  readonly isolateBackground: boolean;
  readonly restoreFocus: 'always' | 'if-contained';
};

/**
 * Modal drawers trap focus and isolate the stage. Docked sidebars stay
 * non-modal only while explicitly pinned; an unpinned docked sidebar behaves
 * like an overlay until it is dismissed.
 */
export function readerPanelFocusPolicy(
  presentation: ReaderPanelPresentation,
  pinned: boolean,
): ReaderPanelFocusPolicy {
  if (presentation.modal) {
    return { trapFocus: true, isolateBackground: true, restoreFocus: 'always' };
  }
  if (pinned) {
    return {
      trapFocus: false,
      isolateBackground: false,
      restoreFocus: 'if-contained',
    };
  }
  return { trapFocus: true, isolateBackground: true, restoreFocus: 'always' };
}

export type ReaderPageTurnResolution = {
  readonly mode: 'slide' | 'none';
  readonly reason: 'enabled' | 'disabled' | 'appearance-reduced';
};

/**
 * Page-turn motion is the conjunction of the reader preference and effective
 * app motion. Explicit saved standard arrives here as `standard`; `auto`
 * follows the system and therefore arrives as reduced when the system asks
 * for reduced motion.
 */
export function readerPageTurnMotion(
  pageAnimation: 'slide' | 'none',
  effectiveMotion: DesignMotion,
): ReaderPageTurnResolution {
  if (pageAnimation !== 'slide') return { mode: 'none', reason: 'disabled' };
  if (effectiveMotion === 'reduced') {
    return { mode: 'none', reason: 'appearance-reduced' };
  }
  return { mode: 'slide', reason: 'enabled' };
}

export type ReaderFullscreenMode = 'native' | 'immersive' | 'pseudo' | 'unsupported';

export type ReaderFullscreenEnvironment = {
  readonly nativeFullscreen: boolean;
  readonly nativeImmersive?: boolean;
  readonly pseudoFullscreen?: boolean;
};

export type ReaderFullscreenCapability = {
  readonly supported: boolean;
  readonly mode: ReaderFullscreenMode;
  readonly reason: string;
};

/**
 * Chooses the strongest available fullscreen capability and always explains
 * why a weaker mode is used. An unavailable capability must be presented with
 * its reason rather than a silent no-op button.
 */
export function readerFullscreenCapability(
  environment: ReaderFullscreenEnvironment,
): ReaderFullscreenCapability {
  if (environment.nativeFullscreen) {
    return { supported: true, mode: 'native', reason: '' };
  }
  if (environment.nativeImmersive) {
    return { supported: true, mode: 'immersive', reason: '' };
  }
  if (environment.pseudoFullscreen) {
    return {
      supported: true,
      mode: 'pseudo',
      reason: '当前环境不支持原生全屏，将使用应用内全屏。',
    };
  }
  return {
    supported: false,
    mode: 'unsupported',
    reason: '当前环境不支持全屏，请使用系统窗口全屏。',
  };
}
