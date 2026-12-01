# Variant Forge

Prompt a chess-like game, then share a room with two to four human players. The gallery starts empty. Generating requires OpenRouter; playing an existing game does not.

## Run

Use Node.js 24 LTS (24.19 or later recommended), from the project directory:

```sh
npm ci
cp .env.example .env
# Set OPENROUTER_API_KEY in .env; never put it in public/ or the browser.
npm run build
npm start
```

Open http://localhost:8787. On `hosty`, Caddy currently serves a static holding page. When deploying the game, replace only the chess site block with:

```caddyfile
chess.overton.engineering {
    reverse_proxy 127.0.0.1:8787
}
```

Run as an unprivileged user with write access to `DATA_DIR` (default `./data`). Keep `public/`, the source, dependencies, and the agent's documentation and examples available read-only. Forward only the HTTP service, never the project directory. Keep a single Node process. For a simple consistent backup, stop it and copy the data directory including any SQLite WAL files. A restart preserves rooms, seats and published variants; an interrupted generation is marked failed.

## At the table

Generate from a prompt and one or more player counts. A supplied title is kept. Completed variants publish automatically; failed attempts never enter the gallery. Open a room from the gallery and share its URL on Discord. The link allows watching or claiming an open seat. Control of a claimed seat stays with that browser's private credential; clearing site storage loses the seat. The game begins when all seats fill. Drag or tap to move; if the rules require a second target, pick it to commit the whole move. There are no accounts, AI players, or chat.

## Generation and trust

Pi uses `deepseek/deepseek-v4.1-flash-1017` via OpenRouter at medium effort, with up to 50 model turns per request. Set your spending cap on the OpenRouter key: anyone reaching the site can spend it. The server admits one generation at a time; it does not track IP addresses for quotas. Prompts and tool context are sent to the model provider. Do not include secrets in prompts.

Pi edits a virtual workspace, not this checkout. See `docs/engine.md` for the QuickJS plugin interface and `examples/` for authoring references, not seeded gallery entries. Rules run on the server, not in browsers. Validation checks the supported setup and move interface; it cannot prove an invented game's rules are balanced or always terminate in a winner. Browser artwork uses the local Moddable Chess catalogue; credits and upstream notices are under `public/art/`.
