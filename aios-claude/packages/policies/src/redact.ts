const SECRET_PATTERNS: RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g,
  /sk-(?:proj-)?[A-Za-z0-9_-]{16,}/g,
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /xox[abpors]-[A-Za-z0-9-]{10,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /mongodb(?:\+srv)?:\/\/[^\s"'`]+/g,
  /postgres(?:ql)?:\/\/[^\s"'`]+/g,
];

const SECRET_ASSIGNMENT = /\b([A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASS|PRIVATE)[A-Z0-9_]*)\s*([=:])\s*(["']?)([^\s"'`]{4,})\3/g;

/** Masks credentials before anything is logged, persisted or shown in the HUD. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, '[redacted]');
  out = out.replace(SECRET_ASSIGNMENT, (_m, name: string, sep: string, quote: string) => `${name}${sep}${quote}[redacted]${quote}`);
  return out;
}

/** Compact, redacted preview of tool arguments for the audit log. */
export function previewArgs(args: unknown, max = 240): string {
  let text: string;
  try {
    text = typeof args === 'string' ? args : JSON.stringify(args) ?? '';
  } catch {
    text = '[unserializable]';
  }
  const redacted = redactSecrets(text);
  return redacted.length > max ? `${redacted.slice(0, max - 1)}…` : redacted;
}
