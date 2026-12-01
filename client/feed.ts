type Activity =
  | { seq: number; kind: 'text' | 'reasoning'; turn: number; text: string }
  | { seq: number; kind: 'tool'; phase: 'start' | 'finish'; callId: string; name: string; summary?: string; success?: boolean };

interface Frame {
  event: string;
  id: string;
  data: string;
}

async function consume(body: ReadableStream<Uint8Array>, receive: (frame: Frame) => boolean) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let line = '';
  let skipLF = false;
  let event = '';
  let id = '';
  let data: string[] = [];

  function consumeLine(text: string) {
    if (!text) {
      const frame = { event, id, data: data.join('\n') };
      const hasData = data.length !== 0;
      event = '';
      id = '';
      data = [];
      return !hasData || receive(frame);
    }
    if (text[0] === ':') return true;
    const colon = text.indexOf(':');
    const key = colon < 0 ? text : text.slice(0, colon);
    const value = colon < 0 ? '' : text.slice(colon + (text[colon + 1] === ' ' ? 2 : 1));
    if (key === 'event') event = value;
    if (key === 'id' && !value.includes('\0')) id = value;
    if (key === 'data') data.push(value);
    return true;
  }

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      const chunk = decoder.decode(value, { stream: true });
      if (!chunk) continue;
      let start = skipLF && chunk[0] === '\n' ? 1 : 0;
      const breaks = /\r\n|\r|\n/g;
      breaks.lastIndex = start;
      for (let match; (match = breaks.exec(chunk));) {
        if (!consumeLine(line + chunk.slice(start, match.index))) return;
        line = '';
        start = breaks.lastIndex;
      }
      line += chunk.slice(start);
      skipLF = chunk.endsWith('\r');
    }
  } finally {
    try { await reader.cancel(); } catch { /* A disconnected stream may already be closed. */ }
    reader.releaseLock();
  }
}

function frameSequence(id: string) {
  const seq = Number(id);
  return /^\d+$/.test(id) && Number.isSafeInteger(seq) ? seq : undefined;
}

function activity(data: Record<string, unknown>, seq: number): Activity | undefined {
  if (data.seq !== seq) return;
  if ((data.kind === 'text' || data.kind === 'reasoning') && typeof data.turn === 'number' && typeof data.text === 'string') {
    return { seq, kind: data.kind, turn: data.turn, text: data.text };
  }
  if (data.kind === 'tool' && (data.phase === 'start' || data.phase === 'finish') &&
      typeof data.callId === 'string' && typeof data.name === 'string') {
    return { seq, kind: 'tool', phase: data.phase, callId: data.callId, name: data.name,
      summary: typeof data.summary === 'string' ? data.summary : undefined,
      success: typeof data.success === 'boolean' ? data.success : undefined };
  }
}

function transcript({ log, empty, console: viewport }: { log: HTMLOListElement; empty: HTMLElement; console: HTMLElement }) {
  let message: { kind: 'text' | 'reasoning'; turn: number; text: Text } | undefined;
  const calls = new Map<string, HTMLElement>();
  return {
    clear() {
      message = undefined;
      calls.clear();
      log.replaceChildren();
      empty.hidden = false;
    },
    append(entry: Activity) {
      const follow = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop < 16;
      if (entry.kind !== 'tool') {
        if (!message || message.kind !== entry.kind || message.turn !== entry.turn) {
          const row = document.createElement('li');
          const label = document.createElement('span');
          label.className = 'activity-label';
          label.textContent = entry.kind === 'reasoning' ? 'Agent reasoning' : 'Agent';
          const body = document.createElement('div');
          body.className = 'activity-text';
          const text = document.createTextNode('');
          body.append(text);
          row.append(label, body);
          log.append(row);
          message = { kind: entry.kind, turn: entry.turn, text };
        }
        message.text.appendData(entry.text);
      } else {
        message = undefined;
        let status = calls.get(entry.callId);
        if (!status) {
          const row = document.createElement('li');
          row.className = 'activity-tool';
          const label = document.createElement('span');
          label.className = 'activity-label';
          label.textContent = 'Tool';
          const name = document.createElement('code');
          name.textContent = entry.name;
          status = document.createElement('span');
          status.className = 'activity-tool-status';
          row.append(label, name, status);
          if (entry.summary) {
            const summary = document.createElement('span');
            summary.className = 'activity-summary';
            summary.textContent = entry.summary;
            row.append(summary);
          }
          log.append(row);
        }
        status.textContent = entry.phase === 'start' ? 'Running' : entry.success === true ? 'Succeeded' : entry.success === false ? 'Failed' : 'Finished';
        status.classList.toggle('activity-failed', entry.success === false);
        if (entry.phase === 'start') calls.set(entry.callId, status);
        else calls.delete(entry.callId);
      }
      empty.hidden = true;
      if (follow) viewport.scrollTop = viewport.scrollHeight;
    },
  };
}

