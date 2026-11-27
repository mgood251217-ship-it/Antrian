const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const { prepareWindowPresentation } = require('./window-presentation.cjs');

process.env.ANTRIAN_DATA_DIR = app.getPath('userData');

nativeTheme.themeSource = 'light';

require('./server.cjs');

let mainWindow;
const ticketPrinter = import('./ticket-printer.mjs').then(({ createTicketPrinter }) =>
  createTicketPrinter({ BrowserWindow, getAppBaseUrl })
);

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
    ticketPrinter.then(printer => printer.close());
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
  const printer = await ticketPrinter;
  try {
    await printer.print(url);
    return { success: true };
  } catch (error) {
    console.error('Gagal mencetak tiket:', error);
    return { success: false, message: error.message };
  }
});

app.whenReady().then(() => {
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
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
