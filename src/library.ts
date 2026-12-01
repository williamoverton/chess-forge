import 'server-only';
import { database } from './db.ts';
import { problem } from './problem.ts';

type LibraryRow = { id: string; title: string; rules: string; counts: string };

export function publishedTitles() {
  return database().prepare('SELECT id,title FROM variants ORDER BY rowid DESC').all() as Pick<LibraryRow, 'id' | 'title'>[];
}

function readVariant({ id, title, rules, counts }: LibraryRow) {
  return { id, title, rules, counts: JSON.parse(counts) as number[] };
}

export function gallery() {
  const rows = database().prepare('SELECT id,title,rules,counts FROM variants ORDER BY rowid DESC').all() as LibraryRow[];
  return rows.map(readVariant);
}

export function publishedVariant(id: string) {
  const row = database().prepare('SELECT id,title,rules,counts FROM variants WHERE id=?').get(id) as LibraryRow | undefined;
  return row && readVariant(row);
}

export function publishedRulebook(id: string): string {
  const row = database().prepare('SELECT rules FROM variants WHERE id=?').get(id);
  if (!row) throw problem(404, 'Variant not found.');
  return String(row.rules);
}
