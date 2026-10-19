'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { BOOT_TIMING, bootChecks, bootChecksKey } from '@/lib/jarvis/boot';
import { getJarvis, setJarvis, useJarvisStore } from '@/lib/jarvis/store';
import { useController } from './ui';

type Stage = 'gate' | 'charge' | 'hit';

const NAME = 'J.A.R.V.I.S.';
const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&*+<>/';
const BADGE = { pending: ' ·· ', ok: ' OK ', warn: 'WARN', fail: 'FAIL', deferred: ' -- ' } as const;

// Reticle geometry, computed once (fixed precision so server and client markup match).
const circumference = (r: number) => 2 * Math.PI * r;
const polar = (r: number, deg: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [(r * Math.cos(a)).toFixed(2), (r * Math.sin(a)).toFixed(2)] as const;
};
function segment(r0: number, r1: number, a0: number, a1: number): string {
  const large = a1 - a0 > 180 ? 1 : 0;
  const [ax, ay] = polar(r1, a0);
  const [bx, by] = polar(r1, a1);
  const [cx, cy] = polar(r0, a1);
  const [dx, dy] = polar(r0, a0);
  return `M ${ax} ${ay} A ${r1} ${r1} 0 ${large} 1 ${bx} ${by} L ${cx} ${cy} A ${r0} ${r0} 0 ${large} 0 ${dx} ${dy} Z`;
}
const REACTOR = Array.from({ length: 10 }, (_, i) => segment(33, 46, i * 36 + 3.5, (i + 1) * 36 - 3.5));
const ARCS = [0, 120, 240].map((a) => segment(79.5, 83, a + 10, a + 102));
const HEX = Array.from({ length: 6 }, (_, i) => polar(23, i * 60 + 30).join(',')).join(' ');
const TICK = circumference(100) / 120;
const MAJOR = circumference(100) / 12;

const layer = (extra: string) => `boot-layer ${extra}`;
const VIEW = '-120 -120 240 240';

/** The arc-reactor reticle: stacked SVG layers so every ring spins about its own centre. */
function Reticle() {
  return (
    <>
      <div className="boot-sweep" />
      <svg className={layer('r-outer')} viewBox={VIEW} aria-hidden>
        <circle r={116} className="r-hair" strokeDasharray="38 6 3 6" />
      </svg>
      <svg className={layer('r-ticks')} viewBox={VIEW} aria-hidden>
        <circle r={100} className="r-tick" strokeDasharray={`0.7 ${(TICK - 0.7).toFixed(3)}`} />
        <circle r={100} className="r-tick r-tick-major" strokeDasharray={`1.6 ${(MAJOR - 1.6).toFixed(3)}`} />
      </svg>
      <svg className={layer('r-static')} viewBox={VIEW} aria-hidden>
        <circle r={92} className="r-draw" style={{ ['--c' as string]: circumference(92).toFixed(2) } as CSSProperties} />
        <circle r={58} className="r-draw r-draw-late" style={{ ['--c' as string]: circumference(58).toFixed(2) } as CSSProperties} />
        <g className="r-cross">
          <path d="M0 -112 V-104 M0 104 V112 M-112 0 H-104 M104 0 H112" />
          <text y={-106} x={4}>000</text>
          <text x={106} y={-3}>090</text>
          <text y={112} x={4}>180</text>
          <text x={-120} y={-3}>270</text>
        </g>
      </svg>
      <svg className={layer('r-arcs')} viewBox={VIEW} aria-hidden>
        {ARCS.map((d) => (
          <path key={d} d={d} className="r-arc" />
        ))}
        <circle cy={-81.25} r={2.2} className="r-blip" />
      </svg>
      <svg className={layer('r-dash')} viewBox={VIEW} aria-hidden>
        <circle r={69} className="r-dashed" />
      </svg>
      <svg className={layer('r-reactor')} viewBox={VIEW} aria-hidden>
        {REACTOR.map((d, i) => (
          <path key={d} d={d} className="r-seg" style={{ animationDelay: `${(i * 0.16).toFixed(2)}s` }} />
        ))}
      </svg>
      <svg className={layer('r-hex')} viewBox={VIEW} aria-hidden>
        <polygon points={HEX} className="r-hexagon" />
      </svg>
      <div className="boot-core" />
    </>
  );
}

