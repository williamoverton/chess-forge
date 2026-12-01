import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';

const dir = resolve(process.env.DATA_DIR || 'data');
mkdirSync(dir, { recursive: true, mode: 0o700 });
export const db = new DatabaseSync(join(dir, 'forge.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS variants(id TEXT PRIMARY KEY, title TEXT NOT NULL, rules TEXT NOT NULL, counts TEXT NOT NULL, source TEXT NOT NULL, prompt TEXT NOT NULL, api_version INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE IF NOT EXISTS generations(id TEXT PRIMARY KEY, status TEXT NOT NULL, variant_id TEXT REFERENCES variants(id), error TEXT);
 UPDATE generations SET status='failed', error='Generation interrupted by server restart.' WHERE status='running';`);
