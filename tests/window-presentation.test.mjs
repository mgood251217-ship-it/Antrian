import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import presentationModule from '../electron/window-presentation.cjs'

const { prepareWindowPresentation } = presentationModule

function fixture() {
  let now = 0
  let nextId = 0
  const pending = new Map()
  const calls = []
  const win = new EventEmitter()
  const contents = new EventEmitter()
  Object.assign(win, {
    webContents: contents,
    destroyed: false, minimized: false, fullscreen: false, focused: false, onTop: false, kiosk: false,
    isDestroyed: () => win.destroyed,
    isMinimized: () => win.minimized,
    isFullScreen: () => win.fullscreen,
    isFocused: () => win.focused,
    isAlwaysOnTop: () => win.onTop,
    restore() { calls.push('restore'); win.minimized = false },
    setFullScreen(value) { calls.push(`fullscreen:${value}`); win.fullscreen = value },
    setKiosk(value) { calls.push(`kiosk:${value}`); win.kiosk = value },
    setAlwaysOnTop(value) { calls.push(`onTop:${value}`); win.onTop = value },
    show() { calls.push('show') },
    moveTop() { calls.push('moveTop') },
    focus() { calls.push('focus'); win.focused = true }
  })
  Object.assign(contents, {
    focused: false,
    focus() { calls.push('contentFocus'); contents.focused = true },
    isFocused: () => contents.focused
  })
  const controller = prepareWindowPresentation(win, {
    platform: 'win32',
    schedule(callback, delay) { const id = ++nextId; pending.set(id, { callback, at: now + delay }); return id },
    cancel(id) { pending.delete(id) }
  })
  function advance(ms) {
    const until = now + ms
    while (true) {
      const next = [...pending.entries()].filter(([, task]) => task.at <= until).sort((a, b) => a[1].at - b[1].at)[0]
      if (!next) break
      const [id, task] = next
      pending.delete(id)
      now = task.at
      task.callback()
    }
    now = until
  }
  const ready = () => { win.emit('ready-to-show'); contents.emit('did-finish-load') }
  return { win, contents, calls, controller, ready, advance, pending }
}

test('startup waits for both window rendering and page load before showing and focusing', () => {
  for (const first of ['ready-to-show', 'did-finish-load']) {
    const f = fixture()
    if (first === 'ready-to-show') f.win.emit(first)
    else f.contents.emit(first)
    assert.equal(f.calls.length, 0)
    if (first === 'ready-to-show') f.contents.emit('did-finish-load')
    else f.win.emit('ready-to-show')
    assert.deepEqual(f.calls, ['kiosk:true', 'fullscreen:true', 'show', 'onTop:true', 'moveTop', 'focus', 'contentFocus'])
    f.advance(200)
    assert.equal(f.win.onTop, false)
  }
})

test('startup recovers window and page focus after the Windows shell takes it', () => {
  const f = fixture()
  f.ready()
  f.win.focused = false
  f.contents.focused = false
  f.win.fullscreen = false
  f.advance(250)
  assert.equal(f.win.focused, true)
  assert.equal(f.contents.focused, true)
  assert.equal(f.win.fullscreen, true)
  assert.equal(f.win.kiosk, true)
  f.advance(200)
  assert.equal(f.win.onTop, false)
  f.advance(5000)
  assert.equal(f.pending.size, 0)
  const presentations = f.calls.filter(call => call === 'show').length
  f.win.focused = false
  f.contents.focused = false
  f.advance(30000)
  assert.equal(f.calls.filter(call => call === 'show').length, presentations)
})

test('F12 exits kiosk/fullscreen and cancels startup recovery until explicitly re-entered', () => {
  const f = fixture()
  f.ready()
  f.controller.toggleFullScreen()
  assert.equal(f.win.fullscreen, false)
  assert.equal(f.win.kiosk, false)
  assert.equal(f.win.onTop, false)
  assert.equal(f.pending.size, 0)
  f.win.focused = false
  f.advance(10000)
  assert.equal(f.win.focused, false)
  f.controller.toggleFullScreen()
  assert.equal(f.win.fullscreen, true)
  assert.equal(f.win.kiosk, true)
  assert.equal(f.win.focused, true)
})

test('closing, minimizing or opening developer tools stops pending focus recovery', () => {
  for (const event of ['closed', 'minimize', 'devtools-opened']) {
    const f = fixture()
    f.ready()
    if (event === 'devtools-opened') f.contents.emit(event)
    else f.win.emit(event)
    assert.equal(f.pending.size, 0, event)
    assert.equal(f.win.onTop, false, event)
    const count = f.calls.length
    f.advance(10000)
    assert.equal(f.calls.length, count, event)
  }
})
