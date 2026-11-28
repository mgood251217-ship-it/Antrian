import { useSearchParams } from 'react-router-dom'
import { getApiUrl } from '../config'

function resolveLogoUrl(logo) {
  if (!logo) return ''
  if (logo.startsWith('http')) return logo
  return `${getApiUrl()}${logo.startsWith('/') ? '' : '/'}${logo}`
}

export default function Cetak() {
  const [searchParams] = useSearchParams()

  const toko = searchParams.get('toko') || ''
  const logo = searchParams.get('logo') || ''
  const nomor = searchParams.get('nomor') || '-'
  const nama = searchParams.get('nama') || ''
  const waktu = searchParams.get('waktu') || ''
  const paperWidth = Number(searchParams.get('paper_width')) === 58 ? 58 : 80
  const sideMargin = paperWidth === 58 ? 5 : 4

  const logoUrl = resolveLogoUrl(logo)

  return (
    <div className="ticket-wrapper" data-print-query={searchParams.toString()}>
      <style>
        {`
          @page {
            margin: 0;
            size: ${paperWidth}mm 297mm;
          }
          :root {
            color-scheme: only light !important;
          }
          html, body, #root {
            margin: 0 !important;
            padding: 0 !important;
            width: 100% !important;
            height: auto !important;
            min-height: 0 !important;
            background: #ffffff !important;
            color: #000000 !important;
            overflow: visible !important;
          }
          .ticket-wrapper {
            width: ${paperWidth}mm;
            max-width: 100%;
            margin: 0 auto;
            padding: 3mm ${sideMargin}mm;
            text-align: center;
            font-family: 'Courier New', Courier, monospace;
            color: #000000;
            background: #ffffff;
            line-height: 1.35;
            overflow-wrap: anywhere;
          }
          * {
            box-sizing: border-box;
          }
          .ticket-wrapper, .ticket-wrapper * {
            background-image: none !important;
            box-shadow: none !important;
            text-shadow: none !important;
          }
          @media print {
            .ticket-wrapper { break-inside: avoid; }
          }
        `}
      </style>

      {logoUrl && (
        <img 
          src={logoUrl} 
          alt="Logo" 
          style={{ 
            maxHeight: '60px', 
            maxWidth: '120px', 
            objectFit: 'contain', 
            marginBottom: '6px',
            filter: 'grayscale(100%) contrast(150%)'
          }} 
        />
      )}

      <h2 style={{ fontSize: '20px', fontWeight: 'bold', margin: '0 0 6px 0', color: '#000' }}>{toko}</h2>
      <div style={{ borderTop: '1px dashed #000', margin: '6px 0' }} />
      <p style={{ fontSize: '14px', margin: '4px 0' }}>ANTRIAN</p>
      {nama && <p style={{ fontSize: '14px', margin: '4px 0', fontWeight: 'bold' }}>{nama}</p>}
      <h1 style={{ fontSize: '48px', fontWeight: 'bold', margin: '10px 0', color: '#000' }}>{nomor}</h1>
      <div style={{ borderTop: '1px dashed #000', margin: '6px 0' }} />
      <p style={{ fontSize: '12px', margin: '4px 0' }}>{waktu}</p>
      <p style={{ fontSize: '11px', margin: '6px 0 0 0' }}>Silakan menunggu sampai nomor Anda dipanggil.</p>
    </div>
  )
}
