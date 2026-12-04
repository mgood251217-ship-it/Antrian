import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getApiUrl, getServerApiUrl } from '../src/config.js'
import { setServerSession, setSession } from '../src/services/session.js'
import { waitForServer, loginToServer } from '../src/services/server-connection.js'

test('server login and restored display ignore a stale operator IP; operators retain their own server IP', () => {
  const storage = new Map([['serverIP', '192.168.1.99']])
  globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) }
  globalThis.window = { location: { hostname: '' } }
  try {
    assert.equal(getServerApiUrl(), 'http://localhost:3000')
    assert.equal(getApiUrl(), 'http://192.168.1.99:3000')
    storage.set('server_role', 'server')
    storage.set('server_session_token', 'active')
    assert.equal(getApiUrl(), 'http://localhost:3000')
    setServerSession({ role: 'server' })
    assert.equal(storage.has('serverIP'), false)
    setSession({ name: '1', ip: '192.168.1.10' })
    assert.equal(storage.has('server_session_token'), false)
    assert.equal(getApiUrl(), 'http://192.168.1.10:3000')
    window.location.hostname = '192.168.1.20'
    assert.equal(getServerApiUrl(), 'http://192.168.1.20:3000')
  } finally {
    delete globalThis.window
    delete globalThis.localStorage
  }
})

test('connection waits through network startup failures using only safe server probes', async () => {
  const calls = []
  await waitForServer('http://192.168.1.10:3000', {
    retryDelayMs: 1, timeoutMs: 500,
    fetchImpl: async (url, options) => {
      calls.push({ url, options })
      if (calls.length < 3) throw new TypeError('Network not ready')
      return { ok: true, json: async () => ({ success: true, ip: '192.168.1.10' }) }
    }
  })
  assert.equal(calls.length, 3)
  assert.ok(calls.every(call => call.url.endsWith('/api/server-info') && !call.options.method))
})

test('a hung server request is aborted and connection attempts end with the attempted address', async () => {
  let aborted = 0
  await assert.rejects(waitForServer('http://192.168.1.10:3000', {
    retryDelayMs: 1, timeoutMs: 35, requestTimeoutMs: 10,
    fetchImpl: (url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => { aborted++; reject(new Error('Aborted')) }, { once: true })
    })
  }), /192\.168\.1\.10:3000/)
  assert.ok(aborted > 0)
})

test('an unrelated service or invalid response on port 3000 is not treated as a ready queue server', async () => {
  await assert.rejects(waitForServer('http://localhost:3000', {
    retryDelayMs: 1, timeoutMs: 15,
    fetchImpl: async () => ({ ok: true, json: async () => ({ success: true }) })
  }), /Server belum dapat dihubungi/)
})

test('login submits credentials once after readiness and does not retry invalid credentials or a dropped POST', async () => {
  const originalFetch = globalThis.fetch
  try {
    for (const dropped of [false, true]) {
      const calls = []
      globalThis.fetch = async (url, options) => {
        calls.push({ url, options })
        if (url.endsWith('/api/server-info')) return { ok: true, json: async () => ({ success: true, ip: '127.0.0.1' }) }
        if (dropped) throw new TypeError('Connection lost')
        return { ok: true, json: async () => ({ success: false }) }
      }
      if (dropped) await assert.rejects(loginToServer('http://localhost:3000', { username: 'test', password: 'test' }), /Koneksi login terputus/)
      else assert.deepEqual(await loginToServer('http://localhost:3000', { username: 'test', password: 'test' }), { success: false })
      assert.equal(calls.filter(call => call.options.method === 'POST').length, 1)
    }
  } finally { globalThis.fetch = originalFetch }
})
