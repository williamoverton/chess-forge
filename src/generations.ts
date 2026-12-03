import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { StatementSync } from 'node:sqlite';
import { database } from './db.ts';
import { generate, GenerationFailure, type GenerationAttempt } from './agent/generate.ts';
import { RunFeed, type FeedEvent } from './feed.ts';
import { problem } from './problem.ts';
import { screenVariant } from './moderation.ts';

type Status = 'running' | 'done' | 'failed';
type DraftRow = { title: string | null; rules: string | null; counts: string | null; revision: number };
type GenerationRow = { revision: number; status: Status; variantId: string | null };
type Brief = Parameters<typeof generate>[0];
type Run = { attemptId: string; feed: RunFeed; active: boolean; storageError?: string };
type LogFields = Record<string, string | number | boolean>;

declare global {
  var chessForgeRuns: Map<string, Run> | undefined;
}

const recentRuns = globalThis.chessForgeRuns ??= new Map<string, Run>();
const MAX_RECENT_RUNS = 16;
const MAX_CONCURRENT_GENERATIONS = 10;
const hasCapacity = `(SELECT COUNT(*) FROM generations WHERE status='running') < ${MAX_CONCURRENT_GENERATIONS}`;
const AGENT_BUSY = 'All creation agents are busy. Try again when one finishes.';
const GENERATION_QUOTA = 50;
const QUOTA_WINDOW_MS = 24 * 60 * 60 * 1000;
const BURST_QUOTA = 5;
const BURST_WINDOW_MS = 5 * 60 * 1000;

type GenerationStatements = Record<
  'readStatus' | 'readGeneration' | 'readFeed' | 'readDraft' | 'start' | 'readVariantTitle' | 'fork'
  | 'beginEdit' | 'finish' | 'fail' | 'saveFeed' | 'insertVariant' | 'markPublished'
  | 'readAdmissions' | 'saveAdmission' | 'pruneAdmissions',
  StatementSync
>;

// Defer SQLite initialization until a serving request or the startup hook.
function prepareStatements(): GenerationStatements {
  const db = database();
  return {
    // A legacy saved-revision prompt is usable only if the latest attempt produced that revision.
    readStatus: db.prepare(`
      SELECT revision, status, variant_id AS variantId, error, title, rules, counts, attempt_id AS attemptId,
        COALESCE(attempt_prompt, CASE WHEN attempt_id=continuation_id THEN prompt END) AS prompt
      FROM generations WHERE id=? AND token_hash=?
    `),
    readGeneration: db.prepare(`
      SELECT revision, status, variant_id AS variantId FROM generations WHERE id=? AND token_hash=?
    `),
    readFeed: db.prepare(`
      SELECT status, attempt_id AS attemptId, feed, feed_seq AS feedSeq FROM generations WHERE id=? AND token_hash=?
    `),
    readDraft: db.prepare(`
      SELECT revision, title, rules, counts, source FROM generations WHERE id=? AND token_hash=?
    `),
    start: db.prepare(`
      INSERT INTO generations(id, status, token_hash, attempt_id, attempt_prompt)
      SELECT ?, 'running', ?, ?, ? WHERE ${hasCapacity}
    `),
    readVariantTitle: db.prepare('SELECT title FROM variants WHERE id=?'),
    fork: db.prepare(`
      INSERT INTO generations(id, status, token_hash, revision, title, title_locked, rules, counts, source, prompt)
      SELECT ?, 'done', ?, 1, ?, 1, rules, counts, source, '' FROM variants WHERE id=?
    `),
    // Reserve a sequence at each edit boundary even if the new attempt has emitted nothing yet.
    beginEdit: db.prepare(`
      UPDATE generations SET status='running', error=NULL, attempt_id=?, attempt_prompt=?, feed='[]', feed_seq=feed_seq+1
      WHERE id=? AND revision=? AND status<>'running' AND ${hasCapacity}
      RETURNING continuation_id AS priorAttemptId, feed_seq AS feedSeq, title_locked AS titleLocked
    `),
    finish: db.prepare(`
      UPDATE generations SET status='done', error=NULL, revision=revision+1, variant_id=NULL,
        title=?, rules=?, counts=?, source=?, prompt=?, continuation_id=attempt_id
      WHERE id=? AND revision=? AND attempt_id=? AND status='running'
    `),
    fail: db.prepare(`
      UPDATE generations SET status='failed', error=? WHERE id=? AND revision=? AND attempt_id=? AND status='running'
    `),
    saveFeed: db.prepare(`
      UPDATE generations SET feed=?, feed_seq=? WHERE id=? AND revision=? AND attempt_id=? AND status='running'
    `),
    insertVariant: db.prepare(`
      INSERT INTO variants(id, title, rules, counts, source, prompt)
      SELECT ?, title, rules, counts, source, prompt FROM generations WHERE id=? AND revision=?
    `),
    markPublished: db.prepare(`
      UPDATE generations SET variant_id=?
      WHERE id=? AND revision=? AND variant_id IS NULL AND status<>'running'
    `),
    readAdmissions: db.prepare(`
      SELECT accepted_at FROM generation_admissions WHERE ip_hash=? AND accepted_at>?
      ORDER BY accepted_at DESC LIMIT 1 OFFSET ?
    `),
    saveAdmission: db.prepare('INSERT INTO generation_admissions(ip_hash, accepted_at) VALUES (?, ?)'),
    pruneAdmissions: db.prepare('DELETE FROM generation_admissions WHERE accepted_at<=?'),
  };
}

