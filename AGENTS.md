# AGENTS.md

知屿 (Zhiyu) is an offline-first study app: local video/PDF/EPUB/MOBI library, FSRS flashcards, Anki exchange, and user-supplied AI APIs. One vanilla-JS SPA (`src/`, Vite) shipped three ways: Electron/Windows (`desktop/`, CJS), Capacitor/Android (`android/`), and a plain browser for development. Product/docs are Chinese; see `README.md` and `docs/implementation.md` (module → acceptance map).

## Commands

- Node >= 24. CI (`.github/workflows/build.yml`) runs exactly `npm ci` → `npm test` → `npm run package:windows|package:android`. There is no lint, formatter, or typecheck setup — don't assume one exists.
- `npm run dev` — Vite on 127.0.0.1. Browser AI calls are direct `fetch`, so the API must allow CORS; `endpoint()` (`src/ai.js`) accepts only HTTPS or loopback HTTP.
- Single unit test: `node --test --test-name-pattern="字幕" tests/core.test.js`. Tests import `src/*.js` in Node, so keep those modules DOM-free.
- `npm run build` is required before `test:ui` / `test:ui:electron` (both serve `dist/`); `audit:ui` builds itself.
- `npm run test:ui` needs Edge + FFmpeg on PATH (headless Playwright, in-process mock OpenAI server). Useful env: `ZHIYU_SKIP_VIDEO=1`, `ZHIYU_KINDLE_FIXTURES=<dir with alice.mobi/alice.azw3>`, `ZHIYU_BROWSER_CHANNEL`. `node scripts/smoke.mjs --android` drives an emulator (default serial `emulator-5584`; override `ZHIYU_ANDROID_SERIAL`/`ZHIYU_ADB`) with the app already installed as `org.zhiyu.study`.
- `npm run desktop` = build + Electron. `npm run test:ui:electron` runs against `release/win-unpacked` (run `package:windows` first, or set `ZHIYU_ELECTRON_PATH`).
- `npm run audit:ui` — visual matrix (md3+winui × light/dark × breakpoints, plus reader states). Screenshots go to `.slim/deepwork/ui-refresh-0.4.1/shots`; exits nonzero on overflow, theme-sync, hit-target, hierarchy, cover-grid, detail-page, responsive-grid or dialog-bounds regressions.
- Android packaging: `npm run package:android` = build → `cap sync android` → Gradle `assembleDebug`. Needs Java 17 and SDK/build-tools 34. Debug APK: `android/app/build/outputs/apk/debug/app-debug.apk`.

## Architecture notes

