'use client';

import {
  appearanceKeys,
  appearanceOptions,
  effectiveMotionLabels,
  effectiveThemeLabels,
} from '@zhiyu/appearance';
import {
  setAppearancePreference,
  useAppearanceSnapshot,
} from '../lib/appearance-store';

export function AppearanceSettings() {
  const { appearance, effective, ready, saveError } = useAppearanceSnapshot();

  return (
    <>
      {appearanceKeys.map((key) => (
        <fieldset key={key} disabled={!ready}>
          <legend>{appearanceOptions[key].label}</legend>
          <div className="choices">
            {Object.entries(appearanceOptions[key].values).map(([value, label]) => (
              <label key={value} className="choice">
                <input
                  type="radio"
                  name={key}
                  value={value}
                  checked={appearance[key] === value}
                  onChange={() => setAppearancePreference(key, value)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
          {key === 'theme' && (
            <p className="appearance-effective" aria-live="polite">
              当前生效：{effectiveThemeLabels[effective.theme]}
            </p>
          )}
          {key === 'motion' && (
            <p className="appearance-effective" aria-live="polite">
              当前生效：{effectiveMotionLabels[effective.motion]}
            </p>
          )}
        </fieldset>
      ))}
      {saveError && <p role="status">外观设置无法保存，将在本次使用期间生效。</p>}
    </>
  );
}
