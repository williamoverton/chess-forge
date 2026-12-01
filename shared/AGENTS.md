# Shared wire protocol

`protocol.ts` describes JSON crossing the server/client boundary, not internal SQLite state. Cells are zero-based row-major indices and seats are zero-based player identities. `null` is a spectator seat. Preserve optional-field and viewer-visibility semantics, and update the [plug-in contract](../docs/engine.md) and both producers and consumers when wire shapes change.
