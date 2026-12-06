import { Pool, type QueryResult, type QueryResultRow } from 'pg';

let poolInstance: Pool | null = null;
let dbReady = false;

export function isDatabaseConfigured(): boolean {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return false;
  if (url.includes('USER:PASSWORD@ep-your-host')) return false;
  return url.startsWith('postgres://') || url.startsWith('postgresql://');
}

export function isDatabaseReady(): boolean {
  return dbReady;
}

export function getPool(): Pool {
  if (!poolInstance) {
    const connectionString = process.env.DATABASE_URL?.trim();
    if (!connectionString || !isDatabaseConfigured()) {
      throw new Error(
        'DATABASE_URL chưa được cấu hình hợp lệ trong server/.env (hãy điền chuỗi Neon PostgreSQL).'
      );
    }
    poolInstance = new Pool({
      connectionString,
      ssl: {
        rejectUnauthorized: false,
      },
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });

    poolInstance.on('error', (err) => {
      console.error('[DB] Unexpected PostgreSQL pool error:', err.message);
    });
  }
  return poolInstance;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  const pool = getPool();
  return pool.query<T>(text, params);
}

/**
 * Connects to Neon PostgreSQL and automatically ensures the `users` and `player_profiles`
 * tables exist as specified in plan.md.
 */
export async function initDatabase(): Promise<boolean> {
  if (!isDatabaseConfigured()) {
    dbReady = false;
    console.warn(
      '[DB] ⚠️  DATABASE_URL trong server/.env chưa được điền chuỗi kết nối Neon PostgreSQL thực.'
    );
    return false;
  }

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('SELECT NOW()');

    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(32) UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS player_profiles (
        user_id INT REFERENCES users(id) ON DELETE CASCADE,
        role VARCHAR(16) CHECK (role IN ('thief', 'guard')),
        money INT DEFAULT 0,
        upgrades JSONB DEFAULT '{}'::jsonb,
        stats JSONB DEFAULT '{}'::jsonb,
        PRIMARY KEY (user_id, role)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS match_leaderboard_entries (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        username VARCHAR(32) NOT NULL,
        role VARCHAR(16) NOT NULL CHECK (role IN ('thief', 'guard')),
        money_earned INT NOT NULL DEFAULT 0,
        durians_stolen INT NOT NULL DEFAULT 0,
        thieves_caught INT NOT NULL DEFAULT 0,
        mvp_wins INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_leaderboard_role_created
      ON match_leaderboard_entries (role, created_at DESC);
    `);

    dbReady = true;
    console.log(
      '[DB] ✅ Kết nối Neon PostgreSQL thành công & đã sẵn sàng 3 bảng: users, player_profiles, match_leaderboard_entries.'
    );
    return true;
  } finally {
    client.release();
  }
}
