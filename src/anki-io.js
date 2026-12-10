import { exportApkg, importApkg, readAnkiText, writeAnkiText } from './anki.js';

// sql.js 只在真正导入/导出 .apkg 时加载，避免拖慢卡片页首次进入。
let sql;
async function getSQL() {
  if (!sql) {
    sql = Promise.all([import('sql.js'), import('sql.js/dist/sql-wasm.wasm?url')])
      .then(([library, wasm]) => library.default({ locateFile: () => wasm.default }))
      .catch(error => { sql = undefined; throw error; });
  }
  return sql;
}

export async function readAnkiFile(file) {
  if (/\.apkg$/i.test(file.name)) {
    return importApkg(await getSQL(), new Uint8Array(await file.arrayBuffer()), new Date());
  }
  return readAnkiText(await file.text(), file.name.replace(/\.[^.]+$/, ''), /\.csv$/i.test(file.name));
}

export async function ankiBlob(cards, format) {
  if (format === 'apkg') {
    return new Blob([await exportApkg(await getSQL(), cards, new Date())], { type: 'application/zip' });
  }
  return new Blob([writeAnkiText(cards)], { type: 'text/tab-separated-values;charset=utf-8' });
}
