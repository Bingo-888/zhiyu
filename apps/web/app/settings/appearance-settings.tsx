'use client';

import {
  appearanceEffectiveOutcome,
  appearanceKeys,
  appearanceMotionSummary,
  appearanceOptions,
  appearanceThemeSummary,
  effectiveMotionLabels,
  effectiveThemeLabels,
  type Appearance,
} from '@zhiyu/appearance';
import { colors, type ColorScheme } from '@zhiyu/design';
import {
  setAppearancePreference,
  useAppearanceSnapshot,
} from '../lib/appearance-store';
import { AlertCircleIcon, CheckCircleIcon } from '../ui/icons';
import { Badge } from '../ui/primitives';

const themeCards: ReadonlyArray<{
  value: Appearance['theme'];
  label: string;
  hint: string;
}> = [
  { value: 'system', label: '跟随系统', hint: '随设备明暗自动切换' },
  { value: 'light', label: '浅色', hint: '始终使用明亮画布' },
  { value: 'dark', label: '深色', hint: '始终使用夜间画布' },
];

function ThemeMiniature({ scheme }: { scheme: ColorScheme }) {
  const palette = colors[scheme];
  return (
    <span
      className="theme-miniature"
      data-theme-preview={scheme}
      aria-hidden="true"
      style={{
        backgroundColor: palette.canvas,
        color: palette.ink,
        borderColor: palette.line,
      }}
    >
      <span className="theme-miniature-nav" style={{ backgroundColor: palette.nav, borderColor: palette.line }}>
        <span className="theme-miniature-mark" style={{ backgroundColor: palette.accent }} />
        <span className="theme-miniature-navline" style={{ backgroundColor: palette.inkSecondary }} />
      </span>
      <span className="theme-miniature-body">
        <span className="theme-miniature-card" style={{ backgroundColor: palette.surface, borderColor: palette.line }}>
          <span className="theme-miniature-title" style={{ backgroundColor: palette.ink }} />
          <span className="theme-miniature-line" style={{ backgroundColor: palette.inkSecondary }} />
          <span className="theme-miniature-action" style={{ backgroundColor: palette.accent }} />
        </span>
      </span>
    </span>
  );
}

export function AppearanceSettings() {
  const { appearance, effective, ready, saveError } = useAppearanceSnapshot();

  return (
    <div className="settings-stack">
      <section className="settings-card settings-outcome-card" aria-labelledby="appearance-outcome-title">
        <div className="settings-card-head">
          <div>
            <h3 id="appearance-outcome-title">当前生效结果</h3>
            <p>选择会立即改变整个应用；首屏在绘制前也会按同一真值表提前应用。</p>
          </div>
          <Badge tone="accent">{effectiveMotionLabels[effective.motion]}</Badge>
        </div>
        <p className="settings-outcome-line" data-appearance-outcome aria-live="polite">
          当前生效：{appearanceEffectiveOutcome(effective)}
        </p>
        <p className="appearance-choice-summary">
          当前选择：{appearanceOptions.style.values[appearance.style]} ·{' '}
          {appearanceThemeSummary(appearance.theme, effective.theme)} ·{' '}
          {appearanceMotionSummary(appearance.motion, effective.motion)}
        </p>
        {saveError && (
          <div className="ui-inline-error" role="status">
            <span className="ui-inline-error-copy">
              <AlertCircleIcon width={18} height={18} />
              <span>外观设置无法保存，仅本次使用期间生效。</span>
            </span>
          </div>
        )}
      </section>

      <fieldset className="settings-fieldset" disabled={!ready}>
        <legend>主题</legend>
        <div className="theme-preview-grid">
          {themeCards.map((card) => {
            const checked = appearance.theme === card.value;
            return (
              <label
                key={card.value}
                className="theme-preview-choice"
                data-theme-value={card.value}
                data-checked={checked ? 'true' : undefined}
              >
                <input
                  className="theme-preview-input"
                  type="radio"
                  name="theme"
                  value={card.value}
                  checked={checked}
                  aria-label={card.label}
                  onChange={() => setAppearancePreference('theme', card.value)}
                />
                <span className="theme-preview-frame" aria-hidden="true">
                  {card.value === 'system' ? (
                    <span className="theme-preview-split">
                      <ThemeMiniature scheme="light" />
                      <ThemeMiniature scheme="dark" />
                    </span>
                  ) : (
                    <ThemeMiniature scheme={card.value} />
                  )}
                </span>
                <span className="theme-preview-meta">
                  <span className="theme-preview-title-row">
                    <strong>{card.label}</strong>
                    {checked && (
                      <span className="theme-preview-check">
                        <CheckCircleIcon width={16} height={16} />
                        已选择
                      </span>
                    )}
                  </span>
                  <span className="theme-preview-hint">
                    {card.value === 'system'
                      ? `当前${effectiveThemeLabels[effective.theme]} · ${card.hint}`
                      : card.hint}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
        <p className="appearance-effective" aria-live="polite">
          当前生效：{effectiveThemeLabels[effective.theme]}
        </p>
        <p className="appearance-choice-summary">
          选择摘要：{appearanceThemeSummary(appearance.theme, effective.theme)}
        </p>
      </fieldset>

      {appearanceKeys
        .filter((key) => key !== 'theme')
        .map((key) => (
          <fieldset key={key} className="settings-fieldset" disabled={!ready}>
            <legend>{appearanceOptions[key].label}</legend>
            <div className="settings-segmented">
              {Object.entries(appearanceOptions[key].values).map(([value, label]) => (
                <label key={value} className="settings-segment">
                  <input
                    type="radio"
                    name={key}
                    value={value}
                    checked={appearance[key] === value}
                    aria-label={label}
                    onChange={() => setAppearancePreference(key, value)}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            {key === 'style' && (
              <p className="appearance-choice-summary">
                圆润使用胶囊选中、涟漪与大圆角；紧凑使用 3px 选中条与按压缩放。
              </p>
            )}
            {key === 'motion' && (
              <>
                <p className="appearance-effective" aria-live="polite">
                  当前生效：{effectiveMotionLabels[effective.motion]}
                </p>
                <p className="appearance-choice-summary">
                  选择摘要：{appearanceMotionSummary(appearance.motion, effective.motion)}
                </p>
              </>
            )}
          </fieldset>
        ))}
    </div>
  );
}
