'use client';

import { useEffect, useState } from 'react';
import { appearanceKeys, appearanceOptions, appearanceStorageKey, appearanceValue, defaultAppearance, readAppearance, type Appearance } from '@zhiyu/appearance';

const defaults = defaultAppearance('winui');

export function AppearanceSettings() {
  const [appearance, setAppearance] = useState(defaults);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    // Read the same values that were applied before paint, including choices
    // that could only be applied for this session when storage was unavailable.
    const { style, theme, motion } = document.documentElement.dataset;
    setAppearance(readAppearance(JSON.stringify({ style, theme, motion }), defaults));
    setReady(true);
  }, []);

  function update(key: keyof Appearance, value: string) {
    if (!appearanceValue(key, value)) return;
    const next: Appearance = { ...appearance, [key]: value };
    document.documentElement.dataset[key] = value;
    setAppearance(next);

    try {
      localStorage.setItem(appearanceStorageKey, JSON.stringify(next));
      setError(false);
    } catch {
      setError(true);
    }
  }

  return (
    <>
      {appearanceKeys.map((key) => (
        <fieldset key={key} disabled={!ready}>
          <legend>{appearanceOptions[key].label}</legend>
          <div className="choices">
            {Object.entries(appearanceOptions[key].values).map(([value, label]) => (
              <label key={value} className="choice">
                <input type="radio" name={key} value={value} checked={appearance[key] === value} onChange={() => update(key, value)} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {error && <p role="status">外观设置无法保存，将在本次使用期间生效。</p>}
    </>
  );
}
