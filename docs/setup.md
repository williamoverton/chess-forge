# Run Chess Forge

## Local development

Use Node.js 24 LTS (24.19 or later recommended). From the project directory:

```sh
npm ci --include=dev
test -e .env || cp .env.example .env
npm run dev
```

Open <http://127.0.0.1:8787>. A fresh install has an empty gallery: the example scripts are authoring references, not seeded variants. To create or revise games, set `OPENROUTER_API_KEY` in `.env` and restart. Keep the key server-only. Playing published variants does not require the key. See [generation and trust](generation.md) before opening a server to the public.

`HOST` and `PORT` override the listen address. `DATA_DIR` defaults to `./data`, relative to the project directory. For a custom location, use an absolute path outside the checkout and release directories so private data doesn't end up in source control or build artifacts.

## Local production build

Stop the development server first. Build against a scratch database, then start with your normal runtime environment:

```sh
(
    set -eu
    build_data=$(mktemp -d)
    trap 'rm -rf -- "$build_data"' EXIT
    DATA_DIR="$build_data" npm run build
) && npm start
```

## Self-hosting

See the [deployment guide](../deploy/README.md) for the systemd and Caddy setup, backups, cutover, and rollback. Run only one serving process per data directory: startup recovery otherwise marks the other process's in-flight generations as failed. Keep the data directory and backups private.

See [playing and publishing](playing.md) for room links, private drafts, and browser credentials.
