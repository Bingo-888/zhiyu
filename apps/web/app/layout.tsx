import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { appearanceKeys, appearanceOptions, appearanceStorageKey, defaultAppearance } from '@zhiyu/appearance';
import { Navigation } from './navigation';
import './shell.css';

export const metadata: Metadata = { title: { default: '知屿', template: '%s · 知屿' } };

const defaults = defaultAppearance('winui');
const values = Object.fromEntries(appearanceKeys.map((key) => [key, Object.keys(appearanceOptions[key].values)]));

// Run in <head> before the page is painted, including when hydration is delayed.
const bootstrap = `try {
  const saved = JSON.parse(localStorage.getItem(${JSON.stringify(appearanceStorageKey)}) || 'null');
  const values = ${JSON.stringify(values)};
  for (const key of Object.keys(values)) {
    if (values[key].includes(saved?.[key])) document.documentElement.dataset[key] = saved[key];
  }
} catch {}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" data-style={defaults.style} data-theme={defaults.theme} data-motion={defaults.motion} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: bootstrap }} /></head>
      <body>
        <div className="shell">
          <Navigation />
          <main className="page">{children}</main>
        </div>
      </body>
    </html>
  );
}
