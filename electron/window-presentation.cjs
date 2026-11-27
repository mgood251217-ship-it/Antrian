function prepareWindowPresentation(win, {
  platform = process.platform,
  schedule = setTimeout,
  cancel = clearTimeout
} = {}) {
  let windowReady = false;
  let contentReady = false;
  let started = false;
  let fullScreenRequested = true;
  let topBoosted = false;
  let topTimer = null;
  const recoveryTimers = new Set();

  function releaseTopBoost() {
    if (topTimer !== null) cancel(topTimer);
    topTimer = null;
    if (topBoosted && !win.isDestroyed()) win.setAlwaysOnTop(false);
    topBoosted = false;
  }

  function stopStartupRecovery() {
    for (const timer of recoveryTimers) cancel(timer);
    recoveryTimers.clear();
    releaseTopBoost();
  }

  function present() {
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    if (fullScreenRequested) {
      // Kiosk presentation keeps the Windows taskbar behind the queue screen.
      if (platform === 'win32') win.setKiosk(true);
      win.setFullScreen(true);
    }
    win.show();

    // Briefly raise the window above the shell while Windows starts other apps.
    // Release the boost afterwards so settings and other apps remain usable.
    if (platform === 'win32') {
      if (!win.isAlwaysOnTop()) {
        win.setAlwaysOnTop(true, 'screen-saver');
        topBoosted = true;
      }
      if (topBoosted) {
        if (topTimer !== null) cancel(topTimer);
        topTimer = schedule(releaseTopBoost, 200);
      }
    }

    win.moveTop();
    win.focus();
    win.webContents.focus();
  }

  function startWhenReady() {
    if (started || !windowReady || !contentReady || win.isDestroyed()) return;
    started = true;
    present();
    // Explorer or another startup app can take focus after our first show.
    // Recovery is limited to startup rather than permanently stealing focus.
    for (const delay of [250, 1000, 2500, 5000]) {
      const timer = schedule(() => {
        recoveryTimers.delete(timer);
        if (win.isDestroyed() || !fullScreenRequested) return;
        if (!win.isFullScreen() || !win.isFocused() || !win.webContents.isFocused()) {
          present();
        }
      }, delay);
      recoveryTimers.add(timer);
    }
  }

  win.once('ready-to-show', () => { windowReady = true; startWhenReady(); });
  win.webContents.once('did-finish-load', () => { contentReady = true; startWhenReady(); });
  win.once('closed', stopStartupRecovery);
  win.on('minimize', stopStartupRecovery);
  win.webContents.on('devtools-opened', stopStartupRecovery);

  return {
    toggleFullScreen() {
      stopStartupRecovery();
      fullScreenRequested = !win.isFullScreen();
      if (platform === 'win32') win.setKiosk(fullScreenRequested);
      win.setFullScreen(fullScreenRequested);
      if (fullScreenRequested) present();
    }
  };
}

module.exports = { prepareWindowPresentation };
