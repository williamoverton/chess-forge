import { Worker } from 'node:worker_threads';
import { resolve as resolvePath } from 'node:path';

export type PluginMethod = 'createState' | 'legalMoves' | 'applyMove' | 'view';
export type PluginJob = { source: string } & (
  | { method: PluginMethod; argsJson: string }
  | { counts: number[] }
);
export type PluginReply = { ok: true; value: unknown } | { ok: false; error: string };

export const MAX_SOURCE_BYTES = 96 * 1024;
export const MAX_OUTPUT_BYTES = 256 * 1024;
export const MAX_DIMENSION = 16;
export const MAX_SEATS = 4;
const MAX_ARGS_BYTES = 512 * 1024;
const MAX_WORKERS = 4;
const MAX_QUEUED = 32;
const FAILURE_LOG_INTERVAL_MS = 30_000;

type Operation = PluginMethod | 'validate' | 'unknown';
type FailureReason = 'invalid_source' | 'invalid_method' | 'invalid_arguments' | 'invalid_counts' |
  'queue_full' | 'worker_start_failed' | 'timeout' | 'sandbox_rejected' | 'worker_error' | 'worker_exit';

type SandboxState = {
  active: number;
  pending: (() => void)[];
  failureLogs: Map<string, { lastAt: number; suppressed: number }>;
  readiness?: Promise<void>;
};

declare global {
  var chessForgeSandbox: SandboxState | undefined;
}

const sandbox: SandboxState = globalThis.chessForgeSandbox ??= { active: 0, pending: [], failureLogs: new Map() };
const { pending, failureLogs } = sandbox;
// Run unbundled trusted host code using Node 24's native type stripping.
const workerPath = resolvePath('src/engine/runtime-worker.ts');

function logFailure(operation: Operation, reason: FailureReason, startedAt: number, queueMs = 0) {
  const now = performance.now();
  // Both key components are fixed categories, so neither log volume nor memory
  // grows with the number of drafts or repeatedly failing room polls.
  const key = `${operation}:${reason}`;
  const previous = failureLogs.get(key);
  if (previous && now - previous.lastAt < FAILURE_LOG_INTERVAL_MS) {
    previous.suppressed++;
    return;
  }
  failureLogs.set(key, { lastAt: now, suppressed: 0 });
  console.warn(JSON.stringify({
    event: 'plugin.failure', operation, reason, elapsedMs: Math.round(now - startedAt),
    queueMs: Math.round(queueMs), suppressed: previous?.suppressed ?? 0,
  }));
}

function checkSource(source: string, operation: Operation, startedAt: number) {
  if (typeof source !== 'string' || Buffer.byteLength(source) > MAX_SOURCE_BYTES || source.trim().length === 0) {
    logFailure(operation, 'invalid_source', startedAt);
    throw new Error('Plug-in source must be nonempty and at most 96 KiB');
  }
}

function submit(job: PluginJob, startedAt: number): Promise<unknown> {
  const operation = 'counts' in job ? 'validate' : job.method;
  const submittedAt = performance.now();
  return new Promise((resolve, reject) => {
    let settled = false;
    let queueMs = 0;

    function fail(reason: FailureReason, message: string) {
      if (settled) return;
      settled = true;
      logFailure(operation, reason, startedAt, queueMs);
      reject(new Error(message));
    }

    function release() {
      sandbox.active--;
      pending.shift()?.();
    }

    function start() {
      queueMs = performance.now() - submittedAt;
      sandbox.active++;
      let worker: Worker;
      try {
        worker = new Worker(workerPath, {
          workerData: job,
          execArgv: [],
          env: {},
          stdout: true,
          stderr: true,
          resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 4 },
        });
      } catch {
        fail('worker_start_failed', 'Could not start the plug-in sandbox');
        release();
        return;
      }
      worker.stdout?.resume();
      worker.stderr?.resume();
      const timer = setTimeout(() => {
        fail('timeout', 'Plug-in sandbox exceeded its time limit');
        void worker.terminate();
      }, 'counts' in job ? 25_000 : 5_000);
      worker.once('message', (reply: PluginReply) => {
        if (settled) return;
        if (reply.ok) {
          settled = true;
          resolve(reply.value);
        } else {
          // Keep the worker's diagnostics for the authoring loop, not server logs.
          fail('sandbox_rejected', reply.error);
        }
      });
      worker.once('error', () => fail('worker_error', 'Plug-in sandbox stopped unexpectedly'));
      worker.once('exit', () => {
        clearTimeout(timer);
        fail('worker_exit', 'Plug-in sandbox exited without a result');
        release();
      });
    }

    if (sandbox.active < MAX_WORKERS) start();
    else if (pending.length < MAX_QUEUED) pending.push(start);
    else fail('queue_full', 'Plug-in sandbox is busy; try again shortly');
  });
}

export async function runPlugin(source: string, method: PluginMethod, args: unknown[]): Promise<any> {
  const startedAt = performance.now();
  const operation = method === 'createState' || method === 'legalMoves' || method === 'applyMove' || method === 'view'
    ? method : 'unknown';
  checkSource(source, operation, startedAt);
  if (operation === 'unknown') {
    logFailure(operation, 'invalid_method', startedAt);
    throw new Error('Unknown plug-in method');
  }
  if (!Array.isArray(args) || args.length !== (method === 'createState' ? 1 : 2)) {
    logFailure(operation, 'invalid_arguments', startedAt);
    throw new Error(`Invalid arguments for ${method}`);
  }
  let argsJson: string;
  try {
    argsJson = JSON.stringify(args);
  } catch (error) {
    logFailure(operation, 'invalid_arguments', startedAt);
    throw error;
  }
  if (Buffer.byteLength(argsJson) > MAX_ARGS_BYTES) {
    logFailure(operation, 'invalid_arguments', startedAt);
    throw new Error('Plug-in arguments exceed 512 KiB');
  }
  return submit({ source, method, argsJson }, startedAt);
}

export async function validatePlugin(source: string, counts: number[]): Promise<void> {
  const startedAt = performance.now();
  checkSource(source, 'validate', startedAt);
  if (!Array.isArray(counts) || counts.length < 1 || counts.length > MAX_SEATS - 1
    || counts.some(count => !Number.isInteger(count) || count < 2 || count > MAX_SEATS)
    || new Set(counts).size !== counts.length) {
    logFailure('validate', 'invalid_counts', startedAt);
    throw new Error('Plug-in player counts must be distinct integers between 2 and 4');
  }
  await submit({ source, counts }, startedAt);
}

export function assertSandboxReady(): Promise<void> {
  const source = `globalThis.game = {
    createState({ players, seed }) { return players + seed; },
    legalMoves() { return [GameKit.move(0, 1)]; },
    applyMove(state) { return { state, nextTurn: 1, result: 'Finished' }; },
    view() { return { width: 2, height: 1, pieces: [] }; },
  };`;
  return sandbox.readiness ??= runPlugin(source, 'createState', [{ players: 2, seed: 1 }])
    .then(result => {
      if (result !== 3) throw new Error('Plug-in sandbox readiness check returned an unexpected result');
    })
    .catch(error => {
      delete sandbox.readiness;
      throw error;
    });
}
