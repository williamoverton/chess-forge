# Chess Forge

Prompt a chess-like game, then share a room with two to four human players. The gallery starts empty. Generating requires OpenRouter; playing an existing game does not.

## Run

Use Node.js 24 LTS (24.19 or later recommended), from the project directory:

```sh
npm ci --include=dev
test -e .env || cp .env.example .env
# Set OPENROUTER_API_KEY in .env to enable generation. It is server-only.
npm run dev
```

Open <http://127.0.0.1:8787>. `HOST` and `PORT` override the listen address. `DATA_DIR` defaults to `./data`, relative to the project directory; use an absolute path for persistent production data.

To run the production build locally, stop the development server first. Build with a scratch database, then start with your normal runtime environment:

```sh
(
    set -eu
    build_data=$(mktemp -d)
    trap 'rm -rf -- "$build_data"' EXIT
    DATA_DIR="$build_data" npm run build
) && npm start
```

Keep one serving process per data directory; start-up recovery would otherwise mark the other process's in-flight generations failed. See [production deployment](deploy/README.md) for the existing systemd and Caddy setup, backups, cutover, and rollback.

## At the table

Generate a private draft from a prompt and one or more player counts. Preview its rules and board, play all seats yourself, or tell the AI what to change. Revisions and playtests stay out of the gallery. If an edit fails, the last validated draft is kept. Only **Publish** makes a variant available for public rooms. Keep the creator browser's site storage: without its private draft credential there is no account recovery. Losing a playtest position does not lose the saved draft.

To change a published game, open it in the gallery, choose **Revise**, and give your version a new name. This opens a private draft with the original board, rules, and player counts. You can playtest it immediately or prompt the AI for changes. Publishing adds a separate variant; the original game and its rooms stay unchanged.

During generation and revisions, the creator can watch the AI's messages, reasoning text returned by the model provider, and tool calls. The provider may omit reasoning. The live feed requires the draft's private credential; it does not expose the raw durable transcript, tool arguments, or results.

Each draft pairs `game.js` with an AI-written `RULES.md` covering setup, movement, and how the game ends. The AI revises the rulebook alongside the code. Publishing snapshots both together, so editing a draft does not change the rules shown in an existing public room. Published rulebooks are downloadable at `/api/variants/<variant-id>/RULES.md`.

Pi Durable stores private conversation transcripts, tool results, and workspace checkpoints in `DATA_DIR/pi-sessions/` (SQLite). An edit forks from the last successful revision; a failed attempt is retained for diagnosis but does not become the next edit's starting point. Treat the whole data directory, including backups, as private. Server logs use the generation ID to correlate provider, tool, validation, and storage events without printing the transcript or API key.

Open a room from the gallery and share its URL on Discord. The link allows watching or claiming an open seat. Control of a claimed seat stays with that browser's private credential; clearing site storage loses the seat. The game begins when all seats fill. Drag, tap, or use the keyboard to move; if the rules require a second target, pick it to commit the whole move. There are no accounts, AI players, or chat.

After claiming a seat, you can set or change your nickname for that room. Players and spectators can see it. Use up to 32 characters: English letters (`A–Z`, `a–z`) and spaces only. Without a nickname, your seat keeps its default label.

Missed a turn? Use the room’s timeline to review an earlier board, then return to live play to move. Reviewing does not pause the game for anyone else. The activity feed below the board records whose turn it was and how the game ended. Players and spectators review positions from their own perspective, including in hidden-information variants. For rooms already underway when history was introduced, the timeline begins at the first recorded position.

An arrow points from the starting square to the destination of the move that produced the displayed position. It follows the timeline while you review. You can see your own move; other viewers see an arrow only when the movement is visible from their perspective.

Link to a game at `/variants/<id>` or invite friends directly to `/rooms/<id>`. A `/drafts/<id>` bookmark still requires the creator's browser credential. Keep the same public origin when upgrading so existing links and stored browser credentials continue to work.

## Generation and trust

Each IP address can start **5 AI runs per rolling 5 minutes** and **50 per rolling 24 hours**, counting new variants and revisions together. An accepted run counts even if generation later fails. Requests over either quota return HTTP 429 with a `Retry-After` delay covering both limits. Browsing, playing, forking, playtesting and publishing do not use this quota. People sharing a public IP share the allowance.

Before the game-writing agent starts a new variant, [Joey 1](https://openrouter.ai/baseten/joey-1) checks its title and prompt. Profanity, dark humor and fictional combat are allowed; the check targets clear abuse, explicit sexual content and real-world harm. A rejection or unavailable check stops the run and still counts toward quota. Revisions and forks are not screened.

The AI uses `deepseek/deepseek-v4.1-flash-1017` via OpenRouter at medium effort, with up to 100 model turns per request. Up to 10 different games can be generated or revised concurrently, with one active edit per draft. Set a spending cap on the OpenRouter key for a hard overall ceiling: run costs vary, and clients on different IPs have separate allowances. Prompts and tool context are sent to the model provider. Do not include secrets in prompts.

The AI edits a virtual workspace, not this checkout. See [`docs/engine.md`](docs/engine.md) for the QuickJS plug-in interface and `examples/` for authoring references, not seeded gallery entries. Rules run on the server, not in browsers. Validation checks the supported setup and move interface; it cannot prove an invented game's rules are balanced or always terminate in a winner. Browser artwork uses the local Moddable Chess catalogue; credits and upstream notices are under `public/art/`.
