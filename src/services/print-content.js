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

