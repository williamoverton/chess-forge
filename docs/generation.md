# Generation and trust

## What runs where

The AI edits a virtual workspace and writes `game.js` and `RULES.md`; it cannot edit this checkout. The submitted plug-in runs inside a server-side QuickJS sandbox. Validation checks the opening and samples a line of play for every requested player count; it does not prove the rules are balanced, that every special move works, or that play always terminates. See the [plug-in contract](engine.md) and [reference examples](../examples/).

The author uses `deepseek/deepseek-v4.1-flash-1017` via OpenRouter at medium reasoning effort, with up to 100 model turns per run. Up to 10 different drafts can be generated or revised concurrently, with one active edit per draft. Prompts and tool context go to the model provider; don't put secrets in prompts.

## Abuse and spending controls

Each IP address can start 5 runs per rolling 5 minutes and 50 per rolling 24 hours, counting new variants and revisions together. Accepted runs count even if they fail. A request over quota returns HTTP 429 and a `Retry-After` delay that accounts for both limits. Browsing, playing, forking, playtesting, and publishing do not count. People sharing a public IP share its allowance. Configure the [trusted loopback proxy](../deploy/README.md#cut-over-an-existing-host) before relying on per-IP limits. Set a spending cap on the server's OpenRouter key for an overall ceiling; per-IP quotas aren't a budget.

Before a new game reaches the author, [Joey 1](https://openrouter.ai/baseten/joey-1) screens its title and prompt. Profanity, dark humor, and fictional combat are allowed; the check targets clear abuse, explicit sexual content, and real-world harm. A rejection or unavailable check stops the run and still counts toward quota. Revisions and forks aren't screened.

## Activity, storage, and diagnostics

The private creator feed shows filtered designer notes, tool actions, and eligible reasoning text when the provider sends it. It requires the draft credential and isn't the raw durable transcript: tool arguments, results, workspace contents, and opaque reasoning are not feed payloads.

The credential-protected draft status includes the latest AI run's prompt when recorded, even if the run fails. That prompt is separate from the last validated draft and is not included in public variant responses.

Pi Durable stores private transcripts, tool results, and workspace checkpoints in SQLite under `DATA_DIR/pi-sessions/`. A revision starts from the last successful revision; a failed attempt is retained for diagnosis but does not become a future starting point. Treat the entire data directory and every backup as private. Use the generation ID to correlate provider, tool, validation, and storage records in server logs without printing transcripts or API keys.
