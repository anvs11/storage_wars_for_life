import type { DatabaseSync } from 'node:sqlite';

export function migrate(db: DatabaseSync): void {
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000');
  db.exec('BEGIN IMMEDIATE');
  try {
    const version = db.prepare('PRAGMA user_version').get()?.user_version;
    if (version === 0) db.exec(`
      CREATE TABLE profiles (
        app_id TEXT NOT NULL, owner TEXT NOT NULL, snapshot TEXT NOT NULL,
        event_count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(app_id, owner)
      ) STRICT;
      CREATE TABLE sessions (
        session_hash TEXT PRIMARY KEY NOT NULL, app_id TEXT NOT NULL, owner TEXT NOT NULL, expires_at INTEGER NOT NULL,
        FOREIGN KEY(app_id, owner) REFERENCES profiles(app_id, owner)
      ) STRICT;
      CREATE INDEX sessions_expiry ON sessions(expires_at);
      CREATE TABLE purchase_intents (
        intent_hash TEXT PRIMARY KEY NOT NULL, app_id TEXT NOT NULL, owner TEXT NOT NULL, product TEXT NOT NULL,
        created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
        FOREIGN KEY(app_id, owner) REFERENCES profiles(app_id, owner)
      ) STRICT;
      CREATE INDEX intent_owner ON purchase_intents(app_id, owner, product, expires_at);
      CREATE TABLE purchases (
        app_id TEXT NOT NULL, token_hash TEXT NOT NULL, owner TEXT NOT NULL, product TEXT NOT NULL,
        intent_hash TEXT NOT NULL UNIQUE REFERENCES purchase_intents(intent_hash),
        state TEXT NOT NULL CHECK(state IN ('pending', 'granted', 'owned')),
        consumed_at INTEGER, PRIMARY KEY(app_id, token_hash),
        FOREIGN KEY(app_id, owner) REFERENCES profiles(app_id, owner)
      ) STRICT;
      CREATE INDEX purchase_owner ON purchases(app_id, owner, state);
      CREATE TABLE settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL) STRICT;
      PRAGMA user_version=1;
    `);
    else if (version !== 1 && version !== 2) throw Error('Unsupported database schema');
    if (version === 0 || version === 1) db.exec(`
      CREATE TABLE social_orders (
        id INTEGER PRIMARY KEY, app_id TEXT NOT NULL, external_id TEXT NOT NULL,
        owner TEXT NOT NULL, product TEXT NOT NULL, item_id INTEGER NOT NULL,
        amount INTEGER NOT NULL, currency TEXT NOT NULL, created_at INTEGER NOT NULL, granted_at INTEGER,
        UNIQUE(app_id, external_id),
        FOREIGN KEY(app_id, owner) REFERENCES profiles(app_id, owner)
      ) STRICT;
      CREATE INDEX social_order_owner ON social_orders(app_id, owner, granted_at);
      PRAGMA user_version=2;
    `);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
