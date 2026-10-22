'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { CHECKOUT_INTENTS, COMMAND_EXAMPLES, type IntentKind } from '@aios/agents/intents';
import { PLAYBOOK } from '@aios/agents/playbook';
import { EMPTY, setMode, useJarvisStore } from '@/lib/jarvis/store';
import { ChevronRight, Command, LayoutDashboard, Orbit, Power, Search, Settings2 } from './icons';
import { Kbd, useController } from './ui';

interface Entry {
  id: string;
  label: string;
  hint: string;
  group: string;
  run: () => void;
}

function score(query: string, text: string): number {
  if (!query) return 1;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (t.includes(q)) return 3 - t.indexOf(q) / 100;
  let i = 0;
  for (const ch of t) if (ch === q[i]) i += 1;
  return i === q.length ? 1 : 0;
}

/** ⌘K launcher: every command, project action and control in one keyboard-first list. */
export function CommandPalette() {
  const controller = useController();
  const open = useJarvisStore((s) => s.paletteOpen);
  const projects = useJarvisStore((s) => s.portfolio?.projects ?? EMPTY);
  const kill = useJarvisStore((s) => s.killSwitch.engaged);
  const hosted = useJarvisStore((s) => s.hosted);
  const team = useJarvisStore((s) => s.team);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const close = () => useJarvisStore.setState({ paletteOpen: false });

  const entries = useMemo<Entry[]>(() => {
    const say = (text: string) => () => void controller?.submit(text, 'palette');
    // One dedupe across every group: commands, playbook and per-project actions overlap in wording.
    const list: Entry[] = [];
    const seen = new Set<string>();
    const add = (entry: Entry) => {
      const key = entry.label.trim().toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      list.push(entry);
    };
    // On the hosted HQ, commands that need the checkout are not offered (they run on the Mac build).
    const here = (kind: IntentKind) => !(hosted && CHECKOUT_INTENTS.has(kind));
    for (const c of COMMAND_EXAMPLES) if (here(c.kind)) add({ id: `ex-${c.say}`, label: c.say, hint: c.hint, group: 'Commands', run: say(c.say) });
    if (team) {
      add({ id: 'team-board', label: 'Open the founders’ board', hint: 'Notes, asks and decisions you share', group: team.name, run: () => useJarvisStore.setState({ leftTab: 'team', mode: 'hud' }) });
      for (const m of team.members.filter((x) => x.id !== team.me)) add({ id: `team-asks-${m.id}`, label: `What does ${m.name} need from me?`, hint: 'Open asks waiting on you', group: team.name, run: say(`What does ${m.name} need from me?`) });
    }
    for (const p of PLAYBOOK) {
      if (!here(p.kind)) continue;
      const owner = p.project ? projects.find((x) => x.id === p.project)?.name ?? p.category : p.category;
      add({ id: `pb-${p.say}`, label: p.say, hint: p.why, group: p.kind === 'counsel' ? `${owner} · counsel` : owner, run: say(p.say) });
    }
    for (const p of projects) {
      add({ id: `st-${p.id}`, label: `Status on ${p.name}`, hint: p.tagline, group: p.name, run: say(`Status on ${p.name}`) });
      if (hosted) {
        add({ id: `ship-${p.id}`, label: `What shipped in ${p.name}?`, hint: 'Recent commits and open pull requests on GitHub', group: p.name, run: say(`Latest commits on ${p.name}`) });
        continue;
      }
      if (p.git) add({ id: `rv-${p.id}`, label: `Review uncommitted changes in ${p.name}`, hint: `${p.git.dirty} uncommitted on ${p.git.branch}`, group: p.name, run: say(`Review the uncommitted changes in ${p.name}`) });
      if (p.git?.dirty) add({ id: `cm-${p.id}`, label: `Commit plan for ${p.name}`, hint: 'Explicit-path staging, never git add -A', group: p.name, run: say(`How should I commit ${p.name}?`) });
      if (p.hasEnvCheck) add({ id: `env-${p.id}`, label: `Check env drift in ${p.name}`, hint: 'Undocumented keys + drafted template patch', group: p.name, run: say(`Check env drift in ${p.name}`) });
      if (p.hasTests) add({ id: `ts-${p.id}`, label: `Run the ${p.name} tests`, hint: 'Needs your authorization', group: p.name, run: say(`Run the ${p.name} tests`) });
    }
    list.push(
      { id: 'mode-hud', label: 'Switch to HUD mode', hint: 'Neural core + floating wings', group: 'View', run: () => setMode('hud') },
      { id: 'mode-wb', label: 'Switch to Workbench mode', hint: 'Dense tables, logs and policy audit', group: 'View', run: () => setMode('workbench') },
      { id: 'settings', label: 'Voice & display settings', hint: 'Callsign, voice, engine, motion', group: 'View', run: () => useJarvisStore.setState({ settingsOpen: true }) },
      { id: 'kill', label: kill ? 'Release the kill switch' : 'Engage the kill switch', hint: '⌘⇧K', group: 'Safety', run: () => void controller?.setKillSwitch(!kill) },
    );
    return list;
  }, [controller, projects, kill, hosted, team]);

  const filtered = useMemo(() => {
    const ranked = entries
      .map((e) => ({ e, s: Math.max(score(query, e.label), score(query, e.hint) * 0.6, score(query, e.group) * 0.5) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s);
    // No group may flood the list: at most 12 results each, 40 overall.
    const perGroup = new Map<string, number>();
    const out: Entry[] = [];
    for (const { e } of ranked) {
      const n = (perGroup.get(e.group) ?? 0) + 1;
      if (n > 12) continue;
      perGroup.set(e.group, n);
      out.push(e);
      if (out.length === 40) break;
    }
    if (query) return out;
    // Browsing (no query): keep each group together under one header, in first-appearance order.
    const firstSeen = new Map<string, number>();
    out.forEach((e, i) => {
      if (!firstSeen.has(e.group)) firstSeen.set(e.group, i);
    });
    return [...out].sort((a, b) => (firstSeen.get(a.group) ?? 0) - (firstSeen.get(b.group) ?? 0));
  }, [entries, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setIndex(0);
      window.setTimeout(() => input.current?.focus(), 0);
    }
  }, [open]);

  if (!open) return null;
  const choose = (entry: Entry | undefined) => {
    if (!entry) {
      if (query.trim()) void controller?.submit(query.trim(), 'palette');
      close();
      return;
    }
    close();
    entry.run();
  };
  return (
    <div className="overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="palette-input">
          <Search size={15} aria-hidden />
          <input
            ref={input}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setIndex((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setIndex((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                choose(filtered[index]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                close();
              }
            }}
            placeholder="Type a command, a project, or anything to ask…"
            aria-label="Search commands"
            aria-controls="palette-list"
            aria-activedescendant={filtered[index] ? `pal-${index}` : undefined}
          />
          <Kbd>esc</Kbd>
        </div>
        <ul id="palette-list" className="palette-list" role="listbox">
          {filtered.map((entry, i) => (
            <Fragment key={entry.id}>
              {!query && entry.group !== filtered[i - 1]?.group && (
                <li role="presentation" className="pal-group-head">{entry.group}</li>
              )}
              <li id={`pal-${i}`} role="option" aria-selected={i === index}>
                <button type="button" className={i === index ? 'is-on' : ''} onMouseEnter={() => setIndex(i)} onClick={() => choose(entry)}>
                  <span className="pal-icon" aria-hidden>
                    {entry.group === 'View' ? (entry.id === 'mode-wb' ? <LayoutDashboard size={13} /> : entry.id === 'settings' ? <Settings2 size={13} /> : <Orbit size={13} />) : entry.group === 'Safety' ? <Power size={13} /> : <Command size={13} />}
                  </span>
                  <span className="pal-label">{entry.label}</span>
                  <span className="pal-hint">{entry.hint}</span>
                  <span className="pal-group">{entry.group}</span>
                  <ChevronRight size={12} aria-hidden />
                </button>
              </li>
            </Fragment>
          ))}
          {filtered.length === 0 && (
            <li className="pal-empty">
              Press <Kbd>Enter</Kbd> to ask J.A.R.V.I.S. “{query}”
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}
