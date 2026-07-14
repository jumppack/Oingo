import mysql from 'mysql2/promise';
import { Signer } from '@aws-sdk/rds-signer';
import { logger } from './logger';

/**
 * Environment variable validation — fail fast at cold start if any required
 * variable is missing. This prevents the Lambda from serving requests with
 * a broken config.
 */
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing required environment variable: ${name}. ` +
        `Check Lambda configuration or CDK deployment.`,
    );
  }
  return value;
}

const DB_PROXY_ENDPOINT = requireEnv('DB_PROXY_ENDPOINT');
const DB_NAME = requireEnv('DB_NAME');
const DB_USER = 'proxsocial_admin';
const AWS_REGION = requireEnv('AWS_REGION');

/**
 * RDS IAM auth token generator.
 * The token is short-lived (15 min) — we regenerate it per connection.
 */
async function generateAuthToken(): Promise<string> {
  const signer = new Signer({
    hostname: DB_PROXY_ENDPOINT,
    port: 3306,
    region: AWS_REGION,
    username: DB_USER,
  });
  return signer.getAuthToken();
}

/**
 * Singleton connection pool.
 * Lambda containers are reused across invocations; we keep a single pool
 * per container to avoid reconnecting on every request.
 *
 * RDS Proxy handles actual connection pooling on the DB side — we only need
 * a small pool here (1–5 connections per Lambda instance).
 */
let pool: mysql.Pool | null = null;

async function getPool(): Promise<mysql.Pool> {
  if (pool) return pool;

  const authToken = await generateAuthToken();

  pool = mysql.createPool({
    host: DB_PROXY_ENDPOINT,
    port: 3306,
    user: DB_USER,
    password: authToken, // IAM token used as password
    database: DB_NAME,
    ssl: { rejectUnauthorized: true }, // TLS required by RDS Proxy
    // Small pool per Lambda container; RDS Proxy pools across all containers
    connectionLimit: 5,
    waitForConnections: true,
    queueLimit: 10,
    // Re-authenticate if the IAM token expires (15 min TTL)
    // We handle this by catching auth errors and recreating the pool
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
    timezone: 'Z', // Store/retrieve as UTC
  });

  logger.info({ host: DB_PROXY_ENDPOINT, db: DB_NAME }, 'DB pool initialized');
  return pool;
}

/**
 * Get a connection from the pool.
 * Usage pattern:
 *   const conn = await getConnection();
 *   try {
 *     const [rows] = await conn.execute('SELECT ...', [params]);
 *   } finally {
 *     conn.release();
 *   }
 */
export async function getConnection(): Promise<mysql.PoolConnection> {
  const p = await getPool();
  try {
    return await p.getConnection();
  } catch (err) {
    // If auth token expired, reset the pool and retry once
    if ((err as NodeJS.ErrnoException).code === 'ER_ACCESS_DENIED_ERROR') {
      logger.warn('DB auth token may have expired — resetting pool');
      try {
        await pool?.end();
      } catch { /* ignore */ }
      pool = null;
      const freshPool = await getPool();
      return freshPool.getConnection();
    }
    throw err;
  }
}

/**
 * Execute a parameterized query and return typed rows.
 * Always use this (or withTransaction) — never build SQL strings with interpolation.
 */
export async function query<T>(
  sql: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  params: any[] = [],
): Promise<T[]> {
  const conn = await getConnection();
  try {
    const [rows] = await conn.execute<mysql.RowDataPacket[]>(sql, params);
    return rows as T[];
  } finally {
    conn.release();
  }
}

/**
 * Execute a parameterized query that modifies data (INSERT/UPDATE/DELETE).
 * Returns the OkPacket with insertId, affectedRows etc.
 */
export async function execute(
  sql: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  params: any[] = [],
): Promise<mysql.ResultSetHeader> {
  const conn = await getConnection();
  try {
    const [result] = await conn.execute<mysql.ResultSetHeader>(sql, params);
    return result;
  } finally {
    conn.release();
  }
}

/**
 * Run multiple operations in a single ACID transaction.
 * Automatically commits on success and rolls back on error.
 */
export async function withTransaction<T>(
  fn: (conn: mysql.PoolConnection) => Promise<T>,
): Promise<T> {
  const conn = await getConnection();
  await conn.beginTransaction();
  try {
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}
