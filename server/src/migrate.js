import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
const LOCK_NAME = 'ai_scanner_migrate';
const LOCK_TIMEOUT_SEC = 15;

export async function runMigrations({ log = true } = {}) {
  const client = await pool.getConnection();
  let lockAcquired = false;

  try {
    // 1. Acquire advisory lock and verify it succeeded
    const [[lockRow]] = await client.query('SELECT GET_LOCK(?, ?) AS acquired', [
      LOCK_NAME,
      LOCK_TIMEOUT_SEC,
    ]);

    if (lockRow?.acquired !== 1) {
      throw new Error(`Could not acquire migration lock "${LOCK_NAME}" within ${LOCK_TIMEOUT_SEC}s.`);
    }
    lockAcquired = true;

    // 2. Ensure migrations tracking table exists
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // 3. Find pending .sql files
    const [rows] = await client.query('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.name));

    const files = (await fs.readdir(MIGRATIONS_DIR))
      .filter((f) => f.endsWith('.sql'))
      .sort();

    // 4. Execute each pending migration inside a transaction
    for (const file of files) {
      if (applied.has(file)) continue;

      const sql = (await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8')).trim();
      if (!sql) continue; // Skip empty migration files

      await client.beginTransaction();
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES (?)', [file]);
        await client.commit();
        if (log) console.log(`[migrate] applied ${file}`);
      } catch (err) {
        await client.rollback();
        throw new Error(`Migration "${file}" failed: ${err.message}`, { cause: err });
      }
    }
  } finally {
    if (lockAcquired) {
      await client.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]).catch(() => {});
    }
    client.release();
  }
}

// Allow running directly via `node src/migrate.js` or `npm run migrate`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runMigrations()
    .then(() => pool.end())
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}