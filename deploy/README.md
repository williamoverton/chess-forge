# Deploying Chess Forge

Run one self-hosted Next.js process on Node 24 LTS behind Caddy. The product name changes, but `hosty` keeps its existing operational names and paths:

| Purpose | Existing location |
| --- | --- |
| Public origin | `https://chess.overton.engineering` |
| systemd unit and service account | `variant-forge.service`, `variant-forge:variant-forge` |
| Versioned releases and pinned Node | `/opt/apps/custom-chess/` |
| Release selector | `/etc/systemd/system/variant-forge.service.d/release.conf` |
| Runtime environment file | `/etc/variant-forge/service.env` |
| Persistent data (`DATA_DIR`) | `/var/lib/variant-forge` |
| Loopback HTTP listener | `127.0.0.1:8787` |

Use the existing environment file and account. Keep `OPENROUTER_API_KEY` server-only in that file, with mode `0600` and owned by root. If the file overrides `DATA_DIR`, preserve its existing absolute location and the service account's write access there rather than switching to a new empty directory. Never use a release directory for persistent data.

## Build a release

Stage the selected revision as a fresh directory under `/opt/apps/custom-chess/` while the current release is serving. Build from that directory with the host's pinned Node 24 on `PATH`. Keep the release, `.next`, `node_modules`, `public/`, `docs/`, and `examples/` readable by the service account; do not copy the live data or source the service environment into the build.

```sh
(
    set -eu
    export PATH="/opt/apps/custom-chess/node-v24.23.0-linux-x64/bin:$PATH"
    build_data=$(mktemp -d)
    trap 'rm -rf -- "$build_data"' EXIT
    npm ci --include=dev
    DATA_DIR="$build_data" npm run build
)
```

The TypeScript and Tailwind build requires development dependencies even when the target is production. Do not use `npm ci --omit=dev` to prepare a release. Use the same isolated setting for production verification before cutover. `npm start` runs the built app; the systemd unit invokes the same launcher directly with the pinned Node binary. On a host with a different pinned Node installation, use the same Node 24 install in the unit and at build time.

## Cut over an existing host

1. Record the active release directory and preserve the installed unit and its drop-ins for rollback. `systemctl show variant-forge.service -p FragmentPath -p DropInPaths -p WorkingDirectory` identifies them without dumping secrets.
2. Schedule a maintenance window. Prevent new generation and revision requests, then let active requests finish before stopping the old process. As the service account, the pinned Node can check the default data location without modifying it:

   ```sh
   sudo -u variant-forge /opt/apps/custom-chess/node-v24.23.0-linux-x64/bin/node \
       -e 'const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(process.argv[1], { readOnly: true }); console.log(db.prepare("SELECT count(*) AS running FROM generations WHERE status = ?").get("running").running);' \
       /var/lib/variant-forge/forge.sqlite
   ```

3. Stop `variant-forge.service`. Take a private backup of the **whole** persistent data directory while it is stopped, including `forge.sqlite`, any SQLite WAL/sidecar files, and `pi-sessions/`. Preserve ownership and permissions. Back up the root-owned runtime environment separately. Do not copy just `forge.sqlite` from a running service.
4. Update the existing unit from [`variant-forge.service`](variant-forge.service), preserving host-specific settings. Set the `release.conf` drop-in's `[Service]` setting `WorkingDirectory=/opt/apps/custom-chess/<built-release>` to the prepared directory. Check that no old `ExecStart` or working-directory override remains. Then run `sudo systemctl daemon-reload` and `sudo systemctl start variant-forge.service`.
5. Apply the `reverse_proxy` settings in [`Caddyfile`](Caddyfile) to this site, validate the full Caddy config, and reload Caddy. The quota relies on Caddy overwriting the client-address header with the actual peer IP and on Node listening only on loopback. Do not pass a caller-supplied address through. Without the trusted address, AI requests share one fallback allowance. If a CDN is placed in front of Caddy, clients behind that CDN will share its egress addresses. Proxy the whole origin to Node, preserve the host and scheme, and allow generation event streams without buffering.
6. Check `systemctl is-active variant-forge.service` and `journalctl -u variant-forge.service`. Confirm the public homepage, `GET /api/variants`, and a known published variant link before ending maintenance. Do not create production test games or generations to check a release.

## Restart, backup, and rollback

- Keep only one serving process per `DATA_DIR`. Initializing the schema is separate from recovery. On startup, the serving process marks interrupted generations failed once; a build does not recover them. Completed drafts, published variants, rooms, history, and seat credentials remain in place. The last validated draft remains available if a revision was interrupted.
- For a routine restart, first allow generations and revisions to finish. For a cold backup, stop the service, copy the full directory as above, and start it again. Treat every copy as private: it includes durable AI transcripts and workspace checkpoints.
- For rollback, stop the new service, restore the previous release selector and launch command (the previous release may not support the Next launcher), reload systemd, and start the old service. Keep the current data if the previous release can read it. If a snapshot restore is necessary, first save the current data separately and get approval: restoring the snapshot discards changes made after it. Never run old and new processes against the same database at once.
- Keep the public origin unchanged. Existing `/variants/<id>`, `/rooms/<id>`, and `/drafts/<id>` bookmarks retain their meaning; seat and draft credentials live in browser storage for that origin, not in the release files.