interface FeedOptions {
  url: string;
  token: string;
  signal: AbortSignal;
  status: HTMLElement;
  console: HTMLElement;
  log: HTMLOListElement;
  empty: HTMLElement;
}

export interface DraftFeed {
  follow(runId: string | null): void;
}

export function openDraftFeed(options: FeedOptions): DraftFeed {
  const { url, token, signal, status } = options;
  const view = transcript(options);
  let cursor: number | undefined;
  let streamRun: string | null | undefined;
  let requestedRun: string | null | undefined;
  let attempt: AbortController | undefined;
  let retry: number | undefined;
  let retryDelay = 500;

  function state(text: string) {
    if (status.textContent !== text) status.textContent = text;
  }

  function stop() {
    window.clearTimeout(retry);
    attempt?.abort();
    attempt = undefined;
  }

  async function connect() {
    if (signal.aborted) return;
    const current = new AbortController();
    attempt = current;
    const headers = new Headers({ Accept: 'text/event-stream', Authorization: `Bearer ${token}` });
    if (cursor !== undefined) headers.set('Last-Event-ID', String(cursor));
    let ended = false;
    try {
      const response = await fetch(`${url}/events`, { headers, signal: current.signal, cache: 'no-store' });
      if (current.signal.aborted) return;
      if (response.status === 401 || response.status === 403 || response.status === 404) {
        ended = true;
        view.clear();
        state('Transcript unavailable');
        await response.body?.cancel();
        return;
      }
      if (!response.ok || !response.body || !response.headers.get('Content-Type')?.startsWith('text/event-stream')) {
        await response.body?.cancel();
        throw new Error('Transcript stream unavailable');
      }
      state('Live');
      await consume(response.body, frame => {
        if (current.signal.aborted) return false;
        let data: Record<string, unknown>;
        try {
          const parsed: unknown = JSON.parse(frame.data);
          if (!parsed || typeof parsed !== 'object') return true;
          data = parsed as Record<string, unknown>;
        } catch { return true; }
        const seq = frameSequence(frame.id);
        if (frame.event === 'reset' && seq !== undefined && (typeof data.runId === 'string' || data.runId === null)) {
          streamRun = data.runId;
          cursor = seq;
          view.clear();
        } else if (frame.event === 'activity' && seq !== undefined && (cursor === undefined || seq > cursor)) {
          const entry = activity(data, seq);
          if (entry) {
            view.append(entry);
            cursor = seq;
          }
        } else if (frame.event === 'end' && (typeof data.runId === 'string' || data.runId === null)) {
          streamRun = data.runId;
          ended = true;
          state('Run ended');
          return false;
        }
        retryDelay = 500;
        return true;
      });
    } catch {
      // Network failures and prematurely closed streams both resume from the last applied event.
    } finally {
      if (attempt === current) attempt = undefined;
    }
    if (current.signal.aborted || ended) return;
    state('Reconnecting…');
    retry = window.setTimeout(() => void connect(), retryDelay);
    retryDelay = Math.min(retryDelay * 2, 8_000);
  }

  signal.addEventListener('abort', () => { stop(); view.clear(); }, { once: true });
  view.clear();
  state('Connecting…');
  void connect();
  return {
    follow(runId: string | null) {
      if (signal.aborted || requestedRun === runId) return;
      const previous = requestedRun;
      requestedRun = runId;
      if (streamRun === runId || (streamRun === undefined && previous === undefined && attempt)) return;
      stop();
      retryDelay = 500;
      state('Connecting…');
      void connect();
    },
  };
}
