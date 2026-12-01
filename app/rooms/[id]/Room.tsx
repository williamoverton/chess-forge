'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { Move, RoomSnapshot } from '../../../shared/protocol';
import { Board } from '../../components/Board';
import { MatchRecord } from './MatchRecord';
import { seatName, useRoom } from './useRoom';
import styles from './Room.module.css';

const seatColors = ['bg-light-square', 'bg-dark-square', 'bg-[#d4ad64]', 'bg-[#a2c9de]'];

function Seat({ snapshot, seat }: { snapshot: RoomSnapshot; seat: number }) {
  const { phase, occupied, turn } = snapshot;
  const mine = seat === snapshot.seat;
  const active = phase === 'playing' && seat === turn;
  return (
    <li className={styles.seat} data-seat={seat} data-occupied={occupied[seat] || undefined} data-active={active || undefined}>
      <span className={`${styles.seatBadge} ${seatColors[seat]}`} aria-hidden="true">
        {String(seat + 1).padStart(2, '0')}
      </span>
      <span className={styles.seatIdentity}>
        <bdi className="font-semibold wrap-anywhere">{seatName(snapshot, seat)}</bdi>
        {(mine || !occupied[seat] || phase === 'lobby') && (
          <span className={styles.seatMeta}>{mine ? 'You' : !occupied[seat] ? 'Open seat' : 'Joined'}</span>
        )}
      </span>
      {active && <span className={`${styles.seatMeta} ml-auto`}>To move</span>}
    </li>
  );
}

function ShareLink({ id }: { id: string }) {
  const [message, setMessage] = useState('');
  const [manual, setManual] = useState('');
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (manual) {
      field.current?.focus();
      field.current?.select();
    }
  }, [manual]);

  async function copy() {
    const url = new URL(`/rooms/${encodeURIComponent(id)}`, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setManual('');
      setMessage('Room link copied.');
    } catch {
      setManual(url);
      setMessage('Copy the selected room link to share it.');
      if (field.current) {
        field.current.focus();
        field.current.select();
      }
    }
  }

  return (
    <div className="grid min-w-0 gap-3">
      <button className="button w-full" type="button" onClick={() => void copy()}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M10.5 13.5a4 4 0 0 0 5.65 0l3.5-3.5A4 4 0 0 0 14 4.35l-2 2m1.5 4.15a4 4 0 0 0-5.65 0L4.35 14A4 4 0 0 0 10 19.65l2-2" />
        </svg>
        Copy room link
      </button>
      {manual && <input className="field w-full" ref={field} value={manual} aria-label="Room link" readOnly />}
      <p className="text-sm text-muted empty:hidden" role="status">{message}</p>
    </div>
  );
}

function NicknameForm({ nickname, busy, rename }: {
  nickname: string;
  busy: boolean;
  rename: (name: string) => Promise<boolean>;
}) {
  const [edit, setEdit] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const raw = edit ?? nickname;
    const name = raw.trim();
    if (/[^A-Za-z ]/.test(raw) || !name || name.length > 32) {
      setInvalid(true);
      setStatus('Use 1–32 characters: letters A–Z or a–z, and spaces.');
      input.current?.focus();
      return;
    }
    setInvalid(false);
    setStatus('Saving nickname…');
    if (await rename(raw)) {
      setEdit(null);
      setStatus('Nickname saved.');
    } else {
      setStatus('');
    }
  }

  return (
    <form className={styles.nickname} onSubmit={event => void save(event)} noValidate>
      <label className="col-span-full text-sm font-semibold" htmlFor="room-nickname">Your nickname</label>
      <input ref={input} id="room-nickname" className="field w-full" autoComplete="nickname" value={edit ?? nickname}
        aria-invalid={invalid || undefined} aria-describedby="nickname-status" readOnly={busy}
        onChange={event => {
          setEdit(event.currentTarget.value);
          setInvalid(false);
          setStatus('');
        }} />
      <button type="submit" className="button" disabled={busy}>Save nickname</button>
      <p id="nickname-status" className={`col-span-full text-sm empty:hidden ${invalid ? 'text-danger' : 'text-muted'}`} role="status">{status}</p>
    </form>
  );
}

function Ending({ result, celebrate }: { result: string | null; celebrate: boolean }) {
  return (
    <section className={`panel border-accent/45 p-4 ${celebrate ? styles.celebrate : ''}`} aria-labelledby="room-ending">
      <p className="eyebrow text-accent">Final result</p>
      <h2 id="room-ending" className="my-1 text-xl font-semibold">Game over</h2>
      <p className="break-words"><bdi>{result ?? 'No result available.'}</bdi></p>
      <Link href="/" className="button mt-3">Open the library</Link>
      {celebrate && <span className="sr-only" role="status">{`Game over. ${result ?? 'No result available.'}`}</span>}
    </section>
  );
}

function Arena({ table, children }: { table: string; children: ReactNode }) {
  return (
    <section aria-labelledby="room-title" className="min-w-0">
      <header className={styles.masthead}>
        <p className="eyebrow">03 / Arena</p>
        <p className="font-mono text-xs text-muted" title={table}>Room <code className="text-ink">{table.slice(0, 8).toUpperCase()}</code></p>
      </header>
      {children}
    </section>
  );
}

