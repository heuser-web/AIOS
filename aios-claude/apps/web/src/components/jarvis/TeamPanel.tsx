'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { TEAM_KIND_LABEL, asksFor, type TeamKind, type TeamMessage } from '@aios/agents/team';
import { relativeTime } from '@/lib/jarvis/format';
import { useJarvisStore } from '@/lib/jarvis/store';
import { Check, RotateCw, Send } from './icons';
import { Dot, useController } from './ui';

const KINDS: TeamKind[] = ['note', 'ask', 'decision'];
const HINT: Record<TeamKind, string> = {
  note: 'Something the other founder should know',
  ask: 'Something you need done; it stays open until marked done',
  decision: 'Something you both decided; findable later',
};

function initials(name: string): string {
  return name.slice(0, 1).toUpperCase();
}

/**
 * The founders' board: one thread both founders share, with asks that stay open until
 * done. Anything posted here is also what J.A.R.V.I.S. reads back when asked
 * "any messages?", and what it posts when told "tell Jansen…".
 */
export function TeamPanel() {
  const controller = useController();
  const team = useJarvisStore((s) => s.team);
  const link = useJarvisStore((s) => s.status?.team?.link ?? null);
  const durable = useJarvisStore((s) => s.status?.team?.durable ?? true);
  const [kind, setKind] = useState<TeamKind>('note');
  const [to, setTo] = useState<string>('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);
  const firstUnreadAt = useRef<number | null>(null);

  const me = team?.me ?? null;
  const name = useMemo(() => {
    const map = new Map((team?.members ?? []).map((m) => [m.id, m.name]));
    return (id: string) => map.get(id) ?? id;
  }, [team?.members]);
  const others = (team?.members ?? []).filter((m) => m.id !== me);
  const waiting = team && me ? asksFor(team.messages, me) : [];
  const messages = team?.messages ?? [];

  // Remember where "new" starts when the board opens, before marking it read.
  if (team && firstUnreadAt.current === null) firstUnreadAt.current = team.lastRead;

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  // What is on screen counts as read, as long as the tab is actually visible.
  useEffect(() => {
    if (!controller || !messages.length || document.visibilityState !== 'visible') return;
    const timer = window.setTimeout(() => void controller.markTeamRead(), 900);
    return () => window.clearTimeout(timer);
  }, [controller, messages.length]);

  if (!team) return <p className="empty-state">No founders’ board on this AIOS.</p>;

  const send = async () => {
    const body = text.trim();
    if (!body || !controller || busy) return;
    setBusy(true);
    const ok = await controller.postTeam(body, kind, to || undefined);
    setBusy(false);
    if (ok) {
      setText('');
      setKind('note');
    }
  };

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };

  const unreadFrom = firstUnreadAt.current ?? 0;
  const dividerIndex = me ? messages.findIndex((m) => m.at > unreadFrom && m.from !== me) : -1;

  return (
    <div className="team">
      <div className="team-roster" aria-label="Founders">
        {team.members.map((m) => {
          // You are online by definition while you look at this.
          const online = m.id === me || team.online.includes(m.id);
          return (
            <span key={m.id} className={`team-member${online ? ' is-online' : ''}`} title={online ? `${m.name} has the HQ open` : `${m.name} is away`}>
              <Dot color={online ? '#34D399' : '#475569'} pulse={online} />
              {m.name}
              {m.id === me && <small>you</small>}
            </span>
          );
        })}
        <button type="button" className="icon-button" aria-label="Refresh the board" onClick={() => void controller?.refreshTeam()}>
          <RotateCw size={12} />
        </button>
      </div>

      {!durable && (
        <p className="team-link is-down">This HQ has no database: the board and notes reset when the server restarts. Set AIOS_MONGODB_URI on Render.</p>
      )}
      {link && (
        <p className={`team-link${link.ok ? '' : ' is-down'}`} title={link.url}>
          {link.ok ? `Linked to the HQ · synced ${relativeTime(link.at)}` : `Not linked to the HQ: ${link.detail ?? 'no answer'}. Posting needs the HQ; try again once it answers.`}
        </p>
      )}

      {waiting.length > 0 && (
        <section className="team-asks" aria-label="Waiting on you">
          <h3 className="subhead">Waiting on you · {waiting.length}</h3>
          <ul>
            {waiting.map((m) => (
              <li key={m.id}>
                <span className="team-ask-text">
                  <strong>{name(m.from)} asks:</strong> {m.text}
                </span>
                <button type="button" className="team-done" onClick={() => void controller?.setAskDone(m.id, true)}>
                  <Check size={11} aria-hidden /> Done
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ol className="team-thread" ref={listRef} aria-label={`${team.name} thread`} aria-live="polite">
        {messages.length === 0 && <li className="empty">Nothing yet. Say “Tell {others[0]?.name ?? 'the team'} …” or write below.</li>}
        {messages.map((m: TeamMessage, i) => (
          <li key={m.id} className={`team-msg kind-${m.kind}${m.from === me ? ' is-mine' : ''}${m.done ? ' is-done' : ''}`}>
            {i === dividerIndex && <div className="team-new" role="separator">New</div>}
            <div className="team-msg-head">
              <span className="team-avatar" aria-hidden>{initials(name(m.from))}</span>
              <span className="team-from">{name(m.from)}</span>
              {m.to && <span className="team-to">→ {name(m.to)}</span>}
              {m.kind !== 'note' && <span className={`chip chip-${m.kind}`}>{TEAM_KIND_LABEL[m.kind]}</span>}
              {m.via === 'voice' && <span className="team-via" title="Said to J.A.R.V.I.S.">voice</span>}
              <time dateTime={new Date(m.at).toISOString()} title={new Date(m.at).toLocaleString()}>{relativeTime(m.at)}</time>
            </div>
            <p className="team-text">{m.text}</p>
            {m.kind === 'ask' && (
              <button type="button" className="team-done" onClick={() => void controller?.setAskDone(m.id, !m.done)}>
                {m.done ? `Done by ${name(m.done.by)} · reopen` : 'Mark done'}
              </button>
            )}
          </li>
        ))}
      </ol>

      <form className="team-compose" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <div className="team-compose-row" role="radiogroup" aria-label="Kind">
          {KINDS.map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? 'is-on' : ''} onClick={() => setKind(k)} title={HINT[k]}>
              {TEAM_KIND_LABEL[k]}
            </button>
          ))}
          <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Addressed to">
            <option value="">Everyone</option>
            {others.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        </div>
        <div className="team-compose-row">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            rows={2}
            maxLength={2000}
            placeholder={kind === 'ask' ? `What do you need${to ? ` from ${name(to)}` : ''}?` : kind === 'decision' ? 'What did you decide?' : `Note for ${to ? name(to) : 'the team'}…`}
            aria-label="Message"
          />
          <button type="submit" className="team-send" disabled={busy || !text.trim()} aria-label="Post">
            <Send size={14} aria-hidden />
          </button>
        </div>
      </form>
    </div>
  );
}
