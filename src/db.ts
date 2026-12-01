import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

const dir = resolve(process.env.DATA_DIR || 'data');
mkdirSync(dir, { recursive: true, mode: 0o700 });
export const db = new DatabaseSync(join(dir, 'forge.sqlite'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;');
try {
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
    UPDATE generations SET status='failed', error='Generation interrupted by server restart.' WHERE status='running';
    DROP INDEX IF EXISTS generations_single_running;
    CREATE INDEX IF NOT EXISTS generations_running ON generations(status) WHERE status='running';
    COMMIT;
  `);
} catch (err) {
  db.exec('ROLLBACK');
  throw err;
}
