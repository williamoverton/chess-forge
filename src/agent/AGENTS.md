# Game authoring agent

- `generate.ts` defines the author brief and tools. Implement explicit mechanics exactly; invent where the brief leaves room. Check unusual moves by applying them and inspecting the result. Submit `game.js` and `RULES.md` together, validating every requested player count.
- `workspace.ts` loads trusted [engine docs](../../docs/engine.md) and [reference scripts](../../examples/AGENTS.md). Model-supplied paths resolve only in the virtual workspace, never in the host filesystem.
- `durable.ts` forks from the last accepted attempt. Keep rejected attempts for private diagnostics, not as revision bases. Keep feed payloads bounded and filtered; raw prompts, tool results, checkpoint files, and opaque reasoning belong to the private run, not the feed or server logs.
- Preserve the configured native medium effort for the chosen OpenRouter model. The pi-ai catalogue's native-medium mapping needs an explicit override; don't silently substitute a different effort or model.
- See [generation and trust](../../docs/generation.md) for operator-facing limits and data handling.
