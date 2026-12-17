import { scopedDesignTokenCss } from '@zhiyu/design';

/**
 * Shared reader/video chrome styles. Semantic colors, typography, spacing,
 * radii, shadows and motion come from the scoped `@zhiyu/design` variables.
 * Paper/PDF theme colors and media black are intentionally kept as user
 * content, so reading themes never inherit the app chrome palette.
 */
export const READER_CSS = scopedDesignTokenCss('.reading') + `
.reading {
  --r-paper-bg: #eef0f4;
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  background: var(--color-canvas);
  color: var(--color-ink);
  font-family: var(--font-sans);
  font-size: var(--font-size-body);
  line-height: var(--line-height-body);
}
.reading[data-theme="dark"] {
  --r-paper-bg: #141418;
}
.reading[data-reduced-motion="true"] {
  --motion-duration-response: 0ms;
  --motion-duration-state: 0ms;
  --motion-duration-enter: 0ms;
  --motion-duration-exit: 0ms;
  --motion-duration-spatial: 0ms;
  --motion-duration-ripple: 0ms;
  --motion-stagger: 0ms;
  --motion-offset-sm: 0px;
  --motion-offset-md: 0px;
  --motion-offset-lg: 0px;
  --motion-scale-press-button: 1;
  --motion-scale-press-icon: 1;
  --motion-scale-enter: 1;
  --motion-scale-exit: 1;
}
.reading *,
.reading *::before,
.reading *::after {
  box-sizing: border-box;
}
.reading[data-reduced-motion="true"] *,
.reading[data-reduced-motion="true"] *::before,
.reading[data-reduced-motion="true"] *::after {
  animation: none !important;
  transition: none !important;
}
.reading button,
.reading input,
.reading select,
.reading textarea {
  font: inherit;
  color: inherit;
}
.reading :focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.reading button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-xxs);
  min-height: var(--min-target);
  min-width: var(--min-target);
  padding: var(--space-xxs) var(--space-sm);
  border: 1px solid var(--color-control-border);
  border-radius: var(--radius-control);
  background: var(--color-surface);
  color: var(--color-ink);
  font-size: var(--font-size-label);
  line-height: var(--line-height-label);
  font-weight: var(--font-weight-label);
  text-align: center;
  overflow-wrap: anywhere;
  cursor: pointer;
  transition:
    background-color var(--motion-duration-response) var(--motion-ease-standard),
    border-color var(--motion-duration-response) var(--motion-ease-standard),
    color var(--motion-duration-response) var(--motion-ease-standard),
    transform var(--motion-duration-response) var(--motion-ease-standard);
}
.reading button:hover:not(:disabled) {
  background: var(--color-hover);
  border-color: var(--color-accent);
}
.reading button:active:not(:disabled) {
  background: var(--color-pressed);
}
.reading[data-style="winui"] button:active:not(:disabled) {
  transform: scale(var(--motion-scale-press-button));
}
.reading button[aria-pressed="true"],
.reading button[aria-selected="true"] {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent);
}
.reading button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.reading button.primary {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-on-accent);
}
.reading button.danger {
  border-color: var(--color-danger);
  background: var(--color-danger-soft);
  color: var(--color-danger);
}
.reading .reader-icon-btn {
  min-width: var(--min-target);
  padding-inline: var(--space-xs);
}
.reading select,
.reading input[type="number"],
.reading input[type="search"],
.reading input:not([type]),
.reading textarea {
  min-height: var(--min-target);
  padding: var(--space-xs) var(--space-sm);
  border: 1px solid var(--color-control-border);
  border-radius: var(--radius-control);
  background: var(--color-surface);
  color: var(--color-ink);
  font-size: var(--font-size-body);
  line-height: var(--line-height-body);
  max-width: 100%;
  min-width: 0;
}
.reading input[type="range"] {
  accent-color: var(--color-accent);
  min-height: var(--min-target);
  max-width: 100%;
}
.reading .reader-body {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  overflow: hidden;
  background: var(--color-canvas);
}
.reading .reader-stage {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  outline: none;
  background: var(--reader-paper, var(--r-paper-bg));
}
.reading .reader-stage:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: -2px;
}
.reading[data-kind="book"] .reader-stage {
  background: var(--reader-paper, var(--r-paper-bg));
}
.reading foliate-view {
  display: block;
  width: 100%;
  height: 100%;
}
/* PDF paper and user-selected reading themes stay independent of app chrome. */
.reading .reader-pdf-scroll {
  width: 100%;
  height: 100%;
  overflow: auto;
  padding: 64px 12px 76px;
  background: var(--reader-paper, var(--r-paper-bg));
}
.reading .reader-pdf-scroll[data-pdf-theme="light"] {
  background: #eef0f4;
}
.reading .reader-pdf-scroll[data-pdf-theme="sepia"] {
  background: #ede3cc;
}
.reading .reader-pdf-scroll[data-pdf-theme="sepia"] .pdf-page canvas {
  filter: sepia(0.28) brightness(0.97);
}
.reading .reader-pdf-scroll[data-pdf-theme="green"] {
  background: #dce8d6;
}
.reading .reader-pdf-scroll[data-pdf-theme="green"] .pdf-page canvas {
  filter: sepia(0.14) hue-rotate(48deg) brightness(0.95);
}
.reading .reader-pdf-scroll[data-pdf-theme="dark"] {
  background: #141418;
}
.reading .reader-pdf-scroll[data-pdf-theme="dark"] .pdf-page canvas {
  filter: invert(0.88) hue-rotate(180deg);
}
.reading .reader-pdf-pages {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  min-height: 100%;
}
.reading .reader-pdf-pages.is-single {
  justify-content: center;
}
.reading .pdf-page {
  position: relative;
  background: #ffffff;
  box-shadow: 0 2px 12px rgba(0, 0, 0, .14);
  flex-shrink: 0;
  overflow: hidden;
  user-select: text;
}
.reading .pdf-page.is-search-hit {
  outline: 3px solid var(--color-focus);
  outline-offset: 2px;
}
.reading .pdf-page.is-turning {
  animation: zhiyuPdfTurn var(--motion-duration-enter) var(--motion-ease-decelerate);
}
@keyframes zhiyuPdfTurn {
  from { opacity: 0.35; transform: translateX(var(--motion-offset-md)); }
  to { opacity: 1; transform: none; }
}
.reading .pdf-page canvas {
  display: block;
  width: 100%;
  height: 100%;
}
.reading .pdf-annotation-layer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 1;
}
.reading .textLayer {
  color-scheme: only light;
  position: absolute;
  inset: 0;
  overflow: clip;
  opacity: 1;
  line-height: 1;
  text-align: initial;
  transform-origin: 0 0;
  z-index: 2;
  --min-font-size: 1;
  --text-scale-factor: calc(var(--total-scale-factor, 1) * var(--min-font-size));
  --min-font-size-inv: calc(1 / var(--min-font-size));
}
.reading .textLayer span,
.reading .textLayer br {
  color: transparent;
  position: absolute;
  white-space: pre;
  cursor: text;
  transform-origin: 0% 0%;
  -webkit-user-select: text;
  user-select: text;
}
.reading .textLayer > :not(.markedContent),
.reading .textLayer .markedContent span:not(.markedContent) {
  z-index: 1;
  --font-height: 0;
  font-size: calc(var(--text-scale-factor) * var(--font-height));
  --scale-x: 1;
  --rotate: 0deg;
  transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv));
}
.reading .textLayer .markedContent {
  display: contents;
}
.reading .textLayer ::selection {
  background: rgba(0, 95, 184, 0.28);
  color: transparent;
}
/* Reader chrome: overlays the stage without resizing it or shifting pagination. */
.reading .reader-topbar,
.reading .reader-bottombar {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  min-width: 0;
  padding: var(--space-xs) var(--space-sm);
  background: var(--color-surface);
  border-color: var(--color-line);
  color: var(--color-ink);
  box-shadow: var(--shadow-raised);
  transition:
    opacity var(--motion-duration-enter) var(--motion-ease-standard),
    transform var(--motion-duration-enter) var(--motion-ease-standard);
}
.reading .reader-topbar {
  top: 0;
  flex-wrap: wrap;
  padding-top: max(var(--space-xs), env(safe-area-inset-top));
  border-bottom: 1px solid var(--color-line);
}
.reading .reader-bottombar {
  bottom: 0;
  justify-content: space-between;
  flex-wrap: wrap;
  padding-bottom: max(var(--space-xs), env(safe-area-inset-bottom));
  border-top: 1px solid var(--color-line);
}
.reading[data-chrome="hidden"] .reader-topbar {
  opacity: 0;
  transform: translateY(calc(var(--motion-offset-md) * -1));
  pointer-events: none;
}
.reading[data-chrome="hidden"] .reader-bottombar {
  opacity: 0;
  transform: translateY(var(--motion-offset-md));
  pointer-events: none;
}
.reading .reader-heading {
  flex: 1 1 140px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.reading .reader-title {
  min-width: 0;
  font-size: var(--font-size-card-title);
  line-height: var(--line-height-card-title);
  font-weight: var(--font-weight-card-title);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.reading .reader-subtitle {
  min-width: 0;
  color: var(--color-ink-secondary);
  font-size: var(--font-size-meta);
  line-height: var(--line-height-meta);
  font-weight: var(--font-weight-meta);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.reading .reader-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-xxs);
  min-width: 0;
  max-width: 100%;
}
.reading .reader-topbar button,
.reading .reader-bottombar button {
  flex: 0 0 auto;
  max-width: 100%;
  white-space: nowrap;
}
.reading .reader-toc-select {
  max-width: min(160px, 36vw);
}
.reading .reader-progress-wrap {
  flex: 1 1 180px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-xxs);
}
.reading .reader-progress-wrap input[type="range"] {
  width: 100%;
}
.reading .reader-progress-meta {
  display: flex;
  justify-content: space-between;
  gap: var(--space-xs);
  color: var(--color-ink-secondary);
  font-size: var(--font-size-meta);
  line-height: var(--line-height-meta);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.reading .reader-turn-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-xxs);
  min-width: 0;
}
.reading .reader-scrim {
  position: fixed;
  inset: 0;
  z-index: 25;
  background: var(--color-scrim);
}
.reading .reader-scrim[hidden] {
  display: none;
}
.reading .reader-scrim[data-scrim-state="open"] {
  animation: reader-scrim-in var(--motion-duration-enter) var(--motion-ease-decelerate) both;
}
.reading .reader-scrim[data-scrim-state="exiting"] {
  animation: reader-scrim-out var(--motion-duration-exit) var(--motion-ease-accelerate) both;
  pointer-events: none;
}
@keyframes reader-scrim-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes reader-scrim-out {
  from { opacity: 1; }
  to { opacity: 0; }
}
/* Panels enter/exit from their dock edge; exit is governed by createPresence. */
.reading .reader-panel {
  position: fixed;
  z-index: 30;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--color-surface);
  color: var(--color-ink);
  border: 1px solid var(--color-line);
  box-shadow: var(--shadow-overlay);
}
.reading .reader-panel[hidden] {
  display: none;
}
.reading .reader-panel[data-panel-state="exiting"] {
  pointer-events: none;
}
.reading .reader-panel[data-panel-state="open"][data-drawer-edge="left"] {
  animation: reader-drawer-in-left var(--motion-duration-enter) var(--motion-ease-decelerate) both;
}
.reading .reader-panel[data-panel-state="open"][data-drawer-edge="right"] {
  animation: reader-drawer-in-right var(--motion-duration-enter) var(--motion-ease-decelerate) both;
}
.reading .reader-panel[data-panel-state="open"][data-drawer-edge="bottom"] {
  animation: reader-drawer-in-bottom var(--motion-duration-enter) var(--motion-ease-decelerate) both;
}
.reading .reader-panel[data-panel-state="exiting"][data-drawer-edge="left"] {
  animation: reader-drawer-out-left var(--motion-duration-exit) var(--motion-ease-accelerate) both;
}
.reading .reader-panel[data-panel-state="exiting"][data-drawer-edge="right"] {
  animation: reader-drawer-out-right var(--motion-duration-exit) var(--motion-ease-accelerate) both;
}
.reading .reader-panel[data-panel-state="exiting"][data-drawer-edge="bottom"] {
  animation: reader-drawer-out-bottom var(--motion-duration-exit) var(--motion-ease-accelerate) both;
}
@keyframes reader-drawer-in-left {
  from { opacity: 0.82; transform: translateX(calc(-100% - var(--space-sm))); }
  to { opacity: 1; transform: none; }
}
@keyframes reader-drawer-out-left {
  from { opacity: 1; transform: none; }
  to { opacity: 0.82; transform: translateX(calc(-100% - var(--space-sm))); }
}
@keyframes reader-drawer-in-right {
  from { opacity: 0.82; transform: translateX(calc(100% + var(--space-sm))); }
  to { opacity: 1; transform: none; }
}
@keyframes reader-drawer-out-right {
  from { opacity: 1; transform: none; }
  to { opacity: 0.82; transform: translateX(calc(100% + var(--space-sm))); }
}
@keyframes reader-drawer-in-bottom {
  from { opacity: 0.82; transform: translateY(100%); }
  to { opacity: 1; transform: none; }
}
@keyframes reader-drawer-out-bottom {
  from { opacity: 1; transform: none; }
  to { opacity: 0.82; transform: translateY(100%); }
}
.reading[data-panel-layout="docked"] .reader-panel {
  top: calc(var(--min-target) + var(--space-md));
  bottom: calc(var(--min-target) + var(--space-md));
  width: min(var(--reader-panel-width), calc(100vw - var(--space-xl)));
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}
.reading[data-panel-layout="docked"] .reader-panel[data-drawer-edge="left"] {
  left: var(--space-xs);
}
.reading[data-panel-layout="docked"] .reader-panel[data-drawer-edge="right"] {
  right: var(--space-xs);
}
.reading[data-panel-layout="modal"] .reader-panel {
  top: 0;
  bottom: 0;
  width: min(var(--reader-panel-width), 92vw);
  max-width: 100vw;
  border-radius: var(--radius-none);
  padding-top: env(safe-area-inset-top);
  padding-bottom: env(safe-area-inset-bottom);
}
.reading[data-panel-layout="modal"] .reader-panel[data-drawer-edge="left"] {
  left: 0;
  border-width: 0 1px 0 0;
  border-radius: var(--radius-none) var(--radius-card) var(--radius-card) var(--radius-none);
}
.reading[data-panel-layout="modal"] .reader-panel[data-drawer-edge="right"] {
  right: 0;
  border-width: 0 0 0 1px;
  border-radius: var(--radius-card) var(--radius-none) var(--radius-none) var(--radius-card);
}
.reading[data-panel-layout="sheet"] .reader-panel {
  left: 0;
  right: 0;
  bottom: 0;
  width: 100%;
  max-width: 100vw;
  max-height: var(--reader-sheet-max-height);
  padding-bottom: env(safe-area-inset-bottom);
  border-width: 1px 0 0;
  border-radius: var(--radius-card) var(--radius-card) 0 0;
}
.reading .reader-panel-grip {
  display: none;
  flex: none;
  width: var(--space-xxl);
  height: var(--space-xxs);
  margin: var(--space-xs) auto 0;
  border-radius: var(--radius-pill);
  background: var(--color-control-border);
}
.reading[data-panel-layout="sheet"] .reader-panel-grip {
  display: block;
}
.reading .reader-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--space-xs);
  padding: var(--space-sm);
  border-bottom: 1px solid var(--color-line);
}
.reading .reader-panel-title {
  min-width: 0;
  font-size: var(--font-size-card-title);
  line-height: var(--line-height-card-title);
  font-weight: var(--font-weight-card-title);
  overflow-wrap: anywhere;
}
.reading .reader-panel-tools {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xxs);
}
.reading .reader-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xxs);
  flex: none;
  padding: var(--space-xs) var(--space-sm);
  border-bottom: 1px solid var(--color-line);
}
.reading .reader-tab {
  flex: none;
  min-height: var(--min-target);
  white-space: nowrap;
}
.reading[data-style="md3"] .reader-tab {
  border-radius: var(--radius-pill);
}
.reading[data-style="winui"] .reader-tab {
  border-radius: var(--radius-control);
}
.reading[data-style="winui"] .reader-tab[aria-selected="true"] {
  box-shadow: inset 0 -3px 0 var(--color-accent);
}
.reading .reader-tab-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  padding: 0 var(--space-xxs);
  border-radius: var(--radius-pill);
  background: var(--color-accent);
  color: var(--color-on-accent);
  font-size: var(--font-size-meta);
  line-height: var(--line-height-meta);
  font-weight: var(--font-weight-label);
}
.reading .reader-panel-toolbar {
  padding: var(--space-xs) var(--space-sm);
  border-bottom: 1px solid var(--color-line);
}
.reading .reader-search-form {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
}
.reading .reader-search-form input {
  flex: 1 1 140px;
  min-width: 0;
}
.reading .reader-panel-body {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: var(--space-sm);
  padding-bottom: max(var(--space-sm), env(safe-area-inset-bottom));
}
.reading .reader-pane[hidden] {
  display: none;
}
.reading .reader-empty {
  margin: var(--space-sm) 0;
  padding: var(--space-md);
  border: 1px dashed var(--color-control-border);
  border-radius: var(--radius-inset);
  color: var(--color-ink-secondary);
  font-size: var(--font-size-label);
  line-height: var(--line-height-label);
  overflow-wrap: anywhere;
}
.reading .reader-toc-list,
.reading .reader-annotation-list,
.reading .reader-search-results,
.reading .reader-settings-group {
  display: grid;
  gap: var(--space-xs);
  min-width: 0;
}
.reading .reader-toc-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.reading .reader-toc-btn,
.reading .reader-search-item {
  width: 100%;
  justify-content: flex-start;
  text-align: left;
  border-color: transparent;
  background: transparent;
  font-size: var(--font-size-body);
  line-height: var(--line-height-body);
  font-weight: var(--font-weight-body);
  overflow-wrap: anywhere;
}
.reading .reader-toc-btn[aria-current="location"] {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent);
  font-weight: var(--font-weight-label);
}
.reading .reader-annotation-card {
  display: grid;
  gap: var(--space-xs);
  min-width: 0;
  padding: var(--space-sm);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-inset);
  background: var(--color-inset);
}
.reading .reader-annotation-jump {
  width: 100%;
  justify-content: flex-start;
  text-align: left;
  border-color: transparent;
  background: transparent;
  font-size: var(--font-size-label);
  line-height: var(--line-height-label);
  overflow-wrap: anywhere;
}
.reading .reader-annotation-note {
  padding: var(--space-xs) var(--space-sm);
  border-radius: var(--radius-control);
  border-inline-start: 3px solid var(--color-accent);
  background: var(--color-surface);
  font-size: var(--font-size-label);
  line-height: var(--line-height-label);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.reading .reader-annotation-meta {
  margin: 0;
  color: var(--color-ink-secondary);
  font-size: var(--font-size-meta);
  line-height: var(--line-height-meta);
  font-weight: var(--font-weight-meta);
  overflow-wrap: anywhere;
}
.reading .reader-annotation-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-xxs);
  min-width: 0;
}
.reading .reader-annotation-actions select {
  min-height: var(--min-target);
  flex: 1 1 120px;
}
.reading .reader-setting-block {
  display: grid;
  gap: var(--space-xs);
  min-width: 0;
}
.reading .reader-setting-head {
  display: flex;
  justify-content: space-between;
  gap: var(--space-xs);
  color: var(--color-ink-secondary);
  font-size: var(--font-size-label);
  line-height: var(--line-height-label);
  font-weight: var(--font-weight-label);
  overflow-wrap: anywhere;
}
.reading .reader-segmented {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
}
.reading .reader-theme-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 84px), 1fr));
  gap: var(--space-xs);
}
.reading .reader-selection-menu {
  position: fixed;
  z-index: 40;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-xxs);
  max-width: calc(100vw - var(--space-md));
  padding: var(--space-xs);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-card);
  background: var(--color-surface);
  color: var(--color-ink);
  box-shadow: var(--shadow-overlay);
  transition: opacity var(--motion-duration-enter) var(--motion-ease-decelerate);
}
.reading .reader-selection-menu[hidden] {
  display: none;
}
.reading .reader-selection-menu.is-sheet {
  left: var(--space-xs) !important;
  right: var(--space-xs);
  top: auto !important;
  bottom: calc(var(--space-xs) + env(safe-area-inset-bottom));
  max-width: none;
  justify-content: flex-start;
}
.reading .reader-selection-feedback {
  flex: 1 0 100%;
  color: var(--color-danger);
  font-size: var(--font-size-meta);
  line-height: var(--line-height-meta);
  font-weight: var(--font-weight-label);
  overflow-wrap: anywhere;
}
.reading .reader-color-dot {
  width: 12px;
  height: 12px;
  border-radius: var(--radius-circle);
  border: 1px solid var(--color-control-border);
  display: inline-block;
  flex: none;
}
.reading .reader-note-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  padding: var(--space-md);
  background: var(--color-scrim);
}
.reading .reader-note-overlay[hidden] {
  display: none;
}
.reading .reader-note-card {
  display: grid;
  gap: var(--space-sm);
  width: min(100%, 420px);
  max-height: calc(100dvh - var(--space-xxl));
  overflow: auto;
  padding: var(--space-lg);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-card);
  background: var(--color-surface);
  color: var(--color-ink);
  box-shadow: var(--shadow-overlay);
}
.reading .reader-note-card h3 {
  margin: 0;
  font-size: var(--font-size-section);
  line-height: var(--line-height-section);
  font-weight: var(--font-weight-section);
}
.reading .reader-note-card textarea {
  width: 100%;
  min-height: 96px;
  resize: vertical;
}
.reading .reader-note-error {
  margin: 0;
  padding: var(--space-xs) var(--space-sm);
  border: 1px solid var(--color-danger);
  border-radius: var(--radius-inset);
  background: var(--color-danger-soft);
  color: var(--color-ink);
  font-size: var(--font-size-label);
  line-height: var(--line-height-label);
}
.reading .reader-status-toast {
  position: fixed;
  left: 50%;
  bottom: calc(var(--min-target) + var(--space-xxl));
  z-index: 45;
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  max-width: calc(100vw - var(--space-xl));
  margin: 0;
  padding: var(--space-xs) var(--space-md);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-pill);
  background: var(--color-surface);
  color: var(--color-ink);
  box-shadow: var(--shadow-overlay);
  font-size: var(--font-size-label);
  line-height: var(--line-height-label);
  font-weight: var(--font-weight-label);
  overflow-wrap: anywhere;
  transform: translateX(-50%);
  animation: reader-toast-in var(--motion-duration-state) var(--motion-ease-decelerate);
}
.reading .reader-status-toast[hidden] {
  display: none;
}
.reading .reader-status-toast.is-error {
  border-color: var(--color-danger);
  background: var(--color-danger-soft);
  color: var(--color-danger);
}
.reading .reader-toast-mark {
  flex: none;
  font-weight: 700;
}
@keyframes reader-toast-in {
  from { opacity: 0; transform: translate(-50%, var(--motion-offset-sm)); }
  to { opacity: 1; transform: translate(-50%, 0); }
}
.reading details {
  border: 1px solid var(--color-line);
  border-radius: var(--radius-control);
  background: var(--color-surface);
  padding: var(--space-xs) var(--space-sm);
}
.reading summary {
  min-height: var(--min-target);
  display: flex;
  align-items: center;
  cursor: pointer;
  color: var(--color-ink);
  font-size: var(--font-size-label);
  line-height: var(--line-height-label);
  font-weight: var(--font-weight-label);
  overflow-wrap: anywhere;
}
/* Video shell keeps native HTML5 playback/controls and adds semantic chrome. */
.reading .reader-video-stage {
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: #000000;
}
.reading .reader-video {
  width: 100%;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  background: #000000;
}
.reading .reader-video-bar {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
  align-items: center;
  min-width: 0;
  padding: var(--space-xs) var(--space-sm);
  background: var(--color-surface);
  border-top: 1px solid var(--color-line);
  overflow-wrap: anywhere;
  animation: reader-video-controls-in var(--motion-duration-enter) var(--motion-ease-decelerate) both;
}
@keyframes reader-video-controls-in {
  from { opacity: 0; transform: translateY(var(--motion-offset-sm)); }
  to { opacity: 1; transform: none; }
}
.reading .reader-video-bar label {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xxs);
  min-width: 0;
  color: var(--color-ink-secondary);
  font-size: var(--font-size-meta);
  line-height: var(--line-height-meta);
  font-weight: var(--font-weight-label);
}
.reading .reader-video-bar select {
  min-height: var(--min-target);
  max-width: min(220px, 60vw);
}
.reading .reader-video-status {
  min-width: 0;
  color: var(--color-ink-secondary);
  font-size: var(--font-size-meta);
  line-height: var(--line-height-meta);
  overflow-wrap: anywhere;
}
.reading .reader-video-status[role="alert"] {
  flex: 1 0 100%;
  padding: var(--space-xs) var(--space-sm);
  border: 1px solid var(--color-danger);
  border-radius: var(--radius-inset);
  background: var(--color-danger-soft);
  color: var(--color-ink);
}
.reading .reader-video-error {
  display: grid;
  gap: var(--space-sm);
  margin: var(--space-sm);
  padding: var(--space-md);
  border: 1px solid var(--color-danger);
  border-radius: var(--radius-inset);
  background: var(--color-danger-soft);
  color: var(--color-ink);
}
.reading .reader-video-error[hidden] {
  display: none;
}
.reading .reader-video-error-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
}
.reading .reader-video-panel {
  flex: none;
  max-height: 38%;
  min-width: 0;
  overflow: auto;
  margin: var(--space-xs) var(--space-sm) var(--space-sm);
  padding: var(--space-xs) var(--space-sm);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-inset);
}
.reading .reader-video-panel[open] {
  animation: reader-video-panel-in var(--motion-duration-state) var(--motion-ease-decelerate) both;
}
@keyframes reader-video-panel-in {
  from { opacity: 0; transform: translateY(calc(var(--motion-offset-sm) * -1)); }
  to { opacity: 1; transform: none; }
}
.reading .reader-video-transcript {
  display: flex;
  flex-direction: column;
  gap: var(--space-xxs);
  margin-top: var(--space-xs);
  min-width: 0;
}
.reading .reader-video-transcript .reader-video-cue {
  justify-content: flex-start;
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
  border-color: transparent;
  background: transparent;
}
.reading .reader-video-transcript .reader-video-cue.is-active {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent);
  box-shadow: inset 3px 0 0 var(--color-accent);
}
/* Fullscreen: native, platform immersive, or explicit pseudo-fullscreen fallback. */
.reading[data-kind]:fullscreen {
  border-radius: var(--radius-none);
  background: var(--r-paper-bg);
}
.reading.is-pseudo-fullscreen {
  position: fixed;
  inset: 0;
  z-index: 99999;
  width: 100vw;
  height: 100dvh;
  border-radius: var(--radius-none);
  background: var(--r-paper-bg);
}
.reading .reader-fullscreen-exit {
  position: fixed;
  z-index: 55;
  top: max(var(--space-xs), env(safe-area-inset-top));
  right: max(var(--space-xs), env(safe-area-inset-right));
  min-height: var(--min-target);
  padding-inline: var(--space-md);
  border-color: var(--color-control-border);
  background: var(--color-surface);
  color: var(--color-ink);
  box-shadow: var(--shadow-overlay);
}
.reading .reader-fullscreen-exit[hidden] {
  display: none;
}
.reading button[data-unsupported="true"] {
  border-style: dashed;
  color: var(--color-ink-secondary);
}
.reading button[data-feedback="saved"] {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
  color: var(--color-accent);
  animation: reader-feedback-pulse var(--motion-duration-state) var(--motion-ease-spring);
}
.reading button[data-feedback="error"],
.reading select[data-feedback="error"] {
  border-color: var(--color-danger);
  animation: reader-feedback-shake var(--motion-duration-state) var(--motion-ease-standard);
}
@keyframes reader-feedback-pulse {
  from { transform: scale(var(--motion-scale-enter)); }
  to { transform: scale(1); }
}
@keyframes reader-feedback-shake {
  0%, 100% { transform: translateX(0); }
  35% { transform: translateX(calc(var(--motion-offset-sm) * -1)); }
  70% { transform: translateX(var(--motion-offset-sm)); }
}
@media (max-width: 699px) {
  .reading .reader-topbar,
  .reading .reader-bottombar {
    gap: var(--space-xxs);
    padding-inline: var(--space-xs);
  }
  .reading .reader-actions {
    width: 100%;
    justify-content: flex-start;
  }
  .reading .reader-progress-wrap {
    order: 3;
    flex-basis: 100%;
  }
  .reading .reader-title {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .reading .reader-video-bar {
    padding-inline: var(--space-xs);
  }
  .reading .reader-video-bar select {
    max-width: 100%;
  }
  .reading .reader-panel-head,
  .reading .reader-tabs,
  .reading .reader-panel-toolbar,
  .reading .reader-panel-body {
    padding-inline: var(--space-sm);
  }
  .reading .reader-fullscreen-exit {
    top: max(var(--space-xs), env(safe-area-inset-top));
    right: max(var(--space-xs), env(safe-area-inset-right));
  }
  .reading .reader-note-card {
    padding: var(--space-md);
  }
}
@media (max-height: 560px) {
  .reading[data-panel-layout="sheet"] .reader-panel {
    max-height: 85dvh;
  }
  .reading .reader-video-panel {
    max-height: 48%;
  }
}
.reading:not([data-fullscreen="none"]) .reader-topbar {
  padding-inline-end: calc(var(--min-target) + var(--space-giant) + var(--space-xxl));
}
`;
