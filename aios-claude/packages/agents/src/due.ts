/**
 * Due dates, task wording and sentence matching for commitments. Isomorphic (no Node imports):
 * the command grammar uses it in the browser too.
 */

function localDate(at: Date): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
}

const STOP = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'your', 'you', 'our', 'into', 'onto', 'from', 'then', 'than', 'them', 'they', 'their', 'have', 'has',
  'will', 'would', 'should', 'could', 'just', 'now', 'today', 'tomorrow', 'please', 'before', 'after', 'about', 'boss', 'sir', 'next', 'step', 'action',
  'make', 'sure', 'get', 'got', 'one', 'all', 'any', 'are', 'was', 'were', 'its', "it's", 'out', 'off', 'over', 'more', 'also', 'still', 'first',
]);

/** Content words of a sentence, for matching restated promises and repeated advice. */
export function contentTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[‘’]/g, "'")
      .split(/[^a-z0-9']+/)
      .map((t) => t.replace(/^'+|'+$/g, '').replace(/(?:'s|s)$/, ''))
      .filter((t) => t.length >= 3 && !STOP.has(t) && !/^\d+$/.test(t)),
  );
}

/** Overlap of two sentences' content words: the larger of Jaccard and containment of the smaller set. */
export function similarity(a: string, b: string): number {
  const x = contentTokens(a);
  const y = contentTokens(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const t of x) if (y.has(t)) shared += 1;
  const jaccard = shared / (x.size + y.size - shared);
  const containment = shared / Math.min(x.size, y.size);
  // Containment only counts when the smaller sentence has enough substance to mean something.
  return Math.max(jaccard, Math.min(x.size, y.size) >= 3 ? containment * 0.85 : 0);
}

const WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

const WEEKDAY = '(?:mon|tue|tues|wed|wednes|thu|thur|thurs|fri|sat|satur|sun)(?:day)?';
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DUE_WORDS = [
  'today', 'tonight', 'eod', 'eow', 'tomorrow(?: morning| afternoon| evening| night)?',
  '(?:this|next) (?:week|weekend|month)', '(?:the )?end of (?:the )?(?:day|week|month)',
  `(?:this |next )?${WEEKDAY}`, `in (?:\\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) (?:days?|weeks?)`,
  `${MONTH}\\.? \\d{1,2}(?:st|nd|rd|th)?`, '(?:the )?\\d{1,2}(?:st|nd|rd|th)', '\\d{4}-\\d{2}-\\d{2}', '\\d{1,2}/\\d{1,2}',
].join('|');
/** A due phrase at the end of a sentence: "… by Friday", "… tomorrow", "… by the end of the week". */
const DUE_TAIL = new RegExp(`[\\s,]+(?:(?:by|on|before|until|no later than|for|due)\\s+)?(${DUE_WORDS})$`, 'i');

function startOfDay(at: Date): Date {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate());
}

function addDays(at: Date, days: number): Date {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() + days);
}

/** Monday-based weekday: Monday 0 … Sunday 6. */
function mondayIndex(at: Date): number {
  return (at.getDay() + 6) % 7;
}

/**
 * A spoken due phrase → local YYYY-MM-DD, or null when it is not a date. Relative words are
 * resolved against `now`: "Friday" is the coming Friday (today if it is Friday), "next Friday"
 * the Friday of next week, "this week" its Friday, "end of the month" its last day.
 */
export function parseDue(phrase: string, now: Date = new Date()): string | null {
  const p = phrase.toLowerCase().replace(/\s+/g, ' ').replace(/^(?:by|on|before|until|no later than|for|due)\s+/, '').trim();
  const today = startOfDay(now);
  const iso = (d: Date) => localDate(d);
  if (/^(?:today|tonight|eod|(?:the )?end of (?:the )?day)$/.test(p)) return iso(today);
  if (/^tomorrow\b/.test(p)) return iso(addDays(today, 1));
  const friday = (weekOffset: number) => addDays(today, 4 - mondayIndex(today) + weekOffset * 7);
  if (/^(?:this week|eow|(?:the )?end of (?:the )?week)$/.test(p)) {
    const f = friday(0);
    return iso(f < today ? today : f);
  }
  if (p === 'next week') return iso(friday(1));
  if (p === 'this weekend') return iso(addDays(today, 6 - mondayIndex(today)));
  if (p === 'next weekend') return iso(addDays(today, 13 - mondayIndex(today)));
  if (/^(?:this month|(?:the )?end of (?:the )?month)$/.test(p)) return iso(new Date(today.getFullYear(), today.getMonth() + 1, 0));
  if (p === 'next month') return iso(new Date(today.getFullYear(), today.getMonth() + 2, 0));
  const inN = /^in (\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten) (day|week)s?$/.exec(p);
  if (inN) {
    const n = Number(inN[1]) || NUMBERS[inN[1] as string] || 1;
    return iso(addDays(today, inN[2] === 'week' ? n * 7 : n));
  }
  const weekday = new RegExp(`^(this |next )?(${WEEKDAY})$`).exec(p);
  if (weekday) {
    const name = weekday[2] as string;
    const target = WEEKDAY_NAMES.findIndex((w) => w.startsWith(name.slice(0, 3)));
    if (target < 0) return null;
    if (weekday[1] === 'next ') {
      // The named day in next week (weeks start on Monday).
      return iso(addDays(today, 7 - mondayIndex(today) + ((target + 6) % 7)));
    }
    return iso(addDays(today, (target - today.getDay() + 7) % 7));
  }
  const monthDay = new RegExp(`^(${MONTH})\\.? (\\d{1,2})(?:st|nd|rd|th)?$`).exec(p);
  if (monthDay) {
    const month = MONTHS.indexOf((monthDay[1] as string).slice(0, 3));
    let d = new Date(today.getFullYear(), month, Number(monthDay[2]));
    if (d.getTime() < addDays(today, -60).getTime()) d = new Date(today.getFullYear() + 1, month, Number(monthDay[2]));
    return iso(d);
  }
  const ordinal = /^(?:the )?(\d{1,2})(?:st|nd|rd|th)$/.exec(p);
  if (ordinal) {
    const day = Number(ordinal[1]);
    let d = new Date(today.getFullYear(), today.getMonth(), day);
    if (d < today) d = new Date(today.getFullYear(), today.getMonth() + 1, day);
    return iso(d);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(p)) return p;
  const slash = /^(\d{1,2})\/(\d{1,2})$/.exec(p);
  if (slash) {
    let d = new Date(today.getFullYear(), Number(slash[1]) - 1, Number(slash[2]));
    if (d.getTime() < addDays(today, -60).getTime()) d = new Date(today.getFullYear() + 1, Number(slash[1]) - 1, Number(slash[2]));
    return iso(d);
  }
  return null;
}

/** Splits "call the Reno firm by Friday" into the task and its due date. */
export function splitDue(text: string, now: Date = new Date()): { task: string; due: string | null } {
  const clean = text.replace(/\s+/g, ' ').replace(/[.!]+$/, '').trim();
  const tail = DUE_TAIL.exec(clean);
  if (!tail) return { task: tidyTask(clean), due: null };
  const due = parseDue(tail[1] as string, now);
  if (!due) return { task: tidyTask(clean), due: null };
  return { task: tidyTask(clean.slice(0, tail.index)), due };
}

/** "to call the firm" → "Call the firm". */
export function tidyTask(text: string): string {
  const t = text.replace(/^(?:to|that i(?:'ll| will)?|that we(?:'ll| will)?)\s+/i, '').replace(/[\s,;:-]+$/, '').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

/** "Friday" within the week, "tomorrow", "today", otherwise "December 10". */
export function spokenDue(due: string, now: Date = new Date()): string {
  const [y, m, d] = due.split('-').map(Number);
  const date = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  const days = Math.round((date.getTime() - startOfDay(now).getTime()) / 86_400_000);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  const weekday = WEEKDAY_NAMES[date.getDay()] as string;
  const name = weekday.charAt(0).toUpperCase() + weekday.slice(1);
  if (days > 1 && days < 7) return name;
  if (days < -1 && days > -7) return `last ${name}`;
  const month = date.toLocaleString('en-US', { month: 'long' });
  return `${month} ${date.getDate()}`;
}

/** Verbs a next action starts with; the last sentence of an answer that starts with one is advice. */
const ACTION_VERBS = 'ask|book|build|call|cancel|check|clear|close|confirm|connect|cut|decide|delete|deploy|demo|draft|drop|email|e-mail|finish|fix|follow up|freeze|get|import|invite|land|list|log|merge|message|move|open|pause|pick|pitch|post|prepare|push|put|reach out|record|reply|review|run|schedule|sell|send|set|ship|show|sign|spend|start|stop|test|text|turn|update|write';
const ACTION_VERB = new RegExp(`^(?:${ACTION_VERBS})\\b`, 'i');
/** "Your next step is to …", "Today: …", "Action: …" in front of the instruction. */
const ACTION_LEAD = /^(?:(?:your |the )?(?:one |single )?(?:next|first) (?:step|action|move)(?: today)?(?: is)?(?: to)?[:,]?\s+|today[:,]\s+|action[:,]\s+)/i;

/**
 * The concrete next action in an answer: its last sentence when that sentence is an instruction
 * ("Merge the CRM branch into main today."). Null when the answer ends any other way.
 */
export function adviceFrom(answer: string): string | null {
  const sentences = answer.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+(?=[A-Z"“])/);
  const last = (sentences[sentences.length - 1] ?? '').trim();
  if (!last || last.endsWith('?')) return null;
  const body = last.replace(/^next\s*:\s*/i, '').replace(/[.!]+$/, '').trim();
  // "Boss, merge the branch" — a leading address is dropped only when an instruction follows it.
  const candidates = [body, body.replace(/^[A-Z][\w' ]{0,24},\s+/, '')].map((c) => c.replace(ACTION_LEAD, ''));
  const action = candidates.find((c) => ACTION_VERB.test(c));
  if (!action) return null;
  const words = action.split(/\s+/).length;
  if (words < 3 || words > 30) return null;
  return tidyTask(action);
}


const CLOCK = '(?:\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)?|noon|midnight)';
const CLOCK_RANGE = new RegExp(`(?:\\bfrom\\s+)?\\b(${CLOCK})\\s*(?:-|–|to|until|till)\\s*(${CLOCK})(?![\\w:])`, 'i');
const CLOCK_AT = new RegExp(`\\b(?:at|@|around)\\s+(${CLOCK})(?![\\w:])`, 'i');
const CLOCK_BARE = /\b(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?))(?![\w:])/i;
const DURATION = /\bfor\s+(an?|one|two|three|four|half an?|\d+(?:\.\d+)?)\s*(minutes?|mins?|hours?|hrs?)\b/i;
const DATE_IN_TEXT = new RegExp(`(?:\\b(?:on|by|for|this coming)\\s+)?\\b(${DUE_WORDS})\\b`, 'i');

/** "7pm" → "19:00", "7:30" → "19:30" (1–7 without am/pm read as afternoon), "9" → "09:00", "noon" → "12:00". */
export function parseClock(raw: string, hint?: 'am' | 'pm'): string | null {
  const s = raw.toLowerCase().replace(/\s+/g, '');
  if (s === 'noon') return '12:00';
  if (s === 'midnight') return '00:00';
  const m = /^(\d{1,2})(?::(\d{2}))?(a\.?m\.?|p\.?m\.?)?$/.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (h > 23 || min > 59) return null;
  const mer = m[3] ? (m[3].startsWith('p') ? 'pm' : 'am') : hint;
  if (mer === 'pm' && h < 12) h += 12;
  else if (mer === 'am' && h === 12) h = 0;
  else if (!mer && h >= 1 && h <= 7) h += 12;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function plusMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  const total = (((h ?? 0) * 60 + (m ?? 0) + minutes) % 1_440 + 1_440) % 1_440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export interface CalendarRequest {
  title: string;
  /** Local YYYY-MM-DD, or null when no day was said. */
  date: string | null;
  /** Local HH:MM, or null for an all-day event. */
  start: string | null;
  end: string | null;
}

/**
 * "a demo with the Reno firm on Friday from 2 to 3pm" → title, day and times. Every phrase it
 * understands is removed from the title; what is left, tidied, is the event's name.
 */
export function parseCalendarRequest(body: string, now: Date = new Date()): CalendarRequest {
  let rest = ` ${body.replace(/\s+/g, ' ').trim()} `;
  let date: string | null = null;
  let start: string | null = null;
  let end: string | null = null;
  const dateMatch = DATE_IN_TEXT.exec(rest);
  if (dateMatch) {
    const parsed = parseDue(dateMatch[1] as string, now);
    if (parsed) {
      date = parsed;
      if (/tonight/i.test(dateMatch[1] as string)) start = '19:00';
      rest = `${rest.slice(0, dateMatch.index)} ${rest.slice(dateMatch.index + dateMatch[0].length)}`;
    }
  }
  const range = CLOCK_RANGE.exec(rest);
  if (range) {
    const endMer = /p\.?m/i.test(range[2] as string) ? 'pm' : /a\.?m/i.test(range[2] as string) ? 'am' : undefined;
    end = parseClock(range[2] as string);
    const asPm = parseClock(range[1] as string, endMer ?? 'pm');
    const asAm = parseClock(range[1] as string, 'am');
    start = /[ap]\.?m/i.test(range[1] as string) ? parseClock(range[1] as string) : asPm && end && asPm <= end ? asPm : asAm;
    rest = `${rest.slice(0, range.index)} ${rest.slice(range.index + range[0].length)}`;
  } else {
    const at = CLOCK_AT.exec(rest) ?? CLOCK_BARE.exec(rest);
    if (at) {
      start = parseClock(at[1] as string);
      rest = `${rest.slice(0, at.index)} ${rest.slice(at.index + at[0].length)}`;
    }
  }
  const duration = DURATION.exec(rest);
  if (duration) {
    const amount = /^half/i.test(duration[1] as string) ? 0.5 : Number(duration[1]) || NUMBERS[(duration[1] as string).toLowerCase()] || 1;
    const minutes = Math.round(/^h/i.test(duration[2] as string) ? amount * 60 : amount);
    if (start && !end) end = plusMinutes(start, minutes);
    rest = `${rest.slice(0, duration.index)} ${rest.slice(duration.index + duration[0].length)}`;
  }
  // A time with no day means today (or tomorrow, once that time has passed).
  if (!date && start) {
    const [h, m] = start.split(':').map(Number);
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h ?? 0, m ?? 0);
    date = localDate(at.getTime() < now.getTime() ? addDays(at, 1) : at);
  }
  const title = rest
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:(?:an?|the|my|our|some)\s+)+/i, '')
    .replace(/^(?:event|meeting|appointment)\s+(?:for|called|titled|named)\s+/i, '')
    .replace(/\s+(?:on|at|for|from|to|in|by|this|next)$/i, '')
    .replace(/[,;:\s]+$/, '')
    .trim();
  return { title: title ? title.charAt(0).toUpperCase() + title.slice(1) : 'Event', date, start, end };
}
