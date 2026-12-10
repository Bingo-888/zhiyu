import { defineConfig } from 'vite';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const { version } = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
const pdfFolders = ['cmaps', 'standard_fonts', 'wasm'];
const frontendLicenses = [
  '@capacitor/core', '@capacitor/android', '@capacitor/filesystem', '@capacitor/share',
  '@zip.js/zip.js', 'fflate', 'fzstd', 'pdfjs-dist', 'sql.js', 'ts-fsrs',
];
const releaseAssets = {
  name: 'zhiyu-release-assets',
  async closeBundle() {
    const directory = resolve('dist/pdf-assets');
    await mkdir(directory, { recursive: true });
    await Promise.all(pdfFolders.map(name =>
      cp(resolve('node_modules/pdfjs-dist', name), resolve(directory, name), { recursive: true })));
    const licenses = await Promise.all(frontendLicenses.map(async name =>
      name + '\n\n' + await readFile(resolve('node_modules', name, 'LICENSE'), 'utf8')));
    licenses.unshift('知屿\n\n' + await readFile('LICENSE', 'utf8'));
    licenses.push('Foliate.js\n\n' + await readFile('vendor/foliate/LICENSE', 'utf8'));
    await writeFile(resolve('dist/OPEN-SOURCE-LICENSES.txt'), licenses.join('\n\n' + '-'.repeat(70) + '\n\n'));
  },
};

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(version),
  },
  plugins: [releaseAssets],
  build: { target: 'chrome107' },
});