/** Decodes the name out of noise, writing textContent so it never re-renders React. */
function useScramble(ref: RefObject<HTMLElement | null>, text: string, delayMs: number, durationMs: number): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const start = performance.now() + delayMs;
    let frame = 0;
    const tick = () => {
      const t = (performance.now() - start) / durationMs;
      el.textContent = Array.from(text, (ch, i) => (ch === '.' || t * text.length > i + 1 ? ch : GLYPHS[Math.floor(Math.random() * GLYPHS.length)])).join('');
      if (t < 1) frame = requestAnimationFrame(tick);
      else el.textContent = text;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ref, text, delayMs, durationMs]);
}

/**
 * The cold boot. The gate is the browser's autoplay rule turned into an ignition
 * key: one click or keypress unlocks audio and fires the sequence — the reticle
 * spins up and collapses, the hit lands (flash, shockwave, sub-bass through the
 * real analyser), the iris opens on the cortex assembling itself, and the HUD
 * materialises around it. The self-test on the left is read from the live
 * subsystems, so it reports what actually came up. Esc skips.
 */
export function BootSequence({ owner }: { owner: string }) {
  const controller = useController();
  const [stage, setStage] = useState<Stage>('gate');
  const checksKey = useJarvisStore(bootChecksKey);
  // Recomputed only when the serialized checks change.
  const checks = useMemo(() => bootChecks(getJarvis()), [checksKey]);
  const callsign = useJarvisStore((s) => s.settings.callsign);
  const root = useRef<HTMLDivElement>(null);
  const rings = useRef<HTMLDivElement>(null);
  const name = useRef<HTMLSpanElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const date = useRef<HTMLSpanElement>(null);
  const host = useRef<HTMLSpanElement>(null);
  const charge = useRef<HTMLSpanElement>(null);
  const timers = useRef<number[]>([]);

  useScramble(name, NAME, 380, 950);

  // Real clock and host, written straight into the DOM once a second.
  useEffect(() => {
    if (host.current) host.current.textContent = window.location.host;
    const tick = () => {
      const now = new Date();
      if (clock.current) clock.current.textContent = now.toLocaleTimeString('en-GB', { hour12: false });
      if (date.current) date.current.textContent = now.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(
    () => () => {
      timers.current.forEach((id) => window.clearTimeout(id));
    },
    [],
  );

  const finish = useCallback(() => {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
    setJarvis((s) => ({ boot: { phase: 'done', at: s.boot.at } }));
  }, []);

  const skip = useCallback(() => {
    finish();
    // Skipping is still a gesture: unlock audio and, now that the boot is done, greet.
    controller?.unlockAudio(true);
  }, [controller, finish]);

  const ignite = useCallback(() => {
    if (getJarvis().boot.phase !== 'gate') return;
    const at = performance.now();
    setJarvis({ boot: { phase: 'ignite', at } });
    controller?.ignite();
    setStage('charge');
    // Spin every ring up hard from wherever it is (no jump: the animations keep their position).
    rings.current?.getAnimations?.({ subtree: true }).forEach((a) => a.updatePlaybackRate(7));
    const counter = () => {
      const p = Math.min(1, (performance.now() - at) / BOOT_TIMING.hitMs);
      if (charge.current) charge.current.textContent = `${Math.round(p * 100)}`.padStart(3, '0');
      if (p < 1) requestAnimationFrame(counter);
    };
    requestAnimationFrame(counter);
    timers.current.push(
      window.setTimeout(() => setStage('hit'), BOOT_TIMING.hitMs),
      window.setTimeout(() => controller?.greet(), BOOT_TIMING.greetMs),
      window.setTimeout(finish, BOOT_TIMING.doneMs),
    );
  }, [controller, finish]);

  // Keys: any key ignites, Esc skips. Captured on window so the HUD hotkeys never see the igniting key.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const phase = getJarvis().boot.phase;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        skip();
        return;
      }
      if (phase !== 'gate' || event.key === 'Tab' || ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key)) return;
      event.stopImmediatePropagation();
      if (event.metaKey || event.ctrlKey) return; // browser shortcuts (reload, zoom) still work
      event.preventDefault();
      ignite();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [ignite, skip]);

  // Parallax: the reticle leans away from the pointer. CSS variables, no React state.
  const lean = (event: ReactPointerEvent) => {
    const el = root.current;
    if (!el || stage !== 'gate') return;
    el.style.setProperty('--px', ((event.clientX / window.innerWidth) * 2 - 1).toFixed(3));
    el.style.setProperty('--py', ((event.clientY / window.innerHeight) * 2 - 1).toFixed(3));
  };

  const resolved = checks.filter((c) => c.state !== 'pending').length;
  return (
    <div
      ref={root}
      className={`boot is-${stage}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="boot-title"
      onPointerDown={(event) => {
        if (event.button === 0 || event.pointerType !== 'mouse') ignite();
      }}
      onPointerMove={lean}
    >
      <div className="boot-stage">
        <div className="boot-grid" aria-hidden />
        <div className="boot-frame" aria-hidden>
          <i className="corner tl" />
          <i className="corner tr" />
          <i className="corner bl" />
          <i className="corner br" />
        </div>
        <header className="boot-top">
          <span>AIOS // MISSION CONTROL</span>
          <span className="boot-top-right">
            <span ref={date} className="boot-date" />
            <span ref={clock} className="boot-clock" />
          </span>
        </header>

        <div className="boot-reticle-wrap">
          <div ref={rings} className="boot-reticle">
            <Reticle />
          </div>
        </div>

        <div className="boot-title">
          <h1 id="boot-title" className="boot-name">
            <span ref={name}>{NAME}</span>
          </h1>
          <p className="boot-sub">JUST A RATHER VERY INTELLIGENT SYSTEM</p>
        </div>

        <section className="boot-log" aria-label="Power-on self-test">
          <header>
            <span>POWER-ON SELF-TEST</span>
            <span className="mono">
              {resolved}/{checks.length}
            </span>
          </header>
          <ol>
            {checks.map((c, i) => {
              const state = c.state === 'pending' && stage !== 'gate' ? 'deferred' : c.state;
              return (
                <li key={c.id} className={`check check-${state}`} style={{ animationDelay: `${(0.5 + i * 0.11).toFixed(2)}s` }}>
                  <span className="check-badge">[{BADGE[state]}]</span>
                  <span className="check-label">{c.label}</span>
                  <span className="check-leader" />
                  <span key={`${state}:${c.value}`} className="check-value">
                    {state === 'deferred' ? 'DEFERRED' : c.value}
                  </span>
                </li>
              );
            })}
          </ol>
        </section>

        <aside className="boot-ident" aria-label="Session">
          <dl>
            <div>
              <dt>OPERATOR</dt>
              <dd>{owner.toUpperCase()}</dd>
            </div>
            <div>
              <dt>CALLSIGN</dt>
              <dd>{callsign.toUpperCase()}</dd>
            </div>
            <div>
              <dt>HOST</dt>
              <dd>
                <span ref={host} />
              </dd>
            </div>
            <div>
              <dt>CLEARANCE</dt>
              <dd>LOCAL ONLY</dd>
            </div>
          </dl>
        </aside>

        <div className="boot-engage">
          <button type="button" autoFocus onClick={ignite}>
            <span>INITIALIZE</span>
          </button>
          <p>CLICK OR PRESS ANY KEY · ESC SKIPS</p>
        </div>
        <p className="boot-charge" aria-hidden>
          IGNITION <span ref={charge}>000</span>%
        </p>
      </div>
      <div className="boot-flash" aria-hidden />
      <div className="boot-flare" aria-hidden />
      <div className="boot-shock" aria-hidden />
      <div className="boot-shock boot-shock-2" aria-hidden />
    </div>
  );
}
