'use client';

import { useEffect, useRef, useState } from 'react';
import {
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
  READER_THEME_LABELS,
  normalizeReaderStore,
  applyReaderPreferenceEdits,
  mergeReaderPreferenceEdits,
  readerFont,
  readerThemePalette,
  resolveReaderPageAnimation,
  type PdfReaderSettings,
  type ReaderPreferenceEditPatch,
  type ReaderPreferences,
  type ReaderPreferencesStore,
} from '@zhiyu/storage';
import { applyReaderPrefPatch } from '../lib/reader-preferences';
import { getWebRepository } from '../lib/storage';
import { useAppearanceSnapshot } from '../lib/appearance-store';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { SelectField } from '../ui/field';
import { AlertCircleIcon, CheckCircleIcon, RefreshIcon } from '../ui/icons';
import { ErrorState, LoadingState } from '../ui/states';
import { createReaderSettingsSaveQueue } from './reader-settings-save-queue';

const initialStore = normalizeReaderStore(null);
type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';
const readerSettingsSaveQueue = createReaderSettingsSaveQueue(async (edits) => {
  const repo = await getWebRepository();
  let saved: ReaderPreferencesStore | null = null;
  for (const edit of edits) saved = await applyReaderPrefPatch(repo, edit);
  return saved;
});

function SliderRow({
  id,
  label,
  value,
  display,
  ariaValueText,
  min,
  max,
  step,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  display: string;
  ariaValueText?: string;
  min: number;
  max: number;
  step: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div className="settings-slider-row">
      <div className="settings-slider-head">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id} className="settings-slider-value tabular">
          {display}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={ariaValueText ?? display}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}

