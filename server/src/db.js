import mysql from 'mysql2/promise';
import { config } from './config.js';

const url = new URL(config.databaseUrl);

export const pool = mysql.createPool({
  host: url.hostname,
  port: Number(url.port) || 3306,
  user: decodeURIComponent(url.username),
  database: url.pathname.replace(/^\//, ''),
  connectionLimit: 10,
  multipleStatements: true,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
});

// Converts Postgres-style "$1, $2" placeholders to MySQL "?" placeholders
function translateQuery(text, params = []) {
  if (!params || params.length === 0) return { sql: text, values: [] };
  const values = [];
  const sql = text.replace(/\$(\d+)/g, (_, index) => {
    values.push(params[Number(index) - 1]);
    return '?';
  });
  return { sql, values };
}

// Wraps mysql2 results to return { rows, rowCount } just like node-postgres (pg)
function wrapClient(conn) {
  return {
    async query(text, params = []) {
      const { sql, values } = translateQuery(text, params);
      const [result] = await conn.query(sql, values);
      const rows = Array.isArray(result) ? result : [];
      const rowCount = Array.isArray(result) ? result.length : (result?.affectedRows ?? 0);
      return { rows, rowCount };
    },
    release() {
      if (conn.release) conn.release();
    },
  };
}

const rootClient = wrapClient(pool);

export function query(text, params) {
  return rootClient.query(text, params);
}

// Run fn inside a transaction. fn receives a client with .query().
export async function tx(fn) {
  const conn = await pool.getConnection();
  const client = wrapClient(conn);
  try {
    await conn.beginTransaction();
    const result = await fn(client);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}
