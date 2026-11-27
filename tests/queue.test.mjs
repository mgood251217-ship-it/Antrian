import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
let child
let dataDir
let baseUrl

before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'antrian-test-'))
  child = spawn(process.execPath, ['electron/server.cjs'], {
    cwd: root,
    env: { ...process.env, ANTRIAN_DATA_DIR: dataDir, ANTRIAN_PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe']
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
})

after(async () => {
  if (child && child.exitCode === null) {
    const stopped = new Promise(resolve => child.once('exit', resolve))
    child.kill()
    await stopped
  }
  if (dataDir) await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

async function post(route, body) {
  const response = await fetch(`${baseUrl}/api/${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  })
  return { status: response.status, ...await response.json() }
}

test('simultaneous ticket creation assigns 24 distinct consecutive numbers', async () => {
  const tickets = await Promise.all(Array.from({ length: 24 }, () => post('cetak_antrian', { id: 1 })))
  assert.ok(tickets.every(ticket => ticket.success), JSON.stringify(tickets))
  assert.equal(new Set(tickets.map(ticket => ticket.nomor)).size, 24)
  assert.deepEqual(tickets.map(ticket => ticket.nomor).sort(), Array.from({ length: 24 }, (_, i) => String(i + 1).padStart(3, '0')))
})

test('two counters calling simultaneously claim different tickets', async () => {
  const calls = await Promise.all(['1', '2'].map(namaLoket => post('antrian/panggil_next', { type_id: 1, namaLoket })))
  assert.ok(calls.every(call => call.success), JSON.stringify(calls))
  assert.equal(new Set(calls.map(call => call.id_antrian)).size, 2)
  assert.deepEqual(calls.map(call => call.nomorLengkap).sort(), ['A 001', 'A 002'])
})

test('a busy counter cannot claim another ticket', async () => {
  const call = await post('antrian/panggil_next', { type_id: 1, namaLoket: '1' })
  assert.equal(call.status, 409)
  const list = await (await fetch(`${baseUrl}/api/antrian/hari_ini`)).json()
  assert.equal(list.data.filter(ticket => ticket.status === 'dipanggil' && ticket.loket === '1').length, 1)
})

test('double-clicking call on one counter claims only one ticket', async () => {
  const calls = await Promise.all(Array.from({ length: 5 }, () => post('antrian/panggil_next', { type_id: 1, namaLoket: '3' })))
  assert.equal(calls.filter(call => call.success).length, 1)
  assert.equal(calls.filter(call => call.status === 409).length, 4)
})

test('unknown queue types do not allocate a ticket', async () => {
  const result = await post('cetak_antrian', { id: 9999 })
  assert.equal(result.status, 404)
})