function SegmentedChoice<T extends string>({
  name,
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  name: string;
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset disabled={disabled}>
      <legend>{label}</legend>
      <div className="settings-segmented" role="radiogroup" aria-label={label}>
        {options.map(([option, optionLabel]) => (
          <label key={option} className="settings-segment">
            <input
              type="radio"
              name={name}
              value={option}
              checked={value === option}
              aria-label={optionLabel}
              onChange={() => onChange(option)}
            />
            <span>{optionLabel}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ReaderSettings({
  onStoreChange,
}: {
  onStoreChange?: (store: ReaderPreferencesStore) => void;
}) {
  const { effective } = useAppearanceSnapshot();
  const reducedMotion = effective.reducedMotion;
  const [store, setStoreState] = useState<ReaderPreferencesStore>(initialStore);
  const storeRef = useRef<ReaderPreferencesStore>(initialStore);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [resetOpen, setResetOpen] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState('');
  const mountedRef = useRef(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingOpsRef = useRef<ReaderPreferenceEditPatch[]>([]);
  const savingRef = useRef(false);
  const saveMessageRef = useRef('已保存阅读偏好');
  const onStoreChangeRef = useRef(onStoreChange);
  onStoreChangeRef.current = onStoreChange;

  useEffect(() => {
    let active = true;
    mountedRef.current = true;
    setLoadState('loading');
    setLoadError('');
    getWebRepository()
      .then(async (repo) => {
        await readerSettingsSaveQueue.settled();
        return repo.getReaderPreferences();
      })
      .then((loaded) => {
        if (!active) return;
        storeRef.current = loaded;
        setStoreState(loaded);
        setLoadState('ready');
        onStoreChangeRef.current?.(loaded);
        const detached = readerSettingsSaveQueue.snapshot();
        if (detached.error || detached.pendingCount > 0) {
          setSaveState('error');
          setSaveMessage('离开设置时有阅读偏好尚未保存');
          setSaveError(detached.error || '离开设置时有阅读偏好尚未保存，请重试');
        }
      })
      .catch((error) => {
        if (!active) return;
        setLoadError(error instanceof Error ? error.message : '无法读取阅读偏好');
        setLoadState('error');
      });
    return () => {
      active = false;
      mountedRef.current = false;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const remaining = pendingOpsRef.current.splice(0);
      if (remaining.length > 0) {
        void readerSettingsSaveQueue.enqueue(remaining);
      }
    };
  }, [loadAttempt]);

  function updateLocal(ops: ReaderPreferenceEditPatch[]) {
    const next = applyReaderPreferenceEdits(storeRef.current, ops);
    storeRef.current = next;
    setStoreState(next);
    return next;
  }

  function mergePending(ops: ReaderPreferenceEditPatch[]) {
    pendingOpsRef.current = mergeReaderPreferenceEdits(pendingOpsRef.current, ops);
  }

  async function flushQueue(): Promise<void> {
    if (savingRef.current || !mountedRef.current || pendingOpsRef.current.length === 0) return;
    savingRef.current = true;
    setSaveState('saving');
    setSaveError('');
    const batch = pendingOpsRef.current.splice(0);
    let retryPendingLocal = false;
    try {
      const result = await readerSettingsSaveQueue.enqueue(batch);
      if (!mountedRef.current) return;
      if (!result.ok) {
        setSaveState('error');
        setSaveError(result.error);
        return;
      }
      if (pendingOpsRef.current.length === 0) {
        if (result.store) {
          storeRef.current = result.store;
          setStoreState(result.store);
          onStoreChangeRef.current?.(result.store);
        }
        setSaveState('saved');
        setSaveMessage(saveMessageRef.current || '已保存阅读偏好');
        setSaveError('');
      } else {
        retryPendingLocal = true;
      }
    } finally {
      savingRef.current = false;
      if (mountedRef.current && retryPendingLocal) void flushQueue();
    }
  }

  function enqueueSave(
    ops: ReaderPreferenceEditPatch[],
    message: string,
    debounce: boolean,
  ) {
    updateLocal(ops);
    mergePending(ops);
    saveMessageRef.current = message;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setSaveError('');
    if (debounce) {
      setSaveState('pending');
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void flushQueue();
      }, 220);
    } else {
      setSaveState('saving');
      void flushQueue();
    }
  }

  function saveGlobal(patch: Partial<ReaderPreferences>, immediate: boolean) {
    enqueueSave(
      [{ scope: 'global', preferences: patch }],
      '已保存全局阅读偏好',
      !immediate,
    );
  }

  function savePdf(patch: Partial<PdfReaderSettings>) {
    enqueueSave(
      [{ scope: 'pdf', pdfSettings: patch }],
      '已保存 PDF 默认设置',
      false,
    );
  }

  async function retrySave() {
    if (savingRef.current) return;
    if (
      pendingOpsRef.current.length === 0
      && readerSettingsSaveQueue.snapshot().pendingCount === 0
    ) {
      return;
    }
    setSaveError('');
    setSaveState('saving');
    if (pendingOpsRef.current.length > 0) {
      await flushQueue();
      return;
    }
    savingRef.current = true;
    try {
      const result = await readerSettingsSaveQueue.retry();
      if (!mountedRef.current) return;
      if (!result.ok) {
        setSaveState('error');
        setSaveError(result.error);
        return;
      }
      if (result.store) {
        storeRef.current = result.store;
        setStoreState(result.store);
        onStoreChangeRef.current?.(result.store);
      }
      setSaveState('saved');
      setSaveMessage(saveMessageRef.current || '已保存阅读偏好');
      setSaveError('');
    } finally {
      savingRef.current = false;
    }
  }

  async function restoreDefaults() {
    if (resetBusy) return;
    setResetBusy(true);
    setResetError('');
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendingOpsRef.current = [];
    try {
      await readerSettingsSaveQueue.settled();
      readerSettingsSaveQueue.discardPending();
      const repo = await getWebRepository();
      const saved = await applyReaderPrefPatch(repo, { scope: 'resetGlobalDefaults' });
      if (!mountedRef.current) return;
      pendingOpsRef.current = [];
      storeRef.current = saved;
      setStoreState(saved);
      onStoreChangeRef.current?.(saved);
      saveMessageRef.current = '已恢复默认阅读偏好';
      setSaveState('saved');
      setSaveMessage('已恢复默认阅读偏好');
      setSaveError('');
      setResetOpen(false);
    } catch (error) {
      if (!mountedRef.current) return;
      setResetError(error instanceof Error ? error.message : '恢复默认偏好失败');
    } finally {
      if (mountedRef.current) setResetBusy(false);
    }
  }

  const prefs = store.global;
  const pdf = store.pdf;
  const effectiveAnimation = resolveReaderPageAnimation(prefs, { reducedMotion });
  const previewPalette =
    readerThemePalette(prefs.theme)
    ?? readerThemePalette(effective.theme)
    ?? readerThemePalette('light')!;
  const previewFont = readerFont(prefs);
  const selectedAnimation =
    READER_PAGE_ANIMATIONS.find(([value]) => value === prefs.pageAnimation)?.[1] ?? prefs.pageAnimation;
  const effectiveAnimationLabel = effectiveAnimation === 'slide' ? '平滑滑动' : '无动画';
  const animationDegraded = reducedMotion && prefs.pageAnimation === 'slide';

  if (loadState === 'loading') {
    return <LoadingState label="正在读取阅读偏好…" cards={1} />;
  }
  if (loadState === 'error') {
    return (
      <ErrorState
        title="无法读取阅读偏好"
        message={loadError}
        onRetry={() => setLoadAttempt((current) => current + 1)}
      />
    );
  }

  return (
    <div className="settings-stack reader-settings">
      <section className="settings-card settings-card-preview" aria-labelledby="reader-preview-title">
        <div className="settings-card-head">
          <div>
            <h3 id="reader-preview-title">实时预览</h3>
            <p>用于所有未单独覆盖设置的电子书与 PDF；单本资料可在阅读器内独立调整。</p>
          </div>
          <Button
            variant="secondary"
            onClick={() => {
              setResetError('');
              setResetOpen(true);
            }}
          >
            恢复默认偏好
          </Button>
        </div>
        <div
          className="reader-preview"
          aria-label="阅读排版预览"
          style={{
            background: previewPalette.paper,
            color: previewPalette.ink,
            fontFamily: previewFont.family,
            fontSize: `${prefs.fontSize}px`,
            lineHeight: prefs.lineHeight,
            letterSpacing: `${prefs.letterSpacing}em`,
            textAlign: prefs.textAlign,
            paddingInline: `${Math.min(36, Math.max(12, prefs.margin / 2))}px`,
            paddingBlock: '16px',
            maxWidth: `${Math.min(760, prefs.pageWidth)}px`,
            columnCount: prefs.layout === 'double' ? 2 : 'auto',
            columnGap: prefs.layout === 'double' ? `${prefs.columnGap}%` : undefined,
          }}
        >
          <p style={{ margin: 0, marginBlockEnd: `${prefs.paragraphSpacing}em` }}>
            知屿把资料、目录、卡片与测验收在同一个离线学习空间中。
          </p>
          <p style={{ margin: 0 }}>
            晨光落在书页上，间隔重复与主动回忆帮助我们把知识一点点连成自己的岛屿。
          </p>
        </div>
        <p className="reader-animation-effective" aria-live="polite">
          翻页动画已选择：{selectedAnimation} · 当前生效：{effectiveAnimationLabel}
          {animationDegraded ? '（全局减弱动效下自动降级，原选择保留）' : ''}
        </p>
        <div className="settings-save-line">
          {saveState === 'pending' && (
            <p role="status" aria-live="polite">调整已即时预览，停止拖动后将自动保存。</p>
          )}
          {saveState === 'saving' && (
            <p role="status" aria-live="polite" aria-busy="true">正在保存…</p>
          )}
          {saveState === 'saved' && saveMessage && (
            <p role="status" aria-live="polite" className="settings-saved-line">
              <CheckCircleIcon width={18} height={18} />
              {saveMessage}
            </p>
          )}
        </div>
        {saveState === 'error' && (
          <div className="ui-inline-error" role="alert">
            <span className="ui-inline-error-copy">
              <AlertCircleIcon width={18} height={18} />
              <span>{saveError || '保存阅读偏好失败'}</span>
            </span>
            <Button variant="secondary" onClick={() => void retrySave()}>
              重试保存
            </Button>
          </div>
        )}
      </section>

      <section className="settings-card" aria-labelledby="reader-type-title">
        <div className="settings-card-head">
          <div>
            <h3 id="reader-type-title">字体与字号</h3>
            <p>下拉与分段选择立即保存，滑块停止后自动保存。</p>
          </div>
        </div>
        <div className="settings-row-grid">
          <SelectField
            id="reader-font-family"
            label="默认字体"
            value={prefs.fontFamily}
            onChange={(event) =>
              saveGlobal(
                { fontFamily: event.target.value as ReaderPreferences['fontFamily'] },
                true,
              )
            }
          >
            {READER_FONTS.map((font) => (
              <option key={font.id} value={font.id}>
                {font.label}
              </option>
            ))}
          </SelectField>
          <SliderRow
            id="reader-font-size"
            label="默认字号"
            value={prefs.fontSize}
            display={`${prefs.fontSize} px`}
            min={READER_FONT_SIZE.min}
            max={READER_FONT_SIZE.max}
            step={READER_FONT_SIZE.step}
            disabled={false}
            onChange={(value) => saveGlobal({ fontSize: value }, false)}
          />
        </div>
      </section>

      <section className="settings-card" aria-labelledby="reader-spacing-title">
        <div className="settings-card-head">
          <div>
            <h3 id="reader-spacing-title">间距与版心</h3>
            <p>每个滑块都带可读数值，预览会同步更新。</p>
          </div>
        </div>
        <div className="settings-row-grid">
          <SliderRow
            id="reader-line-height"
            label="默认行高"
            value={prefs.lineHeight}
            display={String(prefs.lineHeight)}
            min={READER_LINE_HEIGHT.min}
            max={READER_LINE_HEIGHT.max}
            step={READER_LINE_HEIGHT.step}
            disabled={false}
            onChange={(value) => saveGlobal({ lineHeight: value }, false)}
          />
          <SliderRow
            id="reader-paragraph-spacing"
            label="默认段间距"
            value={prefs.paragraphSpacing}
            display={`${prefs.paragraphSpacing} em`}
            min={READER_PARAGRAPH_SPACING.min}
            max={READER_PARAGRAPH_SPACING.max}
            step={READER_PARAGRAPH_SPACING.step}
            disabled={false}
            onChange={(value) => saveGlobal({ paragraphSpacing: value }, false)}
          />
          <SliderRow
            id="reader-letter-spacing"
            label="默认字间距"
            value={prefs.letterSpacing}
            display={`${prefs.letterSpacing.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') || '0'} em`}
            min={READER_LETTER_SPACING.min}
            max={READER_LETTER_SPACING.max}
            step={READER_LETTER_SPACING.step}
            disabled={false}
            onChange={(value) => saveGlobal({ letterSpacing: value }, false)}
          />
          <SliderRow
            id="reader-margin"
            label="默认页边距"
            value={prefs.margin}
            display={`${prefs.margin} px`}
            min={READER_MARGIN.min}
            max={READER_MARGIN.max}
            step={READER_MARGIN.step}
            disabled={false}
            onChange={(value) => saveGlobal({ margin: value }, false)}
          />
          <SliderRow
            id="reader-page-width"
            label="默认版心宽度"
            value={prefs.pageWidth}
            display={`${prefs.pageWidth} px`}
            min={READER_PAGE_WIDTH.min}
            max={READER_PAGE_WIDTH.max}
            step={READER_PAGE_WIDTH.step}
            disabled={false}
            onChange={(value) => saveGlobal({ pageWidth: value }, false)}
          />
          <SliderRow
            id="reader-column-gap"
            label="默认栏间距"
            value={prefs.columnGap}
            display={`${prefs.columnGap}%`}
            min={READER_COLUMN_GAP.min}
            max={READER_COLUMN_GAP.max}
            step={READER_COLUMN_GAP.step}
            disabled={false}
            onChange={(value) => saveGlobal({ columnGap: value }, false)}
          />
        </div>
      </section>

      <section className="settings-card" aria-labelledby="reader-theme-title">
        <div className="settings-card-head">
          <div>
            <h3 id="reader-theme-title">主题、对齐与布局</h3>
            <p>主题跟随外观时可随明暗自动切换；其余选项立即生效并保存。</p>
          </div>
        </div>
        <div className="settings-choice-stack">
          <SegmentedChoice
            name="readerTheme"
            label="默认背景主题"
            value={prefs.theme}
            options={READER_THEMES.map(([value]) => [value, READER_THEME_LABELS[value]] as const)}
            disabled={false}
            onChange={(theme) => saveGlobal({ theme }, true)}
          />
          <SegmentedChoice
            name="readerTextAlign"
            label="默认对齐方式"
            value={prefs.textAlign}
            options={READER_TEXT_ALIGNS}
            disabled={false}
            onChange={(textAlign) => saveGlobal({ textAlign }, true)}
          />
          <SegmentedChoice
            name="readerLayout"
            label="默认电子书布局"
            value={prefs.layout}
            options={READER_LAYOUTS}
            disabled={false}
            onChange={(layout) => saveGlobal({ layout }, true)}
          />
        </div>
      </section>

      <section className="settings-card" aria-labelledby="reader-page-title">
        <div className="settings-card-head">
          <div>
            <h3 id="reader-page-title">翻页与 PDF 默认</h3>
            <p>PDF 默认设置只影响未单独调整过的资料。</p>
          </div>
        </div>
        <div className="settings-choice-stack">
          <SegmentedChoice
            name="readerPageAnimation"
            label="翻页动画"
            value={prefs.pageAnimation}
            options={READER_PAGE_ANIMATIONS}
            disabled={false}
            onChange={(pageAnimation) => saveGlobal({ pageAnimation }, true)}
          />
          <p className="reader-animation-effective" aria-live="polite">
            {reducedMotion
              ? `已选择：${selectedAnimation}；全局减弱动效正在生效，实际为：${effectiveAnimationLabel}。`
              : `已选择：${selectedAnimation}；当前实际为：${effectiveAnimationLabel}。`}
          </p>
          <SegmentedChoice
            name="pdfMode"
            label="PDF 默认模式"
            value={pdf.mode}
            options={[
              ['continuous', '连续滚动'],
              ['single', '单页'],
            ] as const}
            disabled={false}
            onChange={(mode) => savePdf({ mode })}
          />
          <SegmentedChoice
            name="pdfFit"
            label="PDF 默认适配"
            value={pdf.fit}
            options={[
              ['width', '适宽'],
              ['page', '适页'],
            ] as const}
            disabled={false}
            onChange={(fit) => savePdf({ fit })}
          />
        </div>
      </section>

      <Dialog
        open={resetOpen}
        title="恢复默认偏好"
        busy={resetBusy}
        onRequestClose={() => {
          if (resetBusy) return;
          setResetOpen(false);
          setResetError('');
        }}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={resetBusy}
              onClick={() => {
                setResetOpen(false);
                setResetError('');
              }}
            >
              取消
            </Button>
            <Button
              variant="danger"
              busy={resetBusy}
              busyLabel="正在恢复…"
              onClick={() => void restoreDefaults()}
            >
              确认恢复默认
            </Button>
          </>
        }
      >
        <p>将全局电子书排版与 PDF 默认模式、适配恢复为默认值。</p>
        <p className="muted smaller">
          单本资料已经保存的独立阅读设置不会被修改或删除，学习记录与标注不受影响。
        </p>
        {resetError && (
          <div className="ui-inline-error" role="alert">
            <span className="ui-inline-error-copy">
              <AlertCircleIcon width={18} height={18} />
              <span>{resetError}</span>
            </span>
            <Button variant="secondary" onClick={() => void restoreDefaults()}>
              <RefreshIcon width={16} height={16} />
              重试恢复
            </Button>
          </div>
        )}
      </Dialog>
    </div>
  );
}
