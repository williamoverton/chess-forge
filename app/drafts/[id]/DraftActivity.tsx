'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import styles from './DraftActivity.module.css';

type Prose<K> = { seq: number; kind: K; turn: number; text: string };
type ToolEntry = { seq: number; kind: 'tool'; callId: string; name: string; summary?: string; status: string; failed: boolean };
type DetailEntry = Prose<'reasoning'> | ToolEntry;
type Entry = Prose<'text'> | DetailEntry;

type Frame = { event: string; id: string; data: string };

const toolLabels: Record<string, string> = {
  list: 'List files',
  read: 'Read file',
  write: 'Write file',
  edit: 'Edit file',
  search: 'Search files',
  search_art: 'Find piece art',
  test_position: 'Test positions',
  submit: 'Validate draft',
};

function groupResponse(entries: Entry[]) {
  const blocks: (Prose<'text'> | [DetailEntry, ...DetailEntry[]])[] = [];
  for (const entry of entries) {
    if (entry.kind === 'text') {
      blocks.push(entry);
    } else {
      const previous = blocks.at(-1);
      if (Array.isArray(previous)) previous.push(entry);
      else blocks.push([entry]);
    }
  }
  return blocks;
}

function ActivityDetails({ entries }: { entries: DetailEntry[] }) {
  return (
    <details className={styles.detail}>
      <summary className={styles.detailSummary}>
        <span>AI activity</span>
        <span className={styles.toolStatus}>{entries.length} {entries.length === 1 ? 'step' : 'steps'}</span>
      </summary>
      <ul className={styles.detailBody}>
        {entries.map(entry => (
          <li key={entry.seq}>
            {entry.kind === 'reasoning' ? (
              <>
                <p className={styles.detailTitle}>AI reasoning</p>
                <p className={styles.prose} dir="auto">{entry.text}</p>
              </>
            ) : (
              <>
                <div className={styles.toolHeading}>
                  <p className={styles.detailTitle}>{Object.hasOwn(toolLabels, entry.name) ? toolLabels[entry.name] : entry.name}</p>
                  <span className={entry.failed ? styles.failed : styles.toolStatus}>{entry.status}</span>
                </div>
                <p><code>{entry.name}</code>{entry.summary && <span> · {entry.summary}</span>}</p>
              </>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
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

export function DraftActivity({ id, token, runId, prompt, refreshDraft }: {
  id: string; token: string; runId: string; prompt?: string; refreshDraft: () => void;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [status, setStatus] = useState('Connecting…');
  const viewport = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  useLayoutEffect(() => {
    if (following.current && viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [entries, prompt, status]);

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

  const emptyMessage = status === 'Run ended' ? 'No AI messages were recorded for this run.'
    : status === 'Transcript unavailable' ? 'The conversation could not be opened.'
      : 'Waiting for the AI…';

  return (
    <section aria-labelledby="activity-title" className={styles.activity}>
      <header className={styles.header}>
        <h2 id="activity-title">Conversation</h2>
        <span className={styles.status} role="status">
          {status === 'Live' && <span className={styles.liveDot} aria-hidden="true" />}
          {status}
        </span>
      </header>
      <div
        ref={viewport}
        className={styles.viewport}
        role="region"
        aria-labelledby="activity-title"
        tabIndex={0}
        onScroll={event => {
          const el = event.currentTarget;
          following.current = el.scrollHeight - el.clientHeight - el.scrollTop < 16;
        }}
      >
        <div role="log" aria-labelledby="activity-title" aria-relevant="additions text" className={styles.thread}>
          {prompt && status !== 'Transcript unavailable' && (
            <div className={styles.userTurn}>
              <p className={styles.speaker}>You</p>
              <p className={`${styles.bubble} ${styles.prose}`} dir="auto">{prompt}</p>
            </div>
          )}
          {(entries.length > 0 || status !== 'Run changed') && (
            <div className={styles.assistantTurn}>
              <span className={styles.avatar} aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2c0 6-4 10-10 10 6 0 10 4 10 10 0-6 4-10 10-10-6 0-10-4-10-10Z" />
                </svg>
              </span>
              <div className={styles.response}>
                <p className={styles.speaker}>AI</p>
                {!entries.length && <p className={styles.pending}>{emptyMessage}</p>}
                {groupResponse(entries).map(block => Array.isArray(block) ? (
                  <ActivityDetails key={block[0].seq} entries={block} />
                ) : (
                  <p key={block.seq} className={styles.prose} dir="auto">{block.text}</p>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      {status === 'Run changed' && (
        <div className={styles.refresh}>
          <button className="button" type="button" onClick={refreshDraft}>Refresh draft</button>
        </div>
      )}
    </section>
  );
}
