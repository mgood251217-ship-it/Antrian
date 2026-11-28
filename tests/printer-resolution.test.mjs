import assert from 'node:assert/strict'
import { test } from 'node:test'
import resolution from '../electron/printer-resolution.cjs'
import printing from '../electron/ticket-printer.cjs'

const { createPrinterResolutionReader } = resolution

test('printer resolution is cached by printer name, including concurrent requests', async () => {
  const queried = []
  const read = createPrinterResolutionReader(async name => {
    queried.push(name)
    return name === 'Thermal 203' ? { horizontal: 203, vertical: 203 } : { horizontal: 300, vertical: 600 }
  })
  const first = { name: 'Thermal 203' }
  const second = { name: 'Thermal 300' }
  assert.deepEqual(await Promise.all([read(first), read(first)]), [{ horizontal: 203, vertical: 203 }, { horizontal: 203, vertical: 203 }])
  assert.deepEqual(await read(second), { horizontal: 300, vertical: 600 })
  await read(first)
  assert.deepEqual(queried, ['Thermal 203', 'Thermal 300'])
})

test('an unavailable driver fails clearly and can be retried instead of using 72 DPI', async () => {
  let attempts = 0
  const read = createPrinterResolutionReader(async () => {
    if (++attempts === 1) throw new Error('Driver unavailable')
    return { horizontal: 203, vertical: 203 }
  })
  await assert.rejects(read({ name: 'Thermal' }), /Gagal membaca resolusi printer/)
  assert.deepEqual(await read({ name: 'Thermal' }), { horizontal: 203, vertical: 203 })
})

test('zero or missing driver DPI is rejected before sending a print job', async () => {
  for (const dpi of [{ horizontal: 0, vertical: 0 }, { horizontal: 203 }, { horizontal: -1, vertical: 203 }]) {
    const read = createPrinterResolutionReader(async () => dpi)
    await assert.rejects(read({ name: 'Thermal' }), /Gagal membaca resolusi printer/)
  }
})

test('printing passes the detected 300 DPI unchanged for both paper widths', async () => {
  const jobs = []
  class Window {
    constructor() {
      this.webContents = {
        executeJavaScript: async () => {},
        getPrintersAsync: async () => [{ name: 'Thermal 300', isDefault: true }],
        print: (options, callback) => { jobs.push(options); callback(true) }
      }
    }
    async loadURL() {}
    isDestroyed() { return false }
    setContentSize() {}
    destroy() {}
  }
  const printer = printing.createTicketPrinter({ BrowserWindow: Window, getAppBaseUrl: () => 'file:///app/index.html', getPrinterDpi: async () => ({ horizontal: 300, vertical: 300 }) })
  await printer.print('file:///app/index.html#/cetak?nomor=A+001&paper_width=80')
  await printer.print('file:///app/index.html#/cetak?nomor=A+002&paper_width=58')
  assert.deepEqual(jobs.map(job => job.dpi), [{ horizontal: 300, vertical: 300 }, { horizontal: 300, vertical: 300 }])
  assert.deepEqual(jobs.map(job => job.pageSize.width), [80000, 58000])
  printer.close()
})
