'use client';

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { BoardView, RoomHistoryEntry, RoomHistoryPosition, RoomSnapshot } from '../../../shared/protocol';
import { Rules } from '../../components/Rules';
import { api, errorText } from '../../lib/browser';
import { seatName } from './useRoom';
import styles from './Room.module.css';

interface Review {
  revision: number;
  position?: RoomHistoryPosition;
  previousView?: BoardView;
  error?: string;
}

interface MatchRecordProps {
  base: string;
  token?: string;
  snapshot: RoomSnapshot;
  entries: readonly RoomHistoryEntry[];
  historyLoading: boolean;
  historyError: string;
  sidebar: ReactNode;
  renderPosition: (review: Review | null) => ReactNode;
}

function eventTitle(snapshot: RoomSnapshot, entry: RoomHistoryEntry) {
  if (entry.actor === null) return entry.revision === snapshot.players - 1 ? 'Game started' : 'First recorded position';
  return entry.actor === snapshot.seat && !snapshot.nicknames?.[entry.actor] ? 'You moved' : `${seatName(snapshot, entry.actor)} moved`;
}

function moveDetail(snapshot: RoomSnapshot, entry: RoomHistoryEntry) {
  if (!entry.move || entry.actor !== snapshot.seat) return null;
  // The cell indices refer to the preceding board; its width may not match this position.
  return entry.move.label || `Cell ${entry.move.from + 1} → ${entry.move.to + 1}`;
}

