# Chess Forge contributor guide

Chess Forge is a self-hosted Next.js app for AI-authored board games played by two to four humans. See the nearest `AGENTS.md` for local conventions.

## Shared constraints

- Keep the server authoritative for rules, turns, and credentials. Render only the board and moves the server projects for the current viewer. Never send hidden state, draft/seat tokens, generated code, raw agent transcripts, or provider secrets in public payloads.
- Treat generated plug-ins, prompts, model output, and user-provided text as untrusted. Execute plug-ins only through the isolated engine; do not interpret generated markup as UI.
- Keep draft revisions private and published versions immutable. Preserve existing links and persistent data; don't use live data for builds or experiments. Run only one serving process per `DATA_DIR`.
- Keep code comments for local invariants and surprising constraints. Put conventions and cross-file rationale in the nearest guide, not a chronology in source comments.
- Keep the root README about playing and creating games. Put commands, operational details, and interfaces in scoped docs.
- Never put `AGENTS.md` under `public/`; everything there is served directly. Keep that guidance in the [public assets guide](docs/public-assets/AGENTS.md).

## Find the right guide

| Task | Start here |
| --- | --- |
| Run locally or operate an instance | [Setup](docs/setup.md), [deployment](deploy/README.md) |
| Change pages, styles, or board interactions | [App](app/AGENTS.md), [components](app/components/AGENTS.md), [mockups](docs/public-assets/AGENTS.md#design-references) |
| Change a room, move, or history | [Room UI](app/rooms/AGENTS.md), [server](src/AGENTS.md), [protocol](shared/AGENTS.md) |
| Change the draft, publication, or revision flow | [Draft UI](app/drafts/AGENTS.md), [variant UI](app/variants/AGENTS.md), [generation and trust](docs/generation.md) |
| Change HTTP or browser credentials | [API](app/api/AGENTS.md), [browser helpers](app/lib/AGENTS.md) |
| Change the AI prompt, tools, or persistence | [Authoring agent](src/agent/AGENTS.md), [generation and trust](docs/generation.md) |
| Author a variant or change the game interface | [Plug-in contract](docs/engine.md), [engine](src/engine/AGENTS.md), [examples](examples/AGENTS.md) |
| Change piece artwork | [Art catalogue](docs/public-assets/AGENTS.md#piece-artwork) |
| Document player-facing behavior | [Playing and publishing](docs/playing.md) |
