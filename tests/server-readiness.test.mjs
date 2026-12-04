import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const run = promisify(execFile)
const root = fileURLToPath(new URL('../', import.meta.url))

async function probe(port, script) {
  const dir = await mkdtemp(path.join(tmpdir(), 'antrian-ready-test-'))
  try {
    return await run(process.execPath, ['-e', script], {
      cwd: root, env: { ...process.env, ANTRIAN_DATA_DIR: dir, ANTRIAN_PORT: String(port) }, timeout: 10000
    })
  } finally {
    const resolved = await realpath(dir)
    assert.equal(path.dirname(resolved), await realpath(tmpdir()))
    assert.ok(path.basename(resolved).startsWith('antrian-ready-test-'))
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

test('server readiness resolves only after the port and initialized database routes are usable', async () => {
  // Reserve a temporary port, then release it for the isolated child server.
  const reservation = net.createServer()
  await new Promise(resolve => reservation.listen(0, resolve))
  const port = reservation.address().port
  await new Promise(resolve => reservation.close(resolve))
  const result = await probe(port, `
    require('./electron/server.cjs').ready.then(async () => {
      const response = await fetch('http://127.0.0.1:${port}/api/jenis_antrian');
      const data = await response.json();
      if (!response.ok || !data.success || data.data.length !== 2) process.exit(2);
      console.log('READY_WITH_DATABASE');
      process.exit(0);
    }).catch(error => { console.error(error); process.exit(1); });
  `)
  assert.match(result.stdout, /READY_WITH_DATABASE/)
})

test('an occupied port rejects startup readiness instead of crashing with an unhandled event', async () => {
  const occupied = net.createServer()
  await new Promise(resolve => occupied.listen(0, resolve))
  try {
    const result = await probe(occupied.address().port, `
      require('./electron/server.cjs').ready.then(() => process.exit(2)).catch(error => {
        console.log('STARTUP_ERROR=' + error.code);
        process.exit(error.code === 'EADDRINUSE' ? 0 : 3);
      });
    `)
    assert.match(result.stdout, /STARTUP_ERROR=EADDRINUSE/)
  } finally { await new Promise(resolve => occupied.close(resolve)) }
})
