'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorText, rememberDraft } from '../lib/browser';

const starters = [
  {
    name: 'Animal chess',
    prompt: 'Replace bishops with owls that jump exactly two squares diagonally, and knights with foxes that can move one square diagonally or two unobstructed squares straight forward. Keep the other pieces and the usual checkmate rules.',
  },
  {
    name: 'Portal squares',
    prompt: 'Link c3 and f6 as portals. Any non-king piece that ends its move on an empty portal must emerge on the other one. It may capture an enemy at the exit, but cannot enter if the exit holds a friendly piece. Otherwise use standard chess rules.',
  },
  {
    name: 'Aftershock chess',
    prompt: 'Every capture leaves a crack in the square the attacker just left. Nobody can enter or cross that square until the start of the attacker’s next turn. Knights can jump over cracks. Use captures to cut off escape routes and win by checkmate.',
  },
];

export function VariantBrief() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [prompt, setPrompt] = useState('');
  const promptField = useRef<HTMLTextAreaElement>(null);
  const inFlight = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const data = new FormData(event.currentTarget);
    const title = String(data.get('title') ?? '').trim();
    const prompt = String(data.get('prompt') ?? '').trim();
    const counts = data.getAll('counts').map(Number);
    if (!title) {
      setError('Enter a title for your variant.');
      return;
    }
    if (!prompt || !counts.length) {
      setError('Enter a rules prompt and choose at least one player count.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const { id, token } = await api<{ id: string; token: string }>('/api/generations', {
        body: { title, prompt, counts },
      });
      rememberDraft(id, token);
      if (mounted.current) router.push(`/drafts/${encodeURIComponent(id)}`);
    } catch (cause) {
      inFlight.current = false;
      if (mounted.current) {
        setError(errorText(cause));
        setBusy(false);
      }
    }
  }

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,2.25fr)_minmax(15rem,1fr)] lg:gap-10 xl:gap-14">
      <form className="min-w-0 rounded-control border border-line bg-surface" method="post" aria-labelledby="brief-title" onSubmit={start}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-4 sm:px-7">
          <h2 id="brief-title" className="text-lg font-semibold tracking-tight">Variant brief</h2>
        </div>
        <fieldset disabled={busy} className="min-w-0 p-4 sm:p-7">
          <legend className="sr-only">Variant details</legend>
          <div>
            <label htmlFor="variant-prompt" className="block text-2xl font-semibold tracking-tight">Rules prompt</label>
            <p id="prompt-help" className="mt-1 text-base text-muted">What moves differently? How does a player win?</p>
            <textarea
              ref={promptField}
              id="variant-prompt"
              name="prompt"
              aria-describedby="prompt-help"
              className="field mt-3 min-h-36 w-full leading-relaxed sm:min-h-44"
              rows={5}
              maxLength={8000}
              value={prompt}
              onChange={event => setPrompt(event.target.value)}
              required
            />
            <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <p className="font-semibold">Starting ideas</p>
              <p id="starter-help" className="text-sm text-muted">Use one to fill or replace the prompt.</p>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {starters.map(starter => (
                <button
                  key={starter.name}
                  className="button"
                  type="button"
                  aria-describedby="starter-help"
                  onClick={() => {
                    setPrompt(starter.prompt);
                    promptField.current?.focus();
                  }}
                >
                  {starter.name} <span className="text-accent" aria-hidden="true">↖</span>
                </button>
              ))}
            </div>
          </div>
          <div className="mt-6 grid gap-5 border-t border-line pt-5 sm:grid-cols-[minmax(0,1.18fr)_minmax(0,1fr)]">
            <fieldset aria-describedby="counts-help" className="min-w-0">
              <legend className="text-base font-semibold">Player counts</legend>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {[2, 3, 4].map(count => (
                  <label key={count} className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-control border border-line bg-inset px-2 has-checked:border-accent has-checked:bg-raised has-disabled:cursor-not-allowed">
                    <input type="checkbox" name="counts" value={count} defaultChecked={count === 2} className="size-4 shrink-0 accent-accent" />
                    <span className="text-base font-medium tabular-nums">{count}<span className="sr-only"> players</span></span>
                  </label>
                ))}
              </div>
              <p id="counts-help" className="mt-2 text-sm text-muted">Choose one or more supported counts.</p>
            </fieldset>
            <div>
              <label htmlFor="variant-title" className="block text-base font-semibold">Title</label>
              <input id="variant-title" name="title" type="text" className="field mt-2 w-full" maxLength={120} autoComplete="off" required />
            </div>
          </div>
          {error && <p className="mt-5 wrap-anywhere text-danger" role="alert">{error}</p>}
          <button className="button button-primary mt-6 w-full sm:w-auto" type="submit">
            {busy ? 'Creating…' : 'Create'} <span aria-hidden="true">→</span>
          </button>
        </fieldset>
      </form>
      <aside className="min-w-0 border-t border-line pt-5 lg:border-s lg:border-t-0 lg:ps-8 lg:pt-3 xl:ps-10" aria-labelledby="workflow-title">
        <h2 id="workflow-title" className="text-xl font-semibold tracking-tight">From draft to game</h2>
        <ol className="mt-5 space-y-5">
          <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3">
            <span className="eyebrow pt-1" aria-hidden="true">01</span>
            <div><h3 className="font-semibold">Watch the build</h3><p className="mt-1 text-base text-muted">Follow the AI’s messages and tool calls as it writes and checks the rules.</p></div>
          </li>
          <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3">
            <span className="eyebrow pt-1" aria-hidden="true">02</span>
            <div><h3 className="font-semibold">Playtest and revise</h3><p className="mt-1 text-base text-muted">Try every seat on a private board and ask the AI to revise any rule.</p></div>
          </li>
          <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3">
            <span className="eyebrow pt-1" aria-hidden="true">03</span>
            <div><h3 className="font-semibold">Publish the variant</h3><p className="mt-1 text-base text-muted">Add it to the library so friends can start a room.</p></div>
          </li>
        </ol>
      </aside>
    </div>
  );
}
