import { styleTokens, type DesignMotion, type DesignStyle } from './tokens.js';

export type ReaderPanelSide = 'left' | 'right';
export type ReaderPanelMode = 'docked' | 'modal' | 'sheet';
export type ReaderPanelEdge = 'left' | 'right' | 'bottom';

export type ReaderPanelPresentation = {

  readonly mode: ReaderPanelMode;

  readonly edge: ReaderPanelEdge;
  readonly modal: boolean;
  readonly scrim: boolean;
  readonly role: 'dialog' | 'complementary';
  readonly safeArea: 'bottom' | 'sides' | 'all';
  readonly width: number;
};






export function readerPanelPresentation(
  style: DesignStyle,
  viewportWidth: number,
  side: ReaderPanelSide = 'left',
  pinned = false,
): ReaderPanelPresentation {
  const tokens = styleTokens[style].reader;
  const width = Math.max(0, Number.isFinite(viewportWidth) ? viewportWidth : 0);
  if (width >= tokens.dockedBreakpoint) {
    return {
      mode: 'docked',
      edge: side === 'right' ? 'right' : 'left',
      modal: !pinned,
      scrim: !pinned,
      role: pinned ? 'complementary' : 'dialog',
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





export function readerPanelFocusPolicy(
  presentation: ReaderPanelPresentation,
  _pinned: boolean,
): ReaderPanelFocusPolicy {
  if (presentation.modal) {
    return { trapFocus: true, isolateBackground: true, restoreFocus: 'always' };
  }
  return {
    trapFocus: false,
    isolateBackground: false,
    restoreFocus: 'if-contained',
  };
}

export type ReaderPageTurnResolution = {
  readonly mode: 'slide' | 'none';
  readonly reason: 'enabled' | 'disabled' | 'appearance-reduced';
};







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
