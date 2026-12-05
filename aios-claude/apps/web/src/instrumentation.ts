/**
 * Runs once when the server starts, before it answers a request. A hosted HQ with
 * AIOS_MONGODB_URI restores its state files here, so the runtime boots with the founders'
 * channel and memory intact even on a server whose disk starts empty.
 *
 * With AIOS_ALWAYS_ON=1 the runtime is built here too, so the routines (the ledger, the
 * commitment watch, the morning digest, the sales and service watches) run and push to the
 * owner's phone without anyone opening the HUD. The launchd service sets it.
 */
export async function register(): Promise<void> {
  // The positive check lets Next drop this branch from the edge compile; an early return does not,
  // and the edge bundle then tries to resolve mongodb's Node-only imports.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    if (process.env.AIOS_MONGODB_URI) {
      const { startStateSync } = await import('./server/state-sync');
      await startStateSync();
    } else if (process.env.AIOS_HOSTED === '1' && process.env.AIOS_PERSISTENT_DISK !== '1') {
      console.error('[aios] Connect durable storage before using the hosted workspace. Health checks and authenticated API calls will return 503.');
    }
    if (process.env.AIOS_ALWAYS_ON === '1') {
      const { getRuntime } = await import('./server/runtime');
      const aios = getRuntime();
      const push = aios.notifier.describe().map((c) => c.label);
      console.log(`[aios] always on: routines run with no HUD open${push.length ? `; pushes via ${push.join(', ')}` : '; no push channel configured'}`);
    }
  }
}