let statements: GenerationStatements | undefined;
function sql() {
  return statements ??= prepareStatements();
}

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function claimGeneration<T>(ip: string, claim: () => T): T {
  const db = database();
  const { readAdmissions, saveAdmission, pruneAdmissions } = sql();
  const ipHash = digest(`generation quota:${ip}`);
  db.exec('BEGIN IMMEDIATE');
  try {
    // Keep invalid or busy requests uncharged and preserve their existing errors.
    const claimed = claim();
    const now = Date.now();
    const cutoff = now - QUOTA_WINDOW_MS;
    // The Nth newest admission must expire before another run can start.
    const nextSlot = (since: number, limit: number) => {
      const row = readAdmissions.get(ipHash, since, limit - 1);
      return row ? Number(row.accepted_at) - since : 0;
    };
    const daily = nextSlot(cutoff, GENERATION_QUOTA);
    const burst = nextSlot(now - BURST_WINDOW_MS, BURST_QUOTA);
    if (daily || burst) {
      const retryAfter = Math.ceil(Math.max(daily, burst) / 1000);
      const minutes = Math.ceil(retryAfter / 60);
      const hours = Math.floor(minutes / 60);
      const wait = hours ? `${hours}h${minutes % 60 ? ` ${minutes % 60}m` : ''}` : `${minutes}m`;
      const limit = daily >= burst ? `${GENERATION_QUOTA} AI runs per 24 hours` : `${BURST_QUOTA} AI runs per 5 minutes`;
      throw Object.assign(problem(429, `This IP address has reached the limit of ${limit}. Try again in ${wait}.`), { retryAfter });
    }
    pruneAdmissions.run(cutoff);
    saveAdmission.run(ipHash, now);
    db.exec('COMMIT');
    return claimed;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

function owned<T>(statement: StatementSync, id: string, token: string): T {
  const row = typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token)
    ? statement.get(id, digest(token))
    : undefined;
  if (!row) throw problem(404, 'Generation not found.');
  return row as T;
}

function draftOf({ title, rules, counts, revision }: DraftRow) {
  if (title === null || rules === null || counts === null) return undefined;
  return { title, rules, counts: JSON.parse(counts) as number[], revision };
}

function requireRevision(current: number, requested: unknown) {
  if (typeof requested !== 'number' || !Number.isSafeInteger(requested) || requested < 1)
    throw problem(400, 'Provide a valid draft revision.');
  if (requested !== current) throw problem(409, 'Draft revision is no longer current or not ready. Refresh and try again.');
}

function validPrompt(prompt: unknown): prompt is string {
  return typeof prompt === 'string' && !!prompt.trim() && prompt.length <= 8000;
}

function requireAgent() {
  if (!process.env.OPENROUTER_API_KEY)
    throw problem(503, 'Generation is unavailable: the server needs an OpenRouter key.');
}

function sqliteFields(err: unknown): LogFields {
  const fields: LogFields = {};
  if (err && typeof err === 'object') {
    if ('code' in err && typeof err.code === 'string' && /^ERR_SQLITE_[A-Z_]{1,48}$/.test(err.code)) fields.nodeCode = err.code;
    if ('errcode' in err && typeof err.errcode === 'number' && Number.isSafeInteger(err.errcode)) fields.sqliteCode = err.errcode;
  }
  return fields;
}

function runGeneration(attempt: GenerationAttempt, brief: Brief, feedSeq: number) {
  const { saveFeed, fail, finish } = sql();
  const { generationId: id, attemptId, baseRevision: revision } = attempt;
  const operation = revision === 0 ? 'create' : 'edit';
  const log = (event: string, fields: LogFields = {}) => {
    console.error(JSON.stringify({ ...fields, timestamp: new Date().toISOString(), event, generationId: id, attemptId, operation, revision }));
  };
  const feed = new RunFeed(attemptId, feedSeq, [], false, (events, seq) => {
    try {
      return Boolean(saveFeed.run(JSON.stringify(events), seq, id, revision, attemptId).changes);
    } catch (err) {
      log('generation_feed_save_failed', sqliteFields(err));
      return false;
    }
  });
  const run: Run = { attemptId, feed, active: true };
  recentRuns.delete(id);
  recentRuns.set(id, run);
  if (recentRuns.size > MAX_RECENT_RUNS) {
    for (const [key, cached] of recentRuns) {
      if (!cached.active) { recentRuns.delete(key); break; }
    }
  }

  const storageError = `The server could not save the draft. Contact the server operator with reference ${id}.`;
  const recordFailure = (message: string) => {
    try {
      if (!fail.run(message, id, revision, attemptId).changes) log('generation_failure_discarded', { reason: 'state_changed' });
    } catch (err) {
      run.storageError = storageError;
      log('generation_failure_save_failed', sqliteFields(err));
    }
  };

  void (async () => {
    log('generation_started');
    let created;
    try {
      if (operation === 'create') {
        const decision = await screenVariant(brief.title, brief.prompt);
        if (decision !== 'allow') {
          log('generation_failed', { code: `moderation_${decision}` });
          recordFailure(decision === 'block'
            ? 'Please change the title or prompt: this request crosses the content guidelines for new variants.'
            : 'The content check is unavailable. Please try creating the variant again later.');
          feed.end();
          return;
        }
      }
      created = await generate(brief, event => feed.add(event), log, attempt);
    } catch (err) {
      feed.flush();
      if (err instanceof GenerationFailure) {
        log('generation_failed', { ...err.details, code: err.code });
        recordFailure(err.userMessage);
      } else {
        log('generation_failed', { code: 'unexpected_failure' });
        recordFailure(`Draft generation failed unexpectedly. Contact the server operator with reference ${id}.`);
      }
      feed.end();
      return;
    }

    feed.flush();
    try {
      const { title, rules, source } = created;
      const saved = finish.run(brief.title || title, rules, JSON.stringify(brief.counts), source, brief.prompt, id, revision, attemptId).changes;
      if (saved) log('generation_draft_saved', { draftRevision: revision + 1 });
      else log('generation_draft_discarded', { reason: 'state_changed' });
    } catch (err) {
      log('generation_draft_save_failed', sqliteFields(err));
      recordFailure(storageError);
    } finally {
      feed.end();
    }
  })().finally(() => { run.active = false; });
}

export function startGeneration(body: Record<string, unknown>, ip: string) {
  const { prompt, counts } = body;
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title || title.length > 120) throw problem(400, 'Enter a variant title of at most 120 characters.');
  if (!validPrompt(prompt) ||
      !Array.isArray(counts) || !counts.length || counts.length > 3 ||
      !counts.every(n => [2, 3, 4].includes(n)) || new Set(counts).size !== counts.length)
    throw problem(400, 'Enter a prompt and select one or more player counts (2–4).');
  requireAgent();
  const id = randomUUID();
  const token = randomBytes(32).toString('base64url');
  const attemptId = randomUUID();
  const runPrompt = prompt.trim();
  claimGeneration(ip, () => {
    if (!sql().start.run(id, digest(token), attemptId, runPrompt).changes) throw problem(503, AGENT_BUSY);
  });
  runGeneration({ generationId: id, attemptId, baseRevision: 0 }, { title, prompt: runPrompt, counts }, 0);
  return { id, token, runId: attemptId };
}

