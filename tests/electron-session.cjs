const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const [mode, role] = process.argv.slice(2);
app.setPath('userData', process.env.ANTRIAN_TEST_PROFILE);
app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        contextIsolation: false,
        preload: path.resolve(__dirname, 'session-preload.cjs'),
        backgroundThrottling: false
      }
    });
    win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://localhost:3000/*', 'ws://localhost:3000/*'] }, (details, callback) => callback({ cancel: true }));
    const base = pathToFileURL(path.resolve(__dirname, '../dist/index.html')).href;
    const waitUntil = async condition => win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const deadline = Date.now() + 5000;
      const check = () => {
        if (${condition}) resolve();
        else if (Date.now() > deadline) reject(new Error('Session test timed out: ' + location.hash));
        else setTimeout(check, 25);
      };
      check();
    })`);

    if (mode === 'seed') {
      await win.loadURL(base);
      await waitUntil(`document.body.textContent.includes('Pilih mode berikut')`);
      const data = role === 'server'
        ? { server_role: 'server', server_session_token: 'active' }
        : { loketName: '2', serverIP: 'localhost', session_token: 'active' };
      await win.webContents.executeJavaScript(`Object.entries(${JSON.stringify(data)}).forEach(([key, value]) => localStorage.setItem(key, value))`);
    } else {
      await win.loadURL(base);
      const expectedRoute = role === 'server' ? '#/display' : '#/loket';
      await waitUntil(`location.hash === ${JSON.stringify(expectedRoute)}`);
      assert.equal(await win.webContents.executeJavaScript(`location.hash`), expectedRoute);

      // Exercise the real logout button and confirm another root load stays logged out.
      if (role === 'server') {
        await win.webContents.executeJavaScript(`location.hash = '/pengaturan'`);
        await waitUntil(`Array.from(document.querySelectorAll('button')).some(button => button.textContent === 'Logout')`);
        await win.webContents.executeJavaScript(`Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Logout').click()`);
      } else {
        await waitUntil(`document.querySelector('a.logout')`);
        await win.webContents.executeJavaScript(`document.querySelector('a.logout').click()`);
      }
      await waitUntil(`document.body.textContent.includes('Pilih mode berikut')`);
      const remaining = await win.webContents.executeJavaScript(`({
        server: localStorage.getItem('server_session_token'),
        operator: localStorage.getItem('session_token'),
        name: localStorage.getItem('loketName')
      })`);
      assert.equal(remaining.server, null);
      assert.equal(remaining.operator, null);
      assert.equal(remaining.name, null);
      await win.loadURL(base);
      await waitUntil(`document.body.textContent.includes('Pilih mode berikut')`);
      console.log(JSON.stringify({ success: true, role, persistedAcrossProcessRestart: true, route: expectedRoute, logoutClearsSession: true }));
    }
    win.webContents.session.flushStorageData();
    win.destroy();
    app.quit();
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
