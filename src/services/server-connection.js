export async function waitForServer(baseUrl, {
  timeoutMs = 20000,
  requestTimeoutMs = 2000,
  retryDelayMs = 500,
  fetchImpl = fetch
} = {}) {
  const deadline = Date.now() + timeoutMs
  do {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), Math.min(requestTimeoutMs, Math.max(1, deadline - Date.now())))
    try {
      const response = await fetchImpl(`${baseUrl}/api/server-info`, { signal: controller.signal, cache: 'no-store' })
      const data = await response.json()
      if (response.ok && data.success === true && typeof data.ip === 'string') return
    } catch {
      // Windows networking or the main server may still be starting.
    } finally {
      clearTimeout(timer)
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    await new Promise(resolve => setTimeout(resolve, Math.min(retryDelayMs, remaining)))
  } while (Date.now() < deadline)
  throw new Error(`Server belum dapat dihubungi (${baseUrl}). Periksa aplikasi server, IP server, dan sambungan jaringan, lalu coba lagi.`)
}

export async function loginToServer(baseUrl, credentials) {
  await waitForServer(baseUrl)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials),
      signal: controller.signal
    })
    if (!response.ok) throw new Error('Server gagal memproses login. Silakan coba lagi.')
    return await response.json()
  } catch (error) {
    if (error.name === 'TypeError' || error.name === 'AbortError') {
      throw new Error(`Koneksi login terputus (${baseUrl}). Periksa sambungan jaringan, lalu coba lagi.`, { cause: error })
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}
