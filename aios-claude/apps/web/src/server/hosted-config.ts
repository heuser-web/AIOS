/** The public CRM destination only. The private sales-feed path/token never reaches a browser. */
export function crmDestination(env: Record<string, string | undefined> = process.env): string | undefined {
  const explicit = env.AUTOINHERIT_CRM_URL?.trim();
  const candidate = explicit || env.AUTOINHERIT_SALES_FEED_URL;
  if (!candidate) return undefined;
  try {
    const url = new URL(candidate);
    if (url.username || url.password) return undefined;
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
    if (url.protocol !== 'https:' && !(env.AIOS_HOSTED !== '1' && local && url.protocol === 'http:')) return undefined;
    if (env.AIOS_HOSTED === '1' && local) return undefined;
    if (!explicit) return `${url.origin}/crm`;
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch { return undefined; }
}
