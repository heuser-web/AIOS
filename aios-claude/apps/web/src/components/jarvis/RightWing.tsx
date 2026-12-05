'use client';

import { useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { ApprovalCard } from '@aios/agents/events';
import { EMPTY, setJarvis, useJarvisStore } from '@/lib/jarvis/store';
import { ArtifactViewer, ARTIFACT_ICON } from './ArtifactViewer';
import { Database, Lock, Mic, ShieldAlert, Terminal } from './icons';
import { ProjectInspector } from './ProjectInspector';
import { Kbd, Panel, useController, useRenderCount } from './ui';

function Countdown({ until }: { until: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const tick = () => {
      const left = Math.max(0, until - Date.now());
      const m = Math.floor(left / 60_000);
      const s = Math.floor((left % 60_000) / 1000);
      if (ref.current) {
        ref.current.textContent = `${m}:${String(s).padStart(2, '0')}`;
        // Written to the DOM, not state: the countdown must never re-render the gate card.
        ref.current.classList.toggle('is-urgent', left > 0 && left < 60_000);
        ref.current.classList.toggle('is-expired', left === 0);
      }
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [until]);
  return <span ref={ref} className="mono" />;
}

export function ApprovalGate() {
  const controller = useController();
  const cards = useJarvisStore((s) => s.pendingApprovals);
  const focusedId = useJarvisStore((s) => s.focusedApprovalId);
  const projects = useJarvisStore((s) => s.portfolio?.projects ?? EMPTY);
  const card: ApprovalCard | undefined = cards.find((c) => c.id === focusedId) ?? cards[0];
  const project = card?.project ? projects.find((p) => p.id === card.project)?.name ?? card.project : null;
  return (
    <AnimatePresence>
      {card && (
        <motion.section
          key={card.id}
          className="gate-card"
          role="alertdialog"
          aria-modal="false"
          aria-labelledby="gate-title"
          aria-describedby="gate-effects"
          initial={{ opacity: 0, y: -14, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -10, scale: 0.98 }}
          transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}
        >
          <header className="gate-head">
            <ShieldAlert size={15} aria-hidden />
            <span>AUTHORIZATION REQUIRED</span>
            <span className={`risk risk-${card.risk}`}>{card.risk} risk</span>
            <span className="gate-expiry" title="This card expires; decisions are single-use">
              <Countdown until={card.expiresAt} />
            </span>
          </header>
          <h3 id="gate-title" className="gate-title">
            {card.title}
            {project && <span className="gate-project"> · {project}</span>}
          </h3>
          <ul id="gate-effects" className="gate-effects">
            {card.effects.map((effect) => (
              <li key={effect}>{effect}</li>
            ))}
          </ul>
          <div className="gate-binding" title="Your decision is bound to exactly this tool and these arguments">
            <Lock size={11} aria-hidden /> {card.tool} · sha256 {card.argsHash.slice(0, 12)}…
          </div>
          <div className="gate-actions">
            <button type="button" className="authorize" onClick={() => void controller?.decide(card, 'approve', 'click')}>
              AUTHORIZE
            </button>
            <button type="button" className="deny" onClick={() => void controller?.decide(card, 'deny', 'click')}>
              DENY
            </button>
          </div>
          <p className="gate-voice">
            <Mic size={11} aria-hidden /> Hold <Kbd>Space</Kbd> and say “{card.voicePhrase}”
          </p>
          {cards.length > 1 && (
            <div className="gate-more">
              {cards.map((c, i) => (
                <button key={c.id} type="button" className={c.id === card.id ? 'is-on' : ''} onClick={() => setJarvis({ focusedApprovalId: c.id })}>
                  {i + 1}
                </button>
              ))}
              <span>{cards.length} pending</span>
            </div>
          )}
        </motion.section>
      )}
    </AnimatePresence>
  );
}

export function MemorySynapses() {
  const recall = useJarvisStore((s) => s.memoryHits);
  const selected = useJarvisStore((s) => s.selectedMemory?.id ?? null);
  return (
    <Panel id="synapses" title="Memory synapses" icon={<Database size={13} aria-hidden />} actions={recall ? <span className="mono muted">{recall.hits.length} recalled</span> : undefined} className="synapses">
      {!recall ? (
        <p className="empty-state">Retrieved memories appear here. Each one lights its node in the temporal core — click one to find it in the brain.</p>
      ) : (
        <>
          <p className="recall-query">
            “{recall.query.slice(0, 90)}” <span className="mono muted">{recall.embedder}</span>
          </p>
          <ul className="hits">
            {recall.hits.map((hit) => (
              <li key={hit.id}>
                <button type="button" className={`hit${selected === hit.id ? ' is-on' : ''}`} onClick={() => setJarvis({ selectedMemory: selected === hit.id ? null : { id: hit.id, tier: hit.tier } })}>
                  <span className="hit-bar" style={{ width: `${Math.round(hit.relevance * 100)}%` }} aria-hidden />
                  <span className={`tier-chip tier-${hit.tier}`}>{hit.tier}</span>
                  <span className="hit-text">{hit.title ? <strong>{hit.title}. </strong> : null}{hit.text}</span>
                  <span className="hit-meta mono">
                    BM25 #{hit.ranks.keyword ?? '—'} · VEC #{hit.ranks.vector ?? '—'}
                    {hit.verified === true ? ' · ✓ source' : hit.verified === false ? ' · source changed' : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

/** "Env drift — AutoInherit" → "Env drift"; "AutoInherit — npm run test:unit" → "npm run test:unit". */
function shortTitle(title: string, kind: string, projectNames: readonly string[]): string {
  const parts = title.split(/\s+[—·]\s+/).map((p) => p.trim()).filter(Boolean);
  const pick = parts.find((p) => !projectNames.some((name) => p.startsWith(name))) ?? parts[0] ?? kind;
  return pick.length > 22 ? `${pick.slice(0, 21)}…` : pick;
}

export function Telemetry() {
  const artifacts = useJarvisStore((s) => s.artifacts);
  const activeId = useJarvisStore((s) => s.activeArtifactId);
  const portfolio = useJarvisStore((s) => s.portfolio);
  // Derived outside the selector: a fresh array per read would loop the store (React #185).
  const projectNames = useMemo(() => portfolio?.projects.map((p) => p.name) ?? [], [portfolio]);
  const active = artifacts.find((a) => a.id === activeId) ?? artifacts[0];
  return (
    <Panel id="telemetry" title="Telemetry" icon={<Terminal size={13} aria-hidden />} className="telemetry">
      {artifacts.length === 0 ? (
        <p className="empty-state">Diffs, test logs, tables and citations land here — J.A.R.V.I.S. only speaks the summary.</p>
      ) : (
        <>
          <div className="artifact-tabs" role="tablist" aria-label="Artifacts">
            {artifacts.slice(0, 6).map((a) => {
              const Icon = ARTIFACT_ICON[a.kind];
              return (
                <button key={a.id} type="button" role="tab" aria-selected={a.id === active?.id} className={a.id === active?.id ? 'is-on' : ''} onClick={() => setJarvis({ activeArtifactId: a.id })} title={a.title}>
                  <Icon size={11} aria-hidden /> {shortTitle(a.title, a.kind, projectNames)}
                </button>
              );
            })}
            {artifacts.length > 6 && (
              <select
                className="artifact-more"
                aria-label={`${artifacts.length - 6} older artifacts`}
                value={artifacts.slice(6).some((a) => a.id === active?.id) ? active?.id : ''}
                onChange={(e) => e.target.value && setJarvis({ activeArtifactId: e.target.value })}
              >
                <option value="">+{artifacts.length - 6} older</option>
                {artifacts.slice(6).map((a) => (
                  <option key={a.id} value={a.id}>{a.title}</option>
                ))}
              </select>
            )}
          </div>
          {active && <ArtifactViewer artifact={active} />}
        </>
      )}
    </Panel>
  );
}

export function RightWing() {
  useRenderCount('RightWing');
  return (
    <aside className="wing wing-right" aria-label="Approvals, focused project, memory synapses and telemetry">
      <ApprovalGate />
      <ProjectInspector />
      <MemorySynapses />
      <Telemetry />
    </aside>
  );
}
