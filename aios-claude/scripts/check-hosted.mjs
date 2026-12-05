#!/usr/bin/env node
// Render release preflight. Prints names/status only, never credentials.
const issues = [];
const check = (ok, message) => { console.log(`${ok ? 'OK' : 'MISSING'} ${message}`); if (!ok) issues.push(message); };
check(process.env.AIOS_HOSTED === '1', 'AIOS_HOSTED=1');
check((process.env.AIOS_SESSION_SECRET ?? '').length >= 32, 'AIOS_SESSION_SECRET (32+ random characters)');
for (const member of ['ROMAN', 'JANSEN']) check((process.env[`AIOS_ACCESS_${member}`] ?? '').length >= 10, `AIOS_ACCESS_${member} (10+ characters)`);
check(process.env.AIOS_ACCESS_ROMAN !== process.env.AIOS_ACCESS_JANSEN, 'Different access codes for the two accounts');
check(Boolean(process.env.AIOS_MONGODB_URI) || process.env.AIOS_PERSISTENT_DISK === '1', 'Durable storage configured');
if (!process.env.ANTHROPIC_API_KEY && !process.env.OPENAI_API_KEY) console.log('OPTIONAL Add a model API key for open-ended Jarvis reasoning. Messaging and deterministic commands still work.');
for (const name of ['AUTOINHERIT_CRM_URL', 'AUTOINHERIT_SALES_FEED_URL']) {
  const value = process.env[name];
  try {
    const url = new URL(value || '');
    check(url.protocol === 'https:' && !url.username && !url.password && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname), `${name} points to the public HTTPS service`);
  } catch { check(false, `${name} points to the public HTTPS service`); }
}
console.log(issues.length ? `${issues.length} release configuration item(s) need attention.` : 'Hosted configuration is ready. Verify health, both accounts, and shared messages after deployment.');
process.exitCode = issues.length ? 1 : 0;
