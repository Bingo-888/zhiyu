import { copyFileSync, cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { NextConfig } from 'next';

const pdf = dirname(require.resolve('pdfjs-dist/package.json'));
for (const part of ['legacy/build/pdf.worker.min.mjs','cmaps','standard_fonts','wasm']) {
  cpSync(join(pdf,part),join(process.cwd(),'public/pdf-assets',part),{recursive:true});
}
const ankiAssetsDir = join(process.cwd(), 'public/anki-assets');
mkdirSync(ankiAssetsDir, { recursive: true });
copyFileSync(
  require.resolve('sql.js/dist/sql-wasm-browser.wasm'),
  join(ankiAssetsDir, 'sql-wasm-browser.wasm'),
);
const config: NextConfig = {
  typescript: { ignoreBuildErrors: true },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        { key: 'Cross-Origin-Embedder-Policy', value: 'credentialless' },
      ],
    }];
  },
};

export default config;
