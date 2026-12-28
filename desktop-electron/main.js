const { app, BrowserWindow, Menu, ipcMain, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

app.setName('NedShell');
if (process.platform === 'linux') {
  process.env.CHROME_DESKTOP = 'nedshell.desktop';
  if (typeof app.setDesktopName === 'function') {
    app.setDesktopName('nedshell.desktop');
  }
  app.commandLine.appendSwitch('class', 'nedshell');
  app.commandLine.appendSwitch('enable-gpu-rasterization');
  app.commandLine.appendSwitch('ignore-gpu-blocklist');
}

const useNativeTitlebar =
  process.env.NEDSHELL_NATIVE_TITLEBAR === '1' ||
  String(process.env.NEDSHELL_NATIVE_TITLEBAR || '').toLowerCase() === 'true';
const frameless = process.platform !== 'darwin' && !useNativeTitlebar;

let mainWindow = null;
let sidecarProc = null;
let serverOrigin = '';
let isQuitting = false;

function resolveDataDir() {
  if (process.env.NEDSHELL_DATA_DIR) return process.env.NEDSHELL_DATA_DIR;
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  const dir = path.join(app.getPath('appData'), 'NedShell');
  fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
  return dir;
}

function resolveSidecarBinary() {
  const candidates = [
    process.env.NEDSHELL_SERVER_BIN,
    path.join(process.resourcesPath || '', 'nedshell'),
    path.join(__dirname, 'bin', 'nedshell'),
    '/usr/bin/nedshell',
    '/usr/local/bin/nedshell',
  ].filter(Boolean);

  for (const p of candidates) {
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {
      // try next candidate
    }
  }
  throw new Error(`NedShell Go sidecar binary not found. Checked: ${candidates.join(', ')}`);
}

function resolveIconPath() {
  const candidates = [
    path.join(process.resourcesPath || '', 'nedshell.png'),
    path.join(__dirname, 'nedshell.png'),
    path.join(__dirname, '..', 'web', 'public', 'icon-512.png'),
    path.join(__dirname, '..', 'cmd', 'desktop', 'build', 'appicon.png'),
    '/usr/share/icons/hicolor/512x512/apps/nedshell.png',
    '/usr/share/pixmaps/nedshell.png',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

function startSidecar() {
  return new Promise((resolve, reject) => {
    const bin = resolveSidecarBinary();
    const dataDir = resolveDataDir();
    const proc = spawn(bin, ['-data-dir', dataDir, '-listen', '127.0.0.1:0'], {
      env: {
        ...process.env,
        NEDSHELL_PRINT_READY: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    sidecarProc = proc;

    let settled = false;
    let stdoutBuf = '';
    let stderrBuf = '';

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`Timed out waiting for NedShell backend (${bin}). stderr: ${stderrBuf}`));
      }
    }, 15000);

    proc.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stdoutBuf += text;
      const match = stdoutBuf.match(/NEDSHELL_READY=(http:\/\/127\.0\.0\.1:\d+)/);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(match[1]);
      }
    });

    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stderrBuf += text;
      process.stderr.write(`[nedshell-backend] ${text}`);
    });

    proc.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });

    proc.on('exit', (code, signal) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Backend exited early (code=${code}, signal=${signal}): ${stderrBuf}`));
      } else if (!isQuitting) {
        console.error(`[nedshell-backend] exited unexpectedly (code=${code}, signal=${signal})`);
        app.quit();
      }
    });
  });
}

function stopSidecar() {
  if (!sidecarProc || sidecarProc.killed) return;
  const proc = sidecarProc;
  sidecarProc = null;
  try {
    proc.kill('SIGTERM');
    setTimeout(() => {
      try {
        if (!proc.killed) proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }, 3000).unref();
  } catch {
    // ignore
  }
}

function registerWindowIPC() {
  ipcMain.handle('window:info', () => ({
    desktop: true,
    platform: process.platform === 'win32' ? 'windows' : process.platform,
    frameless,
    maximized: Boolean(mainWindow?.isMaximized()),
    fullscreen: Boolean(mainWindow?.isFullScreen()),
  }));

  ipcMain.handle('window:fullscreen:get', () => ({
    supported: true,
    fullscreen: Boolean(mainWindow?.isFullScreen()),
  }));

  ipcMain.handle('window:fullscreen:toggle', () => {
    if (!mainWindow) return { supported: false, fullscreen: false };
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    return { supported: true, fullscreen: next };
  });

  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize();
    return { ok: true };
  });

  ipcMain.handle('window:maximize:toggle', () => {
    if (!mainWindow) return { ok: false, maximized: false };
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    return { ok: true, maximized: mainWindow.isMaximized() };
  });

  ipcMain.handle('window:close', () => {
    mainWindow?.close();
    return { ok: true };
  });

  ipcMain.handle('window:position:get', () => {
    if (!mainWindow) return { supported: false, x: 0, y: 0 };
    const [x, y] = mainWindow.getPosition();
    return { supported: true, x, y };
  });

  ipcMain.handle('window:position:set', (_event, x, y) => {
    if (!mainWindow) return { ok: false };
    mainWindow.setPosition(Math.round(x), Math.round(y));
    return { ok: true };
  });
}

function createWindow(url) {
  Menu.setApplicationMenu(null);

  const win = new BrowserWindow({
    title: 'NedShell',
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    frame: !frameless,
    autoHideMenuBar: true,
    backgroundColor: '#090d16',
    icon: resolveIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.webContents.session.setPermissionRequestHandler((_wc, permission, callback, details) => {
    const allowed = new Set(['clipboard-read', 'clipboard-sanitized-write', 'notifications']);
    const reqOrigin = details?.requestingUrl || '';
    if (allowed.has(permission) && reqOrigin.startsWith(serverOrigin)) {
      callback(true);
      return;
    }
    callback(false);
  });

  win.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (targetUrl.startsWith('http://') || targetUrl.startsWith('https://')) {
      if (!targetUrl.startsWith(serverOrigin)) {
        void shell.openExternal(targetUrl);
        return { action: 'deny' };
      }
    }
    return { action: 'allow' };
  });

  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
    win.focus();
  });

  win.on('closed', () => {
    mainWindow = null;
  });

  mainWindow = win;
  void win.loadURL(url);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      registerWindowIPC();
      const url = await startSidecar();
      serverOrigin = new URL(url).origin;
      createWindow(url);
    } catch (err) {
      console.error('Failed to start NedShell Desktop:', err);
      stopSidecar();
      app.quit();
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
    stopSidecar();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}

process.on('SIGINT', () => {
  isQuitting = true;
  stopSidecar();
  app.quit();
});

process.on('SIGTERM', () => {
  isQuitting = true;
  stopSidecar();
  app.quit();
});
