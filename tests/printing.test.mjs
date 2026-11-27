import assert from 'node:assert/strict'
import { test } from 'node:test'
import ticketPrinting from '../electron/ticket-printer.cjs'
import { buildTicketUrl } from '../src/services/printing.js'
import { waitForPrintContent } from '../src/services/print-content.js'

const { createTicketPrinter } = ticketPrinting

function fakePrinter({ failFirst = false, hangFirst = false, printers = [{ name: 'Thermal', isDefault: true }], printTimeoutMs } = {}) {
  const calls = []
  const windows = []
  class BrowserWindow {
    constructor(options) {
      this.options = options
      this.destroyed = false
      windows.push(this)
      this.webContents = {
        executeJavaScript: async script => { calls.push({ kind: 'ready', script }) },
        getPrintersAsync: async () => printers,
        print: (options, callback) => {
          calls.push({ kind: 'print', url: this.url, options })
          if (hangFirst) { hangFirst = false; return }
          const fail = failFirst
          failFirst = false
          setTimeout(() => {
            calls.push({ kind: 'done', url: this.url })
            callback(!fail, fail ? 'Printer offline' : '')
          }, 20)
        }
      }
    }
    async loadURL(url) { this.url = url; calls.push({ kind: 'load', url }) }
    isDestroyed() { return this.destroyed }
    destroy() { this.destroyed = true }
  }
  return { calls, windows, printer: createTicketPrinter({ BrowserWindow, getAppBaseUrl: () => 'file:///app/dist/index.html', printTimeoutMs }) }
}

test('ticket links use HashRouter from bare URLs, display routes and packaged files', () => {
  for (const base of ['http://localhost:3000/', 'http://localhost:5178/#/display', 'file:///C:/Antrian/dist/index.html#/display']) {
    const result = new URL(buildTicketUrl({ nomor: 'A 001', nama: 'CS & Kasir' }, { logo_toko: '/uploads/logo.webp' }, base))
    assert.equal(result.hash.split('?')[0], '#/cetak')
    const query = new URLSearchParams(result.hash.split('?')[1])
    assert.equal(query.get('nomor'), 'A 001')
    assert.equal(query.get('nama'), 'CS & Kasir')
    assert.equal(query.get('logo'), 'http://localhost:3000/uploads/logo.webp')
  }
})

test('concurrent print requests stay serialized through their print callbacks', async () => {
  const { printer, calls, windows } = fakePrinter()
  await Promise.all([
    printer.print('http://localhost:5178/#/cetak?nomor=A+001'),
    printer.print('http://localhost:5178/#/cetak?nomor=A+002')
  ])
  assert.deepEqual(calls.map(call => call.kind), ['load', 'ready', 'print', 'done', 'load', 'ready', 'print', 'done'])
  assert.equal(windows.length, 1)
  assert.equal(windows[0].options.focusable, false)
  assert.equal(windows[0].options.skipTaskbar, true)
  for (const call of calls.filter(call => call.kind === 'print')) {
    assert.equal(call.options.printBackground, false)
    assert.equal(call.options.color, false)
    assert.equal(call.options.deviceName, 'Thermal')
    assert.match(call.url, /^file:\/\/\/app\/dist\/index.html#\/cetak/)
  }
  assert.match(calls[2].url, /A\+001$/)
  assert.match(calls[6].url, /A\+002$/)
  printer.close()
  assert.equal(windows[0].isDestroyed(), true)
})

test('a rejected print is reported and the next job recovers with a fresh window', async () => {
  const { printer, windows } = fakePrinter({ failFirst: true })
  const first = printer.print('http://localhost/#/cetak?nomor=A+001')
  const second = printer.print('http://localhost/#/cetak?nomor=A+002')
  await assert.rejects(first, /Printer offline/)
  await second
  assert.equal(windows.length, 2)
  assert.equal(windows[0].isDestroyed(), true)
  printer.close()
})

test('missing default printer gives an actionable error without printing elsewhere', async () => {
  const { printer, calls } = fakePrinter({ printers: [{ name: 'PDF', isDefault: false }] })
  await assert.rejects(printer.print('http://localhost/#/cetak?nomor=A+001'), /Printer default tidak ditemukan/)
  assert.equal(calls.filter(call => call.kind === 'print').length, 0)
})

test('a printer that never responds times out and does not block following jobs', async () => {
  const { printer, windows } = fakePrinter({ hangFirst: true, printTimeoutMs: 100 })
  const first = printer.print('http://localhost/#/cetak?nomor=A+001')
  const second = printer.print('http://localhost/#/cetak?nomor=A+002')
  await assert.rejects(first, /belum memberi konfirmasi/)
  await second
  assert.equal(windows.length, 2)
  assert.equal(windows[0].isDestroyed(), true)
  printer.close()
})

test('non-ticket routes are rejected before creating a print window', async () => {
  const { printer, windows } = fakePrinter()
  await assert.rejects(printer.print('https://example.org/#/display'), /Alamat tiket tidak valid/)
  assert.equal(windows.length, 0)
})

test('readiness waits for the requested ticket, logo and fonts instead of stale content', async () => {
  let query = 'nomor=A+001'
  const logo = { complete: false }
  const fonts = { status: 'loading' }
  const target = { setTimeout, document: { fonts, querySelector: () => ({ dataset: { printQuery: query }, querySelectorAll: () => [logo] }) } }
  let ready = false
  const waiting = waitForPrintContent('nomor=A+002', 500, target).then(() => { ready = true })
  await new Promise(resolve => setTimeout(resolve, 35))
  assert.equal(ready, false)
  query = 'nomor=A+002'
  logo.complete = true
  await new Promise(resolve => setTimeout(resolve, 35))
  assert.equal(ready, false)
  fonts.status = 'loaded'
  await waiting
  assert.equal(ready, true)
})

test('missing ticket fails rather than printing a dark home or display page', async () => {
  const target = { setTimeout, document: { querySelector: () => null } }
  await assert.rejects(waitForPrintContent('nomor=A+001', 30, target), /Tiket belum siap/)
})