export function forkVariant(variantId: string, body: Record<string, unknown>) {
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title || title.length > 120)
    throw problem(400, 'Enter a fork title of at most 120 characters.');
  const { readVariantTitle, fork } = sql();
  const original = readVariantTitle.get(variantId);
  if (!original) throw problem(404, 'Variant not found.');
  if (title.toLowerCase() === String(original.title).trim().toLowerCase())
    throw problem(400, 'The fork title must differ from the published title.');

  const id = randomUUID();
  const token = randomBytes(32).toString('base64url');
  if (!fork.run(id, digest(token), title, variantId).changes) throw problem(404, 'Variant not found.');
  return { id, token };
}

export function generationStatus(id: string, token: string) {
  const row = owned<GenerationRow & DraftRow & {
    error: string | null; attemptId: string | null; prompt: string | null;
  }>(sql().readStatus, id, token);
  const { status, variantId, error, prompt } = row;
  const draft = draftOf(row);
  const cached = recentRuns.get(id);
  const run = cached?.attemptId === row.attemptId ? cached : undefined;
  // A read-only or full database can still authenticate and return the last saved draft.
  const storageError = status === 'running' ? run?.storageError : undefined;
  return {
    status: storageError ? 'failed' : status, variantId, error: storageError ?? error,
    runId: row.attemptId,
    ...(prompt && { prompt }),
    ...(draft && { draft: { ...draft, publishedId: variantId } }),
  };
}

