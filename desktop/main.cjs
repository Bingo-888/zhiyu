const { app, BrowserWindow, dialog, ipcMain, nativeTheme, protocol, net } = require('electron');
const { writeFile } = require('node:fs/promises');
const { basename, resolve, sep } = require('node:path');
const { pathToFileURL } = require('node:url');

protocol.registerSchemesAsPrivileged([{
  scheme: 'zhiyu',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}]);

const appUrl = 'zhiyu://app/';
const dist = resolve(__dirname, '..', 'dist');
const readerWindows = new Map();
const csp = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline' blob:",
  "img-src 'self' blob: data:",
  "font-src 'self' blob: data:",
  "media-src 'self' blob: data:",
  "connect-src 'self' blob:",
  "frame-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function requireMainFrame(event) {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame ||
      !event.senderFrame.url.startsWith(appUrl)) {
    throw new Error('请求只能从知屿窗口发起');
  }
}

ipcMain.handle('save-export', async (event, name, data) => {
  requireMainFrame(event);
  if (typeof name !== 'string' || !(data instanceof ArrayBuffer)) throw new Error('导出参数错误');
  const selected = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
    defaultPath: basename(name),
  });
  if (!selected.canceled) await writeFile(selected.filePath, Buffer.from(data));
});

ipcMain.handle('provider-request', async (event, address, options) => {
  requireMainFrame(event);
  const url = new URL(address);
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:'))) {
    throw new Error('API 地址须使用 HTTPS，本机服务可使用 HTTP');
  }
  const body = options.file ? new FormData() : options.body;
  if (options.file) {
    for (const [key, value] of Object.entries(options.body)) body.append(key, value);
    body.append('file', new Blob([options.file.bytes], { type: options.file.type }), options.file.name);
  }
  const result = await fetch(url, {
    method: 'POST',
    headers: options.headers,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(180000),
  });
  return { status: result.status, text: await result.text() };
});

function windowBackground() {
  return nativeTheme.shouldUseDarkColors ? '#202020' : '#F3F3F3';
}

function secureWindow(options) {
  const window = new BrowserWindow({
    ...options,
    autoHideMenuBar: true,
    backgroundColor: windowBackground(),
    webPreferences: {
      preload: resolve(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(permission === 'fullscreen');
  });
  return window;
}

ipcMain.handle('open-reader', (event, id) => {
  requireMainFrame(event);
  if (typeof id !== 'string' || !id || id.length > 200) throw new Error('阅读窗口参数错误');
  const existing = readerWindows.get(id);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return true;
  }
  const window = secureWindow({
    width: 1080, height: 860, minWidth: 360, minHeight: 480,
  });
  readerWindows.set(id, window);
  window.on('closed', () => {
    if (readerWindows.get(id) === window) readerWindows.delete(id);
  });
  window.loadURL(appUrl + '#reader/' + encodeURIComponent(id));
  return true;
});

ipcMain.handle('close-reader', event => {
  requireMainFrame(event);
  const window = BrowserWindow.fromWebContents(event.sender);
  if (!window || ![...readerWindows.values()].includes(window)) return false;
  window.close();
  return true;
});

app.whenReady().then(() => {
  nativeTheme.on('updated', () => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.setBackgroundColor(windowBackground());
    }
  });
  protocol.handle('zhiyu', async request => {
    const url = new URL(request.url);
    if (url.hostname !== 'app') return new Response(null, { status: 404 });
    const file = resolve(dist, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(dist + sep)) return new Response(null, { status: 404 });
    const response = await net.fetch(pathToFileURL(file).href);
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', csp);
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(response.body, { status: response.status, headers });
  });
  const window = secureWindow({ width: 1320, height: 880, minWidth: 350, minHeight: 500 });
  window.loadURL(appUrl);
});
app.on('window-all-closed', () => app.quit());
