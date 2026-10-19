'use client';

import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { CircleCheck, CircleX, Loader2, Lock, MinusCircleIcon } from './icons';
import type { JarvisController } from '@/lib/jarvis/controller';
import { formatMs } from '@/lib/jarvis/format';

const ControllerContext = createContext<JarvisController | null>(null);

/**
 * Components inside the WebGL canvas live in their own React root, so they reach the
 * controller through a DOM event instead of context: `aios:command` with `{ text, source }`.
 */
export function ControllerProvider({ value, children }: { value: JarvisController | null; children: ReactNode }) {
  useEffect(() => {
    if (!value) return;
    const onCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string; source?: 'palette' | 'text' }>).detail;
      if (detail?.text) void value.submit(detail.text, detail.source ?? 'palette');
    };
    window.addEventListener('aios:command', onCommand);
    return () => window.removeEventListener('aios:command', onCommand);
  }, [value]);
  return <ControllerContext.Provider value={value}>{children}</ControllerContext.Provider>;
}

export function useController(): JarvisController | null {
  return useContext(ControllerContext);
}

/** Counts React commits per component so the 60 fps law can be verified in a real browser. */
export function useRenderCount(name: string): void {
  if (typeof window !== 'undefined') {
    const w = window as unknown as { __aiosRenders?: Record<string, number> };
    w.__aiosRenders ??= {};
    w.__aiosRenders[name] = (w.__aiosRenders[name] ?? 0) + 1;
  }
}

export function Panel({ title, icon, actions, children, className = '', tone = 'default', id }: { title?: ReactNode; icon?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; tone?: 'default' | 'alert'; id?: string }) {
  return (
    <section className={`panel panel-${tone} ${className}`} aria-labelledby={id ? `${id}-title` : undefined}>
      {title !== undefined && (
        <header className="panel-header">
          <h2 className="panel-title" id={id ? `${id}-title` : undefined}>
            {icon}
            {title}
          </h2>
          {actions && <div className="panel-actions">{actions}</div>}
        </header>
      )}
      <div className="panel-body">{children}</div>
    </section>
  );
}

export function TierBadge({ tier }: { tier?: 'AUTO' | 'SCOPED' | 'APPROVAL_REQUIRED' }) {
  if (!tier) return null;
  const label = tier === 'APPROVAL_REQUIRED' ? 'GATE' : tier;
  return (
    <span className={`tier tier-${tier.toLowerCase()}`} title={tier === 'APPROVAL_REQUIRED' ? 'Needs your authorization' : tier === 'SCOPED' ? 'Reversible, sandboxed to AIOS' : 'Read-only'}>
      {tier === 'APPROVAL_REQUIRED' && <Lock size={9} aria-hidden />}
      {label}
    </span>
  );
}

export function StatusIcon({ status }: { status: string }) {
  if (status === 'running') return <Loader2 size={13} className="spin" aria-label="running" />;
  if (status === 'done') return <CircleCheck size={13} className="ok" aria-label="done" />;
  if (status === 'error') return <CircleX size={13} className="bad" aria-label="failed" />;
  if (status === 'blocked') return <Lock size={13} className="gate" aria-label="awaiting authorization" />;
  return <MinusCircleIcon size={13} className="muted" aria-label={status} />;
}

/** Millisecond timer that ticks via rAF and writes textContent — no React renders. */
export function LiveTimer({ startedAt, endedAt }: { startedAt: number; endedAt?: number | undefined }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (endedAt !== undefined) {
      if (ref.current) ref.current.textContent = formatMs(endedAt - startedAt);
      return;
    }
    let frame = 0;
    const tick = () => {
      if (ref.current) ref.current.textContent = formatMs(Date.now() - startedAt);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [startedAt, endedAt]);
  return <span ref={ref} className="timer">{endedAt !== undefined ? formatMs(endedAt - startedAt) : '0 ms'}</span>;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

export function Dot({ color, pulse = false }: { color: string; pulse?: boolean }) {
  return <span className={`dot${pulse ? ' dot-pulse' : ''}`} style={{ background: color, boxShadow: `0 0 8px ${color}` }} aria-hidden />;
}