export function MatchRecord({ base, token, snapshot, entries, historyLoading, historyError, sidebar, renderPosition }: MatchRecordProps) {
  const [review, setReview] = useState<Review | null>(null);
  const [tab, setTab] = useState<'moves' | 'rules'>('moves');
  const request = useRef<AbortController>(null);
  const slider = useRef<HTMLInputElement>(null);
  const lobby = snapshot.phase === 'lobby';
  const selected = review ? entries.findIndex(entry => entry.revision === review.revision) : -1;
  const cursor = selected === -1 ? entries.length : selected;
  const entry = selected === -1 ? undefined : entries[selected];
  const label = entry
    ? entry.actor !== null ? `Position ${cursor + 1} · after ${seatName(snapshot, entry.actor)} moved`
      : entry.revision === snapshot.players - 1 ? 'Starting position' : 'First recorded position'
    : snapshot.phase === 'finished' ? 'Live position · game over' : 'Live position';

  useEffect(() => () => request.current?.abort(), []);

  async function fetchReview(revision: number) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const previousView = review?.position?.view ?? review?.previousView ?? snapshot.view ?? undefined;
    setReview({ revision, previousView });
    try {
      const position = await api<RoomHistoryPosition>(`${base}/history/${revision}`, { token, signal: controller.signal });
      if (!controller.signal.aborted) setReview({ revision, position });
    } catch (error) {
      if (!controller.signal.aborted) setReview({ revision, previousView, error: `Could not load this position. ${errorText(error)}` });
    }
  }

  function seek(index: number) {
    if (index < 0 || index > entries.length || index === cursor) return;
    if (index === entries.length) {
      request.current?.abort();
      setReview(null);
    } else {
      void fetchReview(entries[index].revision);
    }
  }

  return (
    <>
      {!lobby && <div className="min-w-0">
        {renderPosition(review)}
        <div className={styles.timeline}>
          <button className={`button ${styles.step}`} type="button" aria-label="Previous position" disabled={cursor === 0}
            onClick={() => { if (cursor === 1) slider.current?.focus(); seek(cursor - 1); }}>‹</button>
          <div className="grid min-w-0 grid-cols-[1fr_auto] items-center gap-x-2 font-mono text-xs text-muted">
            <label htmlFor="room-timeline" className="text-ink">Move timeline</label>
            <output htmlFor="room-timeline" className="tabular-nums">{cursor} / {entries.length}</output>
            <input ref={slider} id="room-timeline" type="range" min={0} max={entries.length} value={cursor}
              disabled={entries.length === 0} aria-valuetext={label} className="col-span-2 h-7 w-full min-w-0 accent-accent"
              onChange={event => seek(event.currentTarget.valueAsNumber)} />
          </div>
          <button className={`button ${styles.step}`} type="button" aria-label="Next position" disabled={cursor === entries.length}
            onClick={() => { if (cursor + 1 === entries.length) slider.current?.focus(); seek(cursor + 1); }}>›</button>
        </div>
        <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 px-1 text-sm">
          <p className="text-muted" role="status">{review ? review.error ? `${label} · position unavailable`
            : review.position ? `Reviewing: ${label}` : `Loading: ${label}`
            : entries.length ? label : historyLoading ? 'Loading game history…' : !historyError ? 'No recorded positions.' : ''}</p>
          {review && <button type="button" className="min-h-11 text-accent underline underline-offset-3" onClick={() => {
            slider.current?.focus();
            seek(entries.length);
          }}>Return to live</button>}
        </div>
        {review?.error && <div className="mt-1 flex flex-wrap items-center gap-2">
          <p className="text-sm text-danger" role="alert">{review.error}</p>
          <button className="button" type="button" onClick={() => {
            slider.current?.focus();
            void fetchReview(review.revision);
          }}>Retry position</button>
        </div>}
        {historyError && <p className="mt-2 text-sm text-danger" role="alert">Could not load game history. Retrying automatically…</p>}
        <section className={`${styles.activity} mt-6`} aria-labelledby="room-activity">
          <h2 id="room-activity" className={styles.sectionTitle}>Match activity</h2>
          {entries.length === 0 ? <p className="mt-2 text-sm text-muted">No match activity yet.</p> : (
            <ol aria-label="Latest activity first" className="mt-3 max-h-72 divide-y divide-line overflow-y-auto border-y border-line">
              {entries.map((_, reverseIndex) => {
                const index = entries.length - 1 - reverseIndex;
                const item = entries[index];
                const detail = moveDetail(snapshot, item);
                return <li key={item.revision}>
                  <button type="button" className={`${styles.recordRow} grid w-full grid-cols-[2.5rem_minmax(0,1fr)] gap-2 text-left`}
                    aria-current={item.revision === review?.revision || undefined} onClick={() => seek(index)}>
                    <span className={styles.eventNumber} aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                    <span className="wrap-anywhere">{eventTitle(snapshot, item)}{detail && <> · <bdi>{detail}</bdi></>}
                      {item.result !== null && <span className="block text-muted">Game over: <bdi>{item.result}</bdi></span>}
                    </span>
                  </button>
                </li>;
              })}
            </ol>
          )}
        </section>
      </div>}
      <div className={styles.rail}>
        {!lobby && (
          <aside className={styles.railSection} aria-labelledby="match-record">
            <h2 id="match-record" className={styles.sectionTitle}>Match record</h2>
            <div role="group" aria-label="Match record views" className={styles.recordTabs}>
              <button type="button" aria-pressed={tab === 'moves'} aria-controls="match-moves" onClick={() => setTab('moves')}>Positions</button>
              <button type="button" aria-pressed={tab === 'rules'} aria-controls="match-rules" onClick={() => setTab('rules')}>Rules</button>
            </div>
            <div id="match-moves" hidden={tab !== 'moves'}>
              {!!entries.length && <ol className="max-h-[32rem] divide-y divide-line overflow-y-auto" aria-label="Recorded positions">
                {entries.map((item, index) => (
                  <li key={item.revision}>
                    <button type="button" className={`${styles.recordRow} flex w-full gap-3 text-left`}
                      aria-current={item.revision === review?.revision || undefined} onClick={() => seek(index)}>
                      <span className={styles.eventNumber}>{String(index + 1).padStart(2, '0')}</span>
                      <bdi className="min-w-0 wrap-anywhere">{moveDetail(snapshot, item) ?? eventTitle(snapshot, item)}</bdi>
                    </button>
                  </li>
                ))}
              </ol>}
              <p className="border-t border-line pt-3 text-sm text-muted">{entries.length ? 'Select a position to replay it.' : 'No recorded positions yet.'}</p>
            </div>
            <div id="match-rules" hidden={tab !== 'rules'} className="pt-4 wrap-anywhere"><Rules markdown={snapshot.rules} /></div>
          </aside>
        )}
        {sidebar}
        {lobby && (
          <details className={styles.rulesDisclosure}>
            <summary className={styles.rulesSummary}>Variant rules</summary>
            <div className={styles.rulesBody}><Rules markdown={snapshot.rules} /></div>
          </details>
        )}
      </div>
    </>
  );
}
