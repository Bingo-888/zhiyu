'use client';

import { useEffect, useState } from 'react';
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
  resolveReaderPageAnimation,
  type PdfReaderSettings,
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

  useEffect(() => {
    let active = true;
    const syncMotion = () => setReducedMotion(resolveWebAppearance().reducedMotion);
    syncMotion();
    const observer = new MutationObserver(syncMotion);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });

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
    };
  }, []);

  async function saveGlobal(patch: Partial<ReaderPreferences>) {
    setError('');
    setStatus('');
    try {
      const repo = await getWebRepository();
      const saved = await applyReaderPrefPatch(repo, { scope: 'global', preferences: patch });
      setStore(saved);
      setStatus('已保存全局阅读偏好');
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存阅读偏好失败');
    }
  }

  async function savePdf(patch: Partial<PdfReaderSettings>) {
    setError('');
    setStatus('');
    try {
      const repo = await getWebRepository();
      const saved = await applyReaderPrefPatch(repo, { scope: 'pdf', pdfSettings: patch });
      setStore(saved);
      setStatus('已保存 PDF 默认设置');
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存 PDF 设置失败');
    }
  }

  async function resetDefaults() {
    setError('');
    setStatus('');
    try {
      const repo = await getWebRepository();
      const saved = await applyReaderPrefPatch(repo, { scope: 'resetGlobalDefaults' });
      setStore(saved);
      setStatus('已恢复默认阅读偏好');
    } catch (err) {
      setError(err instanceof Error ? err.message : '恢复默认偏好失败');
    }
  }

  const prefs = store.global;
  const pdf = store.pdf;
  const effectiveAnimation = resolveReaderPageAnimation(prefs, { reducedMotion });

  return (
    <div className="reader-global-settings">
      <div className="page-head">
        <p className="muted smaller">用于所有未单独覆盖设置的电子书与 PDF；单文件可在阅读器内独立调整。</p>
        <button type="button" className="button" disabled={!ready} onClick={() => void resetDefaults()}>
          恢复默认偏好
        </button>
      </div>

      {status && <p role="status" className="status-banner">{status}</p>}
      {error && <p role="alert" className="danger-text">{error}</p>}

      <div className="stat-grid">
        <label className="field">
          <span>默认字体</span>
          <select
            aria-label="默认字体"
            disabled={!ready}
            value={prefs.fontFamily}
            onChange={(e) => void saveGlobal({ fontFamily: e.target.value as ReaderPreferences['fontFamily'] })}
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
            onChange={(e) => void saveGlobal({ fontSize: Number(e.target.value) })}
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
            onChange={(e) => void saveGlobal({ lineHeight: Number(e.target.value) })}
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
            onChange={(e) => void saveGlobal({ paragraphSpacing: Number(e.target.value) })}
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
            onChange={(e) => void saveGlobal({ letterSpacing: Number(e.target.value) })}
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
            onChange={(e) => void saveGlobal({ margin: Number(e.target.value) })}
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
            onChange={(e) => void saveGlobal({ pageWidth: Number(e.target.value) })}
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
            onChange={(e) => void saveGlobal({ columnGap: Number(e.target.value) })}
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
                  onChange={() => void saveGlobal({ theme: value })}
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
                onChange={() => void saveGlobal({ layout: value })}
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
                onChange={() => void saveGlobal({ textAlign: value })}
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
                onChange={() => void saveGlobal({ pageAnimation: value })}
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
                onChange={() => void savePdf({ mode: value })}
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
                onChange={() => void savePdf({ fit: value })}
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
