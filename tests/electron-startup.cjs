const { app, BrowserWindow, screen } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepareWindowPresentation } = require('../electron/window-presentation.cjs');

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'antrian-startup-test-')));
app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  let win;
  let other;
  try {
    win = new BrowserWindow({ show: false, fullscreen: true, autoHideMenuBar: true, backgroundColor: '#020617' });
    const presentation = prepareWindowPresentation(win);
    const waitUntil = async check => {
      const deadline = Date.now() + 7000;
      while (!check()) {
        if (Date.now() > deadline) throw new Error('Startup focus test timed out');
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    };
    await win.loadURL('data:text/html,<body style="background:%23020617;color:white;font:24px sans-serif">Pengujian startup Antrian<script>window.keys=[];window.addEventListener("keydown",event=>window.keys.push(event.key))</script>');
    await waitUntil(() => win.isFocused() && win.webContents.isFocused() && win.isFullScreen());
    if (process.platform === 'win32') assert.equal(win.isKiosk(), true);
    const bounds = win.getBounds();
    const display = screen.getDisplayMatching(bounds).bounds;
    assert.ok(bounds.width >= display.width && bounds.height >= display.height, JSON.stringify({ bounds, display }));

    // sendInputEvent requires a focused window; no mouse click is used in this test.
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: '1' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: '1' });
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(await win.webContents.executeJavaScript('window.keys'), ['1']);

    other = new BrowserWindow({ width: 300, height: 150, show: false });
    await other.loadURL('data:text/html,Simulasi aplikasi startup lain');
    other.show();
    other.focus();
    await waitUntil(() => other.isFocused());
    await waitUntil(() => win.isFocused() && win.webContents.isFocused());
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: '2' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: '2' });
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(await win.webContents.executeJavaScript('window.keys'), ['1', '2']);

    presentation.toggleFullScreen();
    await waitUntil(() => !win.isFullScreen());
    if (process.platform === 'win32') assert.equal(win.isKiosk(), false);
    other.show();
    other.focus();
    await waitUntil(() => other.isFocused());
    await new Promise(resolve => setTimeout(resolve, 1100));
    assert.equal(other.isFocused(), true, 'Startup recovery must stop after leaving fullscreen');
    console.log(JSON.stringify({ success: true, fullscreenBounds: bounds, displayBounds: display, keyboardWithoutClick: true, recoveredStartupFocus: true, fullscreenExitRespected: true }));
    other.destroy();
    win.destroy();
    app.quit();
  } catch (error) {
    console.error(error);
    if (other && !other.isDestroyed()) other.destroy();
    if (win && !win.isDestroyed()) win.destroy();
    app.exit(1);
  }
});
