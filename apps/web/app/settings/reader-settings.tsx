'use client';

import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_PDF_SETTINGS,
  DEFAULT_READER_PREFERENCES,
  READER_COLUMN_GAP,
  READER_FONTS,
  READER_FONT_SIZE,
  READER_LAYOUTS,
  READER_LETTER_SPACING,
  READER_LINE_HEIGHT,
  READER_MARGIN,
  READER_PAGE_ANIMATIONS,
  READER_PAGE_WIDTH,
  READER_PARAGRAPH_SPACING,
  READER_TEXT_ALIGNS,
  READER_THEMES,
  normalizeReaderStore,
  readerFont,
  readerThemePalette,
  resolveReaderPageAnimation,
  withGlobalReaderSettings,
  type PdfReaderSettings,
  type ReaderPrefPatch,
  type ReaderPreferences,
  type ReaderPreferencesStore,
} from '@zhiyu/storage';
import { applyReaderPrefPatch, resolveWebAppearance } from '../lib/reader-preferences';
import { getWebRepository } from '../lib/storage';

const initialStore = normalizeReaderStore(null);
const READER_THEME_DISPLAY: Record<string, string> = {
  auto: '跟随外观',
  light: '纸白',
  sepia: '米黄',
  green: '护眼',
  dark: '夜间',
};

