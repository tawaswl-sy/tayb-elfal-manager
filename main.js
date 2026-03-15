'use strict';

const { app, BrowserWindow, Menu, Tray, ipcMain, dialog, shell, nativeImage } = require('electron');
const path   = require('path');
const fs     = require('fs');
const http   = require('http');

// ── App identity ──
app.setName('مدير البلدية');

// ── Paths ──
// In production: app.getPath('userData') for user data
// In dev: __dirname
const IS_DEV  = process.argv.includes('--dev') || !app.isPackaged;
const APP_DIR = IS_DEV ? __dirname : path.dirname(app.getPath('exe'));

// User data directory (persists across updates)
const USER_DATA = app.getPath('userData');
const DB_PATH   = path.join(USER_DATA, 'municipality.db');
const DOCS_DIR  = path.join(USER_DATA, 'مستندات_البلدية');
const BACKUP_DIR= path.join(USER_DATA, 'backups');
const CONFIG_FILE = path.join(USER_DATA, 'config.json');
const EMP_FILE    = path.join(USER_DATA, 'employees.json');
const LOG_FILE    = path.join(USER_DATA, 'activity.log.json');
const MACH_FILE   = path.join(USER_DATA, 'machinery.json');
const MACH_PHOTO_DIR = path.join(USER_DATA, 'machinery_photos');
const EMP_PHOTO_DIR  = path.join(USER_DATA, 'employee_photos');

// ── Port ──
const PORT = 3000;

let mainWindow = null;
let tray = null;
let serverProcess = null;

// ════════════════════════════════════════════
// START EMBEDDED SERVER
// ════════════════════════════════════════════
function startServer() {
  return new Promise((resolve, reject) => {
    // Pass paths to server via environment variables
    process.env.MUNICIPALITY_USER_DATA   = USER_DATA;
    process.env.MUNICIPALITY_DB_PATH     = DB_PATH;
    process.env.MUNICIPALITY_DOCS_DIR    = DOCS_DIR;
    process.env.MUNICIPALITY_BACKUP_DIR  = BACKUP_DIR;
    process.env.MUNICIPALITY_CONFIG      = CONFIG_FILE;
    process.env.MUNICIPALITY_EMP         = EMP_FILE;
    process.env.MUNICIPALITY_LOG         = LOG_FILE;
    process.env.MUNICIPALITY_MACH        = MACH_FILE;
    process.env.MUNICIPALITY_MACH_PHOTOS = MACH_PHOTO_DIR;
    process.env.MUNICIPALITY_EMP_PHOTOS  = EMP_PHOTO_DIR;
    process.env.MUNICIPALITY_APP_DIR     = __dirname; // Always use __dirname - works in both dev and packaged

    console.log('[main] APP_DIR:', process.env.MUNICIPALITY_APP_DIR);
    console.log('[main] USER_DATA:', USER_DATA);

    try {
      require('./server.js');
    } catch (e) {
      console.error('[main] Failed to load server.js:', e);
      return reject(e);
    }

    // Poll until server responds — up to 15 seconds
    let attempts = 0;
    const MAX = 75; // 75 * 200ms = 15 seconds
    const check = setInterval(() => {
      attempts++;
      const req = http.get(`http://127.0.0.1:${PORT}/logo.png`, (res) => {
        clearInterval(check);
        console.log('[main] Server ready after', attempts * 200, 'ms');
        resolve();
      });
      req.on('error', () => {
        if (attempts >= MAX) {
          clearInterval(check);
          reject(new Error(`Server did not start after ${MAX * 200}ms`));
        }
      });
      req.setTimeout(150, () => req.destroy());
    }, 200);
  });
}

