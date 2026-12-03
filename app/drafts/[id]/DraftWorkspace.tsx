'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Board } from '../../components/Board';
import { Rules } from '../../components/Rules';
import { Button } from '../../components/ui/button';
import { Textarea } from '../../components/ui/textarea';
import { downloadRules } from '../../lib/browser';
import { DraftActivity } from './DraftActivity';
import { initialDraftView, openDraftSession, type DraftSession } from './draftSession';

export function DraftWorkspace({ id }: { id: string }) {
  const [view, setView] = useState(initialDraftView);
  const session = useRef<DraftSession | null>(null);
  const publishedLink = useRef<HTMLAnchorElement>(null);
  const previousPublication = useRef<string | null | undefined>(undefined);
  const { generation, snapshot, token, busy, syncError, actionError, testError, players, prompt } = view;
  const info = generation?.draft;
  const publishedId = info?.publishedId;
  const running = generation?.status === 'running';
  const blocked = busy || !!syncError || running;
  const runId = generation?.runId;
  const finished = snapshot?.phase === 'finished';

  useEffect(() => {
    const active = openDraftSession(id, setView);
    session.current = active;
    return () => {
      active.close();
      session.current = null;
    };
  }, [id]);

  useEffect(() => {
    if (publishedId && previousPublication.current === null) publishedLink.current?.focus();
    previousPublication.current = publishedId;
  }, [publishedId]);

  function revise(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void session.current?.revise();
  }

  const phase = syncError ? 'Could not open or refresh the draft.'
    : running ? (info ? 'The AI is revising the draft and running checks…' : 'The AI is building the draft and running checks…')
      : generation?.status === 'failed' ? (info ? 'The revision failed. You can still play the last working version.' : 'The AI could not finish the draft.')
        : publishedId ? 'This version is public.'
          : info ? 'Try a few moves and check the rules before publishing.' : 'Opening your draft…';
  const error = syncError || actionError || (generation?.status === 'failed' ? generation.error || 'The variant did not pass validation.' : '');

  return (
    <section aria-labelledby="draft-title" className="space-y-7 sm:space-y-9">
      <header className="page-heading min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4">
          <Link href="/designer" className="eyebrow inline-flex min-h-11 items-center gap-2 hover:underline hover:underline-offset-4">
            <span aria-hidden="true">←</span> Designer
          </Link>
          {info && <span className="font-mono text-sm text-muted">{publishedId ? 'Published' : 'Private draft'} · v{info.revision}</span>}
        </div>
        <h1 id="draft-title" className="wrap-anywhere" dir="auto">{info?.title ?? 'Variant draft'}</h1>
        <p role="status" className="mt-3 text-muted">{phase}</p>
        {error && <p role="alert" className="mt-3 wrap-anywhere text-danger">{error}</p>}
        {syncError && token && <button type="button" className="button mt-4" disabled={busy} onClick={() => void session.current?.refresh()}>Refresh draft</button>}
      </header>
      <div className={info ? 'grid items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]' : 'mx-auto max-w-3xl'}>
        <div className="min-w-0 overflow-hidden rounded-control border border-line bg-surface">
          {runId && token ? (
            <DraftActivity key={runId} id={id} token={token} runId={runId} prompt={generation?.prompt} refreshDraft={() => { void session.current?.refresh(); }} />
          ) : (
            <div className="p-5">
              <h2 className="text-lg font-semibold">Variant chat</h2>
              {info && <p className="mt-2 text-muted">What would you like to change about this game?</p>}
            </div>
          )}
          {info && (
            <form onSubmit={revise} method="post" className="border-t border-line p-4">
              <fieldset disabled={blocked} className="min-w-0">
                <label htmlFor="chat-prompt" className="sr-only">Message the variant AI</label>
                <Textarea id="chat-prompt" required rows={2} maxLength={8000} value={prompt}
                  placeholder="Ask the AI to change a rule or piece…"
                  onChange={event => session.current?.setPrompt(event.target.value)}
                  onKeyDown={event => {
                    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    if (!blocked && prompt.trim()) event.currentTarget.form?.requestSubmit();
                  }} />
                <div className="mt-2 flex items-center justify-between gap-3">
                  <span className="text-xs text-muted">Shift + Enter for a new line</span>
                  <Button type="submit" disabled={!prompt.trim()}>Send <span aria-hidden="true">↑</span></Button>
                </div>
              </fieldset>
            </form>
          )}
        </div>
        <div className="min-w-0 space-y-7">
        {info && (
          <section className="min-w-0 rounded-control border border-line bg-surface" aria-labelledby="playtest-title">
            <div className="border-b border-line px-4 py-3 sm:px-5">
              <h2 id="playtest-title" className="text-lg font-semibold tracking-tight">Private playtest</h2>
            </div>
            <div className="space-y-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-base text-muted" role="status">{snapshot?.phase === 'playing' ? `Player ${snapshot.turn + 1} to move. You play all seats.` : 'You play all seats on this device.'}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-2 text-sm font-semibold">Players
                    <select className="field w-auto" value={players} disabled={blocked} onChange={event => void session.current?.startTest(Number(event.target.value))}>
                      {info.counts.map(count => <option value={count} key={count}>{count}</option>)}
                    </select>
                  </label>
                  <button type="button" className="button" disabled={blocked} onClick={() => void session.current?.startTest(players)}>
                    {snapshot ? 'Restart playtest' : 'Start playtest'}
                  </button>
                </div>
              </div>
              {testError && <p role="alert" className="wrap-anywhere text-danger">{testError}</p>}
              {snapshot?.view ? (
                <Board view={snapshot.view} moves={snapshot.moves} disabled={blocked || finished} label="Playtest board" onMove={move => { void session.current?.move(move); }} />
              ) : (
                <p role="status" className="grid min-h-32 place-items-center rounded-control border border-dashed border-line bg-inset p-4 text-center text-muted">
                  {finished ? 'The final board is unavailable.' : (busy && !syncError ? 'Setting up the playtest board…' : 'Start a playtest to see the board.')}
                </p>
              )}
              {finished && (
                <div className="space-y-1 border-s-2 border-accent bg-raised p-4" role="status">
                  <h3 className="font-semibold">Playtest finished</h3>
                  <p className="wrap-anywhere" dir="auto">{snapshot.result ?? 'No result available.'}</p>
                </div>
              )}
            </div>
          </section>
        )}
          {info && (
            <>
              <section className="space-y-3 border-t border-line pt-5 wrap-anywhere" aria-labelledby="draft-rules-title">
                <h2 id="draft-rules-title" className="text-lg font-semibold tracking-tight">Rules</h2>
                <Rules markdown={info.rules} />
                <button className="button" type="button" onClick={() => downloadRules(info.rules)}>Download RULES.md</button>
              </section>
              <section className="space-y-3 border-t border-line pt-5" aria-labelledby="publish-title">
                <h2 id="publish-title" className="text-lg font-semibold tracking-tight">Publishing</h2>
                <p className="text-base text-muted">{publishedId
                  ? 'This version is in the library. New edits won’t change the public version.'
                  : 'Publish this version to the library so anyone can start a room with it.'}</p>
                {publishedId ? (
                  <Link className="button" ref={publishedLink} href={`/variants/${encodeURIComponent(publishedId)}`}>View published variant</Link>
                ) : (
                  <button type="button" className="button button-primary" disabled={blocked} onClick={() => void session.current?.publish()}>Publish variant</button>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
