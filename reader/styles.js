export const READER_CSS = `
.reading {
  --r-canvas: #f3f3f3;
  --r-surface: #ffffff;
  --r-surface-2: #f6f6f8;
  --r-ink: #1e1e1e;
  --r-muted: #5c5c5c;
  --r-line: #dcdcdc;
  --r-accent: #005fb8;
  --r-selected: #e3effb;
  --r-danger: #c42b1c;
  --r-danger-bg: #fde7e9;
  --r-paper-bg: #eef0f4;
  --r-shadow: 0 8px 28px rgba(0, 0, 0, .14);
  --r-radius: 10px;
  --r-dur: 160ms;
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: var(--r-canvas);
  color: var(--r-ink);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-family: "Segoe UI", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif;
}
.reading[data-theme="dark"] {
  --r-canvas: #18181b;
  --r-surface: #242429;
  --r-surface-2: #2e2e35;
  --r-ink: #f2f2f5;
  --r-muted: #b3b3bd;
  --r-line: #3e3e47;
  --r-accent: #60cdff;
  --r-selected: #1e3a4c;
  --r-danger: #ff8f85;
  --r-danger-bg: #4a1e1c;
  --r-paper-bg: #141418;
  --r-shadow: 0 10px 32px rgba(0, 0, 0, .48);
}
.reading[data-style="md3"] {
  --r-accent: #285e39;
  --r-selected: #c8ead0;
  --r-radius: 16px;
}
.reading[data-style="md3"][data-theme="dark"] {
  --r-canvas: #101510;
  --r-surface: #1c231d;
  --r-surface-2: #253027;
  --r-ink: #e0eadf;
  --r-muted: #b0c4b3;
  --r-line: #3a4a3d;
  --r-accent: #9ad5aa;
  --r-selected: #284a32;
  --r-paper-bg: #101411;
}
.reading[data-reduced-motion="true"] {
  --r-dur: 0ms;
}
.reading * { box-sizing: border-box; }
.reading button,
.reading input,
.reading select,
.reading textarea {
  font: inherit;
  color: inherit;
}
.reading button {
  cursor: pointer;
  background: var(--r-surface);
  border: 1px solid var(--r-line);
  border-radius: var(--r-radius);
  min-height: 40px;
  padding: 6px 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: background-color var(--r-dur) ease, border-color var(--r-dur) ease;
}
.reading button:hover:not(:disabled),
.reading button[aria-pressed="true"] {
  background: var(--r-selected);
  color: var(--r-accent);
  border-color: var(--r-accent);
}
.reading button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.reading button.primary {
  background: var(--r-accent);
  color: #ffffff;
  border-color: var(--r-accent);
}
.reading[data-theme="dark"] button.primary {
  color: #101510;
}
.reading button.danger {
  color: var(--r-danger);
  border-color: var(--r-danger);
}
.reading .reader-icon-btn {
  min-width: 40px;
  padding: 6px 10px;
}
.reading .reader-body {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}
.reading .reader-stage {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  outline: none;
  background: var(--r-paper-bg);
}
.reading[data-kind="book"] .reader-stage {
  background: var(--reader-paper, var(--r-paper-bg));
}
.reading foliate-view {
  display: block;
  width: 100%;
  height: 100%;
}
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
  outline: 3px solid var(--r-accent);
  outline-offset: 2px;
}
.reading .pdf-page.is-turning {
  animation: zhiyuPdfTurn var(--r-dur) ease-out;
}
@keyframes zhiyuPdfTurn {
  from { opacity: 0.35; transform: translateX(18px); }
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
.reading .reader-topbar,
.reading .reader-bottombar {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: var(--r-surface);
  border-color: var(--r-line);
  box-shadow: var(--r-shadow);
  transition: opacity var(--r-dur) ease, transform var(--r-dur) ease;
}
.reading .reader-topbar {
  top: 0;
  padding-top: max(8px, env(safe-area-inset-top));
  border-bottom: 1px solid var(--r-line);
}
.reading .reader-bottombar {
  bottom: 0;
  padding-bottom: max(8px, env(safe-area-inset-bottom));
  border-top: 1px solid var(--r-line);
  justify-content: space-between;
  flex-wrap: wrap;
}
.reading[data-chrome="hidden"] .reader-topbar {
  opacity: 0;
  transform: translateY(-100%);
  pointer-events: none;
}
.reading[data-chrome="hidden"] .reader-bottombar {
  opacity: 0;
  transform: translateY(100%);
  pointer-events: none;
}
.reading .reader-heading {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.reading .reader-title {
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.reading .reader-subtitle {
  font-size: 12px;
  color: var(--r-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.reading .reader-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}
@media (max-width: 699px) {
  .reading .reader-topbar {
    flex-wrap: wrap;
    padding: 6px 8px;
    gap: 6px;
  }
  .reading .reader-actions {
    width: 100%;
    justify-content: flex-end;
  }
  .reading .reader-toc-select {
    max-width: 110px;
  }
  .reading .reader-bottombar {
    padding: 6px 8px;
    gap: 6px;
  }
}
.reading .reader-progress-wrap {
  flex: 1;
  min-width: 140px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.reading .reader-progress-wrap input[type="range"] {
  width: 100%;
  accent-color: var(--r-accent);
  min-height: 24px;
}
.reading .reader-progress-meta {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--r-muted);
  gap: 8px;
}
.reading .reader-turn-group {
  display: flex;
  align-items: center;
  gap: 6px;
}
.reading .reader-scrim {
  position: fixed;
  inset: 0;
  z-index: 25;
  background: rgba(0, 0, 0, 0.36);
}
.reading .reader-scrim[hidden] {
  display: none;
}
.reading .reader-panel {
  position: fixed;
  z-index: 30;
  background: var(--r-surface);
  color: var(--r-ink);
  border: 1px solid var(--r-line);
  box-shadow: var(--r-shadow);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  transition: transform var(--r-dur) ease, opacity var(--r-dur) ease;
}
.reading .reader-panel[hidden] {
  display: none;
}
.reading[data-panel-layout="docked"] .reader-panel {
  position: relative;
  z-index: 15;
  top: auto;
  bottom: auto;
  width: 340px;
  max-width: 42vw;
  height: 100%;
  flex-shrink: 0;
  box-shadow: none;
}
.reading[data-panel-layout="docked"][data-chrome="visible"] .reader-panel {
  padding-top: 58px;
  padding-bottom: 76px;
}
.reading[data-panel-layout="docked"] .reader-panel[data-side="left"] {
  border-width: 0 1px 0 0;
}
.reading[data-panel-layout="docked"] .reader-panel[data-side="right"] {
  border-width: 0 0 0 1px;
}
.reading[data-panel-layout="modal"] .reader-panel {
  top: 0;
  bottom: 0;
  width: min(360px, 88vw);
}
.reading[data-panel-layout="modal"] .reader-panel[data-side="left"] {
  left: 0;
  border-width: 0 1px 0 0;
}
.reading[data-panel-layout="modal"] .reader-panel[data-side="right"] {
  right: 0;
  border-width: 0 0 0 1px;
}
.reading[data-panel-layout="sheet"] .reader-panel {
  left: 0;
  right: 0;
  bottom: 0;
  width: 100%;
  max-width: 100vw;
  max-height: 78vh;
  border-radius: 18px 18px 0 0;
  border-width: 1px 0 0 0;
  padding-bottom: env(safe-area-inset-bottom);
}
.reading .reader-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--r-line);
}
.reading .reader-panel-title {
  font-weight: 600;
  font-size: 14px;
}
.reading .reader-panel-tools {
  display: flex;
  gap: 6px;
}
.reading .reader-tabs {
  display: flex;
  gap: 4px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--r-line);
  overflow-x: auto;
}
.reading .reader-tab {
  min-height: 36px;
  padding: 4px 10px;
  font-size: 13px;
  border-radius: 8px;
  white-space: nowrap;
}
.reading .reader-tab[aria-selected="true"] {
  background: var(--r-selected);
  color: var(--r-accent);
  border-color: var(--r-accent);
  font-weight: 600;
}
.reading .reader-tab-badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--r-surface-2);
}
.reading .reader-panel-toolbar {
  padding: 8px 12px;
  border-bottom: 1px solid var(--r-line);
}
.reading .reader-search-form {
  display: flex;
  gap: 6px;
}
.reading .reader-search-form input {
  flex: 1;
  min-width: 0;
  min-height: 38px;
  padding: 6px 10px;
  border: 1px solid var(--r-line);
  border-radius: 8px;
  background: var(--r-surface-2);
}
.reading .reader-panel-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px;
}
.reading .reader-pane[hidden] {
  display: none;
}
.reading .reader-empty {
  color: var(--r-muted);
  font-size: 13px;
  margin: 8px 0;
}
.reading .reader-toc-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 4px;
}
.reading .reader-toc-btn,
.reading .reader-search-item {
  width: 100%;
  justify-content: flex-start;
  text-align: left;
  font-size: 13px;
  min-height: 38px;
  padding: 6px 10px;
  background: transparent;
  border-color: transparent;
}
.reading .reader-toc-btn[aria-current="location"] {
  background: var(--r-selected);
  color: var(--r-accent);
  font-weight: 600;
}
.reading .reader-annotation-list,
.reading .reader-search-results,
.reading .reader-settings-group {
  display: grid;
  gap: 10px;
}
.reading .reader-annotation-card {
  border: 1px solid var(--r-line);
  background: var(--r-surface-2);
  border-radius: 10px;
  padding: 10px;
  display: grid;
  gap: 6px;
}
.reading .reader-annotation-jump {
  width: 100%;
  justify-content: flex-start;
  text-align: left;
  padding: 4px 6px;
  min-height: 36px;
  background: transparent;
  border-color: transparent;
  font-size: 13px;
}
.reading .reader-annotation-note {
  font-size: 13px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--r-surface);
  border-left: 3px solid var(--r-accent);
  white-space: pre-wrap;
}
.reading .reader-annotation-meta {
  font-size: 12px;
  color: var(--r-muted);
  margin: 0;
}
.reading .reader-annotation-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.reading .reader-annotation-actions select {
  min-height: 34px;
  padding: 4px 8px;
  border: 1px solid var(--r-line);
  border-radius: 8px;
  background: var(--r-surface);
}
.reading .reader-setting-block {
  display: grid;
  gap: 6px;
}
.reading .reader-setting-head {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
  color: var(--r-muted);
}
.reading .reader-segmented {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.reading .reader-theme-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
  gap: 8px;
}
.reading .reader-setting-block select,
.reading .reader-setting-block input[type="number"] {
  min-height: 38px;
  padding: 6px 10px;
  border: 1px solid var(--r-line);
  border-radius: 8px;
  background: var(--r-surface-2);
}
.reading .reader-selection-menu {
  position: fixed;
  z-index: 40;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 6px;
  border-radius: 12px;
  background: var(--r-surface);
  border: 1px solid var(--r-line);
  box-shadow: var(--r-shadow);
  max-width: calc(100vw - 16px);
}
.reading .reader-selection-menu[hidden] {
  display: none;
}
.reading .reader-color-dot {
  width: 12px;
  height: 12px;
  border-radius: 999px;
  border: 1px solid rgba(0, 0, 0, 0.25);
  display: inline-block;
}
.reading .reader-note-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  background: rgba(0, 0, 0, 0.45);
  display: grid;
  place-items: center;
  padding: 16px;
}
.reading .reader-note-overlay[hidden] {
  display: none;
}
.reading .reader-note-card {
  width: min(100%, 420px);
  background: var(--r-surface);
  color: var(--r-ink);
  border: 1px solid var(--r-line);
  border-radius: var(--r-radius);
  box-shadow: var(--r-shadow);
  padding: 18px;
  display: grid;
  gap: 12px;
}
.reading .reader-note-card textarea {
  width: 100%;
  min-height: 96px;
  padding: 8px 10px;
  border: 1px solid var(--r-line);
  border-radius: 8px;
  background: var(--r-surface-2);
  resize: vertical;
}
.reading .reader-status-toast {
  position: fixed;
  left: 50%;
  bottom: 78px;
  transform: translateX(-50%);
  z-index: 45;
  padding: 6px 14px;
  border-radius: 999px;
  background: var(--r-surface);
  border: 1px solid var(--r-line);
  box-shadow: var(--r-shadow);
  font-size: 13px;
}
.reading .reader-status-toast[hidden] {
  display: none;
}
.reading .reader-status-toast.is-error {
  color: var(--r-danger);
  border-color: var(--r-danger);
  background: var(--r-danger-bg);
}
.reading details {
  border: 1px solid var(--r-line);
  border-radius: 8px;
  padding: 6px 8px;
}
.reading summary {
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;
}
.reading .reader-video-stage {
  display: flex;
  flex-direction: column;
  background: #000000;
}
.reading .reader-video {
  width: 100%;
  flex: 1;
  min-height: 0;
  background: #000000;
}
.reading .reader-video-bar {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  padding: 8px 12px;
  background: var(--r-surface);
  border-top: 1px solid var(--r-line);
}
.reading .reader-video-bar label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
}
.reading .reader-video-bar select {
  min-height: 40px;
}
.reading .reader-video-status {
  font-size: 13px;
  color: var(--r-muted);
}
.reading .reader-video-status[role="alert"] {
  color: var(--r-danger);
}
.reading .reader-video-panel {
  flex: none;
  max-height: 38%;
  overflow: auto;
  background: var(--r-surface);
  border-top: 1px solid var(--r-line);
  border-radius: 0;
  padding: 8px 12px;
}
.reading .reader-video-transcript {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
}
.reading .reader-video-transcript .reader-video-cue {
  justify-content: flex-start;
  text-align: left;
  white-space: normal;
}
.reading .reader-video-transcript .reader-video-cue.is-active {
  background: var(--r-selected);
  border-color: var(--r-accent);
  color: var(--r-accent);
}
`;
