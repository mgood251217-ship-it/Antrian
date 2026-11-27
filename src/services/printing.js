import { waitForPrintContent } from '../../electron/ticket-printer.mjs'
import { getApiUrl } from '../config.js'

export function buildTicketUrl(ticket, toko, currentUrl = window.location.href) {
  const logo = toko?.logo_toko
  const query = new URLSearchParams({
    toko: toko?.nama_toko || '',
    logo: logo ? new URL(logo, `${getApiUrl()}/`).href : '',
    nomor: ticket.nomor,
    nama: ticket.nama || '',
    waktu: ticket.waktu || ''
  }).toString()
  const url = new URL(currentUrl)
  url.hash = `/cetak?${query}`
  return url.href
}

export async function printTicketSilently(ticket, toko) {
  const url = buildTicketUrl(ticket, toko)
  if (window.electronAPI?.printUrl) {
    const result = await window.electronAPI.printUrl(url)
    if (result?.success === false) throw new Error(result.message || 'Printer gagal mencetak tiket.')
    return
  }

  const iframe = document.createElement('iframe')
  iframe.title = 'Cetak tiket antrian'
  iframe.setAttribute('aria-hidden', 'true')
  // Give the ticket a real layout width without covering the kiosk display.
  Object.assign(iframe.style, {
    position: 'fixed', left: '-10000px', top: '0',
    width: '300px', height: '500px', border: '0'
  })

  try {
    await new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Halaman cetak gagal dimuat.')), 15000)
      iframe.onload = () => { window.clearTimeout(timeout); resolve() }
      iframe.onerror = () => { window.clearTimeout(timeout); reject(new Error('Halaman cetak gagal dimuat.')) }
      iframe.src = url
      document.body.appendChild(iframe)
    })

    const query = new URL(url).hash.slice('/cetak?'.length + 1)
    await waitForPrintContent(new URLSearchParams(query).toString(), 10000, iframe.contentWindow)
    iframe.contentWindow.addEventListener('afterprint', () => iframe.remove(), { once: true })
    iframe.contentWindow.focus()
    iframe.contentWindow.print()
    // Some browsers do not fire afterprint after cancelling their dialog.
    window.setTimeout(() => iframe.remove(), 60000)
  } catch (error) {
    iframe.remove()
    throw error
  }
}
