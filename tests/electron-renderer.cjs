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
    const query = new URLSearchParams({ toko: 'Maxprint', nomor: 'A 123', nama: 'Customer Service', waktu: '27/11/2026, 16.30', paper_width: '80', logo: `http://127.0.0.1:${assets.address().port}/logo.webp` }).toString();
    await win.loadURL(`${base}#/cetak?${query}`);
    await win.webContents.executeJavaScript(`(${waitForPrintContent.toString()})(${JSON.stringify(query)})`);
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { media: 'print' });
    const styles = await win.webContents.executeJavaScript(`({
      scheme: getComputedStyle(document.documentElement).colorScheme,
      backgrounds: [document.documentElement, document.body, document.getElementById('root'), document.querySelector('.ticket-wrapper')].map(el => ({ color: getComputedStyle(el).backgroundColor, image: getComputedStyle(el).backgroundImage })),
      number: document.querySelector('h1').textContent,
      ticketWidthMm: document.querySelector('.ticket-wrapper').getBoundingClientRect().width * 25.4 / 96,
      logoLoaded: document.querySelector('img').naturalWidth > 0,
      textColor: getComputedStyle(document.querySelector('.ticket-wrapper p')).color
    })`);
    assert.match(styles.scheme, /light/);
    assert.equal(styles.number, 'A 123');
    assert.ok(Math.abs(styles.ticketWidthMm - 80) < 0.1, JSON.stringify(styles));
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

    const secondQuery = new URLSearchParams({ toko: 'Maxprint Caheum', nomor: 'B 456', nama: 'Customer Service', paper_width: '58', print_scale: '150' }).toString();
    await win.webContents.executeJavaScript(`window.location.hash = ${JSON.stringify(`/cetak?${secondQuery}`)}`);
    await win.webContents.executeJavaScript(`(${waitForPrintContent.toString()})(${JSON.stringify(secondQuery)})`);
    assert.equal(await win.webContents.executeJavaScript(`document.querySelector('h1').textContent`), 'B 456');

    // Exercise the actual hidden-window setup and readiness code without sending paper.
    const printed = [];
    class TestWindow extends BrowserWindow {
      constructor(options) {
        super(options);
        this.webContents.getPrintersAsync = async () => [{ name: 'Test Thermal', isDefault: true }];
        this.webContents._print = async (options, callback) => {
          try {
            const number = await this.webContents.executeJavaScript(`document.querySelector('h1').textContent`);
            const pdf = await this.webContents.printToPDF({
              pageSize: {
                width: options.mediaSize.width_microns / 25400,
                height: options.mediaSize.height_microns / 25400
              },
              scale: options.scaleFactor / 100,
              margins: { top: 0, bottom: 0, left: 0, right: 0 },
              printBackground: options.printBackground,
              preferCSSPageSize: true
            });
            fs.writeFileSync(path.join(testDir, `ticket-${printed.length + 1}.pdf`), pdf);
            printed.push({ number, options });
            callback(true);
          } catch (error) { callback(false, error.message); }
        };
      }
    }
    const printer = createTicketPrinter({ BrowserWindow: TestWindow, getAppBaseUrl: () => base, getPrinterDpi: async () => ({ horizontal: 203, vertical: 203 }) });
    try {
      await Promise.all([printer.print(`${base}#/cetak?${query}`), printer.print(`${base}#/cetak?${secondQuery}`), printer.print(`${base}#/cetak?${query}&print_scale=200`)]);
      assert.deepEqual(printed.map(job => job.number), ['A 123', 'B 456', 'A 123']);
      assert.ok(printed.every(job => job.options.printBackground === false));
      assert.deepEqual(printed.map(job => job.options.mediaSize.width_microns), [80000, 58000, 80000]);
      assert.deepEqual(printed.map(job => job.options.scaleFactor), [100, 150, 200]);
      assert.ok(printed.every(job => job.options.dpi.horizontal === 203 && job.options.dpi.vertical === 203));
    } finally { printer.close(); }

    // Test the kiosk's failure/retry UI against fixtures, with network access blocked.
    win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://localhost:3000/*', 'ws://localhost:3000/*'] }, (details, callback) => callback({ cancel: true }));
    await win.webContents.executeJavaScript(`
      window.__allocations = 0;
      window.__printCalls = [];
      window.__allowShopSettings = false;
      window.__settingsWaiters = [];
      window.electronAPI = { printUrl: async url => {
        window.__printCalls.push(url);
        if (window.__printCalls.length === 1) throw new Error('Printer offline');
      }};
      window.fetch = async url => ({ json: async () => {
        const route = new URL(url).pathname;
        if (route === '/api/jenis_antrian') return { success: true, data: [{ id: 1, nama: 'Teller', kode_huruf: 'A', shortcut: '1' }] };
        if (route === '/api/pengaturan_toko') {
          if (!window.__allowShopSettings) await new Promise(resolve => window.__settingsWaiters.push(resolve));
          return { success: true, data: { nama_toko: 'Test', print_mode: 'langsung', paper_width: 58, print_scale: 150 } };
        }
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
    await waitUntil(`document.querySelector('[aria-label="Cetak antrian Teller"]') && window.__settingsWaiters.length > 0`);
    assert.equal(await win.webContents.executeJavaScript(`document.querySelector('[aria-label="Cetak antrian Teller"]').disabled`), true);
    await win.webContents.executeJavaScript(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }))`);
    assert.equal(await win.webContents.executeJavaScript(`window.__allocations`), 0);
    await win.webContents.executeJavaScript(`window.__allowShopSettings = true; window.__settingsWaiters.forEach(resolve => resolve())`);
    await waitUntil(`!document.querySelector('[aria-label="Cetak antrian Teller"]').disabled`);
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
    assert.equal(new URLSearchParams(new URL(retried[0]).hash.split('?')[1]).get('paper_width'), '58');
    assert.equal(new URLSearchParams(new URL(retried[0]).hash.split('?')[1]).get('print_scale'), '150');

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
            const ticket = element.contentDocument.querySelector('.ticket-wrapper');
            window.__browserPrintCalls.push({ hash: element.contentWindow.location.hash, number: element.contentDocument.querySelector('h1').textContent, zoom: element.contentWindow.getComputedStyle(ticket).zoom, width: ticket.getBoundingClientRect().width, viewport: element.contentWindow.innerWidth });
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
    assert.equal(new URLSearchParams(browserPrint.hash.split('?')[1]).get('paper_width'), '58');
    assert.equal(browserPrint.zoom, '1.5');
    assert.ok(browserPrint.width <= browserPrint.viewport + 1, JSON.stringify(browserPrint));
    assert.equal(await win.webContents.executeJavaScript(`window.__allocations`), 2);

    // Exercise the settings form and its saved value after leaving/reopening it.
    await win.webContents.executeJavaScript(`
      window.__shop = { nama_toko: 'Toko Uji', running_text: 'Selamat datang', print_mode: 'langsung', paper_width: 80, print_scale: 100 };
      window.__savedWidths = [];
      window.__savedScales = [];
      window.__alerts = [];
      window.alert = message => window.__alerts.push(message);
      window.fetch = async (url, options = {}) => ({ ok: true, json: async () => {
        const route = new URL(url).pathname;
        if (route === '/api/pengaturan_toko') {
          if (options.method === 'POST') {
            window.__shop = { ...window.__shop, ...Object.fromEntries(options.body.entries()), paper_width: Number(options.body.get('paper_width')), print_scale: Number(options.body.get('print_scale')) };
            window.__savedWidths.push(window.__shop.paper_width);
            window.__savedScales.push(window.__shop.print_scale);
            return { success: true, paper_width: window.__shop.paper_width };
          }
          return { success: true, data: window.__shop };
        }
        if (route === '/api/jenis_antrian') return { success: true, data: [{ id: 1, nama: 'Teller', kode_huruf: 'A', shortcut: '1' }] };
        if (route === '/api/pengaturan_tema') return { success: true, data: null };
        if (route === '/api/laporan/harian') return { success: true, ringkasan: {}, per_jenis: [], per_loket: [] };
        if (route === '/api/server-info') return { success: true, ip: 'localhost' };
        if (route === '/api/cetak_antrian') return { success: true, kode_huruf: 'A', nomor: '003', nama: 'Teller' };
        return { success: true, data: [] };
      }});
      location.hash = '/pengaturan';
    `);
    await waitUntil(`document.querySelector('select[name="paper_width"]')?.value === '80' && document.querySelector('input[placeholder="Nama Toko"]')?.value === 'Toko Uji'`);
    assert.equal(await win.webContents.executeJavaScript(`document.querySelector('input[name="print_scale"]').value`), '100');
    for (const [index, [width, scale]] of [[58, 125], [80, 300], [58, 150]].entries()) {
      await win.webContents.executeJavaScript(`{
        const selector = document.querySelector('select[name="paper_width"]');
        selector.value = ${JSON.stringify(String(width))};
        selector.dispatchEvent(new Event('change', { bubbles: true }));
        const scaleInput = document.querySelector('input[name="print_scale"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(scaleInput, ${JSON.stringify(String(scale))});
        scaleInput.dispatchEvent(new Event('input', { bubbles: true }));
      }`);
      await win.webContents.executeJavaScript(`document.querySelector('select[name="paper_width"]').closest('form').requestSubmit()`);
      await waitUntil(`window.__savedWidths.length === ${index + 1} && window.__alerts.length === ${index + 1}`);
      await win.webContents.executeJavaScript(`location.hash = '/cetak?nomor=TEST'`);
      await waitUntil(`document.querySelector('.ticket-wrapper')`);
      await win.webContents.executeJavaScript(`location.hash = '/pengaturan'`);
      await waitUntil(`document.querySelector('select[name="paper_width"]')?.value === ${JSON.stringify(String(width))} && document.querySelector('input[placeholder="Nama Toko"]')?.value === 'Toko Uji'`);
      assert.equal(await win.webContents.executeJavaScript(`document.querySelector('input[name="print_scale"]').value`), String(scale));
    }
    assert.deepEqual(await win.webContents.executeJavaScript(`window.__savedWidths`), [58, 80, 58]);
    assert.deepEqual(await win.webContents.executeJavaScript(`window.__savedScales`), [125, 300, 150]);
    await win.webContents.executeJavaScript(`
      window.electronAPI = { printUrl: async url => { window.__configuredPrintUrl = url; return { success: true }; } };
      location.hash = '/display';
    `);
    await waitUntil(`document.querySelector('[aria-label="Cetak antrian Teller"]')`);
    await win.webContents.executeJavaScript(`document.querySelector('[aria-label="Cetak antrian Teller"]').click()`);
    await waitUntil(`window.__configuredPrintUrl`);
    const configuredPrint = await win.webContents.executeJavaScript(`window.__configuredPrintUrl`);
    assert.equal(new URLSearchParams(new URL(configuredPrint).hash.split('?')[1]).get('paper_width'), '58');
    assert.equal(new URLSearchParams(new URL(configuredPrint).hash.split('?')[1]).get('print_scale'), '150');

    // Login must wait for network readiness, keep one POST in flight and ignore
    // an old operator address when entering server mode.
    win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'ws://*/*'] }, (details, callback) => callback({ cancel: true }));
    await win.webContents.executeJavaScript(`
      localStorage.clear();
      localStorage.setItem('serverIP', '192.0.2.123');
      window.__previousFetch = window.fetch;
      window.__loginPosts = [];
      window.__healthWaiters = [];
      window.__networkReady = false;
      window.__loginRole = null;
      window.fetch = async (url, options = {}) => {
        const route = new URL(url).pathname;
        if (route === '/api/server-info') {
          if (!window.__networkReady) await new Promise(resolve => window.__healthWaiters.push(resolve));
          return { ok: true, json: async () => ({ success: true, ip: '127.0.0.1' }) };
        }
        if (route === '/api/login') {
          window.__loginPosts.push(url);
          return { ok: true, json: async () => window.__loginRole ? { success: true, role: window.__loginRole, name: '1' } : { success: false } };
        }
        return window.__previousFetch(url, options);
      };
      location.hash = '/login-server';
    `);
    await waitUntil(`document.body.textContent.includes('Login Server') && document.querySelector('input[placeholder="Username"]')`);
    const fillLogin = async ip => win.webContents.executeJavaScript(`{
      const fields = { Username: 'test', Password: 'test', ...${JSON.stringify(ip ? { 'IP Server': ip } : {})} };
      for (const [placeholder, value] of Object.entries(fields)) {
        const input = document.querySelector('input[placeholder="' + placeholder + '"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }`);
    await fillLogin();
    await win.webContents.executeJavaScript(`document.querySelector('form').requestSubmit()`);
    await waitUntil(`window.__healthWaiters.length > 0`);
    assert.equal(await win.webContents.executeJavaScript(`document.querySelector('button[type="submit"]').disabled`), true);
    assert.equal(await win.webContents.executeJavaScript(`window.__loginPosts.length`), 0);
    await win.webContents.executeJavaScript(`document.querySelector('form').requestSubmit(); window.__networkReady = true; window.__healthWaiters.forEach(resolve => resolve())`);
    await waitUntil(`document.body.textContent.includes('Kredensial server tidak valid.')`);
    assert.deepEqual(await win.webContents.executeJavaScript(`window.__loginPosts`), ['http://localhost:3000/api/login']);
    await win.webContents.executeJavaScript(`window.__loginRole = 'server'; document.querySelector('form').requestSubmit()`);
    await waitUntil(`location.hash === '#/display'`);
    assert.equal(await win.webContents.executeJavaScript(`localStorage.getItem('serverIP')`), null);
    await win.webContents.executeJavaScript(`localStorage.clear(); window.__loginRole = 'user'; location.hash = '/login-user'`);
    await waitUntil(`document.querySelector('input[placeholder="IP Server"]')`);
    await fillLogin(' 192.0.2.10 ');
    await win.webContents.executeJavaScript(`document.querySelector('form').requestSubmit()`);
    await waitUntil(`location.hash === '#/loket'`);
    assert.equal(await win.webContents.executeJavaScript(`localStorage.getItem('serverIP')`), '192.0.2.10');
    assert.equal(await win.webContents.executeJavaScript(`window.__loginPosts.at(-1)`), 'http://192.0.2.10:3000/api/login');

    console.log(JSON.stringify({ success: true, styles, narrowPaper: bounds, retryPreservesTicket: true, browserFallback: browserPrint, settingsFormWidths: [58, 80, 58], printWidths: printed.map(job => job.options.mediaSize.width_microns), darkPixelRatio: dark / (pixels.length / 4), screenshot: path.join(testDir, 'ticket.png'), printPdfs: [path.join(testDir, 'ticket-1.pdf'), path.join(testDir, 'ticket-2.pdf')] }));
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
