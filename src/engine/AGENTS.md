# Game plug-in sandbox

- Run generated JavaScript only inside QuickJS/Wasm in the worker. The host worker is trusted Node code; the guest has no host APIs and gets a fresh context per call. Preserve memory, execution, output, and queue limits.
- Use the checked JSON boundary for data crossing out of the guest. Do not invoke guest serializers or coerce guest objects on the host. Keep generated failure details out of public room errors and server logs.
- Validate determinism, views, and turn flow for every supported player count. Validation samples play; don't treat it as a correctness proof. Keep the [plug-in contract](../../docs/engine.md), [reference examples](../../examples/AGENTS.md), and [protocol](../../shared/AGENTS.md) aligned with contract changes.
