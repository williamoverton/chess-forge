# Shared game UI

- `Board` renders a projected board and supplied move list; it doesn't know chess rules. Keep drag, tap, and keyboard interactions equivalent, including secondary targets and ambiguous moves. Reset stale selection on revision changes without throwing away keyboard focus. Use piece labels for accessibility even if artwork fails to load.
- `Rules` renders player-facing Markdown with known elements only. Never treat generated markup, image URLs, or link destinations as trusted UI.
- `FeaturedOpening` is a public preview, not an active room. Keep failures isolated from the library.
