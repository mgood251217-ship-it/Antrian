const sqlite3 = require('sqlite3');
const path = require('path');
const fs = require('fs');

async function initDB() {
  const baseDir = process.env.ANTRIAN_DATA_DIR || __dirname;
  const dataDir = path.join(baseDir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  const db = await new Promise((resolve, reject) => {
    const connection = new sqlite3.Database(path.join(dataDir, 'antrian.sqlite'), (error) => {
      if (error) reject(error);
      else resolve(connection);
    });
  });
  const exec = (sql) => new Promise((resolve, reject) => {
    db.exec(sql, (error) => error ? reject(error) : resolve());
  });

  try {
    await exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE,
        password TEXT,
        role TEXT,
        name TEXT
      );
      CREATE TABLE IF NOT EXISTS antrian (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type_id INTEGER,
        nomor TEXT,
        status TEXT DEFAULT 'menunggu',
        loket TEXT,
        datetime DATETIME DEFAULT CURRENT_TIMESTAMP,
        waktu_panggil DATETIME,
        waktu_selesai DATETIME
      );
      CREATE TABLE IF NOT EXISTS jenis_antrian (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nama TEXT,
        kode_huruf TEXT,
        shortcut TEXT,
        current_number INTEGER DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS pengaturan_toko (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        nama_toko TEXT,
        logo_toko TEXT,
        running_text TEXT,
        print_mode TEXT DEFAULT 'langsung',
        paper_width INTEGER NOT NULL DEFAULT 80 CHECK (paper_width IN (58, 80)),
        print_scale INTEGER NOT NULL DEFAULT 100 CHECK (print_scale BETWEEN 50 AND 300),
        video_url TEXT DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS pengaturan_tema (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        variables TEXT
      );
    `);

    // CREATE TABLE IF NOT EXISTS does not add columns to older installations.
    const migrations = {
      antrian: { waktu_panggil: 'DATETIME', waktu_selesai: 'DATETIME' },
      jenis_antrian: { shortcut: 'TEXT', current_number: 'INTEGER DEFAULT 0' },
      pengaturan_toko: {
        print_mode: "TEXT DEFAULT 'langsung'", video_url: "TEXT DEFAULT ''",
        paper_width: 'INTEGER NOT NULL DEFAULT 80 CHECK (paper_width IN (58, 80))',
        print_scale: 'INTEGER NOT NULL DEFAULT 100 CHECK (print_scale BETWEEN 50 AND 300)'
      }
    };
    for (const [table, columns] of Object.entries(migrations)) {
      const existing = await new Promise((resolve, reject) => {
        db.all(`PRAGMA table_info(${table})`, (error, rows) => error ? reject(error) : resolve(rows));
      });
      for (const [column, definition] of Object.entries(columns)) {
        if (!existing.some(row => row.name === column)) {
          await exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        }
      }
    }

    // Wait for initial records too: the server reads users immediately after initDB.
    await exec(`
      INSERT INTO users (username, password, role, name)
      SELECT username, password, role, name FROM (
        SELECT 'admin' AS username, 'admin123' AS password, 'server' AS role, 'Display' AS name
        UNION ALL SELECT 'loket 1', 'maxx', 'user', '1'
        UNION ALL SELECT 'loket 2', 'maxx', 'user', '2'
        UNION ALL SELECT 'loket 3', 'maxx', 'user', '3'
      ) WHERE NOT EXISTS (SELECT 1 FROM users);
      INSERT INTO jenis_antrian (nama, kode_huruf, shortcut, current_number)
      SELECT nama, kode_huruf, shortcut, 0 FROM (
        SELECT 'Teller' AS nama, 'A' AS kode_huruf, '1' AS shortcut
        UNION ALL SELECT 'Customer Service', 'B', '2'
      ) WHERE NOT EXISTS (SELECT 1 FROM jenis_antrian);
      INSERT INTO pengaturan_toko (id, nama_toko, logo_toko, running_text)
      SELECT 1, 'Maxprint Caheum', '', 'Selamat datang di Maxprint Caheum. Tempat Percetakan untuk kebutuhan Indoor maupun Outdoor yang Lengkap Berkualitas'
      WHERE NOT EXISTS (SELECT 1 FROM pengaturan_toko);
    `);
    return db;
  } catch (error) {
    await new Promise(resolve => db.close(resolve));
    throw error;
  }
}

module.exports = initDB;
