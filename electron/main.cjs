const { app, BrowserWindow, ipcMain, nativeTheme, dialog } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const { prepareWindowPresentation } = require('./window-presentation.cjs');
const { createTicketPrinter } = require('./ticket-printer.cjs');

process.env.ANTRIAN_DATA_DIR = app.getPath('userData');

nativeTheme.themeSource = 'light';

let mainWindow;
const ticketPrinter = createTicketPrinter({ BrowserWindow, getAppBaseUrl });

function getAppBaseUrl() {
  return app.isPackaged
    ? pathToFileURL(path.join(__dirname, '../dist/index.html')).href
    : 'http://localhost:5178';
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    backgroundColor: '#020617',
    fullscreen: true,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: true,
      preload: path.join(__dirname, 'preload.cjs')
    }
  });

  mainWindow = win;

  win.setMenuBarVisibility(false);
  const presentation = prepareWindowPresentation(win);

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;

    if (input.key === 'F12') {
      event.preventDefault();
      presentation.toggleFullScreen();
      return;
    }

    const isDevToolsShortcut = input.key && input.key.toLowerCase() === 'i' && input.control && input.shift;
    if (isDevToolsShortcut) {
      event.preventDefault();
      if (win.webContents.isDevToolsOpened()) {
        win.webContents.closeDevTools();
      } else {
        win.webContents.openDevTools();
      }
    }
  });

  const startUrl = getAppBaseUrl();

  win.loadURL(startUrl);
  win.on('closed', () => {
    mainWindow = null;
    ticketPrinter.close();
  });
}

ipcMain.on('restart-app', () => {
  app.relaunch();
  app.exit(0);
});

ipcMain.handle('print-url', async (event, url) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    throw new Error('Permintaan cetak tidak valid.');
  }
  try {
    await ticketPrinter.print(url);
    return { success: true };
  } catch (error) {
    console.error('Gagal mencetak tiket:', error);
    return { success: false, message: error.message };
  }
});

async function startApplication() {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  // Do not render pages that fetch the API while SQLite is still initializing.
  const { ready } = require('./server.cjs');
  await Promise.all([app.whenReady(), ready]);

  if (app.isPackaged) {
    app.setLoginItemSettings({
      openAtLogin: true,
      path: process.execPath
    });
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}

startApplication().catch(async (error) => {
  console.error('Gagal menyiapkan aplikasi antrian:', error);
  await app.whenReady();
  const cause = error.code === 'EADDRINUSE'
    ? 'Port 3000 sedang dipakai aplikasi lain. Tutup aplikasi yang memakai port tersebut lalu buka Antrian kembali.'
    : error.message;
  dialog.showErrorBox('Server Antrian gagal dijalankan', `${cause}\n\nDatabase: ${path.join(process.env.ANTRIAN_DATA_DIR, 'data/antrian.sqlite')}`);
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
