type ProseEvent = { kind: 'text' | 'reasoning'; turn: number; text: string };

export type PublicRunEvent =
  | ProseEvent
  | { kind: 'tool'; phase: 'start' | 'finish'; callId: string; name: string; summary?: string; success?: boolean };

export type FeedEvent = PublicRunEvent & { seq: number };
type Save = (events: FeedEvent[], seq: number) => boolean;

const RETAINED_EVENTS = 128;
const TEXT_CHUNK = 1024;
const FLUSH_MS = 250;
const HEARTBEAT_MS = 15_000;
const STREAM_MS = 120_000;
const encoder = new TextEncoder();
const heartbeat = encoder.encode(': keepalive\n\n');

function frame(type: 'activity' | 'reset' | 'end', data: unknown, seq?: number) {
  return encoder.encode(`${seq === undefined ? '' : `id: ${seq}\n`}event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}

export class RunFeed {
  private readonly listeners = new Set<() => void>();
  private pending: ProseEvent | undefined;
  private timer: NodeJS.Timeout | undefined;
  private readonly runId: string | null;
  private seq: number;
  private readonly events: FeedEvent[];
  private ended: boolean;
  private readonly save: Save | undefined;

  constructor(runId: string | null, seq: number, events: FeedEvent[], ended: boolean, save?: Save) {
    this.runId = runId;
    this.seq = seq;
    this.events = events;
    this.ended = ended;
    this.save = save;
  }

  private append(event: PublicRunEvent) {
    const seq = this.seq + 1;
    const evicted = this.events.length === RETAINED_EVENTS ? this.events.shift() : undefined;
    this.events.push({ ...event, seq });
    // Only expose durable IDs. A failed write must not produce an ID that a later run can reuse.
    if (!this.save?.(this.events, seq)) {
      this.events.pop();
      if (evicted) this.events.unshift(evicted);
      return;
    }
    this.seq = seq;
    for (const wake of this.listeners) wake();
  }

  add(event: PublicRunEvent) {
    if (this.ended) return;
    if (event.kind === 'tool') {
      this.flush();
      this.append(event);
      return;
    }
    if (!event.text) return;
    if (this.pending && (this.pending.turn !== event.turn || this.pending.kind !== event.kind)) this.flush();
    for (let start = 0; start < event.text.length;) {
      const remaining = TEXT_CHUNK - (this.pending?.text.length ?? 0);
      let end = Math.min(start + remaining, event.text.length);
      if (end < event.text.length && /[\uD800-\uDBFF]/.test(event.text[end - 1]!)) end--;
      if (end > start) {
        const text = event.text.slice(start, end);
        if (this.pending) this.pending.text += text;
        else this.pending = { kind: event.kind, turn: event.turn, text };
      }
      if (end < event.text.length || this.pending?.text.length === TEXT_CHUNK) this.flush();
      start = end;
    }
    if (this.pending && !this.timer) this.timer = setTimeout(() => this.flush(), FLUSH_MS);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.pending) return;
    const event = this.pending;
    this.pending = undefined;
    this.append(event);
  }

  end() {
    this.ended = true;
    for (const wake of this.listeners) wake();
  }

  stream(lastEventId: string | undefined) {
    let cursor = lastEventId && /^(?:0|[1-9][0-9]{0,15})$/.test(lastEventId) ? Number(lastEventId) : -1;
    const deadline = performance.now() + STREAM_MS;
    let cancel: (() => void) | undefined;
    let cancelled = false;
    return new ReadableStream<Uint8Array>({
      pull: async controller => {
        while (!cancelled) {
          const remaining = deadline - performance.now();
          if (remaining <= 0) {
            controller.close();
            return;
          }
          const baseline = this.events.length ? this.events[0]!.seq - 1 : this.seq;
          if (cursor < baseline || cursor > this.seq) {
            cursor = baseline;
            controller.enqueue(frame('reset', { runId: this.runId }, cursor));
            return;
          }
          const next = this.events[cursor - baseline];
          if (next) {
            cursor = next.seq;
            controller.enqueue(frame('activity', next, cursor));
            return;
          }
          if (this.ended) {
            controller.enqueue(frame('end', { runId: this.runId }));
            controller.close();
            return;
          }
          // Snapshot comparison and subscription happen without yielding, so no append can be missed.
          const timedOut = await new Promise<boolean>(resolve => {
            const finish = (timedOut: boolean) => {
              clearTimeout(timer);
              this.listeners.delete(wake);
              cancel = undefined;
              resolve(timedOut);
            };
            const wake = () => finish(false);
            const timer = setTimeout(() => finish(true), Math.min(HEARTBEAT_MS, remaining));
            this.listeners.add(wake);
            cancel = wake;
          });
          if (timedOut && !cancelled && performance.now() < deadline) {
            controller.enqueue(heartbeat);
            return;
          }
        }
      },
      cancel: () => {
        cancelled = true;
        cancel?.();
      },
    }, { highWaterMark: 0 });
  }
}
