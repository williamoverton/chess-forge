# Piece artwork

Chess Forge serves the vendored Moddable Chess catalogue locally. [The gallery index](gallery-index.json) maps stable, case-sensitive `set/key` IDs to concrete, already-colored SVGs through [the server loader](../../src/art.ts). Generated games use catalogue IDs, never asset URLs or markup. Ownership is the seat, not the artwork color. Keep the index and paths in sync and preserve [credits and notices](CREDITS.md) with the assets.
