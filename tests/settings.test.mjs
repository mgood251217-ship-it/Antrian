import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { spawn } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { io } from 'socket.io-client'

const root = fileURLToPath(new URL('../', import.meta.url))
let dataDir
let child
let baseUrl

async function startServer() {
  child = spawn(process.execPath, ['electron/server.cjs'], {
    cwd: root, env: { ...process.env, ANTRIAN_DATA_DIR: dataDir, ANTRIAN_PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe']
  })
  baseUrl = await new Promise((resolve, reject) => {
    let output = ''
    const timer = setTimeout(() => reject(new Error(`Server tidak siap: ${output}`)), 10000)
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Server keluar (${code}): ${output}`)) })
    child.stderr.on('data', data => { output += data })
    child.stdout.on('data', data => {
      output += data
      const match = output.match(/Server berjalan di http:\/\/[^:]+:(\d+)/)
      if (match) { clearTimeout(timer); resolve(`http://127.0.0.1:${match[1]}`) }
    })
  })
}

async function stopServer() {
  if (child && child.exitCode === null) {
    const stopped = new Promise(resolve => child.once('exit', resolve))
    child.kill()
    await stopped
  }
}

before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'antrian-settings-test-'))
  await startServer()
})
after(async () => {
  await stopServer()
  if (dataDir) {
    const resolved = await realpath(dataDir)
    assert.equal(path.dirname(resolved), await realpath(tmpdir()))
    assert.ok(path.basename(resolved).startsWith('antrian-settings-test-'))
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

async function settings() {
  return (await (await fetch(`${baseUrl}/api/pengaturan_toko`)).json()).data
}

async function save(fields = {}) {
  const form = new FormData()
  for (const [key, value] of Object.entries({ nama_toko: 'Toko Uji', running_text: 'Selamat datang', print_mode: 'langsung', ...fields })) form.set(key, value)
  const response = await fetch(`${baseUrl}/api/pengaturan_toko`, { method: 'POST', body: form })
  return { status: response.status, ...await response.json() }
}

test('paper width defaults to 80 mm for a fresh installation', async () => {
  assert.equal((await settings()).paper_width, 80)
})

test('saving 58 mm persists and broadcasts the new paper width to displays', async () => {
  const socket = io(baseUrl, { transports: ['websocket'] })
  try {
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject) })
    const updated = new Promise(resolve => socket.once('update_toko', resolve))
    const result = await save({ paper_width: '58' })
    assert.equal(result.success, true)
    assert.equal(result.paper_width, 58)
    assert.equal((await updated).paper_width, 58)
    assert.equal((await settings()).paper_width, 58)
  } finally { socket.disconnect() }
})

test('older clients saving other settings preserve the selected paper width', async () => {
  assert.equal((await save({ running_text: 'Teks baru' })).success, true)
  const stored = await settings()
  assert.equal(stored.paper_width, 58)
  assert.equal(stored.running_text, 'Teks baru')
})

test('unsupported paper widths are rejected without changing the saved value', async () => {
  for (const width of ['59', '0', '', 'abc', '80000']) {
    assert.equal((await save({ paper_width: width })).status, 400)
  }
  assert.equal((await settings()).paper_width, 58)
})

test('paper width survives server restart and can be changed back to 80 mm', async () => {
  await stopServer()
  await startServer()
  assert.equal((await settings()).paper_width, 58)
  assert.equal((await save({ paper_width: '80' })).success, true)
  assert.equal((await settings()).paper_width, 80)
})

test('manual scale is saved, broadcast, preserved by older clients and survives restart', async () => {
  assert.equal((await settings()).print_scale, 100)
  const socket = io(baseUrl, { transports: ['websocket'] })
  try {
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject) })
    const updated = new Promise(resolve => socket.once('update_toko', resolve))
    const result = await save({ print_scale: '150' })
    assert.equal(result.print_scale, 150)
    assert.equal((await updated).print_scale, 150)
    assert.equal((await settings()).print_scale, 150)
    await save({ paper_width: '58' })
    assert.equal((await settings()).print_scale, 150)
    await stopServer()
    await startServer()
    assert.equal((await settings()).print_scale, 150)
  } finally { socket.disconnect() }
})

test('manual scale validates integer limits without overwriting saved settings on errors', async () => {
  for (const scale of ['50', '300', '125']) {
    const result = await save({ print_scale: scale })
    assert.equal(result.success, true)
    assert.equal((await settings()).print_scale, Number(scale))
  }
  for (const scale of ['49', '301', '-100', '0', '', 'abc', 'Infinity', '150.5']) {
    assert.equal((await save({ print_scale: scale, paper_width: '80' })).status, 400)
  }
  assert.equal((await settings()).print_scale, 125)
  assert.equal((await settings()).paper_width, 58)
})
