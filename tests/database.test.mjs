import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sqlite3 from 'sqlite3'
import initDB from '../electron/database.cjs'

const tempDirs = []
const all = (db, sql) => new Promise((resolve, reject) => db.all(sql, (error, rows) => error ? reject(error) : resolve(rows)))
const close = db => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve()))
after(async () => {
  delete process.env.ANTRIAN_DATA_DIR
  for (const dir of tempDirs) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

async function directory() {
  const dir = await mkdtemp(path.join(tmpdir(), 'antrian-database-test-'))
  tempDirs.push(dir)
  process.env.ANTRIAN_DATA_DIR = dir
  return dir
}

test('fresh database has all default counters and queue types when initDB resolves', async () => {
  await directory()
  const db = await initDB()
  try {
    assert.equal((await all(db, 'SELECT id FROM users')).length, 4)
    assert.equal((await all(db, 'SELECT id FROM jenis_antrian')).length, 2)
    assert.equal((await all(db, 'SELECT print_mode FROM pengaturan_toko'))[0].print_mode, 'langsung')
    assert.equal((await all(db, 'SELECT paper_width FROM pengaturan_toko'))[0].paper_width, 80)
    assert.equal((await all(db, 'SELECT print_scale FROM pengaturan_toko'))[0].print_scale, 100)
  } finally { await close(db) }
})

test('old database receives required columns and preserves existing records on repeated starts', async () => {
  const dir = await directory()
  await mkdir(path.join(dir, 'data'))
  const legacy = await new Promise((resolve, reject) => {
    const db = new sqlite3.Database(path.join(dir, 'data/antrian.sqlite'), error => error ? reject(error) : resolve(db))
  })
  await new Promise((resolve, reject) => legacy.exec(`
    CREATE TABLE pengaturan_toko (id INTEGER PRIMARY KEY, nama_toko TEXT, logo_toko TEXT, running_text TEXT);
    INSERT INTO pengaturan_toko VALUES (1, 'Toko Lama', '/uploads/lama.png', 'Selamat datang');
    CREATE TABLE antrian (id INTEGER PRIMARY KEY, type_id INTEGER, nomor TEXT, status TEXT, loket TEXT, datetime DATETIME);
    INSERT INTO antrian VALUES (1, 1, '037', 'selesai', '1', CURRENT_TIMESTAMP);
    CREATE TABLE jenis_antrian (id INTEGER PRIMARY KEY, nama TEXT, kode_huruf TEXT);
    INSERT INTO jenis_antrian VALUES (1, 'Layanan Lama', 'Z');
  `, error => error ? reject(error) : resolve()))
  await close(legacy)

  for (let attempt = 0; attempt < 2; attempt++) {
    const db = await initDB()
    try {
      const shop = (await all(db, 'SELECT * FROM pengaturan_toko'))[0]
      assert.equal(shop.nama_toko, 'Toko Lama')
      assert.equal(shop.logo_toko, '/uploads/lama.png')
      assert.equal(shop.print_mode, 'langsung')
      assert.equal(shop.paper_width, attempt === 0 ? 80 : 58)
      assert.equal(shop.print_scale, attempt === 0 ? 100 : 150)
      if (attempt === 0) await new Promise((resolve, reject) => db.run('UPDATE pengaturan_toko SET paper_width = 58, print_scale = 150 WHERE id = 1', error => error ? reject(error) : resolve()))
      const tickets = await all(db, 'SELECT * FROM antrian')
      assert.equal(tickets.length, 1)
      assert.equal(tickets[0].nomor, '037')
      assert.equal(tickets[0].waktu_panggil, null)
      assert.equal(tickets[0].waktu_selesai, null)
      const types = await all(db, 'SELECT * FROM jenis_antrian')
      assert.equal(types.length, 1)
      assert.equal(types[0].kode_huruf, 'Z')
      assert.equal(types[0].shortcut, null)
    } finally { await close(db) }
  }
})
