# Next.js app

- Prefer App Router server pages for public reads and the page shell. Use client components for interactions, browser storage, and the authenticated polling or streaming that depends on it. Never import server modules into client components.
- Use [global theme and shared controls](globals.css) for color, type, focus, and common controls; use CSS modules for page or component layout that doesn't belong in the theme. Sora is body type, Chakra Petch is display type, and IBM Plex Mono is for compact game metadata. Keep the board the focal point of play screens and reserve the accent for actions or status that needs attention.
- Preserve mobile layouts and visible keyboard focus. Keep player-facing copy about the **AI** and the game, not internal SDK names.
- See [board and shared UI](components/AGENTS.md), [room UI](rooms/AGENTS.md), [variant designer](designer/AGENTS.md), [draft workspace](drafts/AGENTS.md), [public variants](variants/AGENTS.md), [browser helpers](lib/AGENTS.md), and [HTTP endpoints](api/AGENTS.md). [Mockups](../docs/public-assets/AGENTS.md#design-references) are design references, not runtime code.
