// This function also runs inside the browser fallback's iframe.
export async function waitForPrintContent(expectedQuery, timeoutMs = 10000, targetWindow = window) {
  const deadline = Date.now() + timeoutMs
  const pause = () => new Promise(resolve => targetWindow.setTimeout(resolve, 25))
  const isReady = () => {
    const doc = targetWindow.document
    const ticket = doc.querySelector('.ticket-wrapper')
    return ticket?.dataset.printQuery === expectedQuery &&
      doc.fonts?.status !== 'loading' &&
      Array.from(ticket.querySelectorAll('img')).every(img => img.complete)
  }

  while (Date.now() < deadline) {
    if (isReady()) {
      // Allow layout to settle after React commits the requested ticket.
      await pause()
      if (isReady()) return
    }
    await pause()
  }
  throw new Error('Tiket belum siap dicetak. Silakan coba cetak ulang.')
}

export function createTicketPrinter({ BrowserWindow, getAppBaseUrl, printTimeoutMs = 30000 }) {
  let printWindow = null
  let queue = Promise.resolve()

  function close() {
    if (printWindow && !printWindow.isDestroyed()) printWindow.destroy()
    printWindow = null
  }

  async function printTicket(url) {
    const requestedUrl = new URL(url)
    const [route, query = ''] = requestedUrl.hash.slice(1).split('?')
    if (route !== '/cetak' || !new URLSearchParams(query).get('nomor')) {
      throw new Error('Alamat tiket tidak valid.')
    }
    const expectedQuery = new URLSearchParams(query).toString()

    try {
      if (!printWindow || printWindow.isDestroyed()) {
        printWindow = new BrowserWindow({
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
      }

      // Always load our own app, never an arbitrary URL supplied by the renderer.
      await printWindow.loadURL(`${getAppBaseUrl()}#/cetak?${expectedQuery}`)
      await printWindow.webContents.executeJavaScript(
        `(${waitForPrintContent.toString()})(${JSON.stringify(expectedQuery)})`
      )

      const printers = await printWindow.webContents.getPrintersAsync()
      const defaultPrinter = printers.find(printer => printer.isDefault)
      if (!defaultPrinter) {
        throw new Error('Printer default tidak ditemukan. Atur printer thermal sebagai printer default di Windows.')
      }

      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Printer belum memberi konfirmasi. Periksa antrean cetak Windows sebelum mencetak ulang.')), printTimeoutMs)
        try {
          printWindow.webContents.print({
            silent: true,
            printBackground: false,
            color: false,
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
