import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { copyFile, mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../', import.meta.url))
const releaseDir = path.join(root, 'release')
const testOnly = process.argv.includes('--test-only')
let stagingDir

function run(script, args = [], extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: root,
      env: { ...process.env, ...extraEnv },
      stdio: 'inherit',
      windowsHide: true
    })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code === 0) resolve()
      else reject(new Error(`${path.basename(script)} gagal (${signal || code}).`))
    })
  })
}

async function cleanupStagingDirectory(dir) {
  try {
    const resolvedStage = await realpath(dir)
    const resolvedTemp = await realpath(tmpdir())
    if (path.dirname(resolvedStage) !== resolvedTemp || !path.basename(resolvedStage).startsWith('antrian-dist-')) {
      throw new Error('Lokasi folder sementara tidak sesuai.')
    }
    await rm(resolvedStage, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 })
  } catch (error) {
    console.warn(`Folder sementara belum dapat dibersihkan: ${dir} (${error.message})`)
  }
}

try {
  const viteCli = path.join(path.dirname(require.resolve('vite/package.json')), 'bin/vite.js')
  await run(viteCli, ['build'])

  // Build outside the workspace: VS Code can retain handles to app.asar files.
  stagingDir = await mkdtemp(path.join(tmpdir(), 'antrian-dist-'))
  const builderArgs = [`--config.directories.output=${stagingDir}`]
  if (testOnly) builderArgs.push('--dir')
  // Reuse the installed Electron runtime and avoid extraction/rename races on Windows.
  builderArgs.push(`--config.electronDist=${path.dirname(require('electron'))}`)
  await run(require.resolve('electron-builder/cli.js'), builderArgs)

  const entries = await readdir(stagingDir, { withFileTypes: true })
  const unpacked = entries.filter(entry => entry.isDirectory() && /^win(?:-.*)?-unpacked$/.test(entry.name))
  if (unpacked.length !== 1) throw new Error('Folder paket Windows hasil build tidak ditemukan.')
  const archive = path.join(stagingDir, unpacked[0].name, 'resources/app.asar')
  await run(path.join(root, 'tests/run-packaged-print.mjs'), [], { ANTRIAN_PACKAGED_ASAR: archive })

  if (testOnly) {
    console.log('Pengujian cetak dari paket Windows berhasil.')
  } else {
    const artifacts = entries.filter(entry => entry.isFile() && (
      (entry.name.endsWith('.exe') && !entry.name.includes('.__uninstaller.')) ||
      entry.name.endsWith('.blockmap') || /^latest.*\.yml$/.test(entry.name)
    ))
    if (!artifacts.some(entry => entry.name.endsWith('.exe'))) throw new Error('Installer hasil build tidak ditemukan.')
    await mkdir(releaseDir, { recursive: true })
    for (const artifact of artifacts) {
      await copyFile(path.join(stagingDir, artifact.name), path.join(releaseDir, artifact.name))
    }
    for (const artifact of artifacts.filter(entry => entry.name.endsWith('.exe'))) {
      console.log(`Build berhasil. Installer: ${path.join(releaseDir, artifact.name)}`)
    }
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  if (stagingDir) await cleanupStagingDirectory(stagingDir)
}
