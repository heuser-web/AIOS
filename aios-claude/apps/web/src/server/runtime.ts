import { createRuntime, type AiosRuntime } from '@aios/agents';
import { findRepoRoot } from '@aios/portfolio';
import { stateDatabase, storageReady } from './state-sync';
import { databaseTeamOps, followTeam } from './team-database';

const holder = globalThis as typeof globalThis & {
  __aiosRuntime?: AiosRuntime;
  /** The `createRuntime` that built the live runtime; a different one means the agents code was hot-reloaded. */
  __aiosRuntimeFactory?: typeof createRuntime;
  /** Open SSE streams (owned by the events route); closing them makes every HUD reconnect. */
  __aiosStreams?: Set<() => void>;
  __aiosTeamFollow?: () => void;
};

/**
 * One runtime per server process. It lives on globalThis because Next re-evaluates
 * modules on hot reload; a second runtime would double every routine and lose
 * pending approvals.
 *
 * In development a hot reload of the agents package would otherwise leave this process
 * answering with stale code (an old grammar, an old orchestrator) until someone restarts
 * it by hand. When the factory identity changes, the stale runtime is retired: every push
 * stream is closed so each HUD reconnects, receives a new bootId and voids its approval
 * cards, exactly the handshake the client already performs after a real restart.
 */
export function getRuntime(): AiosRuntime {
  if (holder.__aiosRuntime && holder.__aiosRuntimeFactory !== createRuntime && process.env.NODE_ENV !== 'production') {
    const stale = holder.__aiosRuntime;
    holder.__aiosRuntime = undefined;
    // An always-on scheduler keeps its timers alive: stop them, or every reload adds a second brainstem.
    stale.scheduler.dispose();
    holder.__aiosTeamFollow?.();
    for (const close of [...(holder.__aiosStreams ?? [])]) close();
    console.log(`[aios] agents code changed — runtime ${stale.bootId} retired; rebuilding on this request`);
  }
  if (!holder.__aiosRuntime) {
    // AIOS_DATA_DIR keeps verification runs (npm run e2e) out of your real .aios state.
    const dataDir = process.env.AIOS_DATA_DIR;
    const db = stateDatabase();
    holder.__aiosRuntime = createRuntime({
      repoRoot: findRepoRoot(process.cwd()), ...(dataDir ? { dataDir } : {}), hosted: process.env.AIOS_HOSTED === '1',
      durability: storageReady,
      ...(db ? { teamOpsFactory: (store) => databaseTeamOps(store, db) } : {}),
    });
    if (db && holder.__aiosRuntime.team) holder.__aiosTeamFollow = followTeam(holder.__aiosRuntime.team, db);
    holder.__aiosRuntimeFactory = createRuntime;
  }
  return holder.__aiosRuntime;
}

/** The runtime once its first GitHub read is folded into memory (capped, so a slow GitHub never blocks a command). */
export async function readyRuntime(maxWaitMs = 8_000): Promise<AiosRuntime> {
  const aios = getRuntime();
  await Promise.race([aios.ready, new Promise((resolve) => setTimeout(resolve, maxWaitMs))]);
  return aios;
}
