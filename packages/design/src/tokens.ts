/**
 * 知屿「屿线」共享设计令牌。
 *
 * This module is pure data: it must not import DOM, React or React Native APIs.
 * Web maps these tokens to CSS custom properties (see `designTokenCss`), and the
 * native apps map them to StyleSheet / Animated parameters.
 */

export type DesignStyle = 'md3' | 'winui';
export type ColorScheme = 'light' | 'dark';
export type DesignMotion = 'standard' | 'reduced';

export type ColorTokens = {
  canvas: string;
  nav: string;
  surface: string;
  inset: string;
  ink: string;
  inkSecondary: string;
  inkTertiary: string;
  line: string;
  controlBorder: string;
  accent: string;
  onAccent: string;
  accentSoft: string;
  buoy: string;
  buoySoft: string;
  danger: string;
  dangerSoft: string;
  onDanger: string;
  hover: string;
  pressed: string;
  scrim: string;
  ripple: string;
};

export const colors = {
  light: {
    canvas: '#E9EFEA',
    nav: '#DEE8E1',
    surface: '#FCFEFB',
    inset: '#E1EAE4',
    ink: '#14231F',
    inkSecondary: '#465A53',
    inkTertiary: '#52675E',
    line: '#C4D2CA',
    controlBorder: '#6B8278',
    accent: '#116B58',
    onAccent: '#FFFFFF',
    accentSoft: '#D5E9E0',
    buoy: '#A64325',
    buoySoft: '#F6DED3',
    danger: '#AB342D',
    dangerSoft: '#F8DEDA',
    onDanger: '#FFFFFF',
    hover: 'rgba(17, 107, 88, 0.08)',
    pressed: 'rgba(17, 107, 88, 0.14)',
    scrim: 'rgba(6, 24, 18, 0.48)',
    ripple: 'rgba(17, 107, 88, 0.18)',
  },
  dark: {
    canvas: '#0B1714',
    nav: '#10211D',
    surface: '#162923',
    inset: '#223A32',
    ink: '#ECF3ED',
    inkSecondary: '#AEC2B8',
    inkTertiary: '#9BB2A7',
    line: '#395248',
    controlBorder: '#6F8B80',
    accent: '#7AD9BD',
    onAccent: '#06251E',
    accentSoft: '#173F34',
    buoy: '#FF9C7C',
    buoySoft: '#45271D',
    danger: '#FF9E91',
    dangerSoft: '#46201B',
    onDanger: '#06251E',
    hover: 'rgba(122, 217, 189, 0.10)',
    pressed: 'rgba(122, 217, 189, 0.16)',
    scrim: 'rgba(0, 0, 0, 0.60)',
    ripple: 'rgba(122, 217, 189, 0.22)',
  },
} as const satisfies Record<ColorScheme, ColorTokens>;

export type TypographyRole =
  | 'display'
  | 'displaySmall'
  | 'pageTitle'
  | 'section'
  | 'cardTitle'
  | 'body'
  | 'label'
  | 'meta';

export type TypeToken = {
  readonly size: number;
  readonly lineHeight: number;
  readonly weight: number;
};

/** 字号角色：展示标题 34/42·700（小屏 28/36）、页/区标题 24/32·600、小节 20/28·600、卡片标题 16/24·600、正文 15/24·400、标签 13/20·600、元信息 12/18·500。 */
export const typography = {
  display: { size: 34, lineHeight: 42, weight: 700 },
  displaySmall: { size: 28, lineHeight: 36, weight: 700 },
  pageTitle: { size: 24, lineHeight: 32, weight: 600 },
  section: { size: 20, lineHeight: 28, weight: 600 },
  cardTitle: { size: 16, lineHeight: 24, weight: 600 },
  body: { size: 15, lineHeight: 24, weight: 400 },
  label: { size: 13, lineHeight: 20, weight: 600 },
  meta: { size: 12, lineHeight: 18, weight: 500 },
} as const satisfies Record<TypographyRole, TypeToken>;

/** 不联网加载字体：Web 使用离线人文无衬线回退栈，原生使用平台中文 UI 系统字体。 */
export const fontFamilies = {
  web: "'MiSans', 'HarmonyOS Sans SC', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei UI', system-ui, sans-serif",
  android: 'sans-serif',
  windows: "'Segoe UI', 'Microsoft YaHei UI', sans-serif",
} as const;

