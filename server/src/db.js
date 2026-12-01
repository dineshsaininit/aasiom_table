import pg from 'pg';
import bcrypt from 'bcryptjs';

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30000,
});

pool.on('error', (err) => console.error('[db] idle client error', err.message));

// Neon closes idle connections; a query on a dropped connection is retried once on a fresh one.
const TRANSIENT = /terminat|ECONNRESET|ETIMEDOUT|EPIPE|Connection ended|socket hang up|57P01|server closed the connection/i;
export async function q(text, params) {
  try {
    return await pool.query(text, params);
  } catch (err) {
    if (!TRANSIENT.test(`${err.code || ''} ${err.message || ''}`)) throw err;
    console.warn('[db] retrying after transient error:', err.message);
    return pool.query(text, params);
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  title TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#22c55e',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS conversations (
  id SERIAL PRIMARY KEY,
  type TEXT NOT NULL,              -- 'table' | 'group' | 'direct'
  name TEXT,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS conversation_members (
  conversation_id INT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, user_id)
);

CREATE TABLE IF NOT EXISTS documents (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT 'application/octet-stream',
  size INT NOT NULL,
  data BYTEA NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  uploaded_by INT REFERENCES users(id) ON DELETE SET NULL,
  conversation_id INT REFERENCES conversations(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  conversation_id INT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id INT REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL DEFAULT '',
  document_id INT REFERENCES documents(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conv_idx ON messages (conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS meetings (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'live',  -- 'live' | 'ended'
  started_by INT REFERENCES users(id) ON DELETE SET NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS meeting_participants (
  meeting_id INT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at TIMESTAMPTZ,
  PRIMARY KEY (meeting_id, user_id)
);

CREATE TABLE IF NOT EXISTS meeting_entries (
  id SERIAL PRIMARY KEY,
  meeting_id INT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,                   -- 'speech' | 'chat' | 'event' | 'highlight'
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS meeting_entries_idx ON meeting_entries (meeting_id, created_at);

CREATE TABLE IF NOT EXISTS action_items (
  id SERIAL PRIMARY KEY,
  meeting_id INT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  done BOOLEAN NOT NULL DEFAULT FALSE,
  auto BOOLEAN NOT NULL DEFAULT FALSE,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS announcements (
  id SERIAL PRIMARY KEY,
  body TEXT NOT NULL,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

export async function tableConversationId() {
  const { rows } = await q(`SELECT id FROM conversations WHERE type='table' ORDER BY id LIMIT 1`);
  if (rows[0]) return rows[0].id;
  const created = await q(`INSERT INTO conversations (type, name) VALUES ('table', 'The Table') RETURNING id`);
  return created.rows[0].id;
}

export async function initDb() {
  await q(SCHEMA);

  // Any meeting left "live" by a previous crash/restart is closed.
  await q(`UPDATE meetings SET status='ended', ended_at=COALESCE(ended_at, now()) WHERE status='live'`);

  const tableId = await tableConversationId();

  const { rows } = await q(`SELECT count(*)::int AS n FROM users WHERE role='admin'`);
  if (rows[0].n === 0) {
    const email = (process.env.ADMIN_EMAIL || 'admin@aasiom.com').toLowerCase();
    const password = process.env.ADMIN_PASSWORD || 'Admin@123';
    const name = process.env.ADMIN_NAME || 'Admin';
    const hash = await bcrypt.hash(password, 10);
    const u = await q(
      `INSERT INTO users (name, email, password_hash, role, title, color)
       VALUES ($1,$2,$3,'admin','Administrator','#10b981')
       ON CONFLICT (email) DO UPDATE SET role='admin'
       RETURNING id`,
      [name, email, hash]
    );
    await q(
      `INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [tableId, u.rows[0].id]
    );
    console.log(`[db] Seeded admin account: ${email}`);
  }
}
