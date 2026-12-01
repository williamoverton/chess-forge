export async function register() {
  // Only the dev/start launcher sets the bound hostname. Build workers can
  // import this hook, but must never recover a database used by a live server.
  if (process.env.NEXT_RUNTIME !== 'nodejs' ||
      !process.env.CHESS_FORGE_BIND_HOST ||
      process.env.NEXT_PHASE === 'phase-production-build') return;
  // SQLite is Node-only; do not load it in the Edge instrumentation bundle.
  const { recoverInterruptedGenerations } = await import('./src/db.ts');
  recoverInterruptedGenerations();
}
