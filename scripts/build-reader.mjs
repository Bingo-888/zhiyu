import { build } from 'vite';
import { cpSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = join(root, 'apps/native/reader-dist/reader');
await build({
  configFile: false,
  root: join(root, 'reader'),
  build: {
    outDir,
    target: 'chrome107',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: join(root, 'reader/index.html'),
        extract: join(root, 'reader/extract.html'),
      },
    },
  },
});
for (const part of ['legacy/build/pdf.worker.min.mjs', 'cmaps', 'standard_fonts', 'wasm']) {
  cpSync(join(root, 'node_modules/pdfjs-dist', part), join(outDir, 'pdf-assets', part), { recursive: true });
}
