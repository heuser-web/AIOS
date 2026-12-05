'use client';

import { useState, type FormEvent } from 'react';
import styles from './LoginForm.module.css';

interface Props {
  teamName: string;
  venture: string;
  members: Array<{ id: string; name: string }>;
}

/** Sign-in for the hosted HQ. The code is checked on the server; the session lives in an HttpOnly cookie. */
export function LoginForm({ teamName, venture, members }: Props) {
  const [member, setMember] = useState(members[0]?.id ?? '');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showCode, setShowCode] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!member || !code || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ member, code }) });
      if (response.ok) {
        window.location.assign('/');
        return;
      }
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      setError(body.error ?? 'Sign-in failed.');
      setCode('');
    } catch {
      setError('The HQ did not answer. Check your connection.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className={`login ${styles.login}`}>
      <form className={`login-card ${styles.card}`} onSubmit={(e) => void submit(e)} aria-labelledby="login-title">
        <p className="login-eyebrow">{venture.toLowerCase() === 'autoinherit' ? 'AUTOINHERIT' : venture.toUpperCase()} / FOUNDERS’ WORKSPACE</p>
        <h1 id="login-title">{teamName}</h1>
        <p className="login-lede">Your shared space to build AutoInherit. Stay in sync, work through ideas, and get help from a Jarvis that knows you.</p>
        {members.length === 0 ? (
          <p className="login-error" role="alert">No founder can sign in yet: set AIOS_ACCESS_&lt;NAME&gt; for each founder on the server (at least 10 characters).</p>
        ) : (
          <>
            <fieldset className="login-who">
              <legend>Who’s signing in</legend>
              {members.map((m) => (
                <label key={m.id} className={member === m.id ? 'is-on' : ''}>
                  <input type="radio" name="member" value={m.id} checked={member === m.id} onChange={() => { setMember(m.id); setCode(''); setError(null); }} />
                  {m.name}
                </label>
              ))}
            </fieldset>
            <label className="login-code">
              <span>Access code</span>
              <input type={showCode ? "text" : "password"} autoComplete="current-password" value={code} onChange={(e) => setCode(e.target.value)} required minLength={1} autoFocus />
            </label>
            <button type="button" className={styles.reveal} aria-pressed={showCode} onClick={() => setShowCode((v) => !v)}>{showCode ? 'Hide access code' : 'Show access code'}</button>
            {error && <p className="login-error" role="alert">{error}</p>}
            <button type="submit" className="login-go" disabled={busy || !code}>{busy ? 'Checking…' : 'Enter HQ'}</button>
          </>
        )}
        <p className="login-foot">Your own sign-in. Your own Jarvis. One shared AutoInherit workspace. You stay signed in for 30 days on this browser.</p>
      </form>
    </main>
  );
}
