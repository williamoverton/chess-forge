import { Worker } from 'node:worker_threads';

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
const pending: (() => void)[] = [];
let active = 0;

function checkSource(source: string) {
  if (typeof source !== 'string' || Buffer.byteLength(source) > MAX_SOURCE_BYTES || source.trim().length === 0) {
    throw new Error('Plug-in source must be nonempty and at most 96 KiB');
  }
}

function submit(job: PluginJob): Promise<unknown> {
  return new Promise((resolve, reject) => {
    function release() {
      active--;
      pending.shift()?.();
    }

    function start() {
      active++;
      let worker: Worker;
      try {
        worker = new Worker(new URL('./runtime-worker.ts', import.meta.url), {
          workerData: job,
          execArgv: [],
          env: {},
          stdout: true,
          stderr: true,
          resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 4 },
        });
      } catch {
        reject(new Error('Could not start the plug-in sandbox'));
        release();
        return;
      }
      worker.stdout?.resume();
      worker.stderr?.resume();
      const timer = setTimeout(() => {
        reject(new Error('Plug-in sandbox exceeded its time limit'));
        void worker.terminate();
      }, 'counts' in job ? 25_000 : 5_000);
      worker.once('message', (reply: PluginReply) => {
        if (reply.ok) resolve(reply.value);
        else reject(new Error(reply.error));
      });
      worker.once('error', () => reject(new Error('Plug-in sandbox stopped unexpectedly')));
      worker.once('exit', () => {
        clearTimeout(timer);
        reject(new Error('Plug-in sandbox exited without a result'));
        release();
      });
    }

    if (active < MAX_WORKERS) start();
    else if (pending.length < MAX_QUEUED) pending.push(start);
    else reject(new Error('Plug-in sandbox is busy; try again shortly'));
  });
}

export async function runPlugin(source: string, method: PluginMethod, args: unknown[]): Promise<any> {
  checkSource(source);
  if (method !== 'createState' && method !== 'legalMoves' && method !== 'applyMove' && method !== 'view') {
    throw new Error('Unknown plug-in method');
  }
  if (!Array.isArray(args) || args.length !== (method === 'createState' ? 1 : 2)) {
    throw new Error(`Invalid arguments for ${method}`);
  }
  const argsJson = JSON.stringify(args);
  if (Buffer.byteLength(argsJson) > MAX_ARGS_BYTES) throw new Error('Plug-in arguments exceed 512 KiB');
  return submit({ source, method, argsJson });
}

export async function validatePlugin(source: string, counts: number[]): Promise<void> {
  checkSource(source);
  if (!Array.isArray(counts) || counts.length < 1 || counts.length > MAX_SEATS - 1
    || counts.some(count => !Number.isInteger(count) || count < 2 || count > MAX_SEATS)
    || new Set(counts).size !== counts.length) {
    throw new Error('Plug-in player counts must be distinct integers between 2 and 4');
  }
  await submit({ source, counts });
}
