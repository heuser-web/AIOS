'use client';

import { useEffect, useState } from 'react';
import { CALLSIGN_OPTIONS } from '@aios/agents/persona';
import { updateSettings, useJarvisStore, type SttChoice, type TtsEngine } from '@/lib/jarvis/store';
import { VoiceEngine } from '@/lib/jarvis/voice-engine';
import { X } from './icons';
import { Kbd, useController } from './ui';

export function SettingsPanel() {
  const controller = useController();
  const open = useJarvisStore((s) => s.settingsOpen);
  const settings = useJarvisStore((s) => s.settings);
  const voices = useJarvisStore((s) => s.voices);
  const engines = useJarvisStore((s) => s.ttsEngines);
  const recognition = useJarvisStore((s) => s.recognition);
  const stt = useJarvisStore((s) => s.stt);
  const mic = useJarvisStore((s) => s.mic);
  const [realtime, setRealtime] = useState<{ configured: boolean; on: boolean }>({ configured: false, on: false });
  // The founder's own name is a callsign option; another founder's is not.
  const myName = useJarvisStore((s) => s.team?.members.find((m) => m.id === s.team?.me)?.name ?? null);
  const callsigns = myName ? [...CALLSIGN_OPTIONS.filter((c) => c !== 'Roman'), myName] : [...CALLSIGN_OPTIONS];
  const [custom, setCustom] = useState('');
  const [inputs, setInputs] = useState<Array<{ deviceId: string; label: string }>>([]);
  useEffect(() => {
    if (!open || !controller) return;
    void controller.api.realtimeConfigured().then((configured) => setRealtime((r) => ({ ...r, configured })));
    void VoiceEngine.inputDevices().then(setInputs);
  }, [open, controller, mic]);
  if (!open) return null;
  const close = () => useJarvisStore.setState({ settingsOpen: false });
  const localOk = stt.capture && stt.state !== 'error';
  const localNote = !stt.capture
    ? "This browser can't record raw audio"
    : stt.state === 'ready'
      ? 'Ready · runs on this Mac, works in Safari and Chrome, audio never leaves the machine'
      : stt.state === 'error'
        ? `Unavailable: ${stt.error ?? 'model failed to load'}`
        : 'Loading the model (first load ~1 s; first download ~140 MB)…';
  const sttOptions: Array<{ id: SttChoice; label: string; available: boolean; note: string }> = [
    { id: 'auto', label: 'Auto', available: true, note: 'Local Whisper, falling back to the browser recognizer' },
    { id: 'local', label: 'Local Whisper', available: localOk, note: localNote },
    { id: 'browser', label: 'Browser recognizer', available: recognition, note: recognition ? 'Safari sends audio to Apple (needs Dictation on); Chrome sends it to Google' : 'Not available in this browser' },
  ];
  const engineOptions: Array<{ id: TtsEngine; label: string; available: boolean; note: string }> = [
    { id: 'auto', label: 'Auto', available: true, note: 'Best available: ElevenLabs → macOS voice → browser' },
    { id: 'mac', label: 'macOS voice', available: engines.mac, note: 'Real audio from the system synthesizer → live FFT' },
    { id: 'elevenlabs', label: 'ElevenLabs', available: engines.elevenlabs, note: engines.elevenlabs ? 'Streaming TTS → live FFT' : 'Set ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID' },
    { id: 'browser', label: 'Browser voice', available: engines.browser, note: 'No audio stream: word-timed envelope, labelled as such' },
  ];
  return (
    <div className="overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="settings" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header>
          <h2 id="settings-title">Voice &amp; display</h2>
          <button type="button" className="icon-button" onClick={close} aria-label="Close settings">
            <X size={15} />
          </button>
        </header>
        <fieldset>
          <legend>Callsign</legend>
          <div className="chips">
            {callsigns.map((c) => (
              <button key={c} type="button" className={settings.callsign === c ? 'is-on' : ''} aria-pressed={settings.callsign === c} onClick={() => updateSettings({ callsign: c })}>
                {c}
              </button>
            ))}
          </div>
          <form className="inline" onSubmit={(e) => { e.preventDefault(); if (custom.trim()) updateSettings({ callsign: custom.trim().slice(0, 24) }); setCustom(''); }}>
            <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Custom callsign" aria-label="Custom callsign" maxLength={24} />
            <button type="submit">Set</button>
          </form>
        </fieldset>
        <fieldset>
          <legend>Speech engine</legend>
          {engineOptions.map((o) => (
            <label key={o.id} className={`radio${o.available ? '' : ' is-off'}`}>
              <input type="radio" name="engine" checked={settings.engine === o.id} disabled={!o.available} onChange={() => updateSettings({ engine: o.id })} />
              <span>{o.label}</span>
              <small>{o.note}</small>
            </label>
          ))}
          {voices.length > 0 && (
            <label className="field">
              <span>macOS voice</span>
              <select value={settings.voiceName} onChange={(e) => updateSettings({ voiceName: e.target.value })}>
                {voices.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name} ({v.locale.replace('_', '-')})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            <span>Rate · {settings.rate} wpm</span>
            <input type="range" min={140} max={240} step={5} value={settings.rate} onChange={(e) => updateSettings({ rate: Number(e.target.value) })} />
          </label>
          <button type="button" className="ghost" onClick={() => { controller?.unlockAudio(); void controller?.voice.speak(`Voice check, ${settings.callsign}. Bass and treble now drive the cortex.`); }}>
            Test voice
          </button>
        </fieldset>
        <fieldset>
          <legend>Speech recognition</legend>
          {sttOptions.map((o) => (
            <label key={o.id} className={`radio${o.available ? '' : ' is-off'}`}>
              <input type="radio" name="stt" checked={settings.sttEngine === o.id} disabled={!o.available && settings.sttEngine !== o.id} onChange={() => updateSettings({ sttEngine: o.id })} />
              <span>{o.label}</span>
              <small>{o.note}</small>
            </label>
          ))}
          <label className="field">
            <span>Microphone</span>
            <select value={settings.micDeviceId} onChange={(e) => controller?.setMicDevice(e.target.value)} aria-label="Microphone">
              <option value="">System default</option>
              {inputs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          <p className="note">
            Tap the mic and speak: it stops when you pause. Or hold the mic or <Kbd>Space</Kbd> and release to send; <Kbd>Esc</Kbd> cancels. Microphone: {mic === 'granted' ? 'allowed' : mic === 'denied' ? 'blocked for this page' : mic === 'unsupported' ? 'unavailable' : 'not asked yet'}.
          </p>
        </fieldset>
        <fieldset>
          <legend>Listening</legend>
          <label className="check">
            <input type="checkbox" checked={settings.proactiveVoice} onChange={(e) => updateSettings({ proactiveVoice: e.target.checked })} />
            <span>Proactive interrupts speak aloud (routines, deadlines, approvals)</span>
          </label>
          {realtime.configured && (
            <label className="check">
              <input
                type="checkbox"
                checked={realtime.on}
                onChange={(e) => {
                  const on = e.target.checked;
                  setRealtime((r) => ({ ...r, on }));
                  void controller?.toggleRealtime(on);
                }}
              />
              <span>OpenAI Realtime voice (WebRTC, experimental, uses your OpenAI key)</span>
            </label>
          )}
        </fieldset>
        <fieldset>
          <legend>Display</legend>
          <label className="check">
            <input type="checkbox" checked={settings.reducedMotion} onChange={(e) => updateSettings({ reducedMotion: e.target.checked })} />
            <span>Reduced motion</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.lowPower} onChange={(e) => updateSettings({ lowPower: e.target.checked })} />
            <span>Low-power brain (fewer points, no bloom)</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.bootSequence} onChange={(e) => updateSettings({ bootSequence: e.target.checked })} />
            <span>Boot sequence on load (skipped with reduced motion; add ?boot=skip to a URL to skip once)</span>
          </label>
        </fieldset>
      </div>
    </div>
  );
}