/** 间距刻度：4/8/12/16/20/24/32/40/48/64。 */
export const spacing = [4, 8, 12, 16, 20, 24, 32, 40, 48, 64] as const;

/** Non-style-dependent shape primitives (checkboxes, circles, hard resets). */
export const shape = { none: 0, checkbox: 4, circle: '50%' } as const;

export const space = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
  xxxl: 40,
  huge: 48,
  giant: 64,
} as const;

export type SpacingToken = keyof typeof space;

export const layout = {
  contentMaxWidth: 1120,
  readingMaxWidth: 880,
  formMaxWidth: 720,
  breakpoints: {
    compactRail: 600,
    expandedSidebar: 1008,
  },
  navigation: {
    iconSize: 24,
    compactIconSize: 20,
    brandSize: 32,
    brandBarHeight: 56,
    minTarget: 44,
    androidMinTarget: 48,
    web: { bottomHeight: 64, railWidth: 88, expandedWidth: 248 },
    android: { bottomHeight: 64, railWidth: 88 },
    windows: { compactRailWidth: 48, expandedWidth: 248 },
  },
} as const;

/** Non-motion notice timings shared by Web and native (for example Toast visibility). */
export const notices = {
  toastVisibleMs: 4200,
  feedbackVisibleMs: 800,
  feedbackErrorVisibleMs: 1400,
} as const;

export type Radii = {
  readonly card: number;
  readonly inset: number;
  readonly control: number;
  readonly pill: number;
  readonly navItem: number;
};

export type SelectionIndicator = {
  readonly kind: 'pill' | 'bar';
  readonly barWidth: number;
};

export type ElevationTokens = {
  readonly card: string;
  readonly raised: string;
  readonly overlay: string;
};

export type NativeElevationToken = {
  readonly shadowColor: string;
  readonly shadowOpacity: number;
  readonly shadowRadius: number;
  readonly shadowOffset: { readonly width: number; readonly height: number };
  readonly elevation: number;
};

export type NativeElevationTokens = {
  readonly card: NativeElevationToken;
  readonly raised: NativeElevationToken;
  readonly overlay: NativeElevationToken;
};

export type MotionDurations = {
  readonly response: number;
  readonly state: number;
  readonly enter: number;
  readonly exit: number;
  readonly spatial: number;
  readonly stagger: number;
  readonly ripple: number;
};

export type MotionEasings = {
  readonly standard: string;
  readonly emphasized: string;
  readonly decelerate: string;
  readonly accelerate: string;
  readonly spring: string;
};

export type CubicBezier = readonly [number, number, number, number];

export type MotionCurves = {
  readonly standard: CubicBezier;
  readonly emphasized: CubicBezier;
  readonly decelerate: CubicBezier;
  readonly accelerate: CubicBezier;
  readonly spring: CubicBezier;
};

export type MotionTokens = {
  readonly durations: MotionDurations;
  readonly easings: MotionEasings;
  /** Numeric curves for native Animated/Easing consumption. */
  readonly curves: MotionCurves;
  readonly offsets: { readonly small: number; readonly medium: number; readonly large: number };
  readonly scales: {
    readonly pressButton: number;
    readonly pressIcon: number;
    readonly enter: number;
    readonly exit: number;
  };
};

export type StyleFeedbackTokens = {
  readonly ripple: boolean;
  readonly pressScaleButton: number;
  readonly pressScaleIcon: number;
};

export type AssistantLayoutTokens = {
  /** Docked project assistant column width. */
  readonly width: number;
  /** Main content readable width that must remain after docking. */
  readonly minMainWidth: number;
  /** Below this viewport width the modal assistant fills the viewport. */
  readonly fullscreenBreakpoint: number;
  /** Gap between the main content column and the docked assistant. */
  readonly gap: number;
  /** Horizontal page inset while the docked assistant is present. */
  readonly pageInset: number;
};

