# HTTP boundary

The catch-all route dispatches the existing public API on Node. Keep HTTP parsing, request limits, same-origin checks, bearer handling, and safe error responses at the boundary; keep game and draft rules in `src/`. Private responses must not be shared-cacheable, and long-lived activity streams must not be buffered.

Same-origin checks do not authenticate callers. Only trust client forwarding headers under the loopback/Caddy contract in the [deployment guide](../../deploy/README.md#cut-over-an-existing-host). Caddy must replace the incoming address header, not pass on client-supplied values.
