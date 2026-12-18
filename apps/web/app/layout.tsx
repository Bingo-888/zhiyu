import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { appearanceBootstrapScript, defaultAppearance, resolveAppearance } from '@zhiyu/appearance';
import { designTokenCss } from '@zhiyu/design';
import { Navigation } from './navigation';
import { AppProviders } from './providers';
import './shell.css';
import './workspace.css';
import './excerpts.css';
import './insights.css';
import './search.css';
import './settings/settings.css';

export const metadata: Metadata = { title: { default: '知屿', template: '%s · 知屿' } };

const defaults = defaultAppearance('winui');
const initial = resolveAppearance(defaults, { colorScheme: 'light', reducedMotion: false });
const bootstrap = appearanceBootstrapScript({ defaults });
const tokens = designTokenCss();

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="zh-CN"
      data-style={initial.style}
      data-theme={initial.theme}
      data-theme-preference={initial.themePreference}
      data-motion={initial.motion}
      data-motion-preference={initial.motionPreference}
      style={{ colorScheme: initial.theme }}
      suppressHydrationWarning
    >
      <head>
        <style id="zhiyu-design-tokens" dangerouslySetInnerHTML={{ __html: tokens }} />
        <script dangerouslySetInnerHTML={{ __html: bootstrap }} />
      </head>
      <body>
        <a className="skip-link" href="#main-content">跳到主要内容</a>
        <AppProviders>
          <div className="shell">
            <Navigation />
            <main id="main-content" className="page" tabIndex={-1}>{children}</main>
          </div>
        </AppProviders>
      </body>
    </html>
  );
}