export type ReaderTokens = {
  /** Width of a docked reader sidebar. */
  readonly panelWidth: number;
  /** At or above this viewport width panels dock beside the reading stage. */
  readonly dockedBreakpoint: number;
  /** Rounded style below this width uses a bottom sheet; compact always uses a side drawer. */
  readonly sheetBreakpoint: number;
  /** Maximum bottom-sheet height as a viewport-height percentage. */
  readonly sheetMaxHeight: number;
};

export type StyleTokens = {
  readonly id: DesignStyle;
  readonly label: '圆润' | '紧凑';
  readonly radii: Radii;
  readonly selection: SelectionIndicator;
  readonly density: {
    readonly controlHeight: number;
    readonly minTarget: number;
    readonly pageGap: number;
    readonly cardPadding: number;
  };
  readonly feedback: StyleFeedbackTokens;
  readonly elevation: Record<ColorScheme, ElevationTokens>;
  readonly nativeElevation: Record<ColorScheme, NativeElevationTokens>;
  readonly assistant: AssistantLayoutTokens;
  readonly reader: ReaderTokens;
  readonly motion: MotionTokens;
};

const md3Motion: MotionTokens = {
  durations: { response: 90, state: 160, enter: 260, exit: 180, spatial: 340, stagger: 35, ripple: 420 },
  easings: {
    standard: 'cubic-bezier(0.2, 0, 0, 1)',
    emphasized: 'cubic-bezier(0.2, 0, 0, 1)',
    decelerate: 'cubic-bezier(0.05, 0.7, 0.1, 1)',
    accelerate: 'cubic-bezier(0.3, 0, 0.8, 0.15)',
    spring: 'cubic-bezier(0.22, 1.15, 0.36, 1)',
  },
  curves: {
    standard: [0.2, 0, 0, 1],
    emphasized: [0.2, 0, 0, 1],
    decelerate: [0.05, 0.7, 0.1, 1],
    accelerate: [0.3, 0, 0.8, 0.15],
    spring: [0.22, 1.15, 0.36, 1],
  },
  offsets: { small: 4, medium: 10, large: 20 },
  scales: { pressButton: 1, pressIcon: 1, enter: 0.96, exit: 0.98 },
};

const winuiMotion: MotionTokens = {
  durations: { response: 70, state: 120, enter: 200, exit: 140, spatial: 260, stagger: 24, ripple: 0 },
  easings: {
    standard: 'cubic-bezier(0.1, 0.9, 0.2, 1)',
    emphasized: 'cubic-bezier(0.1, 0.9, 0.2, 1)',
    decelerate: 'cubic-bezier(0.1, 0.9, 0.2, 1)',
    accelerate: 'cubic-bezier(0.7, 0, 1, 0.5)',
    spring: 'cubic-bezier(0.1, 0.9, 0.2, 1)',
  },
  curves: {
    standard: [0.1, 0.9, 0.2, 1],
    emphasized: [0.1, 0.9, 0.2, 1],
    decelerate: [0.1, 0.9, 0.2, 1],
    accelerate: [0.7, 0, 1, 0.5],
    spring: [0.1, 0.9, 0.2, 1],
  },
  offsets: { small: 2, medium: 6, large: 10 },
  scales: { pressButton: 0.985, pressIcon: 0.95, enter: 0.985, exit: 0.99 },
};