// ════════════════════════════════════════════
// CREATE MAIN WINDOW
// ════════════════════════════════════════════
function createWindow() {
  const iconPath = path.join(__dirname, 'icon.png');
  const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : null;

  mainWindow = new BrowserWindow({
    width:  1280,
    height: 800,
    minWidth:  900,
    minHeight: 600,
    title: 'مدير البلدية',
    icon: icon || undefined,
    backgroundColor: '#070c16',
    show: false, // show after ready
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
    },
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    frame: true,
    autoHideMenuBar: true,
  });

  // Custom menu (minimal)
  const menu = Menu.buildFromTemplate([
    {
      label: 'النظام',
      submenu: [
        { label: 'الصفحة الرئيسية',  accelerator: 'CmdOrCtrl+H', click: () => mainWindow.loadURL(`http://localhost:${PORT}/`) },
        { label: 'تحديث',             accelerator: 'F5',          click: () => mainWindow.reload() },
        { label: 'أدوات المطور',      accelerator: 'F12',         click: () => mainWindow.webContents.toggleDevTools(), visible: IS_DEV },
        { type: 'separator' },
        { label: 'خروج',              accelerator: 'CmdOrCtrl+Q', click: () => app.quit() },
      ]
    },
    {
      label: 'عرض',
      submenu: [
        { label: 'تكبير',             accelerator: 'CmdOrCtrl+Plus',  click: () => { const z = mainWindow.webContents.getZoomFactor(); mainWindow.webContents.setZoomFactor(Math.min(z + 0.1, 3)); } },
        { label: 'تصغير',             accelerator: 'CmdOrCtrl+-',     click: () => { const z = mainWindow.webContents.getZoomFactor(); mainWindow.webContents.setZoomFactor(Math.max(z - 0.1, 0.5)); } },
        { label: 'حجم طبيعي',         accelerator: 'CmdOrCtrl+0',    click: () => mainWindow.webContents.setZoomFactor(1.0) },
        { type: 'separator' },
        { label: 'ملء الشاشة',        accelerator: 'F11',             click: () => mainWindow.setFullScreen(!mainWindow.isFullScreen()) },
      ]
    },
    {
      label: 'مساعدة',
      submenu: [
        { label: 'عن البرنامج', click: () => {
          dialog.showMessageBox(mainWindow, {
            type: 'info',
            title: 'مدير البلدية',
            message: 'مدير البلدية v2.0',
            detail: 'نظام إدارة وثائق وبيانات البلديات\n\nتواصل لخدمات الإنترنت\nحامد فرحان الحماده\n+963 987 512 721\ntawaswl@outlook.com\nدير الزور — الحلوة',
            buttons: ['حسناً'],
            icon: icon || undefined,
          });
        }},
        { label: 'فتح مجلد البيانات', click: () => shell.openPath(USER_DATA) },
      ]
    }
  ]);
  Menu.setApplicationMenu(menu);

  // Load app
  mainWindow.loadURL(`http://localhost:${PORT}/`);

  // Show when ready (avoids white flash)
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (IS_DEV) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });

  // If page fails to load, retry with backoff
  let retryCount = 0;
  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDesc) => {
    retryCount++;
    const delay = Math.min(retryCount * 500, 3000);
    console.log(`[main] Page failed (${errorCode}), retry #${retryCount} in ${delay}ms`);
    if (retryCount <= 10) {
      setTimeout(() => {
        mainWindow.loadURL(`http://localhost:${PORT}/`);
      }, delay);
    } else {
      // Show error page after 10 retries
      mainWindow.loadURL(`data:text/html;charset=utf-8,
        <html dir="rtl" style="font-family:Arial;background:#070c16;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">
        <div style="text-align:center">
          <div style="font-size:48px">⚠️</div>
          <h2 style="color:#C9A84C">فشل تشغيل الخادم</h2>
          <p style="color:#888">خطأ: ${errorDesc} (${errorCode})</p>
          <p style="color:#888">APP_DIR: ${process.env.MUNICIPALITY_APP_DIR}</p>
          <button onclick="location.reload()" style="margin-top:16px;padding:10px 24px;background:#C9A84C;border:none;border-radius:8px;cursor:pointer;font-size:14px">إعادة المحاولة</button>
        </div></html>`);
    }
  });

  // Open external links in system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(`http://localhost:${PORT}`)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  // Minimize to tray on close
  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

// ════════════════════════════════════════════
// SYSTEM TRAY
// ════════════════════════════════════════════
function createTray() {
  const iconPath = path.join(__dirname, 'icon_16.png');
  const fallback = path.join(__dirname, 'icon.png');
  const trayIcon = nativeImage.createFromPath(fs.existsSync(iconPath) ? iconPath : fallback);

  tray = new Tray(trayIcon.resize({ width: 16, height: 16 }));
  tray.setToolTip('مدير البلدية');

  const contextMenu = Menu.buildFromTemplate([
    { label: 'فتح النظام',   click: () => { mainWindow?.show(); mainWindow?.focus(); } },
    { label: 'الداشبورد',    click: () => { mainWindow?.show(); mainWindow?.loadURL(`http://localhost:${PORT}/`); } },
    { type: 'separator' },
    { label: 'فتح مجلد البيانات', click: () => shell.openPath(USER_DATA) },
    { type: 'separator' },
    { label: 'إغلاق النظام', click: () => { app.isQuitting = true; app.quit(); } },
  ]);

  tray.setContextMenu(contextMenu);
  tray.on('double-click', () => { mainWindow?.show(); mainWindow?.focus(); });
}

// ════════════════════════════════════════════
// APP EVENTS
// ════════════════════════════════════════════
app.whenReady().then(async () => {
  try {
    // Ensure ALL required directories exist before server starts
    const DEFAULTS_AR = ['الصادر','الوارد','التعاميم','الأرشيف','القرارات','المشاريع','العقود'];
    [USER_DATA, DOCS_DIR, BACKUP_DIR, MACH_PHOTO_DIR, EMP_PHOTO_DIR].forEach(d => {
      if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
    });
    // Create default document subfolders
    DEFAULTS_AR.forEach(f => {
      const dir = path.join(DOCS_DIR, f);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    });
    // Numbering file
    const numFile = path.join(DOCS_DIR, '.numbering.json');
    if (!fs.existsSync(numFile)) fs.writeFileSync(numFile, JSON.stringify({outgoing:0,incoming:0}));
    console.log('[main] User data:', USER_DATA);
    console.log('[main] Docs dir:', DOCS_DIR);
    console.log('[main] Folders created:', DEFAULTS_AR.join(', '));

    // Run migration if needed (JSON → SQLite)
    const migratePath = path.join(__dirname, 'migrate.js');
    if (fs.existsSync(migratePath)) require(migratePath);

    // Start the web server
    await startServer();
    console.log(`✅ Server running on http://localhost:${PORT}`);

    // Create window and tray
    createWindow();
    createTray();

  } catch (err) {
    console.error('Startup error:', err);
    dialog.showErrorBox('خطأ في التشغيل', `فشل تشغيل النظام:\n${err.message}`);
    app.quit();
  }
});

app.on('before-quit', () => { app.isQuitting = true; });

app.on('window-all-closed', () => {
  // Keep running in tray on Windows/Linux
  if (process.platform === 'darwin') app.quit();
});

app.on('activate', () => {
  if (!mainWindow) createWindow();
  else mainWindow.show();
});

// Handle second instance
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) { mainWindow.show(); mainWindow.focus(); }
  });
}

// IPC handlers
ipcMain.handle('get-user-data-path', () => USER_DATA);
ipcMain.handle('open-data-folder',   () => shell.openPath(USER_DATA));
ipcMain.handle('app-version',        () => app.getVersion());