export function ReaderSettings() {
  const [store, setStore] = useState<ReaderPreferencesStore>(initialStore);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [reducedMotion, setReducedMotion] = useState(false);
  const [hostTheme, setHostTheme] = useState<'light' | 'dark'>('light');
  const sliderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    const syncAppearance = () => {
      const next = resolveWebAppearance();
      setReducedMotion(next.reducedMotion);
      setHostTheme(next.theme);
    };
    syncAppearance();
    const observer = new MutationObserver(syncAppearance);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-motion', 'data-theme'],
    });

    getWebRepository()
      .then((repo) => repo.getReaderPreferences())
      .then((loaded) => {
        if (!active) return;
        setStore(loaded);
        setReady(true);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : '无法读取阅读偏好');
        setReady(true);
      });

    return () => {
      active = false;
      observer.disconnect();
      if (sliderTimerRef.current) clearTimeout(sliderTimerRef.current);
    };
  }, []);

  async function commitPatch(patch: ReaderPrefPatch, message: string, fallbackError: string) {
    setError('');
    setStatus('');
    try {
      const repo = await getWebRepository();
      const saved = await applyReaderPrefPatch(repo, patch);
      setStore(saved);
      setStatus(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : fallbackError);
    }
  }

  function saveGlobal(patch: Partial<ReaderPreferences>) {
    void commitPatch({ scope: 'global', preferences: patch }, '已保存全局阅读偏好', '保存阅读偏好失败');
  }

  function scheduleGlobalRange(patch: Partial<ReaderPreferences>) {
    setStore((prev) => withGlobalReaderSettings(prev, patch));
    if (sliderTimerRef.current) clearTimeout(sliderTimerRef.current);
    sliderTimerRef.current = setTimeout(() => {
      sliderTimerRef.current = null;
      saveGlobal(patch);
    }, 200);
  }

  function savePdf(patch: Partial<PdfReaderSettings>) {
    void commitPatch({ scope: 'pdf', pdfSettings: patch }, '已保存 PDF 默认设置', '保存 PDF 设置失败');
  }

  function resetDefaults() {
    if (typeof window !== 'undefined' && !window.confirm('确定恢复全局与 PDF 默认阅读偏好吗？单文件独立设置不受影响。')) {
      return;
    }
    if (sliderTimerRef.current) {
      clearTimeout(sliderTimerRef.current);
      sliderTimerRef.current = null;
    }
    void commitPatch({ scope: 'resetGlobalDefaults' }, '已恢复默认阅读偏好', '恢复默认偏好失败');
  }

  const prefs = store.global;
  const pdf = store.pdf;
  const effectiveAnimation = resolveReaderPageAnimation(prefs, { reducedMotion });
  const previewPalette = readerThemePalette(prefs.theme) ?? readerThemePalette(hostTheme)!;
  const previewFont = readerFont(prefs).family;

  return (
    <div className="reader-global-settings">
      <div className="page-head">
        <p className="muted smaller">用于所有未单独覆盖设置的电子书与 PDF；单文件可在阅读器内独立调整。</p>
        <button type="button" className="button" disabled={!ready} onClick={resetDefaults}>
          恢复默认偏好
        </button>
      </div>

      {status && <p role="status" className="status-banner">{status}</p>}
      {error && <p role="alert" className="danger-text">{error}</p>}

      <article
        aria-label="阅读排版预览"
        style={{
          background: previewPalette.paper,
          color: previewPalette.ink,
          fontFamily: previewFont,
          fontSize: `${prefs.fontSize}px`,
          lineHeight: prefs.lineHeight,
          letterSpacing: `${prefs.letterSpacing}em`,
          textAlign: prefs.textAlign,
          padding: '16px 20px',
          borderRadius: '10px',
          border: '1px solid var(--line)',
        }}
      >
        <p style={{ marginBlockStart: 0, marginBlockEnd: `${prefs.paragraphSpacing}em` }}>
          知屿本地学习：在离线环境下按项目组织资料、目录、抽认卡与测验。
        </p>
        <p style={{ margin: 0 }}>
          间隔重复与主动回忆能够帮助长期巩固知识要点，随时从上次阅读位置继续。
        </p>
      </article>

      <div className="stat-grid">
        <label className="field">
          <span>默认字体</span>
          <select
            aria-label="默认字体"
            disabled={!ready}
            value={prefs.fontFamily}
            onChange={(e) => saveGlobal({ fontFamily: e.target.value as ReaderPreferences['fontFamily'] })}
          >
            {READER_FONTS.map((f) => (
              <option key={f.id} value={f.id}>{f.label}</option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>默认字号：{prefs.fontSize} px</span>
          <input
            type="range"
            aria-label="默认字号"
            disabled={!ready}
            min={READER_FONT_SIZE.min}
            max={READER_FONT_SIZE.max}
            step={READER_FONT_SIZE.step}
            value={prefs.fontSize}
            onChange={(e) => scheduleGlobalRange({ fontSize: Number(e.target.value) })}
          />
        </label>

        <label className="field">
          <span>默认行高：{prefs.lineHeight}</span>
          <input
            type="range"
            aria-label="默认行高"
            disabled={!ready}
            min={READER_LINE_HEIGHT.min}
            max={READER_LINE_HEIGHT.max}
            step={READER_LINE_HEIGHT.step}
            value={prefs.lineHeight}
            onChange={(e) => scheduleGlobalRange({ lineHeight: Number(e.target.value) })}
          />
        </label>

        <label className="field">
          <span>段间距：{prefs.paragraphSpacing} em</span>
          <input
            type="range"
            aria-label="默认段间距"
            disabled={!ready}
            min={READER_PARAGRAPH_SPACING.min}
            max={READER_PARAGRAPH_SPACING.max}
            step={READER_PARAGRAPH_SPACING.step}
            value={prefs.paragraphSpacing}
            onChange={(e) => scheduleGlobalRange({ paragraphSpacing: Number(e.target.value) })}
          />
        </label>

        <label className="field">
          <span>字间距：{prefs.letterSpacing} em</span>
          <input
            type="range"
            aria-label="默认字间距"
            disabled={!ready}
            min={READER_LETTER_SPACING.min}
            max={READER_LETTER_SPACING.max}
            step={READER_LETTER_SPACING.step}
            value={prefs.letterSpacing}
            onChange={(e) => scheduleGlobalRange({ letterSpacing: Number(e.target.value) })}
          />
        </label>

        <label className="field">
          <span>页边距：{prefs.margin} px</span>
          <input
            type="range"
            aria-label="默认页边距"
            disabled={!ready}
            min={READER_MARGIN.min}
            max={READER_MARGIN.max}
            step={READER_MARGIN.step}
            value={prefs.margin}
            onChange={(e) => scheduleGlobalRange({ margin: Number(e.target.value) })}
          />
        </label>

        <label className="field">
          <span>版心宽度：{prefs.pageWidth} px</span>
          <input
            type="range"
            aria-label="默认版心宽度"
            disabled={!ready}
            min={READER_PAGE_WIDTH.min}
            max={READER_PAGE_WIDTH.max}
            step={READER_PAGE_WIDTH.step}
            value={prefs.pageWidth}
            onChange={(e) => scheduleGlobalRange({ pageWidth: Number(e.target.value) })}
          />
        </label>

        <label className="field">
          <span>栏间距：{prefs.columnGap}%</span>
          <input
            type="range"
            aria-label="默认栏间距"
            disabled={!ready}
            min={READER_COLUMN_GAP.min}
            max={READER_COLUMN_GAP.max}
            step={READER_COLUMN_GAP.step}
            value={prefs.columnGap}
            onChange={(e) => scheduleGlobalRange({ columnGap: Number(e.target.value) })}
          />
        </label>
      </div>

      <fieldset disabled={!ready}>
        <legend>默认背景主题</legend>
        <div className="choices">
          {READER_THEMES.map(([value]) => {
            const label = READER_THEME_DISPLAY[value] ?? value;
            return (
              <label key={value} className="choice">
                <input
                  type="radio"
                  name="readerTheme"
                  value={value}
                  checked={prefs.theme === value}
                  onChange={() => saveGlobal({ theme: value })}
                />
                <span>{label}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset disabled={!ready}>
        <legend>默认电子书布局</legend>
        <div className="choices">
          {READER_LAYOUTS.map(([value, label]) => (
            <label key={value} className="choice">
              <input
                type="radio"
                name="readerLayout"
                value={value}
                checked={prefs.layout === value}
                onChange={() => saveGlobal({ layout: value })}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset disabled={!ready}>
        <legend>默认对齐方式</legend>
        <div className="choices">
          {READER_TEXT_ALIGNS.map(([value, label]) => (
            <label key={value} className="choice">
              <input
                type="radio"
                name="readerTextAlign"
                value={value}
                checked={prefs.textAlign === value}
                onChange={() => saveGlobal({ textAlign: value })}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset disabled={!ready}>
        <legend>翻页动画</legend>
        <div className="choices">
          {READER_PAGE_ANIMATIONS.map(([value, label]) => (
            <label key={value} className="choice">
              <input
                type="radio"
                name="readerPageAnimation"
                value={value}
                checked={prefs.pageAnimation === value}
                onChange={() => saveGlobal({ pageAnimation: value })}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <p className="muted smaller">
          {reducedMotion
            ? '已开启全局减弱动效，翻页动画自动降级为无动画。'
            : `当前生效：${effectiveAnimation === 'slide' ? '平滑滑动' : '无动画'}`}
        </p>
      </fieldset>

      <fieldset disabled={!ready}>
        <legend>PDF 默认模式与适配</legend>
        <div className="choices">
          {([['continuous', '连续滚动'], ['single', '单页']] as const).map(([value, label]) => (
            <label key={value} className="choice">
              <input
                type="radio"
                name="pdfMode"
                value={value}
                checked={pdf.mode === value}
                onChange={() => savePdf({ mode: value })}
              />
              <span>{label}</span>
            </label>
          ))}
          {([['width', '适宽'], ['page', '适页']] as const).map(([value, label]) => (
            <label key={value} className="choice">
              <input
                type="radio"
                name="pdfFit"
                value={value}
                checked={pdf.fit === value}
                onChange={() => savePdf({ fit: value })}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <p className="muted smaller">
        默认配置：{DEFAULT_READER_PREFERENCES.fontSize}px · {DEFAULT_PDF_SETTINGS.mode === 'continuous' ? '连续滚动' : '单页'}
      </p>
    </div>
  );
}
