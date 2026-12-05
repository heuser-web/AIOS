import { localDate, type PortfolioService } from '@aios/portfolio';
import type { CommitmentStore } from './commitments';
import { spokenDue } from './due';
import type { DossierStore } from './dossier-store';
import { DOSSIERS_WRITTEN, dossierFor } from './dossiers';
import { digest, gatherInsight, ventureIds, type InsightDeps } from './insight';
import type { RoutineDefinition, RoutineInterrupt } from './routines';

export interface InsightRoutineDeps extends InsightDeps {
  portfolio: PortfolioService;
  commitments?: CommitmentStore;
  dossiers?: DossierStore;
  callsign: string;
  /** Whose promises and digest these are: the Mac's local founder; null on a shared server. */
  owner: string | null;
  /** Local hour (0–23) the morning digest goes out; default 8. */
  digestHour?: number;
  now?: () => number;
}

/** AIOS_DIGEST_AT ("08:00", "7", "off") → an hour, or null for no digest. */
export function parseDigestHour(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return 8;
  if (/^(?:off|none|no)$/i.test(raw.trim())) return null;
  const hour = Number(/^(\d{1,2})/.exec(raw.trim())?.[1]);
  return Number.isFinite(hour) && hour >= 0 && hour <= 23 ? hour : 8;
}

