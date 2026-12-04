/**
 * The only module that imports pg directly. Pool limits and short database
 * timeouts implement the web-process portion of FR-79c. Read and write use
 * the same pool today (FR-79e); query remains a compatibility entry point.
 */
const pg = require('pg');
const { Pool } = pg;
const { ServiceUnavailableError } = require('./lib/errors');
const { sslOptionFor } = require('./lib/databaseConnection');
const { logger } = require('./lib/logger');

const RETRYABLE_TRANSACTION_CODES = new Set(['55P03', '40P01', '40001']);

pg.types.setTypeParser(1082, (value) => value);

function positiveInteger(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
  return value;
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: sslOptionFor(process.env),
  max: positiveInteger('DB_POOL_MAX', 10),
  connectionTimeoutMillis: positiveInteger('DB_CONNECTION_TIMEOUT_MS', positiveInteger('DATABASE_CONNECT_TIMEOUT_MS', 20000)),
  idleTimeoutMillis: positiveInteger('DB_IDLE_TIMEOUT_MS', 30000),
  statement_timeout: positiveInteger('DB_STATEMENT_TIMEOUT_MS', 5000),
  idle_in_transaction_session_timeout: positiveInteger('DB_IDLE_TRANSACTION_TIMEOUT_MS', 10000),
  lock_timeout: positiveInteger('DB_LOCK_TIMEOUT_MS', 1000),
});

const searchPool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: sslOptionFor(process.env),
  max: positiveInteger('SEARCH_DB_POOL_MAX', 2),
  connectionTimeoutMillis: positiveInteger('SEARCH_DB_CONNECTION_TIMEOUT_MS', positiveInteger('DATABASE_CONNECT_TIMEOUT_MS', 20000)),
  idleTimeoutMillis: positiveInteger('SEARCH_DB_IDLE_TIMEOUT_MS', 30000),
  statement_timeout: positiveInteger('SEARCH_DB_STATEMENT_TIMEOUT_MS', 1500),
  idle_in_transaction_session_timeout: positiveInteger('SEARCH_DB_IDLE_TRANSACTION_TIMEOUT_MS', 5000),
  lock_timeout: positiveInteger('SEARCH_DB_LOCK_TIMEOUT_MS', 500),
});

pool.on('error', (err) => {
  logger.error('Unexpected error on idle Postgres client', {
    code: /^[0-9A-Z]{5}$/.test(err?.code || '') ? err.code : 'unknown',
  });
});
searchPool.on('error', (err) => {
  logger.error('Unexpected error on idle search Postgres client', {
    code: /^[0-9A-Z]{5}$/.test(err?.code || '') ? err.code : 'unknown',
  });
});

function mapAcquireError(error) {
  if (error?.code === 'ETIMEDOUT' || /timeout exceeded when trying to connect/i.test(error?.message || '')) {
    return new ServiceUnavailableError();
  }
  return error;
}

/** FR-79e: read entry point, sharing the web pool until a replica is introduced. */
async function read(text, params = []) {
  try { return await pool.query(text, params); } catch (error) { throw mapAcquireError(error); }
}

/** FR-79e: write entry point, sharing the web pool until a replica is introduced. */
async function write(text, params = []) {
  try { return await pool.query(text, params); } catch (error) { throw mapAcquireError(error); }
}

async function searchRead(text, params = []) {
  try { return await searchPool.query(text, params); } catch (error) { throw mapAcquireError(error); }
}

async function searchWrite(text, params = []) {
  try { return await searchPool.query(text, params); } catch (error) { throw mapAcquireError(error); }
}

/** Compatibility entry point for existing services; new code should use read/write. */
async function query(text, params = []) {
  return read(text, params);
}

async function searchQuery(text, params = []) {
  return searchRead(text, params);
}

async function many(text, params = []) {
  const { rows } = await read(text, params);
  return rows;
}

async function one(text, params = []) {
  const { rows } = await read(text, params);
  return rows[0] ?? null;
}

/** Run a callback in one transaction and always release its client. */
async function withTransaction(callback) {
  let client;
  try {
    client = await pool.connect();
  } catch (error) {
    throw mapAcquireError(error);
  }
  let transactionStarted = false;
  try {
    await client.query('BEGIN');
    transactionStarted = true;
    const result = await callback(client);
    await client.query('COMMIT');
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) {
      try { await client.query('ROLLBACK'); } catch (_) { /* preserve the original transaction error */ }
    }
    throw error;
  } finally {
    client.release();
  }
}

/** Retry whole transactions only; callbacks must be safe to repeat and contain no external calls. */
async function withTransactionRetry(callback, { retries = 2 } = {}) {
  if (typeof callback !== 'function') throw new TypeError('Transaction callback must be a function');
  if (!Number.isInteger(retries) || retries < 0) {
    throw new RangeError('Transaction retries must be a non-negative integer');
  }

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await withTransaction(callback);
    } catch (error) {
      if (!RETRYABLE_TRANSACTION_CODES.has(error?.code) || attempt >= retries) throw error;
      const delayMs = 50 + Math.floor(Math.random() * 101);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

module.exports = {
  read, write, query, many, one, withTransaction, withTransactionRetry,
  pool, searchPool, searchQuery, searchRead, searchWrite,
};