export function Room({ id }: { id: string }) {
  const { state, actions, base } = useRoom(id);
  const snapshot = state.snapshot;
  if (!snapshot) {
    return (
      <Arena table={id}>
        <h1 id="room-title" className="page-heading mt-6">{state.missing ? 'Room not found' : 'Game room'}</h1>
        <p className="mt-3 text-muted" role="status">{state.connecting ? 'Connecting to the room…'
          : state.missing ? state.refreshError : 'Waiting to reconnect…'}</p>
        {!state.connecting && !state.missing && <p className="mt-1 text-danger" role="alert">{state.refreshError}</p>}
        {!state.connecting && <div className="mt-4 flex flex-wrap gap-2">
          <button className="button" type="button" onClick={() => actions.current?.reconnect()}>Retry connection</button>
          <Link className="button" href="/">Open the library</Link>
        </div>}
      </Arena>
    );
  }
  const { phase, occupied, seat, players, view, revision, turn } = snapshot;
  const count = occupied.filter(Boolean).length;
  const remaining = players - count;
  const lobby = phase === 'lobby';
  const finished = phase === 'finished';
  const canMove = !state.busy && !state.missing && phase === 'playing' && seat === turn;
  const phaseLabel = lobby ? 'Lobby' : finished ? 'Finished' : 'Live match';
  const summary = lobby ? `Waiting for ${remaining} more ${remaining === 1 ? 'player' : 'players'}.`
    : finished ? 'The game has ended.' : seat === turn ? 'Your turn' : `${seatName(snapshot, turn)} to move`;
  const bottomSeat = seat ?? 0;
  const roomControls = (
    <section className={`${styles.railSection} grid min-w-0 gap-5`} aria-labelledby="room-sharing">
      <div>
        <h2 id="room-sharing" className={styles.sectionTitle}>Room link</h2>
        <p className="mt-1 text-sm text-muted">{lobby ? 'Invite friends to take an open seat.' : 'Share the match with friends.'}</p>
      </div>
      <ShareLink id={id} />
      {seat !== null && <NicknameForm key={seat} nickname={snapshot.nicknames?.[seat] ?? ''} busy={state.busy}
        rename={name => actions.current?.rename(name) ?? Promise.resolve(false)} />}
    </section>
  );
  return (
    <Arena table={id}>
      <header className={styles.titleBlock} data-lobby={lobby || undefined}>
        <p className={styles.phase}>{phaseLabel}</p>
        <h1 id="room-title" className={styles.title}><bdi>{snapshot.title}</bdi></h1>
        <p className="text-muted wrap-anywhere">{players}-player match <span aria-hidden="true">·</span>{' '}
          {seat === null ? 'Watching' : <>You’re <bdi>{seatName(snapshot, seat)}</bdi></>}
        </p>
        {(state.actionError || state.refreshError) && (
          <p className="text-sm text-danger wrap-anywhere" role="alert">{state.actionError || state.refreshError}</p>
        )}
      </header>
      <div className={styles.layout}>
        {lobby && (
          <section className={styles.lobby} aria-labelledby="lobby-heading">
            <header className={styles.rosterHeader}>
              <div className="min-w-0">
                <h2 id="lobby-heading" className={styles.rosterTitle}>Player seats</h2>
                <p className="mt-1 text-muted" role="status">{summary}</p>
              </div>
              <dl className={styles.occupancy}>
                <dt>Seats filled</dt><dd>{count}<span> / {players}</span></dd>
              </dl>
            </header>
            <ol className={styles.roster} role="list" aria-label="Seats">
              {occupied.map((_, index) => <Seat key={index} snapshot={snapshot} seat={index} />)}
            </ol>
            <footer className={styles.rosterFooter}>
              {seat === null && remaining > 0 ? (
                <button className="button button-primary" type="button" disabled={state.busy}
                  onClick={() => actions.current?.join()}>{state.busy ? 'Joining…' : 'Join the room'}</button>
              ) : <p className="text-sm text-muted">The game starts when all seats are filled.</p>}
            </footer>
          </section>
        )}
        <MatchRecord key={state.token ?? 'spectator'} base={base} token={state.token} snapshot={snapshot}
          entries={state.entries} historyLoading={state.historyLoading} historyError={state.historyError} sidebar={roomControls}
          renderPosition={review => {
            const displayed = review?.position?.view ?? review?.previousView ?? view;
            const unavailable = review && !review.position
              ? review.error ? 'Historical board unavailable.' : 'Loading historical board…' : undefined;
            return (
              <div className="grid min-w-0 gap-2">
                {finished && <Ending result={snapshot.result} celebrate={state.celebrate} />}
                <ul className={styles.boardSeats} aria-label="Other seats">
                  {occupied.map((_, index) => index !== bottomSeat && <Seat key={index} snapshot={snapshot} seat={index} />)}
                </ul>
                {displayed ? (
                  <Board key={review ? 'review' : 'live'} view={displayed}
                    lastMove={review ? review.position?.lastMove : snapshot.lastMove} unavailable={unavailable}
                    seatNames={snapshot.nicknames} positionKey={review?.revision ?? revision}
                    label={review ? 'Historical board' : finished ? 'Final board' : 'Game board'}
                    moves={snapshot.moves} onMove={canMove && !review ? (move: Move) => actions.current?.move(move, revision) : undefined} />
                ) : (
                  <div className="panel grid min-h-44 place-items-center p-4 text-center text-muted" role="status">
                    {unavailable ?? 'The board is unavailable.'}
                  </div>
                )}
                <ul className={styles.boardSeats} aria-label="Seat"><Seat snapshot={snapshot} seat={bottomSeat} /></ul>
                <div className="flex flex-wrap justify-between gap-2 px-1 py-1 font-mono text-sm">
                  <p className="text-accent" role="status">{review ? review.position ? review.position.result !== null
                    ? `Game over: ${review.position.result}` : `${seatName(snapshot, review.position.turn)} to move`
                    : 'Reviewing history' : finished ? 'Final board' : summary}</p>
                  {state.busy && !review && <p className="text-muted">Updating the room…</p>}
                </div>
              </div>
            );
          }} />
      </div>
    </Arena>
  );
}
