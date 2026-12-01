# Server services

- `db.ts` owns schema and storage. Keep migrations additive for installed databases. Rows from before draft credentials are not privately recoverable; published descendants remain public. Initialize storage on demand and recover interrupted generations only at serving startup, never at import or build time.
- `generations.ts` owns admission, revision and publication. Count accepted AI runs, not browsing or playtesting. Keep the last validated files authoritative until a newer pair is validated and saved. `playtest.ts` keeps transient playtest positions separate from saved drafts.
- `rooms.ts` verifies the caller, current revision, turn, and legal move ID before applying a move. Commit gameplay and history together; cache only viewer-specific projections. Never fall back to exposing hidden state when a historical projection fails or a move isn't visible.
- See [agent](agent/AGENTS.md) and [sandbox](engine/AGENTS.md) for the two execution boundaries, and [wire protocol](../shared/AGENTS.md) for public shapes.
