// Exercise the packaged main entry, preload and IPC; replace only OS printing.
const electron = require('electron');
const { app, BrowserWindow } = electron;
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'antrian-packaged-print-')));
process.env.ANTRIAN_PORT = '0';
app.disableHardwareAcceleration();
const archive = path.resolve(process.env.ANTRIAN_PACKAGED_ASAR || 'release/win-unpacked/resources/app.asar');
const mainEntry = path.join(archive, 'electron/main.cjs');
const printed = [];
const unhandled = [];
const expectedErrors = [];
const originalConsoleError = console.error;
const originalConsoleLog = console.log;
let startupPort;
console.log = (...args) => {
  const match = String(args[0]).match(/Server berjalan di http:\/\/[^:]+:(\d+)/);
  if (match) startupPort = Number(match[1]);
  originalConsoleLog(...args);
};
process.on('unhandledRejection', error => { unhandled.push(error); });
let mainWindow;

app.whenReady().then(async () => {
  const originalLoad = Module._load;
  try {
    const resolution = require(path.join(archive, 'electron/printer-resolution.cjs'));
    assert.equal(typeof resolution.getPrinterDpi, 'function');
    assert.equal(typeof resolution.queryWindowsPrinterResolution, 'function');
    const mainLoaded = new Promise(resolve => {
      class TestWindow extends BrowserWindow {
        constructor(options) {
          super({ ...options, fullscreen: false, show: false });
          if (!mainWindow) {
            assert.ok(startupPort, 'The actual packaged API must listen before the main window is created');
            assert.ok(fs.existsSync(path.join(app.getPath('userData'), 'data/antrian.sqlite')));
            mainWindow = this;
            this.webContents.once('did-finish-load', resolve);
          } else {
            this.webContents.getPrintersAsync = async () => [{ name: 'Test Thermal', isDefault: true }];
            this.webContents._print = async (printOptions, callback) => {
              try {
                const number = await this.webContents.executeJavaScript(`document.querySelector('h1').textContent`);
                printed.push({ number, options: printOptions });
                callback(true);
              } catch (error) { callback(false, error.message); }
            };
          }
        }
        // Presentation is covered by the native startup test; keep this test hidden.
        show() {}
        setFullScreen() {}
        setKiosk() {}
        setAlwaysOnTop() {}
        moveTop() {}
        focus() {}
      }
      const appFacade = {
        isPackaged: true,
        requestSingleInstanceLock: () => true,
        getPath: app.getPath.bind(app),
        whenReady: app.whenReady.bind(app),
        setLoginItemSettings() {},
        on() {},
        quit() {},
        relaunch() { throw new Error('Unexpected relaunch in packaged print test'); },
        exit() { throw new Error('Unexpected exit in packaged print test'); }
      };
      Module._load = function (request, parent, isMain) {
        if (parent?.filename === path.join(archive, 'electron/ticket-printer.cjs') && request === './printer-resolution.cjs') {
          return { getPrinterDpi: async () => ({ horizontal: 203, vertical: 203 }) };
        }
        if (parent?.filename === mainEntry) {
          if (request === 'electron') return { ...electron, app: appFacade, BrowserWindow: TestWindow };
        }
        return originalLoad.call(this, request, parent, isMain);
      };
      require(mainEntry);
    });
    Module._load = originalLoad;
    await Promise.race([
      mainLoaded,
      new Promise((resolve, reject) => setTimeout(() => reject(new Error('Packaged main window failed to load')), 10000))
    ]);
    const health = await (await fetch(`http://127.0.0.1:${startupPort}/api/server-info`)).json();
    assert.equal(health.success, true);
    console.error = (...args) => {
      if (args[0] === 'Gagal mencetak tiket:' && args[1]?.message === 'Alamat tiket tidak valid.') {
        expectedErrors.push(args[1]);
      } else originalConsoleError(...args);
    };
    const result = await mainWindow.webContents.executeJavaScript(`(async () => {
      const base = location.href.split('#')[0];
      const results = await Promise.all([
        window.electronAPI.printUrl(base + '#/cetak?nomor=A+001&nama=Teller&paper_width=80'),
        window.electronAPI.printUrl(base + '#/cetak?nomor=A+002&nama=Teller&paper_width=58&print_scale=150'),
        window.electronAPI.printUrl(base + '#/cetak?nomor=A+003&nama=Teller&paper_width=80&print_scale=300')
      ]);
      const invalid = await window.electronAPI.printUrl(base + '#/display');
      return { results, invalid };
    })()`);
    assert.deepEqual(result.results, [{ success: true }, { success: true }, { success: true }]);
    assert.equal(result.invalid.success, false);
    assert.match(result.invalid.message, /Alamat tiket tidak valid/);
    assert.deepEqual(printed.map(job => job.number), ['A 001', 'A 002', 'A 003']);
    assert.ok(printed.every(job => job.options.printBackground === false));
    assert.deepEqual(printed.map(job => job.options.mediaSize.width_microns), [80000, 58000, 80000]);
    assert.deepEqual(printed.map(job => job.options.scaleFactor), [100, 150, 300]);
    assert.ok(printed.every(job => job.options.dpi.horizontal === 203 && job.options.dpi.vertical === 203));
    assert.equal(unhandled.length, 0);
    assert.equal(expectedErrors.length, 1);
    console.error = originalConsoleError;
    console.log(JSON.stringify({ success: true, archive, packagedMainPreloadIpc: true, printed: printed.map(job => job.number), printWidths: printed.map(job => job.options.mediaSize.width_microns), printDpi: printed.map(job => job.options.dpi), structuredFailure: true, physicalPaperSent: false }));
    mainWindow.destroy();
    app.exit(0);
  } catch (error) {
    Module._load = originalLoad;
    console.error = originalConsoleError;
    console.error(error);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
    app.exit(1);
  }
});
