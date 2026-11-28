const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');

const runFile = promisify(execFile);

async function queryWindowsPrinterResolution(printerName) {
  if (process.platform !== 'win32') throw new Error('Pembacaan resolusi driver ini memerlukan Windows.');
  // Keep the printer name out of executable PowerShell syntax, including quotes.
  const encodedName = Buffer.from(printerName, 'utf16le').toString('base64');
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Drawing
    $settings = New-Object System.Drawing.Printing.PrinterSettings
    $settings.PrinterName = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${encodedName}'))
    if (-not $settings.IsValid) { throw 'Driver printer tidak tersedia.' }
    $graphics = $settings.CreateMeasurementGraphics()
    try {
      @{ horizontal = [int][Math]::Round($graphics.DpiX); vertical = [int][Math]::Round($graphics.DpiY) } | ConvertTo-Json -Compress
    } finally { $graphics.Dispose() }
  `;
  // Measurement graphics reads the printer device context without starting a job.
  const powershell = process.env.SystemRoot
    ? path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
    : 'powershell.exe';
  const { stdout } = await runFile(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true, timeout: 5000, maxBuffer: 64 * 1024, encoding: 'utf8'
  });
  return JSON.parse(stdout.trim().replace(/^\uFEFF/, ''));
}

function createPrinterResolutionReader(query = queryWindowsPrinterResolution) {
  const cache = new Map();
  return async function getPrinterDpi(printer) {
    if (!printer?.name) throw new Error('Nama printer tidak ditemukan.');
    if (!cache.has(printer.name)) {
      const pending = Promise.resolve().then(() => query(printer.name)).then(dpi => {
        if (![dpi?.horizontal, dpi?.vertical].every(value => Number.isInteger(value) && value >= 72 && value <= 9600)) {
          throw new Error('Resolusi driver printer tidak valid.');
        }
        return { horizontal: dpi.horizontal, vertical: dpi.vertical };
      }).catch(error => {
        cache.delete(printer.name);
        throw new Error('Gagal membaca resolusi printer. Pastikan driver printer terpasang dan printer dapat diakses.', { cause: error });
      });
      cache.set(printer.name, pending);
    }
    return cache.get(printer.name);
  };
}

module.exports = {
  createPrinterResolutionReader,
  queryWindowsPrinterResolution,
  getPrinterDpi: createPrinterResolutionReader()
};
