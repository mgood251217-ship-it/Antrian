import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import vm from 'node:vm'

const require = createRequire(import.meta.url)
const source = await readFile(new URL('../electron/main.cjs', import.meta.url), 'utf8')
const tick = () => new Promise(resolve => setImmediate(resolve))

function fixture({ primary = true } = {}) {
  let ready
  let fail
  const serverReady = new Promise((resolve, reject) => { ready = resolve; fail = reject })
  const windows = []
  const errors = []
  let serverStarts = 0
  let quits = 0
  const app = new EventEmitter()
  Object.assign(app, {
    isPackaged: true, getPath: () => 'C:/isolated-profile',
    requestSingleInstanceLock: () => primary,
    whenReady: async () => {}, setLoginItemSettings() {},
    quit: () => { quits++ }
  })
  class BrowserWindow extends EventEmitter {
    static getAllWindows() { return windows }
    constructor() {
      super()
      this.webContents = new EventEmitter()
      windows.push(this)
    }
    setMenuBarVisibility() {}
    loadURL() {}
    isDestroyed() { return false }
    isMinimized() { return true }
    restore() { this.restored = true }
    show() { this.shown = true }
    focus() { this.focused = true }
  }
  const electron = { app, BrowserWindow, nativeTheme: {}, ipcMain: { on() {}, handle() {} }, dialog: { showErrorBox: (...args) => errors.push(args) } }
  vm.runInNewContext(source, {
    __dirname: 'C:/project/electron',
    process: { env: {}, execPath: 'C:/app/antrian.exe', platform: 'win32' },
    console: { error() {} },
    require(name) {
      if (name === 'electron') return electron
      if (name === './server.cjs') { serverStarts++; return { ready: serverReady } }
      if (name === './window-presentation.cjs') return { prepareWindowPresentation: () => ({}) }
      if (name === './ticket-printer.cjs') return { createTicketPrinter: () => ({ close() {} }) }
      return require(name)
    }
  })
  return { app, ready, fail, windows, errors, get serverStarts() { return serverStarts }, get quits() { return quits } }
}

test('main does not open the application until the API and database are ready', async () => {
  const f = fixture()
  await tick()
  assert.equal(f.serverStarts, 1)
  assert.equal(f.windows.length, 0)
  f.ready()
  await tick()
  assert.equal(f.windows.length, 1)
  f.app.emit('second-instance')
  assert.equal(f.windows[0].restored, true)
  assert.equal(f.windows[0].focused, true)
})

test('starting a second instance exits without starting another server', async () => {
  const f = fixture({ primary: false })
  await tick()
  assert.equal(f.serverStarts, 0)
  assert.equal(f.windows.length, 0)
  assert.equal(f.quits, 1)
})

test('a startup failure reports the actual cause and database location', async () => {
  const f = fixture()
  f.fail(Object.assign(new Error('listen EADDRINUSE 3000'), { code: 'EADDRINUSE' }))
  await tick()
  assert.equal(f.windows.length, 0)
  assert.equal(f.quits, 1)
  assert.equal(f.errors.length, 1)
  assert.match(f.errors[0][1], /3000/)
  assert.ok(f.errors[0][1].includes(path.join('C:/isolated-profile', 'data/antrian.sqlite')))
})
