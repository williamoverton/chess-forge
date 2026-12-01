# Public assets

Everything under `public/` is served directly. Never put `AGENTS.md` anywhere under `public/`; keep contributor guidance here instead. Don't add generated games, private files, or runtime data.

## Piece artwork

Chess Forge serves the vendored Moddable Chess catalogue locally. [The gallery index](../../public/art/gallery-index.json) maps stable, case-sensitive `set/key` IDs to concrete, already-colored SVGs through [the server loader](../../src/art.ts). Generated games use catalogue IDs, never asset URLs or markup. Ownership is the seat, not the artwork color. Keep the index and paths in sync and preserve [credits and notices](../../public/art/CREDITS.md) with the assets.

## Design references

Open [the design review](../../public/mockups/index.html) to compare the homepage, variant designer, and in-game screen across three self-contained prototypes. These are static comparisons; live UI belongs in [`app/`](../../app/AGENTS.md). Keep references usable without external assets.

| Direction | Visual conventions |
| --- | --- |
| [Signal Club](../../public/mockups/club.html) | Dark palette, Sora and Plex Mono, split title and knight mark, ruled library. |
| [Rulebook](../../public/mockups/book.html) | Cream folio, index and printed diagram, solid forest controls. |
| [Match Console](../../public/mockups/match.html) | Dark petrol, acid-green signal rail, Sora and Plex Mono. Keep the board as the main visual. |

The adjacent comparison images show the same three screens side by side. Preserve embedded asset notices when editing a prototype.
