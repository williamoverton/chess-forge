# Room UI

- Restore the browser's seat credential before requesting viewer-specific positions. An anonymous viewer is a spectator, not the active seat.
- Keep historical selection independent from live polling: new moves must not pull someone out of an old position. Suppress move input while reviewing and offer a clear return to live play. Do not show a newer or older position in place of one still loading.
- Render only move arrows the server has released for the current viewer. Origin indices refer to the preceding board; its dimensions can differ.
- See [room server conventions](../../src/AGENTS.md) and the [wire protocol](../../shared/AGENTS.md) for revision and history semantics.
