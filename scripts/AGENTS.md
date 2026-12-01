# Runtime launcher

`next.mjs` loads environment values and delegates `dev` and `start` to the stock Next CLI. The loopback defaults (`127.0.0.1:8787`) are part of the [deployment contract](../deploy/README.md); the launcher marks the actual bind host for startup recovery and trusted-proxy checks. Builds intentionally do not run through it.
