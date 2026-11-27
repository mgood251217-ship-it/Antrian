// Run after npm run build using Electron, with ELECTRON_RUN_AS_NODE unset.
const { app, BrowserWindow, nativeTheme } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const http = require('node:http');

const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'antrian-renderer-test-'));
app.setPath('userData', testDir);
app.disableHardwareAcceleration();
nativeTheme.themeSource = 'dark';

app.whenReady().then(async () => {
  const { createTicketPrinter } = require('../electron/ticket-printer.cjs');
  const { waitForPrintContent } = await import('../src/services/print-content.js');
  let win;
  const logo = fs.readFileSync(path.resolve(__dirname, '../electron/uploads/logo_1786162854211.webp'));
  const assets = http.createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': 'image/webp' });
    response.end(logo);
  });
  await new Promise(resolve => assets.listen(0, '127.0.0.1', resolve));
  try {
    const base = process.env.ANTRIAN_RENDERER_BASE_URL || pathToFileURL(path.resolve(__dirname, '../dist/index.html')).href;
    win = new BrowserWindow({ show: false, width: 320, height: 500, backgroundColor: '#ffffff', webPreferences: { backgroundThrottling: false } });
    const query = new URLSearchParams({ toko: 'Maxprint', nomor: 'A 123', nama: 'Customer Service', waktu: '27/11/2026, 16.30', logo: `http://127.0.0.1:${assets.address().port}/logo.webp` }).toString();
    await win.loadURL(`${base}#/cetak?${query}`);
    await win.webContents.executeJavaScript(`(${waitForPrintContent.toString()})(${JSON.stringify(query)})`);
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { media: 'print' });
    const styles = await win.webContents.executeJavaScript(`({
      scheme: getComputedStyle(document.documentElement).colorScheme,
      backgrounds: [document.documentElement, document.body, document.getElementById('root'), document.querySelector('.ticket-wrapper')].map(el => ({ color: getComputedStyle(el).backgroundColor, image: getComputedStyle(el).backgroundImage })),
      number: document.querySelector('h1').textContent,
      logoLoaded: document.querySelector('img').naturalWidth > 0,
      textColor: getComputedStyle(document.querySelector('.ticket-wrapper p')).color
    })`);
    assert.match(styles.scheme, /light/);
    assert.equal(styles.number, 'A 123');
    assert.equal(styles.logoLoaded, true);
    assert.equal(styles.textColor, 'rgb(0, 0, 0)');
    for (const background of styles.backgrounds) {
      assert.equal(background.color, 'rgb(255, 255, 255)');
      assert.equal(background.image, 'none');
    }
    const capture = await win.webContents.capturePage();
    fs.writeFileSync(path.join(testDir, 'ticket.png'), capture.toPNG());
    const pixels = capture.toBitmap();
    let dark = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 100 && pixels[i + 1] < 100 && pixels[i + 2] < 100) dark++;
    assert.ok(dark / (pixels.length / 4) < 0.12, 'Large dark block found on ticket');

    await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: 219, height: 500, deviceScaleFactor: 1, mobile: false });
    const bounds = await win.webContents.executeJavaScript(`({ ticket: document.querySelector('.ticket-wrapper').getBoundingClientRect().width, viewport: innerWidth })`);
    assert.ok(bounds.ticket <= bounds.viewport, JSON.stringify(bounds));

    const secondQuery = new URLSearchParams({ nomor: 'B 456', nama: 'Teller' }).toString();
    await win.webContents.executeJavaScript(`window.location.hash = ${JSON.stringify(`/cetak?${secondQuery}`)}`);
    await win.webContents.executeJavaScript(`(${waitForPrintContent.toString()})(${JSON.stringify(secondQuery)})`);
    assert.equal(await win.webContents.executeJavaScript(`document.querySelector('h1').textContent`), 'B 456');

    // Exercise the actual hidden-window setup and readiness code without sending paper.
    const printed = [];
    class TestWindow extends BrowserWindow {
      constructor(options) {
        super(options);
        this.webContents.getPrintersAsync = async () => [{ name: 'Test Thermal', isDefault: true }];
        this.webContents.print = async (options, callback) => {
          try {
            const number = await this.webContents.executeJavaScript(`document.querySelector('h1').textContent`);
            printed.push({ number, options });
            callback(true);
          } catch (error) { callback(false, error.message); }
        };
      }
    }
    const printer = createTicketPrinter({ BrowserWindow: TestWindow, getAppBaseUrl: () => base });
    try {
      await Promise.all([printer.print(`${base}#/cetak?${query}`), printer.print(`${base}#/cetak?${secondQuery}`)]);
      assert.deepEqual(printed.map(job => job.number), ['A 123', 'B 456']);
      assert.ok(printed.every(job => job.options.printBackground === false));
    } finally { printer.close(); }

    // Test the kiosk's failure/retry UI against fixtures, with network access blocked.
    win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://localhost:3000/*', 'ws://localhost:3000/*'] }, (details, callback) => callback({ cancel: true }));
    await win.webContents.executeJavaScript(`
      window.__allocations = 0;
      window.__printCalls = [];
      window.electronAPI = { printUrl: async url => {
        window.__printCalls.push(url);
        if (window.__printCalls.length === 1) throw new Error('Printer offline');
      }};
      window.fetch = async url => ({ json: async () => {
        const route = new URL(url).pathname;
        if (route === '/api/jenis_antrian') return { success: true, data: [{ id: 1, nama: 'Teller', kode_huruf: 'A', shortcut: '1' }] };
        if (route === '/api/pengaturan_toko') return { success: true, data: { nama_toko: 'Test', print_mode: 'langsung' } };
        if (route === '/api/cetak_antrian') { window.__allocations++; return { success: true, kode_huruf: 'A', nomor: '001', nama: 'Teller' }; }
        return { success: true, data: [] };
      }});
      window.location.hash = '/display';
    `);
    const waitUntil = async expression => {
      await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
        const start = Date.now();
        const check = () => {
          if (${expression}) resolve();
          else if (Date.now() - start > 5000) reject(new Error('Renderer condition timed out'));
          else setTimeout(check, 25);
        };
        check();
      })`);
    };
    await waitUntil(`document.querySelector('[aria-label="Cetak antrian Teller"]')`);
    await win.webContents.executeJavaScript(`document.querySelector('[aria-label="Cetak antrian Teller"]').click()`);
    await waitUntil(`document.querySelector('[role="alert"]')`);
    await win.webContents.executeJavaScript(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }))`);
    assert.equal(await win.webContents.executeJavaScript(`window.__allocations`), 1);
    await win.webContents.executeJavaScript(`Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Cetak ulang').click()`);
    await waitUntil(`!document.querySelector('[role="alert"]') && !document.body.textContent.includes('Preview Antrian')`);
    assert.equal(await win.webContents.executeJavaScript(`window.__allocations`), 1);
    const retried = await win.webContents.executeJavaScript(`window.__printCalls`);
    assert.equal(retried.length, 2);
    assert.equal(retried[0], retried[1]);

    // Test the actual browser iframe path while replacing only the OS print call.
    await new Promise(resolve => setTimeout(resolve, 1300));
    await win.webContents.executeJavaScript(`
      delete window.electronAPI;
      window.__browserPrintCalls = [];
      const originalCreateElement = document.createElement.bind(document);
      document.createElement = (...args) => {
        const element = originalCreateElement(...args);
        if (args[0] === 'iframe') element.addEventListener('load', () => {
          element.contentWindow.print = () => {
            window.__browserPrintCalls.push({ hash: element.contentWindow.location.hash, number: element.contentDocument.querySelector('h1').textContent });
            element.contentWindow.dispatchEvent(new Event('afterprint'));
          };
        });
        return element;
      };
      document.querySelector('[aria-label="Cetak antrian Teller"]').click();
    `);
    await waitUntil(`window.__browserPrintCalls.length === 1`);
    const browserPrint = await win.webContents.executeJavaScript(`window.__browserPrintCalls[0]`);
    assert.match(browserPrint.hash, /^#\/cetak\?/);
    assert.equal(browserPrint.number, 'A 001');
    assert.equal(await win.webContents.executeJavaScript(`window.__allocations`), 2);

    console.log(JSON.stringify({ success: true, styles, narrowPaper: bounds, retryPreservesTicket: true, browserFallback: browserPrint, darkPixelRatio: dark / (pixels.length / 4), screenshot: path.join(testDir, 'ticket.png') }));
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