export const styleTokens: Record<DesignStyle, StyleTokens> = {
  md3: {
    id: 'md3',
    label: '圆润',
    radii: { card: 20, inset: 14, control: 14, pill: 999, navItem: 999 },
    selection: { kind: 'pill', barWidth: 0 },
    density: { controlHeight: 48, minTarget: 48, pageGap: 24, cardPadding: 20 },
    feedback: { ripple: true, pressScaleButton: 1, pressScaleIcon: 1 },
    elevation: {
      light: {
        card: '0 1px 2px rgba(17, 35, 29, 0.06), 0 2px 8px rgba(17, 35, 29, 0.04)',
        raised: '0 4px 16px rgba(17, 35, 29, 0.1)',
        overlay: '0 12px 32px rgba(17, 35, 29, 0.16)',
      },
      dark: {
        card: '0 1px 2px rgba(0, 0, 0, 0.3), 0 2px 8px rgba(0, 0, 0, 0.18)',
        raised: '0 4px 16px rgba(0, 0, 0, 0.36)',
        overlay: '0 12px 32px rgba(0, 0, 0, 0.5)',
      },
    },
    nativeElevation: {
      light: {
        card: { shadowColor: '#11231D', shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
        raised: { shadowColor: '#11231D', shadowOpacity: 0.12, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
        overlay: { shadowColor: '#11231D', shadowOpacity: 0.18, shadowRadius: 32, shadowOffset: { width: 0, height: 12 }, elevation: 8 },
      },
      dark: {
        card: { shadowColor: '#000000', shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
        raised: { shadowColor: '#000000', shadowOpacity: 0.36, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
        overlay: { shadowColor: '#000000', shadowOpacity: 0.5, shadowRadius: 32, shadowOffset: { width: 0, height: 12 }, elevation: 8 },
      },
    },
    assistant: {
      width: 420,
      minMainWidth: 700,
      fullscreenBreakpoint: 720,
      gap: 24,
      pageInset: 20,
    },
    reader: {
      panelWidth: 352,
      dockedBreakpoint: 900,
      sheetBreakpoint: 700,
      sheetMaxHeight: 78,
    },
    motion: md3Motion,
  },
  winui: {
    id: 'winui',
    label: '紧凑',
    radii: { card: 8, inset: 6, control: 6, pill: 4, navItem: 6 },
    selection: { kind: 'bar', barWidth: 3 },
    density: { controlHeight: 44, minTarget: 44, pageGap: 20, cardPadding: 16 },
    feedback: { ripple: false, pressScaleButton: 0.985, pressScaleIcon: 0.95 },
    elevation: {
      light: {
        card: '0 1px 2px rgba(16, 35, 31, 0.08)',
        raised: '0 2px 8px rgba(16, 35, 31, 0.1)',
        overlay: '0 8px 24px rgba(16, 35, 31, 0.16)',
      },
      dark: {
        card: '0 1px 2px rgba(0, 0, 0, 0.28)',
        raised: '0 2px 8px rgba(0, 0, 0, 0.34)',
        overlay: '0 8px 24px rgba(0, 0, 0, 0.5)',
      },
    },
    nativeElevation: {
      light: {
        card: { shadowColor: '#10231F', shadowOpacity: 0.08, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
        raised: { shadowColor: '#10231F', shadowOpacity: 0.1, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
        overlay: { shadowColor: '#10231F', shadowOpacity: 0.16, shadowRadius: 24, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
      },
      dark: {
        card: { shadowColor: '#000000', shadowOpacity: 0.28, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
        raised: { shadowColor: '#000000', shadowOpacity: 0.34, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
        overlay: { shadowColor: '#000000', shadowOpacity: 0.5, shadowRadius: 24, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
      },
    },
    assistant: {
      width: 420,
      minMainWidth: 700,
      fullscreenBreakpoint: 720,
      gap: 20,
      pageInset: 16,
    },
    reader: {
      panelWidth: 320,
      dockedBreakpoint: 900,
      sheetBreakpoint: 0,
      sheetMaxHeight: 78,
    },
    motion: winuiMotion,
  },
};

export type EffectiveMotion = {
  readonly motion: DesignMotion;
  readonly reduced: boolean;
  readonly durations: MotionDurations;
  readonly easings: MotionEasings;
  readonly curves: MotionCurves;
  readonly offsets: MotionTokens['offsets'];
  readonly scales: MotionTokens['scales'];
};

/** Standard durations/offsets/scales come from the style; reduced zeroes durations and offsets and normalizes scales to 1. */
export function motionTokens(style: DesignStyle, motion: DesignMotion): EffectiveMotion {
  const base = styleTokens[style].motion;
  if (motion === 'reduced') {
    return {
      motion,
      reduced: true,
      durations: { response: 0, state: 0, enter: 0, exit: 0, spatial: 0, stagger: 0, ripple: 0 },
      easings: base.easings,
      curves: base.curves,
      offsets: { small: 0, medium: 0, large: 0 },
      scales: { pressButton: 1, pressIcon: 1, enter: 1, exit: 1 },
    };
  }
  return { motion, reduced: false, ...base };
}

export type ControlKind = 'button' | 'icon';

export type FeedbackPlan = {
  readonly ripple: boolean;
  readonly pressScale: number;
  readonly selection: SelectionIndicator;
  readonly duration: number;
  readonly easing: string;
  readonly curve: CubicBezier;
};

/** Control feedback for a style in its effective motion mode. Reduced mode never ripples or scales. */
export function controlFeedback(style: DesignStyle, motion: DesignMotion, kind: ControlKind = 'button'): FeedbackPlan {
  const tokens = styleTokens[style];
  const effective = motionTokens(style, motion);
  const ripple = tokens.feedback.ripple && !effective.reduced;
  const scale = effective.reduced
    ? 1
    : kind === 'icon'
      ? tokens.feedback.pressScaleIcon
      : tokens.feedback.pressScaleButton;
  return {
    ripple,
    pressScale: scale,
    selection: tokens.selection,
    duration: effective.durations.response,
    easing: effective.easings.decelerate,
    curve: effective.curves.decelerate,
  };
}

export type LayoutRect = { readonly left?: number; readonly top?: number; readonly width: number; readonly height: number };

export type RippleOriginInput =
  | { readonly kind: 'keyboard' }
  | { readonly kind: 'pointer'; readonly clientX: number; readonly clientY: number };

export type RippleGeometry = {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly size: number;
};

/**
 * Material ripple geometry in element-local pixels. Keyboard activation (and
 * assistive click without coordinates) always originates from the centre of
 * the control; pointer activation uses the actual pointer position clamped to
 * the control bounds.
 */
export function rippleGeometry(rect: LayoutRect, origin: RippleOriginInput = { kind: 'keyboard' }): RippleGeometry {
  const left = rect.left ?? 0;
  const top = rect.top ?? 0;
  const width = Math.max(0, rect.width);
  const height = Math.max(0, rect.height);
  const rawX = origin.kind === 'pointer' ? origin.clientX - left : width / 2;
  const rawY = origin.kind === 'pointer' ? origin.clientY - top : height / 2;
  const x = Math.min(Math.max(rawX, 0), width);
  const y = Math.min(Math.max(rawY, 0), height);
  const radius = Math.ceil(Math.hypot(Math.max(x, width - x), Math.max(y, height - y)));
  return { x, y, radius, size: radius * 2 };
}

export function staggerDelay(index: number, style: DesignStyle, motion: DesignMotion): number {
  if (motion === 'reduced' || index <= 0) return 0;
  return Math.round(index * styleTokens[style].motion.durations.stagger);
}

export type NavigationPlatform = 'web' | 'android' | 'windows';
export type NavigationSkeleton = 'bottom' | 'rail' | 'compactRail' | 'expandedSidebar';

export type NavigationLayout = {
  readonly skeleton: NavigationSkeleton;
  readonly width: number;
  readonly height?: number;
  readonly expanded: boolean;
};

/**
 * Navigation skeleton is decided by platform and viewport only. The visual
 * style (rounded/compact) never swaps the skeleton.
 */
export function navigationLayout(platform: NavigationPlatform, width: number): NavigationLayout {
  const nav = layout.navigation;
  if (platform === 'android') {
    return width < layout.breakpoints.compactRail
      ? { skeleton: 'bottom', width: 0, height: nav.android.bottomHeight, expanded: false }
      : { skeleton: 'rail', width: nav.android.railWidth, expanded: false };
  }
  if (platform === 'windows') {
    return width < layout.breakpoints.expandedSidebar
      ? { skeleton: 'compactRail', width: nav.windows.compactRailWidth, expanded: false }
      : { skeleton: 'expandedSidebar', width: nav.windows.expandedWidth, expanded: true };
  }
  if (width < layout.breakpoints.compactRail) {
    return { skeleton: 'bottom', width: 0, height: nav.web.bottomHeight, expanded: false };
  }
  if (width < layout.breakpoints.expandedSidebar) {
    return { skeleton: 'rail', width: nav.web.railWidth, expanded: false };
  }
  return { skeleton: 'expandedSidebar', width: nav.web.expandedWidth, expanded: true };
}

export type AssistantSurface = 'docked' | 'modal' | 'fullscreen';

export type AssistantLayout = {
  readonly surface: AssistantSurface;
  readonly panelWidth: number;
  readonly gap: number;
  readonly pageInset: number;
  /** Width available after platform navigation (before page insets). */
  readonly availableWidth: number;
  /** Readable main content width when docked; zero for modal/fullscreen. */
  readonly mainWidth: number;
  /** Available width needed to dock at the configured readable main width. */
  readonly requiredWidth: number;
};

/**
 * Decides the project assistant surface from the real viewport, navigation
 * width and style density. Web passes the measured navigation width so a
 * platform rail/sidebar change can push the assistant back into modal mode;
 * native passes its live window width and uses the same shared thresholds.
 */
export function assistantLayout(
  platform: NavigationPlatform,
  viewportWidth: number,
  style: DesignStyle,
  measuredNavigationWidth?: number,
): AssistantLayout {
  const tokens = styleTokens[style].assistant;
  const width = Math.max(0, Number.isFinite(viewportWidth) ? viewportWidth : 0);
  const navigationWidth = Math.max(
    0,
    measuredNavigationWidth ?? navigationLayout(platform, width).width,
  );
  const availableWidth = Math.max(0, width - navigationWidth);
  const requiredWidth = tokens.width + tokens.gap + tokens.pageInset * 2 + tokens.minMainWidth;
  if (width < tokens.fullscreenBreakpoint) {
    return {
      surface: 'fullscreen',
      panelWidth: width,
      gap: 0,
      pageInset: 0,
      availableWidth,
      mainWidth: 0,
      requiredWidth,
    };
  }
  if (availableWidth >= requiredWidth) {
    return {
      surface: 'docked',
      panelWidth: tokens.width,
      gap: tokens.gap,
      pageInset: tokens.pageInset,
      availableWidth,
      mainWidth: availableWidth - tokens.width - tokens.gap - tokens.pageInset * 2,
      requiredWidth,
    };
  }
  return {
    surface: 'modal',
    panelWidth: Math.min(tokens.width, width),
    gap: 0,
    pageInset: tokens.pageInset,
    availableWidth,
    mainWidth: 0,
    requiredWidth,
  };
}

export type DialogPlacement = 'sheet' | 'centered';

/**
 * 模态容器形态：圆润风格在窄屏（与全局导航底栏断点一致）从底部出现，
 * 其余风格与宽度始终为居中对话框。原生据此选底部表单或居中布局，Web 的
 * 媒体查询与此断点保持一致。
 */
export function dialogPlacement(style: DesignStyle, viewportWidth: number): DialogPlacement {
  return style === 'md3' && viewportWidth < layout.breakpoints.compactRail ? 'sheet' : 'centered';
}

export type ResolvedDesign = {
  readonly style: DesignStyle;
  readonly label: StyleTokens['label'];
  readonly scheme: ColorScheme;
  readonly colors: ColorTokens;
  readonly typography: typeof typography;
  readonly fontFamilies: typeof fontFamilies;
  readonly spacing: typeof spacing;
  readonly space: typeof space;
  readonly layout: typeof layout;
  readonly radii: Radii;
  readonly selection: SelectionIndicator;
  readonly density: StyleTokens['density'];
  readonly feedback: StyleFeedbackTokens;
  readonly elevation: ElevationTokens;
  readonly nativeElevation: NativeElevationTokens;
  readonly reader: ReaderTokens;
  readonly motion: EffectiveMotion;
};

export function resolveDesignTokens(style: DesignStyle, scheme: ColorScheme, motion: DesignMotion = 'standard'): ResolvedDesign {
  const styleToken = styleTokens[style];
  return {
    style,
    label: styleToken.label,
    scheme,
    colors: colors[scheme],
    typography,
    fontFamilies,
    spacing,
    space,
    layout,
    radii: styleToken.radii,
    selection: styleToken.selection,
    density: styleToken.density,
    feedback: styleToken.feedback,
    elevation: styleToken.elevation[scheme],
    nativeElevation: styleToken.nativeElevation[scheme],
    reader: styleToken.reader,
    motion: motionTokens(style, motion),
  };
}

/** Relative luminance used for the shared contrast checks. */
export function relativeLuminance(hex: string): number {
  const normalized = hex.replace('#', '');
  const channels = [0, 2, 4].map((offset) => Number.parseInt(normalized.slice(offset, offset + 2), 16) / 255);
  const [r, g, b] = channels.map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

export function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
