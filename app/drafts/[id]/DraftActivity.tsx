'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

type Entry = { seq: number } & (
  | { kind: 'text' | 'reasoning'; turn: number; text: string }
  | { kind: 'tool'; callId: string; name: string; summary?: string; status: string; failed: boolean }
);

type Frame = { event: string; id: string; data: string };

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
      const frame = data.length ? { event, id, data: data.join('\n') } : null;
      event = '';
      id = '';
      data = [];
      return !frame || receive(frame);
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

export function DraftActivity({ id, token, runId, refreshDraft }: {
  id: string; token: string; runId: string; refreshDraft: () => void;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [status, setStatus] = useState('Connecting…');
  const viewport = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  useLayoutEffect(() => {
    if (following.current && viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [entries]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const url = `/api/generations/${encodeURIComponent(id)}/events`;
    const transcript: Entry[] = [];
    const calls = new Map<string, number>();
    let cursor: number | undefined;
    let timer: number | undefined;
    let retryDelay = 500;
    let groupProse = false;

    function clear() {
      transcript.length = 0;
      calls.clear();
      groupProse = false;
      following.current = true;
      setEntries([]);
    }

    function append(data: Record<string, unknown>, seq: number) {
      if (data.seq !== seq) return;
      if ((data.kind === 'text' || data.kind === 'reasoning') && typeof data.turn === 'number' && typeof data.text === 'string') {
        const last = transcript.at(-1);
        if (groupProse && last && last.kind !== 'tool' && last.kind === data.kind && last.turn === data.turn) {
          transcript[transcript.length - 1] = { ...last, text: last.text + data.text };
        } else {
          transcript.push({ seq, kind: data.kind, turn: data.turn, text: data.text });
        }
        groupProse = true;
      } else if (data.kind === 'tool' && (data.phase === 'start' || data.phase === 'finish') &&
                 typeof data.callId === 'string' && typeof data.name === 'string') {
        groupProse = false;
        const index = calls.get(data.callId) ?? transcript.length;
        const previous = transcript[index];
        const start = data.phase === 'start';
        const failed = !start && data.success === false;
        transcript[index] = {
          seq: previous?.seq ?? seq, kind: 'tool', callId: data.callId, name: data.name,
          summary: typeof data.summary === 'string' ? data.summary : previous?.kind === 'tool' ? previous.summary : undefined,
          status: start ? 'Running' : failed ? 'Failed' : data.success === true ? 'Succeeded' : 'Finished',
          failed,
        };
        if (start) calls.set(data.callId, index);
        else calls.delete(data.callId);
      } else {
        return;
      }
      cursor = seq;
      setEntries(transcript.slice());
    }

    async function connect() {
      if (signal.aborted) return;
      const headers = new Headers({ Accept: 'text/event-stream', Authorization: `Bearer ${token}` });
      if (cursor !== undefined) headers.set('Last-Event-ID', String(cursor));
      let ended = false;
      try {
        const response = await fetch(url, { headers, signal, cache: 'no-store' });
        if (signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          ended = true;
          clear();
          setStatus('Transcript unavailable');
          await response.body?.cancel();
          return;
        }
        if (!response.ok || !response.body || !response.headers.get('Content-Type')?.startsWith('text/event-stream')) {
          await response.body?.cancel();
          throw new Error('Transcript stream unavailable');
        }
        setStatus('Live');
        await consume(response.body, frame => {
          if (signal.aborted) return false;
          let data: Record<string, unknown>;
          try {
            const parsed: unknown = JSON.parse(frame.data);
            if (parsed === null || typeof parsed !== 'object') return true;
            data = parsed as Record<string, unknown>;
          } catch { return true; }
          const seq = Number(frame.id);
          const validSeq = /^\d+$/.test(frame.id) && Number.isSafeInteger(seq);
          if (frame.event === 'reset' && validSeq && (typeof data.runId === 'string' || data.runId === null)) {
            if (data.runId !== runId) {
              ended = true;
              setStatus('Run changed');
              return false;
            }
            cursor = seq;
            clear();
          } else if (frame.event === 'activity' && validSeq && (cursor === undefined || seq > cursor)) {
            append(data, seq);
          } else if (frame.event === 'end' && (typeof data.runId === 'string' || data.runId === null)) {
            ended = true;
            setStatus(data.runId === runId ? 'Run ended' : 'Run changed');
            return false;
          }
          retryDelay = 500;
          return true;
        });
      } catch {
        // An interrupted stream resumes from the last applied event.
      }
      if (signal.aborted || ended) return;
      setStatus('Reconnecting…');
      timer = window.setTimeout(() => void connect(), retryDelay);
      retryDelay = Math.min(retryDelay * 2, 8000);
    }

    void connect();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [id, token, runId]);

  return (
    <section className="min-w-0 rounded-control border border-line bg-surface" aria-labelledby="activity-title">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-3 sm:px-5">
        <h2 id="activity-title" className="text-lg font-semibold tracking-tight">AI activity</h2>
        <span className="inline-flex items-center gap-2 font-mono text-sm text-muted" role="status">
          {status === 'Live' && <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />}
          {status}
        </span>
      </div>
      <div
        ref={viewport}
        className="max-h-[min(28rem,58vh)] min-h-24 overflow-auto bg-inset focus-visible:outline-offset-[-2px]"
        role="region"
        aria-labelledby="activity-title"
        tabIndex={0}
        onScroll={event => {
          const el = event.currentTarget;
          following.current = el.scrollHeight - el.clientHeight - el.scrollTop < 16;
        }}
      >
        {!entries.length && status !== 'Run changed' && (
          <p className="p-4 text-base text-muted sm:px-5">{status === 'Run ended' ? 'No activity was recorded for this run.' : status === 'Transcript unavailable' ? 'The transcript could not be opened.' : 'Waiting for the first AI update…'}</p>
        )}
        <ol role="log" aria-labelledby="activity-title" aria-relevant="additions text" className="divide-y divide-line">
          {entries.map(entry => (
            <li key={entry.seq} className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 px-4 py-3.5 sm:px-5">
              <span aria-hidden="true" className="grid size-7 place-content-center rounded-control bg-raised font-mono text-xs text-accent">{entry.kind === 'tool' ? '>_' : 'AI'}</span>
              {entry.kind === 'tool' ? (
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
                    <span className="font-mono text-sm text-muted">Tool call</span>
                    <span className={`font-mono text-sm ${entry.failed ? 'text-danger' : 'text-muted'}`}>{entry.status}</span>
                  </div>
                  <p className="wrap-anywhere"><code>{entry.name}</code>{entry.summary && <span className="text-muted"> · {entry.summary}</span>}</p>
                </div>
              ) : (
                <div className="min-w-0 space-y-1">
                  <p className="font-mono text-sm text-muted">{entry.kind === 'reasoning' ? 'AI reasoning' : 'AI message'}</p>
                  <p className="whitespace-pre-wrap wrap-anywhere" dir="auto">{entry.text}</p>
                </div>
              )}
            </li>
          ))}
        </ol>
      </div>
      {status === 'Run changed' && <div className="border-t border-line px-4 py-3 sm:px-5"><button className="button" type="button" onClick={refreshDraft}>Refresh draft</button></div>}
    </section>
  );
}
