import { randomUUID } from 'node:crypto';
import { db } from './db.ts';
import { generate } from './agent/generate.ts';

export function problem(status: number, message: string) { return Object.assign(new Error(message), { status }); }
let busy = false;
export function startGeneration(body: Record<string, unknown>) {
  const { prompt, counts, title = '' } = body;
  if (typeof title !== 'string' || title.trim().length > 120 || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8000 || !Array.isArray(counts) || !counts.length || counts.length > 3 || !counts.every(n => [2,3,4].includes(n)) || new Set(counts).size !== counts.length) throw problem(400,'Enter a prompt and select one or more player counts (2–4).');
  if (!process.env.OPENROUTER_API_KEY) throw problem(503,'Generation is unavailable: the server needs an OpenRouter key.');
  // One authoring session in memory at once; no IP/account quotas or timers.
  if (busy) throw problem(503,'The creation agent is working on another game. Try again when it finishes.');
  const id = randomUUID();
  db.prepare("INSERT INTO generations(id,status) VALUES(?,'running')").run(id);
  busy = true;
  void (async () => {
    try {
      const created = await generate({ title: title.trim(), prompt: prompt.trim(), counts });
      const variantId = randomUUID();
      db.exec('BEGIN');
      try {
        db.prepare('INSERT INTO variants(id,title,rules,counts,source,prompt) VALUES(?,?,?,?,?,?)').run(variantId,title.trim() || created.title,created.rules,JSON.stringify(counts),created.source,prompt.trim());
        db.prepare("UPDATE generations SET status='done',variant_id=? WHERE id=?").run(variantId,id);
        db.exec('COMMIT');
      } catch (err) { db.exec('ROLLBACK'); throw err; }
    } catch (err) {
      console.error('Generation failed:', id, err instanceof Error ? err.name : 'unknown error');
      db.prepare("UPDATE generations SET status='failed',error=? WHERE id=?").run('The agent could not publish a validated game. Check the key budget or try a different prompt.',id);
    } finally { busy = false; }
  })();
  return { id };
}
export function generationStatus(id:string) {
  const row = db.prepare('SELECT status,variant_id AS variantId,error FROM generations WHERE id=?').get(id);
  if (!row) throw problem(404,'Generation not found.');
  return row;
}
export function gallery() {
  return db.prepare('SELECT id,title,rules,counts FROM variants ORDER BY rowid DESC').all().map(row => ({...row,counts:JSON.parse(String(row.counts))}));
}
