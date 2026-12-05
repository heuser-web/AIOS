'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { TEAM_KIND_LABEL, asksFor, unreadFor, type TeamKind, type TeamMessage } from '@aios/agents/team';
import { relativeTime } from '@/lib/jarvis/format';
import { useJarvisStore } from '@/lib/jarvis/store';
import { Check, Search, Send, Sparkles, X, RotateCw } from './icons';
import { useController } from './ui';
import styles from './FounderWorkspace.module.css';

export type BoardFilter = 'all' | 'idea' | 'decision' | 'ask';
const KINDS: TeamKind[] = ['note', 'idea', 'ask', 'decision'];

export function TeamPanel({ filter = 'all', onAskJarvis }: { filter?: BoardFilter; onAskJarvis?: (message: TeamMessage) => void }) {
  const controller = useController();
  const team = useJarvisStore((s) => s.team);
  const durable = useJarvisStore((s) => s.status?.team?.durable ?? true);
  const [kind, setKind] = useState<TeamKind>('note');
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [replyTo, setReplyTo] = useState<TeamMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [visibleCount, setVisibleCount] = useState(60);
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const followLatest = useRef(true);
  const initialRead = useRef<number | null>(null);
  if (team && initialRead.current === null) initialRead.current = team.lastRead;
  useEffect(() => { setVisibleCount(60); followLatest.current = true; }, [query, filter]);
  useEffect(() => {
    if (list.current && followLatest.current) list.current.scrollTop = list.current.scrollHeight;
  }, [team?.messages.length, query, filter]);

  if (!team) return <div className={styles.boardLoading} role="status"><span className={styles.eyebrow}>SHARED WORKSPACE</span><h2>Opening your conversation…</h2><p>Your messages, ideas and decisions will appear here.</p><button type="button" className={styles.textButton} onClick={() => void controller?.refreshTeam()}>Try again</button></div>;
  const me = team.me;
  const name = (id: string) => team.members.find((m) => m.id === id)?.name ?? id;
  const others = team.members.filter((m) => m.id !== me);
  const all = team.messages;
  const waiting = me ? asksFor(all, me) : [];
  const unread = me ? unreadFor(all, me, team.lastRead) : [];
  const search = query.trim().toLowerCase();
  const matching = all.filter((m) => (filter === 'all' || (m.kind === filter && (filter !== 'ask' || !m.done))) && (!search || `${m.text} ${name(m.from)}`.toLowerCase().includes(search)));
  const messages = matching.slice(-visibleCount);
  const send = async () => {
    const body = text.trim();
    if (!body || !controller || busy) return;
    setBusy(true); setError('');
    const ok = await controller.postTeam(body, kind, to || undefined, replyTo?.id);
    setBusy(false);
    if (ok) { setText(''); setReplyTo(null); followLatest.current = true; window.requestAnimationFrame(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }); }
    else setError('Your message hasn’t been sent. Your draft is safe here; try again.');
  };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void send(); }
  };
  const reply = (message: TeamMessage) => {
    setReplyTo(message); setTo(message.from === me ? '' : message.from); input.current?.focus();
  };
  return <div className={`${styles.board} team`}>
    {!durable && <p className={styles.notice} role="status">Shared storage is not connected yet. Messages on this preview may not survive a restart.</p>}
    <div className={styles.boardToolbar}>
      <label className={styles.search}><Search size={16} aria-hidden /><span className={styles.srOnly}>Search conversations</span><input type="search" placeholder="Find an idea, decision or message…" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      <button type="button" className={styles.iconButton} aria-label="Refresh the board" onClick={() => void controller?.refreshTeam()}><RotateCw size={16} /></button>
    </div>
    {unread.length > 0 && <div className={styles.unreadBar}><span>{unread.length} unread {unread.length === 1 ? 'message' : 'messages'}</span><button type="button" onClick={() => void controller?.markTeamRead()}>Mark all read</button></div>}
    {waiting.length > 0 && filter === 'all' && !search && <section className={styles.waiting} aria-label="Waiting on you"><h3>Waiting on you <span>{waiting.length}</span></h3>{waiting.slice(0, 3).map((m) => <div key={m.id}><p><strong>{name(m.from)}</strong> · {m.text}</p><button type="button" className={styles.textButton} onClick={() => void controller?.setAskDone(m.id, true)}><Check size={14} />Done</button></div>)}</section>}
    <ol ref={list} onScroll={(e) => { const el = e.currentTarget; followLatest.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }} className={`${styles.thread} team-thread`} aria-label={`${team.name} thread`} aria-live="polite" aria-relevant="additions text">
      {matching.length > visibleCount && <li className={styles.loadEarlier}><button type="button" className={styles.textButton} onClick={() => setVisibleCount((n) => n + 60)}>Show earlier messages ({matching.length - visibleCount})</button></li>}
      {messages.length === 0 && <li className={styles.emptyBoard}>
        <span className={styles.emptyMark}><Sparkles size={25} /></span>
        <h3>{search ? 'No matches yet' : filter === 'idea' ? 'Every next step starts with an idea.' : filter === 'decision' ? 'Keep your decisions in one place.' : filter === 'ask' ? 'A little clarity goes a long way.' : 'Build AutoInherit, together.'}</h3>
        <p>{search ? 'Try another phrase or a founder’s name.' : 'Share a thought, leave an update or ask your co-founder for a hand. Jarvis will keep the context.'}</p>
      </li>}
      {messages.map((m) => {
        const parent = m.replyTo ? all.find((p) => p.id === m.replyTo) : undefined;
        const isNew = m.from !== me && m.at > (initialRead.current ?? 0) && m.at > team.lastRead;
        return <li key={m.id} id={`message-${m.id}`} className={`${styles.message} team-msg ${m.from === me ? styles.mine : ''}`}>
          <span className={styles.avatar} aria-hidden>{name(m.from).slice(0, 1)}</span>
          <div className={styles.messageBody}>
            <div className={styles.messageHead}><strong>{name(m.from)}</strong>{m.from === me && <span>you</span>}<span className={styles.kind}>{TEAM_KIND_LABEL[m.kind]}</span>{isNew && <span className={styles.newBadge}>New</span>}<time dateTime={new Date(m.at).toISOString()} title={new Date(m.at).toLocaleString()}>{relativeTime(m.at)}</time></div>
            {m.to && <p className={styles.addressed}>For {name(m.to)}</p>}
            {parent && <blockquote className={styles.replyPreview}><span>Replying to {name(parent.from)}</span>{parent.text.slice(0, 160)}</blockquote>}
            <p className={`${styles.messageText} team-text`}>{m.text}</p>
            <div className={styles.messageActions}><button type="button" onClick={() => reply(m)}>Reply</button>{onAskJarvis && <button type="button" onClick={() => onAskJarvis(m)}><Sparkles size={13} /> Ask Jarvis</button>}{m.kind === 'ask' && <button type="button" onClick={() => void controller?.setAskDone(m.id, !m.done)}>{m.done ? `Done by ${name(m.done.by)} · reopen` : <><Check size={13} /> Mark done</>}</button>}</div>
          </div>
        </li>;
      })}
    </ol>
    <form className={styles.composer} onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {replyTo && <div className={styles.replying}><span>Replying to {name(replyTo.from)}: {replyTo.text.slice(0, 90)}</span><button type="button" aria-label="Cancel reply" onClick={() => setReplyTo(null)}><X size={16} /></button></div>}
      <div className={styles.composeOptions}><div role="radiogroup" aria-label="Kind">{KINDS.map((k) => <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? styles.selectedKind : ''} onClick={() => setKind(k)}>{TEAM_KIND_LABEL[k]}</button>)}</div><label><span className={styles.srOnly}>Addressed to</span><select aria-label="Addressed to" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Everyone</option>{others.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label></div>
      <label className={styles.composeLabel} htmlFor="team-message">{replyTo ? 'Your reply' : kind === 'idea' ? 'What are you thinking?' : kind === 'ask' ? 'What do you need a hand with?' : kind === 'decision' ? 'What did you decide?' : 'Message your co-founder'}</label>
      <textarea id="team-message" ref={input} aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} rows={3} maxLength={2000} placeholder={kind === 'idea' ? 'I’ve been thinking about…' : `Share an update with ${others[0]?.name ?? 'the team'}…`} />
      {error && <p className={styles.error} role="alert">{error}</p>}
      <div className={styles.composeFooter}><small>Shared with both founders · ⌘ / Ctrl + Enter to send</small><button type="submit" className={styles.primaryButton} disabled={busy || !text.trim() || !controller} aria-label="Post"><Send size={15} />{busy ? 'Sending…' : 'Send message'}</button></div>
    </form>
  </div>;
}
