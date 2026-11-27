import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
function run(script, args = [], extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(require('electron'), [fileURLToPath(new URL(script, import.meta.url)), ...args], {
      cwd: fileURLToPath(new URL('../', import.meta.url)),
      env: { ...env, ...extraEnv },
      stdio: 'inherit'
    })
    child.on('error', reject)
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`${script} exited with code ${code}`)))
  })
}

try {
  await run('./electron-renderer.cjs')
  for (const role of ['server', 'operator']) {
    const profile = await mkdtemp(path.join(tmpdir(), `antrian-session-${role}-`))
    await run('./electron-session.cjs', ['seed', role], { ANTRIAN_TEST_PROFILE: profile })
    await run('./electron-session.cjs', ['restore', role], { ANTRIAN_TEST_PROFILE: profile })
  }
  await run('./electron-startup.cjs')
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
