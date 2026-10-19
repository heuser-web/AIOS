const STOPWORDS = new Set(
  'a an and are as at be been but by can could did do does for from had has have how i if in into is it its just me my no not of on or our so than that the their them then there these they this to too was we were what when where which who why will with would you your'.split(' '),
);

/** Splits camelCase and snake_case so `byProfile` and `CRM_AI_PROVIDER` match their parts. */
function splitIdentifiers(text: string): string {
  return text.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}

function stem(token: string): string {
  if (token.length > 5 && token.endsWith('ing')) return token.slice(0, -3);
  if (token.length > 4 && token.endsWith('ed')) return token.slice(0, -2);
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

/** Deterministic tokenizer shared by the keyword and vector retrievers. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  const raw = text.toLowerCase();
  // Whole identifiers first (crm_ai_provider, byprofile) so exact names score highest.
  for (const match of raw.matchAll(/[a-z0-9]+(?:[_.-][a-z0-9]+)+/g)) {
    const whole = match[0].replace(/[.-]/g, '_');
    if (whole.length >= 3) out.push(whole);
  }
  for (const word of splitIdentifiers(text).toLowerCase().split(/[^a-z0-9]+/)) {
    if (word.length < 2 && !/^\d$/.test(word)) continue;
    if (STOPWORDS.has(word)) continue;
    out.push(stem(word));
  }
  return out;
}