export function generationEvents(id: string, token: string, lastEventId: string | undefined) {
  const row = owned<{ status: Status; attemptId: string | null; feed: string; feedSeq: number }>(sql().readFeed, id, token);
  const cached = recentRuns.get(id);
  const feed = cached && cached.attemptId === row.attemptId ? cached.feed
    : new RunFeed(row.attemptId, row.feedSeq, JSON.parse(row.feed) as FeedEvent[], row.status !== 'running');
  return feed.stream(lastEventId);
}

export function draftForTest(id: string, token: string, revision: unknown) {
  const row = owned<DraftRow & { source: string | null }>(sql().readDraft, id, token);
  requireRevision(row.revision, revision);
  const draft = draftOf(row);
  if (!draft || row.source === null) throw problem(409, 'Draft is not ready.');
  return { ...draft, source: row.source };
}

export function editGeneration(id: string, token: string, body: Record<string, unknown>, ip: string) {
  const { revision, counts, title, rules, source } = draftForTest(id, token, body.revision);
  if (!validPrompt(body.prompt)) throw problem(400, 'Enter revision instructions of at most 8,000 characters.');
  const prompt = body.prompt.trim();
  requireAgent();
  const attemptId = randomUUID();
  const { beginEdit, readGeneration } = sql();
  const claimed = claimGeneration(ip, () => {
    const row = beginEdit.get(attemptId, prompt, id, revision) as {
      priorAttemptId: string | null; feedSeq: number; titleLocked: number;
    } | undefined;
    if (row) return row;
    const current = owned<GenerationRow>(readGeneration, id, token);
    requireRevision(current.revision, revision);
    if (current.status === 'running') throw problem(409, 'An edit is already running for this draft.');
    throw problem(503, AGENT_BUSY);
  });
  runGeneration({
    generationId: id, attemptId, baseRevision: revision,
    ...(claimed.priorAttemptId !== null && { priorAttemptId: claimed.priorAttemptId }),
  }, { title: claimed.titleLocked ? title : '', counts, prompt, existing: { title, rules, source } }, claimed.feedSeq);
  return { id, runId: attemptId };
}

export function publishGeneration(id: string, token: string, body: Record<string, unknown>) {
  const db = database();
  const { readGeneration, insertVariant, markPublished } = sql();
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = owned<GenerationRow>(readGeneration, id, token);
    requireRevision(row.revision, body.revision);
    let variantId = row.variantId;
    if (variantId === null) {
      if (row.status === 'running') throw problem(409, 'Wait for the edit to finish before publishing.');
      variantId = randomUUID();
      insertVariant.run(variantId, id, row.revision);
      if (!markPublished.run(variantId, id, row.revision).changes)
        throw problem(409, 'Draft changed. Refresh and try again.');
    }
    db.exec('COMMIT');
    return { variantId };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
