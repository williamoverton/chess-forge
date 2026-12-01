# Deployment

Use the [operator runbook](README.md) for release, restart, backup, and rollback. Keep service configuration and runtime data separate from the release, keep Node on loopback behind Caddy, and preserve the public origin for browser credentials. Build against scratch data, never the live database.