function lowerFirst(text: string): string {
  return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

/** ISO-ish week number, for "once a week" interrupt keys. */
function weekKey(at: number): string {
  const d = new Date(at);
  const start = new Date(d.getFullYear(), 0, 1);
  return `${d.getFullYear()}-w${Math.ceil(((d.getTime() - start.getTime()) / 86_400_000 + start.getDay() + 1) / 7)}`;
}

/**
 * The routines that give AIOS a memory of time and a voice when nobody is looking:
 * the ledger (a reading every 30 minutes), the commitment watch (overdue promises), the morning
 * digest, and the dossier watch (a profile written long ago is flagged for a refresh).
 */
export function insightRoutines(deps: InsightRoutineDeps): RoutineDefinition[] {
  const now = () => deps.now?.() ?? Date.now();
  const names = (id: string) => deps.portfolio.project(id)?.name ?? deps.config.team?.members.find((m) => m.id === id)?.name ?? id;
  const routines: RoutineDefinition[] = [
    {
      id: 'ledger', title: 'Ledger', lobe: 'memory', intervalMs: 30 * 60_000, initialDelayMs: 20_000,
      description: 'Records the numbers that decide the company every 30 minutes — conversations, outreach, pilots, commits, Claude sessions, meetings, each founder’s week — one row per day.',
      run: async () => {
        const snapshot = await deps.portfolio.snapshot();
        const insight = await gatherInsight(deps, snapshot, { owner: deps.owner, record: true, now: now() });
        const s = insight.trends.sales;
        return {
          status: 'ok',
          summary: `${insight.trends.days} day${insight.trends.days === 1 ? '' : 's'} recorded${s ? ` · ${s.total}/${s.target} conversations` : ''}${insight.trends.code[0]?.commits7d !== null && insight.trends.code[0] ? ` · ${insight.trends.code[0].commits7d} commits this week` : ''}`,
          interrupts: [],
        };
      },
    },
  ];

  const store = deps.commitments;
  if (store) {
    routines.push({
      id: 'commitment-watch', title: 'Commitment watch', lobe: 'orchestrator', intervalMs: 30 * 60_000, initialDelayMs: 30_000,
      description: 'Checks your promises every 30 minutes: due-today in the morning, overdue once a day until done or dropped.',
      run: async () => {
        store.expire();
        const at = new Date(now());
        const today = localDate(at);
        // Daily touch quotas settle themselves (sell-watch): missed ones are not "overdue promises".
        const overdue = store.overdue(deps.owner, today).filter((c) => c.source !== 'quota');
        const dueToday = store.dueToday(deps.owner, today);
        const interrupts: RoutineInterrupt[] = overdue.slice(0, 3).map((c) => ({
          key: `overdue-${c.id}-${today}`,
          text: `${deps.callsign}, you said you'd ${lowerFirst(c.text)} by ${spokenDue(c.due ?? today, at)}. It's still open.`,
          publicText: 'A promise you made in AIOS is overdue.',
          severity: 'warn',
          lobe: 'orchestrator',
          push: { kind: 'interrupt', title: 'Overdue' },
        }));
        if (at.getHours() >= 9) {
          interrupts.push(...dueToday.slice(0, 2).map((c): RoutineInterrupt => ({
            key: `due-${c.id}-${today}`,
            text: `Due today, ${deps.callsign}: ${lowerFirst(c.text)}.`,
            publicText: 'A promise you made in AIOS is due today.',
            severity: 'info',
            lobe: 'orchestrator',
          })));
        }
        return {
          status: overdue.length ? 'warn' : 'ok',
          summary: `${store.list({ owner: deps.owner, kind: 'promise' }).length} open promises · ${overdue.length} overdue · ${dueToday.length} due today`,
          interrupts,
        };
      },
    });
  }

  if (deps.digestHour !== undefined && deps.digestHour !== null) {
    const hour = deps.digestHour;
    routines.push({
      id: 'daily-digest', title: 'Morning digest', lobe: 'operations', intervalMs: 10 * 60_000, initialDelayMs: 40_000,
      description: `Sends the morning digest at ${hour}:00 (once a day; a server that starts later sends it before 6pm) to your push channels and the HUD.`,
      run: async () => {
        const at = new Date(now());
        if (at.getHours() < hour || at.getHours() >= 18) return { status: 'ok', summary: `Next digest at ${hour}:00`, interrupts: [] };
        const snapshot = await deps.portfolio.snapshot();
        const insight = await gatherInsight(deps, snapshot, { owner: deps.owner, record: true, now: now() });
        const d = digest(insight, names, { me: deps.owner });
        const first = d.text.split('\n')[0]?.replace(/^•\s*/, '') ?? '';
        return {
          status: 'ok',
          summary: `Digest ready for ${insight.today}`,
          interrupts: [{
            key: `digest-${insight.today}`,
            text: `Morning digest, ${deps.callsign}: ${first}. The rest is on your phone and in the brief.`,
            publicText: d.publicText,
            severity: 'info',
            lobe: 'operations',
            push: { kind: 'digest', title: d.title, text: d.text, publicText: d.publicText },
          }],
        };
      },
    });
  }

  const dossiers = deps.dossiers;
  routines.push({
    id: 'dossier-watch', title: 'Dossier watch', lobe: 'memory', intervalMs: 6 * 60 * 60_000, initialDelayMs: 60_000,
    description: 'Flags a venture profile the model reasons from once it is two weeks old, once a week, until it is refreshed.',
    run: async () => {
      const at = now();
      const snapshot = await deps.portfolio.snapshot();
      const interrupts: RoutineInterrupt[] = [];
      const ages: string[] = [];
      for (const id of ventureIds(deps.config, snapshot)) {
        if (!dossierFor(id)) continue;
        const updated = dossiers?.get(id)?.updatedAt ?? new Date(`${DOSSIERS_WRITTEN}T12:00:00`).getTime();
        const days = Math.floor((at - updated) / 86_400_000);
        ages.push(`${names(id)} ${days}d`);
        if (days >= 14) {
          interrupts.push({
            key: `dossier-stale-${id}-${weekKey(at)}`,
            text: `${deps.callsign}, the ${names(id)} profile I reason from is ${days} days old. Say “refresh the ${names(id)} profile” and I'll draft today's version for you to approve.`,
            severity: 'info',
            lobe: 'memory',
          });
        }
      }
      return { status: interrupts.length ? 'warn' : 'ok', summary: ages.length ? `Profile age: ${ages.join(', ')}` : 'No dossiers for the active ventures', interrupts };
    },
  });
  return routines;
}
