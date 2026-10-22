'use client';

import { useState, type FormEvent } from 'react';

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
    <main className="login">
      <form className="login-card" onSubmit={(e) => void submit(e)} aria-labelledby="login-title">
        <p className="login-eyebrow">J.A.R.V.I.S. · {venture}</p>
        <h1 id="login-title">{teamName}</h1>
        <p className="login-lede">The founders’ command center: live sales, the board you share, and a chief of staff who knows the company.</p>
        {members.length === 0 ? (
          <p className="login-error" role="alert">No founder can sign in yet: set AIOS_ACCESS_&lt;NAME&gt; for each founder on the server (at least 10 characters).</p>
        ) : (
          <>
            <fieldset className="login-who">
              <legend>Who’s signing in</legend>
              {members.map((m) => (
                <label key={m.id} className={member === m.id ? 'is-on' : ''}>
                  <input type="radio" name="member" value={m.id} checked={member === m.id} onChange={() => setMember(m.id)} />
                  {m.name}
                </label>
              ))}
            </fieldset>
            <label className="login-code">
              <span>Access code</span>
              <input type="password" autoComplete="current-password" value={code} onChange={(e) => setCode(e.target.value)} required minLength={1} autoFocus />
            </label>
            {error && <p className="login-error" role="alert">{error}</p>}
            <button type="submit" className="login-go" disabled={busy || !code}>{busy ? 'Checking…' : 'Enter HQ'}</button>
          </>
        )}
        <p className="login-foot">Signed in for 30 days on this browser. Lost a device? Rotate AIOS_SESSION_SECRET on the server to sign everyone out.</p>
      </form>
    </main>
  );
}
