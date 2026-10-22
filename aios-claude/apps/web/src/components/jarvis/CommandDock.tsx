'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { sampleAudio } from '@/lib/jarvis/audio';
import { canListen, updateSettings, useJarvisStore } from '@/lib/jarvis/store';
import { BrainCircuit, Command, Loader2, Mic, MicOff, Radio, Send, TriangleAlert, Volume2, VolumeX } from './icons';
import { Kbd, useController, useRenderCount } from './ui';

export function Subtitles() {
  const transcript = useJarvisStore((s) => s.liveTranscript);
  const reply = useJarvisStore((s) => s.replyText);
  const voiceState = useJarvisStore((s) => s.voiceState);
  return (
    <div className="subtitles" aria-live="polite">
      {transcript && (
        <p className={`subtitle subtitle-you${voiceState === 'LISTENING' ? ' is-live' : ''}`}>
          <span className="who">YOU</span> {transcript}
        </p>
      )}
      {reply && (
        <p className="subtitle subtitle-jarvis">
          <span className="who">J.A.R.V.I.S.</span> {reply}
        </p>
      )}
    </div>
  );
}

/**
 * What the microphone is doing, right where you are looking: opening, listening
 * (with a live input meter), transcribing, or why it could not hear you.
 */
export function ListeningPill() {
  const controller = useController();
  const listen = useJarvisStore((s) => s.listen);
  const wake = useJarvisStore((s) => s.wake.armed);
  const meter = useRef<HTMLSpanElement>(null);
  const capturing = listen.phase === 'listening' || listen.phase === 'starting';
  useEffect(() => {
    if (!capturing || !controller) return;
    let frame = 0;
    const draw = () => {
      sampleAudio();
      // Written straight to the DOM: the meter never causes a React render.
      if (meter.current) meter.current.style.transform = `scaleX(${Math.max(0.03, controller.voice.inputLevel).toFixed(3)})`;
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [capturing, controller]);

  const engine = listen.engine === 'local' ? 'Local Whisper' : listen.engine === 'browser' ? 'Browser recognizer' : null;
  if (listen.phase === 'notice' && listen.message) {
    return (
      <div className="listen-pill is-notice" role="alert">
        <TriangleAlert size={13} aria-hidden />
        <span className="listen-text">{listen.message}</span>
      </div>
    );
  }
  if (listen.phase === 'transcribing') {
    return (
      <div className="listen-pill is-busy" role="status">
        <Loader2 size={13} className="spin" aria-hidden />
        <span className="listen-text">{listen.engine === 'local' ? 'Transcribing on this Mac…' : 'Recognizing…'}</span>
        {engine && <span className="listen-engine">{engine}</span>}
      </div>
    );
  }
  if (capturing) {
    const starting = listen.phase === 'starting';
    return (
      <div className={`listen-pill is-live${starting ? ' is-starting' : ''}`} role="status">
        <span className="listen-dot" aria-hidden />
        <span className="listen-text">
          {starting ? 'Opening the microphone…' : listen.mode === 'ptt' ? 'Listening, release to send' : 'Listening, speak now'}
          {!starting && <small>{listen.mode === 'ptt' ? ' · Esc cancels' : ' · stops when you pause · tap again to send'}</small>}
        </span>
        <span className="listen-meter" aria-hidden>
          <span ref={meter} />
        </span>
        {engine && <span className="listen-engine">{engine}</span>}
      </div>
    );
  }
  if (wake) {
    return (
      <div className="listen-pill is-wake" role="status">
        <Radio size={12} aria-hidden />
        <span className="listen-text">Wake word on · say “Jarvis, …”</span>
      </div>
    );
  }
  return null;
}

export function CommandDock() {
  useRenderCount('CommandDock');
  const controller = useController();
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const listening = useJarvisStore((s) => s.listen.phase === 'listening' || s.listen.phase === 'starting');
  const transcribing = useJarvisStore((s) => s.listen.phase === 'transcribing');
  const available = useJarvisStore(canListen);
  const continuous = useJarvisStore((s) => s.settings.continuous);
  const hosted = useJarvisStore((s) => s.hosted);
  const teamName = useJarvisStore((s) => s.team?.name ?? null);
  const voiceOutput = useJarvisStore((s) => s.settings.voiceOutput);
  const mic = useJarvisStore((s) => s.mic);
  const busy = useJarvisStore((s) => s.runtimeState !== 'IDLE');
  const kill = useJarvisStore((s) => s.killSwitch.engaged);
  const subject = useJarvisStore((s) => s.portfolio?.projects.find((p) => p.hasTests)?.name ?? null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (!value || !controller) return;
    setText('');
    void controller.submit(value, 'text');
  };
  // Never a dead button: a blocked mic still explains itself when pressed.
  const micDisabled = !available;
  const micTitle = !available ? 'No speech recognizer is available here. Type instead.' : mic === 'denied' ? 'Microphone blocked. Press for how to allow it.' : listening ? 'Listening. Tap to send, or release if holding.' : 'Tap to talk (stops when you pause) · hold to talk · or hold Space';

  return (
    <div className="dock-wrap">
      <Subtitles />
      <ListeningPill />
      <form className="dock" onSubmit={submit} role="search" aria-label="Command J.A.R.V.I.S.">
        <button
          type="button"
          className={`mic${listening ? ' is-live' : ''}${transcribing ? ' is-busy' : ''}`}
          aria-label={micTitle}
          title={micTitle}
          aria-pressed={listening}
          disabled={micDisabled}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            // Keep receiving pointerup even if the pointer slides off the button mid-hold.
            e.currentTarget.setPointerCapture?.(e.pointerId);
            controller?.talkPress();
          }}
          onPointerUp={() => controller?.talkRelease()}
          onPointerCancel={() => controller?.talkRelease()}
          onClick={(e) => {
            // Enter/Space on the focused button (detail 0); pointer clicks are handled above.
            if (e.detail === 0) controller?.talkToggle();
          }}
        >
          {micDisabled || mic === 'denied' ? <MicOff size={18} /> : transcribing ? <Loader2 size={18} className="spin" /> : <Mic size={18} />}
        </button>
        <button
          type="button"
          className={`toggle${continuous ? ' is-on' : ''}`}
          aria-pressed={continuous}
          disabled={micDisabled}
          title='Continuous listening — acts only on phrases that start with "Jarvis"'
          onClick={() => {
            controller?.unlockAudio();
            updateSettings({ continuous: !continuous });
            controller?.voice.setContinuous(!continuous);
          }}
        >
          <Radio size={14} aria-hidden /> <span>Wake word</span>
        </button>
        <div className="dock-input">
          <input
            ref={input}
            id="command-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onFocus={() => controller?.unlockAudio()}
            placeholder={kill ? 'Kill switch engaged — release it to run commands' : 'Ask J.A.R.V.I.S. or type a command…'}
            aria-label="Command"
            autoComplete="off"
            spellCheck={false}
          />
          {!text && (
            <span className="dock-hint">
              <Kbd>Space</Kbd> talk · <Kbd>/</Kbd> type
            </span>
          )}
        </div>
        <button type="submit" className="send" aria-label="Send command" disabled={!text.trim()}>
          <Send size={15} />
        </button>
        <button type="button" className="icon-button" aria-label={voiceOutput ? 'Mute J.A.R.V.I.S.' : 'Unmute J.A.R.V.I.S.'} title={voiceOutput ? 'Voice on' : 'Voice off'} onClick={() => { if (voiceOutput) controller?.voice.stopSpeaking(); updateSettings({ voiceOutput: !voiceOutput }); }}>
          {voiceOutput ? <Volume2 size={15} /> : <VolumeX size={15} />}
        </button>
        <button type="button" className="palette-trigger" onClick={() => useJarvisStore.setState({ paletteOpen: true })} aria-label="Open command palette">
          <Command size={13} aria-hidden /> <Kbd>⌘K</Kbd>
        </button>
        {hosted ? (
          // No checkout on the hosted HQ: the one-tap action is the brief, not the diagnostic.
          <button type="button" className="diagnostic" disabled={busy || kill} onClick={() => void controller?.submit('Brief me', 'palette')} title="Kill-criterion count, your co-founder's messages, then leads or code">
            <BrainCircuit size={15} aria-hidden />
            <span>Brief me</span>
            {teamName && <small>{teamName}</small>}
          </button>
        ) : (
          <button type="button" className="diagnostic" disabled={busy || kill} onClick={() => void controller?.submit('Run the neural diagnostic', 'demo')} title={subject ? `Full real run on ${subject}: plan → recall → research → code → policy gate → tests` : 'Full end-to-end run'}>
            <BrainCircuit size={15} aria-hidden />
            <span>Run neural diagnostic</span>
            {subject && <small>{subject}</small>}
          </button>
        )}
      </form>
    </div>
  );
}
