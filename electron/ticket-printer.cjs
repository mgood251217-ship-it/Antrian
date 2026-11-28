const { getPrinterDpi: readPrinterDpi } = require('./printer-resolution.cjs')

function createTicketPrinter({ BrowserWindow, getAppBaseUrl, printTimeoutMs = 30000, getPrinterDpi = readPrinterDpi }) {
  let printWindow = null
  let windowPaperWidth = null
  let queue = Promise.resolve()

  function close() {
    if (printWindow && !printWindow.isDestroyed()) printWindow.destroy()
    printWindow = null
    windowPaperWidth = null
  }

  async function printTicket(url) {
    const requestedUrl = new URL(url)
    const [route, query = ''] = requestedUrl.hash.slice(1).split('?')
    if (route !== '/cetak' || !new URLSearchParams(query).get('nomor')) {
      throw new Error('Alamat tiket tidak valid.')
    }
    const expectedQuery = new URLSearchParams(query).toString()
    const paperWidth = Number(new URLSearchParams(query).get('paper_width')) === 58 ? 58 : 80
    const requestedScale = Number(new URLSearchParams(query).get('print_scale'))
    const printScale = Number.isInteger(requestedScale) && requestedScale >= 50 && requestedScale <= 300 ? requestedScale : 100
    const contentWidth = Math.ceil(paperWidth * 96 / 25.4)

    try {
      if (!printWindow || printWindow.isDestroyed()) {
        printWindow = new BrowserWindow({
          width: contentWidth,
          height: 600,
          useContentSize: true,
          show: false,
          focusable: false,
          skipTaskbar: true,
          backgroundColor: '#ffffff',
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            backgroundThrottling: false
          }
        })
        windowPaperWidth = paperWidth
      } else if (windowPaperWidth !== paperWidth) {
        printWindow.setContentSize(contentWidth, 600)
        windowPaperWidth = paperWidth
      }

      // Always load our own app, never an arbitrary URL supplied by the renderer.
      await printWindow.loadURL(`${getAppBaseUrl()}#/cetak?${expectedQuery}`)
      await printWindow.webContents.executeJavaScript(
        `window.antrianPrint.waitForContent(${JSON.stringify(expectedQuery)})`
      )

      const printers = await printWindow.webContents.getPrintersAsync()
      const defaultPrinter = printers.find(printer => printer.isDefault)
      if (!defaultPrinter) {
        throw new Error('Printer default tidak ditemukan. Atur printer thermal sebagai printer default di Windows.')
      }
      const dpi = await getPrinterDpi(defaultPrinter)

      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Printer belum memberi konfirmasi. Periksa antrean cetak Windows sebelum mencetak ulang.')), printTimeoutMs)
        try {
          printWindow.webContents.print({
            silent: true,
            printBackground: false,
            color: false,
            // Electron 26 silently falls back to 72 DPI; use the actual device DPI.
            dpi,
            // Electron 26 otherwise defaults to A4, which the thermal driver shrinks.
            pageSize: { width: paperWidth * 1000, height: 297000 },
            scaleFactor: printScale,
            pagesPerSheet: 1,
            landscape: false,
            deviceName: defaultPrinter.name,
            margins: { marginType: 'none' }
          }, (success, reason) => {
            clearTimeout(timeout)
            if (success) resolve()
            else reject(new Error(reason || 'Printer gagal mencetak tiket.'))
          })
        } catch (error) {
          clearTimeout(timeout)
          reject(error)
        }
      })
    } catch (error) {
      close()
      throw error
    }
  }

  return {
    // Keep each window's content unchanged until its print callback completes.
    print(url) {
      const job = queue.then(() => printTicket(url))
      queue = job.catch(() => {})
      return job
    },
    close
  }
}

module.exports = { createTicketPrinter }