- Entry `index.html` → `src/main.js`. Hash routing: navigation routes exist in the `routes` array *and* the `render()` switch; `#detail/<id>` and `#resource/<id>` / `#reader/<id>` are render-only routes, so only add them to the switch. Cards and home links go to `#detail/<id>`; the detail CTA opens the reader/player.
- Views are functions that write `innerHTML` through `src/ui.js`; escape every dynamic value with `html()`. All user-facing copy is Simplified Chinese, including headings and aria-labels.
- Each navigation re-renders fully and aborts the previous `AbortController`; async mounts must bail when their signal aborts.
- Persistence is IndexedDB `zhiyu` v2 with stores `resources`, `files`, `cards`, `settings`, `annotations` (`src/store.js`); imported blobs live in `files`, cover thumbnails live in `files` under `thumb:<id>` (resource fields `thumb`, `thumbState`, `meta`), annotations use a non-unique `resourceId` index, and `removeResource()` clears the resource's annotations, file, record and thumbnail. No DB version bump was needed through 0.4.2. `scripts/ui-audit.mjs` seeds this exact v2 schema including the index and thumbnails (as in-page Blobs), so a schema change needs a DB version bump plus a matching `seedPayload`. localStorage holds appearance (`zhiyu:appearance-mode`) and library view/sort (`zhiyu:library-view`); detail origin, scroll restore and reader return live in `sessionStorage` (`src/navigation.js`).
- Platform branching goes through `src/platform.js` (`android`) and `window.zhiyu` (Electron preload): save/export, API proxy, reader windows. Android uses `CapacitorHttp` (`src/provider.js`).
- Electron (`desktop/main.cjs`): custom `zhiyu://app/` scheme (why Vite uses `base: './'`), its own CSP (keep in sync with the `index.html` CSP), HTTPS-or-loopback enforcement for proxied requests, sandboxed windows. Android native code lives in `android/app/src/main/java/org/zhiyu/study` (`ImmersivePlugin` backs `src/reader-fullscreen.js`).
- Books/PDFs open in a separate reader window when width > 700px; Android/narrow screens use the in-place immersive reader (`body.reader-active`, `#reader/<id>`). `#resource/<id>` for a book/PDF is immersive too (that is why `src/main.js` sets `reader-active` for it); video keeps the old in-page view. Opening from a detail page records a return hash so the reader's exit goes back to `#detail/<id>`.
- Book/PDF reading lives in `src/reader/`: `index.js` dispatches `mountReader`; `shell.js` owns auto-hiding chrome, panels, focus, shortcuts and fullscreen; `panel.js` renders panel tabs/content; `book-reader.js` (Foliate mount, TOC, search, iframe selection/CFI, bookmarks/highlights/notes and their panels, layout), `pdf-reader.js` (pdfjs continuous/single, TOC, search, zoom), `annotations.js` (pure normalize/sort/group helpers) and `progress.js` (BroadcastChannel progress sync). `src/media.js` keeps `kindOf` and video only; `src/library.js` routes `book`/`pdf` to `mountReader` and owns the home/library views; `src/detail-view.js` renders `#detail/<id>`; `src/covers.js` + `src/cover-view.js` generate/cache/render thumbnails; `src/library-state.js` holds DOM-free sort/filter/view helpers; `src/resource-actions.js` owns open/edit/remove; `src/navigation.js` owns the session-storage return stack; `src/cover-transition.js` owns the card→detail FLIP. The settings page (`src/studio.js`) edits typography and PDF defaults stored through `src/reader-preferences.js`.
- Project learning structure: `src/project-view.js` renders `#project/<id>/<tab>` (home/outline/more, with sources/cards/quizzes under more); `src/project-outline.js` owns the `#project/<id>/outline` chapter tree, chapter/task-point dialogs and bindings; `src/outline.js` holds DOM-free depth, ordering, outline-tree, material-range validation and Chinese goal-label helpers; `src/project-ops.js` is the only write path for chapters and task points (same executor as sources/projects); `src/project-summary.js` aggregates project and task progress; `src/project-store.js` loads the project collections and exposes the committing executor.
- EPUB/MOBI/AZW3 rendering comes from vendored Foliate (`vendor/foliate`, dynamically imported from `src/reader/book-reader.js`), not npm: upstream plus small shims (`vendor/foliate/vendor/zip.js`, `fflate.js`); `UPSTREAM-COMMIT` records the base. Don't bump it casually.
- `vite.config.js` copies `pdfjs-dist` `cmaps`/`standard_fonts`/`wasm` into `dist` and generates `dist/OPEN-SOURCE-LICENSES.txt` by reading each dependency's LICENSE. Add every new runtime dependency to `frontendLicenses` or the build throws.
- `build.target` is `chrome107` for Android System WebView; raising it can break Android.
- Two visual systems, switched by `data-ui` on `<html>`: `md3` (Android; bottom bar <600px, 80px rail ≥600px) and `winui` (Windows; 48px icon rail ≤1007px, 280px pane ≥1008px), plus `data-mode` light/dark. First paint is themed by `public/appearance-boot.js` before app JS — keep it consistent with `src/appearance.js`. Import order in `src/style.css` is load-bearing.
- 0.4.x layout contract: every app view wraps its content in `<div class="page">`; page rhythm comes from `.page`'s `--page-gap`, not per-view margins. Surfaces are canvas → navigation → card (`--surface`, `--radius-card`, `--card-shadow`) → inset (`--surface-2`); components read only semantic tokens in `src/styles/tokens.css`. `src/styles/components.css` holds shared primitives (including cover frames, chips, skeletons), `screens.css` holds page composition and breakpoints, and `md3.css`/`winui.css` only add platform flavour. Detail pages are the one exception to the header-primary-action rule: their CTA sits in the media info column. See `docs/ui.md` for the type ramp, spacing, cover grid, action-placement and audit rules.
- `scripts/smoke.mjs` locates UI by Chinese accessible name/role; renaming a reader label, toolbar button, panel tab or aria-label requires updating smoke (and `scripts/ui-audit.mjs` where it asserts text or structure). `tests/reader.test.js` covers `src/reader/annotations.js` and `src/reader-preferences.js`, and `tests/library-state.test.js` covers the DOM-free library helpers, so keep those modules DOM-free.
- `dist-debug/` is a tracked debug build snapshot, not source; don't edit or regenerate it in normal work. `dist/` and `release/` are ignored.

## Agent skills

### Issue tracker

Issues and specs for this repo live as GitHub issues in `Bingo-888/zhiyu`, driven by the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles map to same-named labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
