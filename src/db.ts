import 'server-only';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

declare global {
  var chessForgeStorage: { db: DatabaseSync; recovered: boolean } | undefined;
}

function openDatabase() {
  // The database is mounted by the operator; it must never be a build artifact.
  const dir = resolve(/* turbopackIgnore: true */ process.env.DATA_DIR || 'data');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(/* turbopackIgnore: true */ join(/* turbopackIgnore: true */ dir, 'forge.sqlite'));
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;');
    migrate(db);
    db.exec('COMMIT');
    return db;
  } catch (error) {
    // Closing an open transaction rolls it back.
    db.close();
    throw error;
  }
}

function storage() {
  return globalThis.chessForgeStorage ??= { db: openDatabase(), recovered: false };
}

export function database(): DatabaseSync {
  return storage().db;
}

// Invoked only by the serving process's instrumentation, never by module import.
export function recoverInterruptedGenerations(): void {
  const state = storage();
  if (!state.recovered) {
    state.db.exec("UPDATE generations SET status='failed', error='Generation interrupted by server restart.' WHERE status='running'");
    state.recovered = true;
  }
}

function migrate(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS variants(id TEXT PRIMARY KEY, title TEXT NOT NULL, rules TEXT NOT NULL, counts TEXT NOT NULL, source TEXT NOT NULL, prompt TEXT NOT NULL, api_version INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS generations(id TEXT PRIMARY KEY, status TEXT NOT NULL, variant_id TEXT REFERENCES variants(id), error TEXT);
  `);
  const columns = new Set(db.prepare('PRAGMA table_info(generations)').all().map(row => row.name));
  // Legacy runs have no draft credential. Their already-published variants remain public.
  for (const [name, definition] of Object.entries({
    token_hash: 'TEXT',
    revision: 'INTEGER NOT NULL DEFAULT 0',
    title: 'TEXT',
    title_locked: 'INTEGER NOT NULL DEFAULT 0',
    rules: 'TEXT',
    counts: 'TEXT',
    source: 'TEXT',
    prompt: 'TEXT',
    attempt_id: 'TEXT',
    continuation_id: 'TEXT',
    feed: "TEXT NOT NULL DEFAULT '[]'",
    feed_seq: 'INTEGER NOT NULL DEFAULT 0',
  })) {
    if (!columns.has(name)) db.exec(`ALTER TABLE generations ADD COLUMN ${name} ${definition}`);
  }
  db.exec(`
    DROP INDEX IF EXISTS generations_single_running;
    CREATE INDEX IF NOT EXISTS generations_running ON generations(status) WHERE status='running';
    CREATE TABLE IF NOT EXISTS generation_admissions (
      ip_hash TEXT NOT NULL,
      accepted_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS generation_admissions_ip_time ON generation_admissions(ip_hash, accepted_at);
    CREATE INDEX IF NOT EXISTS generation_admissions_expiry ON generation_admissions(accepted_at);
    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY NOT NULL,
      variant_id TEXT NOT NULL REFERENCES variants(id),
      players INTEGER NOT NULL CHECK (players BETWEEN 2 AND 4),
      state TEXT NOT NULL,
      turn INTEGER NOT NULL DEFAULT 0 CHECK (turn >= 0 AND turn < players),
      revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
      result TEXT
    );
    CREATE TABLE IF NOT EXISTS room_seats (
      room_id TEXT NOT NULL REFERENCES rooms(id),
      seat INTEGER NOT NULL CHECK (seat BETWEEN 0 AND 3),
      token_hash TEXT NOT NULL,
      nickname TEXT,
      PRIMARY KEY (room_id, seat),
      UNIQUE (room_id, token_hash)
    );
    CREATE TABLE IF NOT EXISTS room_history (
      room_id TEXT NOT NULL REFERENCES rooms(id),
      revision INTEGER NOT NULL CHECK (revision >= 0),
      state TEXT NOT NULL,
      turn INTEGER NOT NULL CHECK (turn BETWEEN 0 AND 3),
      result TEXT,
      actor INTEGER CHECK (actor BETWEEN 0 AND 3),
      move TEXT,
      CHECK ((actor IS NULL) = (move IS NULL)),
      PRIMARY KEY (room_id, revision)
    );
    -- Older servers did not retain moves. Record only the current position of
    -- rooms that already started, at their actual room revision.
    INSERT INTO room_history (room_id, revision, state, turn, result)
    SELECT r.id, r.revision, r.state, r.turn, r.result
    FROM rooms AS r
    WHERE NOT EXISTS (SELECT 1 FROM room_history WHERE room_id = r.id)
      AND (r.result IS NOT NULL OR (SELECT COUNT(*) FROM room_seats WHERE room_id = r.id) = r.players);
  `);
  if (!db.prepare('PRAGMA table_info(room_seats)').all().some(column => column.name === 'nickname')) {
    db.exec('ALTER TABLE room_seats ADD COLUMN nickname TEXT');
  }
}
