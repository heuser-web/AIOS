import { z } from 'zod';
import { parseCalendarRequest, splitDue } from './due';

/**
 * One explicit grammar for voice and text. The same parser runs in the browser
 * (to recognise "authorize" / "cancel" instantly) and on the server (authoritative).
 * Anything it does not recognise becomes an open question for the model router.
 * Isomorphic: no Node imports.
 */

const project = z.string().optional();

export const IntentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('diagnostic') }),
  z.object({ kind: z.literal('brief') }),
  z.object({ kind: z.literal('focus') }),
  z.object({ kind: z.literal('project_status'), project: z.string() }),
  z.object({ kind: z.literal('deadlines'), project }),
  z.object({ kind: z.literal('services') }),
  z.object({ kind: z.literal('investing') }),
  z.object({ kind: z.literal('sales') }),
  z.object({ kind: z.literal('memory_search'), query: z.string().min(1) }),
  z.object({ kind: z.literal('remember'), note: z.string().min(1), project }),
  z.object({ kind: z.literal('forget'), query: z.string().min(1) }),
  z.object({ kind: z.literal('research'), query: z.string().min(1), project }),
  z.object({ kind: z.literal('review_changes'), project }),
  z.object({ kind: z.literal('env_drift'), project }),
  z.object({ kind: z.literal('run_tests'), project }),
  z.object({ kind: z.literal('commit_plan'), project }),
  z.object({ kind: z.literal('apply_patch'), project }),
  z.object({ kind: z.literal('approve'), scope: z.string().optional() }),
  z.object({ kind: z.literal('deny') }),
  z.object({ kind: z.literal('cancel') }),
  z.object({ kind: z.literal('kill'), engage: z.boolean() }),
  z.object({ kind: z.literal('help') }),
  z.object({ kind: z.literal('playbook'), project }),
  z.object({ kind: z.literal('counsel'), question: z.string().min(1), project }),
  // The founders' channel and the code as GitHub sees it.
  z.object({ kind: z.literal('team_post'), text: z.string().min(1), teamKind: z.enum(['note', 'idea', 'ask', 'decision']), to: z.string().optional() }),
  z.object({ kind: z.literal('team_read'), from: z.string().optional() }),
  z.object({ kind: z.literal('team_asks'), of: z.string().optional() }),
  z.object({ kind: z.literal('code_activity'), project }),
  // Commitments, momentum and memory hygiene.
  z.object({ kind: z.literal('promise'), text: z.string().min(1), due: z.string().nullable() }),
  z.object({ kind: z.literal('commitments') }),
  z.object({ kind: z.literal('commitment_close'), query: z.string().min(1), status: z.enum(['done', 'dropped']), statement: z.string().optional() }),
  z.object({ kind: z.literal('trends'), project }),
  z.object({ kind: z.literal('calendar') }),
  z.object({
    kind: z.literal('calendar_add'),
    title: z.string().min(1),
    date: z.string().nullable(),
    start: z.string().nullable(),
    end: z.string().nullable(),
    /** Which calendar was named: "my calendar" → personal, "our / the shared calendar" → shared; null → the default. */
    calendar: z.enum(['personal', 'shared']).nullable(),
  }),
  z.object({ kind: z.literal('digest') }),
  z.object({ kind: z.literal('refresh_dossier'), project }),
  z.object({ kind: z.literal('off_record'), engage: z.boolean() }),
  z.object({ kind: z.literal('prune_memory') }),
  z.object({ kind: z.literal('ask'), question: z.string().min(1) }),
]);
export type Intent = z.infer<typeof IntentSchema>;
export type IntentKind = Intent['kind'];

/** A teammate as the grammar hears them: an id and every way the name is said. */
export interface SpokenMember {
  id: string;
  names: readonly string[];
}

export interface IntentContext {
  /** Resolves a spoken or typed project reference to a project id. */
  findProject?: (text: string) => string | undefined;
  /** The team, for "tell Jansen…" and "what did Roman say?". */
  members?: readonly SpokenMember[];
  /** "Now" for due dates ("by Friday"); defaults to the real clock. */
  now?: Date;
}

/** Team members from config in the grammar's shape. */
export function spokenMembers(members: ReadonlyArray<{ id: string; name: string; fullName?: string | undefined; aliases?: readonly string[] }>): SpokenMember[] {
  return members.map((m) => ({ id: m.id, names: [m.name, ...(m.fullName ? [m.fullName] : []), ...(m.aliases ?? [])].map((n) => n.toLowerCase().trim()).filter(Boolean) }));
}

/** The member named at the very start of `rest`, and what follows the name. */
function memberLead(rest: string, members: readonly SpokenMember[]): { id: string; remainder: string } | null {
  let best: { id: string; length: number } | null = null;
  for (const member of members) {
    for (const name of member.names) {
      if ((rest === name || rest.startsWith(`${name} `) || rest.startsWith(`${name},`) || rest.startsWith(`${name}:`)) && (!best || name.length > best.length)) best = { id: member.id, length: name.length };
    }
  }
  return best ? { id: best.id, remainder: rest.slice(best.length).replace(/^[\s,:;-]+/, '') } : null;
}

/** A member named anywhere in `text` ("messages from Jansen"). */
function memberIn(text: string, members: readonly SpokenMember[]): string | undefined {
  const haystack = ` ${text.replace(/[^a-z0-9' ]+/g, ' ')} `;
  let best: { id: string; length: number } | undefined;
  for (const member of members) for (const name of member.names) if (haystack.includes(` ${name} `) && (!best || name.length > best.length)) best = { id: member.id, length: name.length };
  return best?.id;
}

/** "know that the firm called" → "The firm called"; "to call the firm" → "Call the firm". */
function messageBody(original: string, remainderLength: number): { text: string; imperative: boolean } {
  let body = original.slice(original.length - remainderLength).trim();
  body = body.replace(/^know\b[\s,:]*/i, '').replace(/^(?:that|about)\b[\s,:]*/i, '');
  const imperative = /^to\s+\S/i.test(body);
  if (imperative) body = body.replace(/^to\s+/i, '');
  body = body.replace(/^[\s,:;-]+/, '');
  return { text: body.charAt(0).toUpperCase() + body.slice(1), imperative };
}

const TELL = /^(?:tell|message|text|ping|let|notify|update|inform|remind)\s+(.+)$/;
const ASK_MEMBER = /^ask\s+(.+)$/;
const NOTE_FOR = /^(?:a\s+)?(?:note|message|memo)\s+(?:for|to)\s+(.+)$/;
const LEAVE_FOR = /^(?:leave|send|write|drop)\s+(.+?)\s+an?\s+(?:note|message|memo)\b[\s,:]*(.+)$/;
const POST_TEAM = /^(?:post|send|share|put|drop|leave|write)\s+(?:a\s+|this\s+)?(?:note\s+|message\s+|update\s+)?(?:to|in|on|for)\s+(?:the\s+)?(?:team|channel|team channel|founders|founders'? channel|board|team board|hq)\b[\s,:]*(?:that\s+)?(.+)$/;
const DECISION = /^(?:log|record|file|note)\s+(?:a\s+|the\s+|our\s+|this\s+)?decision\b[\s,:]*(?:that\s+)?(.+)$|^decision\s*[:,]\s*(.+)$/;
const WE_DECIDED = /^we(?:'ve| have)?\s+(?:just\s+|officially\s+)?decided\s+(?:that\s+)?(.+)$/;
const TEAM_READ_ANY = /^(?:are there\s+)?(?:any|new|unread)\s+(?:new\s+|unread\s+)?(?:team\s+)?(?:messages|notes|updates)\b|^(?:read|check|open|show)\s+(?:me\s+)?(?:the\s+|my\s+|our\s+)?(?:team\s+|founders'?\s+)?(?:channel|messages|thread|board)\b|^(?:team|founders'?)\s+(?:update|channel|messages|thread|news|board)\b|^(?:catch me up on|update me on|what'?s new (?:with|in|on))\s+(?:the\s+)?(?:team|channel|board)\b|^(?:messages|notes|anything)\s+from\s+\w/;
const TEAM_READ_MEMBER = /^(?:what did|what has|has|did)\s+(.+?)\s+(?:say|said|post(?:ed)?|write|written|wrote|sen[dt]|leave|left|ask(?:ed)?|repl(?:y|ied)|answer(?:ed)?|message[ds]?)\b|^what'?s new (?:with|from)\s+(.+)$/;
const TEAM_ASKS = /^what (?:does|did|do)\s+(.+?)\s+need\b|^what do i owe\s+(.+)$|^(?:who(?:'s| is)|is anyone)\s+waiting on me\b|^(?:any|my|open|pending|outstanding)\s+(?:open\s+)?(?:asks|requests|action items)\b|^what (?:asks|requests) are (?:open|pending|waiting)\b/;
const CODE = /\b(?:latest|recent|new|last)\s+(?:commits?|pushes|code changes)\b|\bpull requests?\b|\b(?:open|any)\s+prs?\b|^what(?:'s| has| have)?\s+(?:shipped|been shipped|landed|been pushed|been merged|been committed)\b|\bwhat(?:'s| is)\s+new in the code\b|\bcode (?:activity|update|news)\b|\bwho (?:pushed|committed|merged)\b|^what did\s+.+?\s+(?:ship|push|commit|merge)\b/;

export interface NormalizedUtterance {
  /** Lower-cased, wake word and courtesy removed — used for matching. */
  text: string;
  /** Same span with original casing — used for queries and notes. */
  original: string;
  wake: boolean;
}

const WAKE = /^(?:(?:hey|ok|okay|yo)\s+)?(?:jarvis|j\.a\.r\.v\.i\.s\.?)\b[\s,.!:;-]*/i;
const TRAILING_WAKE = /[\s,]+(?:jarvis|j\.a\.r\.v\.i\.s\.?)[\s.!?]*$/i;
const COURTESY = /^(?:please|kindly|could you|can you|would you|will you|i need you to|i want you to|go and|just)\s+/i;

export function normalizeUtterance(raw: string): NormalizedUtterance {
  let text = raw.replace(/\s+/g, ' ').trim();
  let wake = false;
  if (WAKE.test(text)) {
    wake = true;
    text = text.replace(WAKE, '');
  }
  if (TRAILING_WAKE.test(text)) {
    wake = true;
    text = text.replace(TRAILING_WAKE, '');
  }
  for (let i = 0; i < 3 && COURTESY.test(text); i += 1) text = text.replace(COURTESY, '');
  text = text.replace(/[\s,]+please[.!?]*$/i, '').replace(/[.!?]+$/, '').trim();
  return { text: text.toLowerCase(), original: text, wake };
}

const words = (text: string) => (text ? text.split(/\s+/).length : 0);

const OFF_RECORD_ON = /^(?:(?:go|going|let'?s go|this is|we'?re|i'?m)\s+)?off the record\b|^(?:don'?t|do not) (?:remember|record|log|save|keep) (?:this|any of this|what i say|anything)\b|^stop (?:remembering|recording|logging)\b/;
const OFF_RECORD_OFF = /^(?:(?:go|going|let'?s go|we'?re|i'?m)\s+)?(?:back )?on the record\b|^(?:resume|start) (?:remembering|recording|logging)\b/;
/** "I'll …" forms that state a plan rather than a task ("I'll be in Reno") stay out of the commitments. */
const NOT_A_TASK = /^(?:be|have|need|want|like|think|see|know|let you know|probably|maybe|try|get back to you)\b/;
const PROMISE_SOFT = /^(?:i(?:'ll| will| shall)|i am going to|i'm going to|i'm gonna|i need to|i have to|i must|i've got to|i gotta)\s+(.+)$/d;
const PROMISE_FIRM = /^(?:remind me to|i promise(?: to)?|i commit to|i'm committing to)\s+(.+)$|^(?:add|log|file|track|set|make)\s+(?:a\s+|an\s+)?(?:commitment|promise|follow[- ]?up|to-?do|reminder)\s*(?:to|that|for|:|,)?\s*(.+)$|^(?:commitment|promise|to-?do)\s*[:,]\s*(.+)$/d;
const COMMITMENTS = /^(?:what (?:did|have) (?:i|we) (?:commit(?:ted)?|promise[d]?|sign(?:ed)? up)(?: to)?|what(?:'s| is) (?:overdue|on my plate)|what am i on the hook for|(?:is )?anything overdue|what(?:'s| is) overdue|(?:show|list|read|open|check)?\s*(?:me\s+)?(?:my |our |the )?(?:open )?(?:commitments|promises|follow[- ]?ups|to-?dos?|to-do list)\b|what (?:advice|have you told me)\b|what do i still owe\b)/;
const CLOSE_MARK = /^(?:mark|check off|tick off|cross off)\s+(?:the\s+|my\s+)?(.+?)(?:\s+(?:as\s+)?(?:done|complete|completed|finished|dropped))?$/d;
const CLOSE_DONE = /^(?:done with|finished with|i(?:'ve| have)? (?:done|finished|completed|sent|called|emailed|booked|merged|shipped))\s+(.+)$|^(.+?)\s+(?:is|was) (?:done|finished|complete|completed|sorted|handled|merged|sent|shipped)$/d;
const CLOSE_DROP = /^(?:drop|scrap|abandon|remove|delete)\s+(?:the\s+|my\s+|that\s+)?(?:commitment|promise|follow[- ]?up|to-?do|advice|reminder)s?\s*(?:to|about|on|for|:)?\s*(.+)$|^(?:drop|scrap)\s+(?:the\s+|my\s+)?(.+)$/d;
const TRENDS = /\b(?:trend(?:s|ing)?|momentum|(?:the |my |show (?:me )?the )?ledger|how am i (?:doing|tracking|trending|pacing)|how are we (?:tracking|trending|pacing)|what changed (?:this|last|in the last) week|week in review|weekly review|this week'?s numbers|build(?:ing)? (?:vs\.?|versus|or) sell(?:ing)?|am i (?:building|selling) (?:too much|enough))\b/;
const CALENDAR = /\b(?:(?:my |the )?calendar|my schedule|my meetings|what(?:'s| is) on (?:my|the) (?:agenda|schedule)|any meetings|meetings (?:today|tomorrow|this week)|(?:next|upcoming) (?:meeting|demo)s?)\b/;
const DIGEST = /^(?:send (?:me )?(?:the |my |a )?(?:morning |daily )?digest|(?:the |my )?(?:morning|daily) digest|test (?:the |my )?(?:notifications?|push(?:es)?|digest|phone alerts?)|what would (?:the|my) (?:morning )?digest say)\b/;
const REFRESH_DOSSIER = /^(?:refresh|update|rebuild|regenerate|rewrite|redo)\b.*\b(?:dossier|company profile|venture profile|profile)\b/;
const PRUNE = /^(?:clean ?up|prune|tidy(?: up)?|declutter|purge)\s+(?:your |my |the )?memor(?:y|ies)\b|^(?:clean|tidy) (?:up )?(?:your|the) memory\b|^forget (?:the )?(?:old|stale) (?:stuff|conversations?|briefs?)\b/;

const CAL_VERB = /^(?:add|put|schedule|book|create|block(?: off| out)?|set up|pencil in|make)\s+/;
const CAL_TARGET = /\s+(?:to|on|in|into|onto)\s+(?:my|our|the)\s+(?:(personal|private|own|shared|team|autoinherit|hq|joint|company|founders'?|business|work)\s+)?(?:google\s+)?calendar\b/d;

/**
 * "Add my date on Thursday to my calendar", "put the Reno demo on the shared calendar Friday at 2",
 * "schedule a call with Pat tomorrow at 10". A teammate named in the event (and no calendar named)
 * puts it on the shared calendar.
 */
function parseCalendarAdd(text: string, original: string, members: readonly SpokenMember[], now: Date): Intent | null {
  const verb = CAL_VERB.exec(text);
  if (!verb) return null;
  const target = CAL_TARGET.exec(text);
  const scheduling = /^(?:schedule|book|pencil in|block(?: off| out)?)\b/.test(text);
  if (!target && !scheduling) return null;
  let body = original;
  let calendar: 'personal' | 'shared' | null = null;
  if (target?.indices?.[0]) {
    const [from, to] = target.indices[0];
    body = `${original.slice(0, from)} ${original.slice(to)}`;
    const word = target[1];
    calendar = word ? (/^(?:personal|private|own)$/.test(word) ? 'personal' : 'shared') : /\sour\s/.test(target[0]) ? 'shared' : /\smy\s/.test(target[0]) ? 'personal' : null;
  }
  body = body.slice(verb[0].length).replace(/\s+/g, ' ').trim();
  const request = parseCalendarRequest(body, now);
  // "Book a flight" with no day or time is not a calendar entry.
  if (!target && !request.date && !request.start) return null;
  const lowered = ` ${body.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ')} `;
  if (!calendar && members.some((m) => m.names.some((n) => lowered.includes(` ${n} `)))) calendar = 'shared';
  return { kind: 'calendar_add', title: request.title, date: request.date, start: request.start, end: request.end, calendar };
}

/**
 * A question long enough to need reasoning rather than a lookup: 13+ words that ask something
 * (a question mark, or a question word up front). Commands ("tell…", "remember…") never qualify.
 */
export function isOpenQuestion(text: string, asked: boolean): boolean {
  if (words(text) < 13) return false;
  if (/^(?:tell|ask|message|text|ping|let|notify|remind|leave|send|post|log|record|remember|note|forget|research|look up|find|search|run|review|apply|refresh|update|mark|drop|add)\b/.test(text)) return false;
  return asked || /^(?:why|how|what|whats|what's|should|is|are|can|could|would|do|does|did|which|when|where|who|am i|are we|give me your|walk me through|explain|compare)\b/.test(text);
}

/** Commitment commands (promise, list, close), or null. Runs after the team grammar and before memory. */
function parseCommitment(text: string, original: string, asked: boolean, now: Date): Intent | null {
  // The captured span in the original casing (lower-casing keeps every index in place).
  const tail = (match: RegExpExecArray) => {
    const index = [...match].findIndex((g, i) => i > 0 && g !== undefined);
    const span = index > 0 ? match.indices?.[index] : undefined;
    return span ? original.slice(span[0], span[1]) : '';
  };
  if (COMMITMENTS.test(text)) return { kind: 'commitments' };
  const drop = CLOSE_DROP.exec(text);
  if (drop) return { kind: 'commitment_close', query: tail(drop), status: 'dropped' };
  const mark = CLOSE_MARK.exec(text);
  if (mark) return { kind: 'commitment_close', query: tail(mark), status: /\bdropped$/.test(text) ? 'dropped' : 'done' };
  const done = CLOSE_DONE.exec(text);
  if (done && !asked) return { kind: 'commitment_close', query: tail(done), status: 'done', statement: original };
  if (asked) return null;
  const firm = PROMISE_FIRM.exec(text);
  if (firm) {
    const { task, due } = splitDue(tail(firm), now);
    return task.split(/\s+/).length >= 2 ? { kind: 'promise', text: task, due } : null;
  }
  const soft = PROMISE_SOFT.exec(text);
  if (soft?.[1] && !NOT_A_TASK.test(soft[1])) {
    const { task, due } = splitDue(tail(soft), now);
    // Without a date, "I'll …" is just talk; with one, it is a promise worth holding.
    if (due && task.split(/\s+/).length >= 2) return { kind: 'promise', text: task, due };
  }
  return null;
}

const APPROVE = /^(?:yes[, ]+)?(?:authori[sz]e(?:d)?|approve(?:d)?|proceed|confirm(?:ed)?|go ahead|do it|green ?light|make it so|execute|engage|you have my authori[sz]ation|permission granted|granted|affirmative|run it)\b(.*)$/;
const DENY = /^(?:deny|denied|reject(?:ed)?|decline(?:d)?|negative|no|nope|don'?t|do not|hold off|not now|stand down|belay that|scratch that|cancel that|cancel the (?:approval|request))\b/;
const CANCEL = /^(?:cancel|stop|abort|never ?mind|halt|quiet|shush|silence|stop talking)\b/;
const KILL_ON = /\b(?:(?:engage|activate|hit|trigger|throw|flip)\s+(?:the\s+)?kill ?switch|kill ?switch(?:\s+(?:on|now|engage))?$|emergency stop|halt everything|stop everything|shut (?:it )?all down)\b/;
// Money questions about the brokerage account, never the Investor Council service ("is the investor council up" is a health check).
const INVESTING = /\binvest(?:or|ing|ment)? (?:account|portfolio|balance|returns?)\b|\binvestments\b|\b(?:trading|brokerage|paper|alpaca|stock) (?:account|portfolio|balance)\b|how much (?:am i|are we|is (?:my|the) (?:\w+ )?(?:account|portfolio)) (?:up|down)\b|\bpercent(?:age)? (?:am i |are we |is it )?(?:up|down)\b|\bp ?(?:&|and|n) ?l\b|\bequity\b|\bmy (?:stocks|positions|holdings)\b|\baccount (?:balance|value)\b/;
// AutoInherit CRM numbers. "The first usable sales loop" stays a deadline.
const SALES = /\bsales\b(?! loop)|\bpipeline\b|\bcrm (?:numbers|stats|metrics|update|report|status)\b|\bhow many (?:conversations|leads|pilots|firms)\b|\bconversation count\b|\bpaying (?:firms?|customers?|clients?)\b|\b(?:new|any) (?:website )?leads?\b|\b(?:able to|can) (?:you )?(?:access|see|read|reach)\b.*\b(?:crm|sales)\b|\bconnected to (?:the |my )?(?:crm|autoinherit)\b|\b(?:see|view) my (?:actual |real |live )?sales\b/;
const KILL_OFF = /\b(?:(?:release|disengage|deactivate|reset|turn off|lift)\s+(?:the\s+)?kill ?switch|kill ?switch off|resume (?:all )?operations|all clear)\b/;
// The playbook: tailored prompts, optionally for one venture ("what can I ask about GoMojo?").
const PLAYBOOK = /^(?:(?:show me |open |give me |list )?(?:the |your |my )?(?:playbook|prompt library|prompts|example prompts)|what (?:can|should|could|do) i ask(?: you)?|(?:what|which) (?:questions|prompts|things) (?:can|should|could) i ask|suggest (?:some )?(?:questions|prompts|things to ask)|things to ask|what to ask)\b/;
// Counsel: the owner wants a judgement, not a lookup. Checked last, after every command, so
// "run the tests" never becomes a debate; the model then answers verdict-first.
const COUNSEL = /^(?:should\b|is it (?:worth|wise|smart|safe|time|premature|a good idea|a mistake|a bad idea)|what do you think(?: about| of)?|what(?:'s| is) your (?:take|view|opinion|read|verdict|call|honest)|push back|challenge\b|play devil'?s advocate|devil'?s advocate|am i (?:wrong|right|crazy|missing|kidding)|are we (?:wrong|right|crazy|missing)|convince me|talk me (?:out of|into)|pros and cons|what(?:'s| is| are) the (?:risks?|downside|catch|trade-?offs?)|which (?:is|one is|one(?:'s)?|would be) (?:better|smarter|safer|first|cheaper)|would you\b|do you (?:think|believe|recommend|agree|buy)|rate my|critique\b|poke holes|be honest|give it to me straight|straight talk|tear (?:this|it|my) |sanity[- ]check|gut check|second opinion|your (?:honest )?(?:opinion|take|verdict))/;
const COUNSEL_ANYWHERE = /\b(?:or should (?:i|we)|worth it\b|(?:good|bad|terrible|smart|dumb) idea|push back on|devil'?s advocate|sanity[- ]check|gut check|second opinion|talk me out of|am i wrong|what would you do|is (?:that|this|it) (?:the )?(?:right|wrong|smart|best) (?:split|call|move|plan|choice|thing|priority|use of)|(?:right|wrong) (?:split|call|move|priority) (?:for|given|with))\b/;

/** True when the utterance is a bare authorization ("Jarvis, authorize deployment"). */
export function isApprovalUtterance(raw: string): boolean {
  const { text } = normalizeUtterance(raw);
  return APPROVE.test(text) && words(text) <= 7;
}

export function isDenialUtterance(raw: string): boolean {
  const { text } = normalizeUtterance(raw);
  return DENY.test(text) && words(text) <= 6;
}

export function parseIntent(raw: string, context: IntentContext = {}): Intent {
  const { text, original } = normalizeUtterance(raw);
  if (!text) return { kind: 'help' };
  const find = (t: string) => context.findProject?.(t);
  const projectIn = find(text);
  const withProject = <K extends string>(kind: K) => (projectIn ? { kind, project: projectIn } : { kind });

  if (KILL_OFF.test(text)) return { kind: 'kill', engage: false };
  if (KILL_ON.test(text)) return { kind: 'kill', engage: true };

  const approve = APPROVE.exec(text);
  if (approve && words(text) <= 7) {
    const scope = (approve[1] ?? '').trim();
    return scope ? { kind: 'approve', scope } : { kind: 'approve' };
  }
  if (DENY.test(text) && words(text) <= 6) return { kind: 'deny' };
  if (CANCEL.test(text) && words(text) <= 4) return { kind: 'cancel' };

  // A long question with a question word ("How many sessions did I spend this week versus outreach, and is
  // that the right split ten days from the kill criterion?") is for the model, which can look things up —
  // not for whichever keyword command it happens to mention.
  const asked = /\?\s*$/.test(raw.trim());
  const longQuestion = isOpenQuestion(text, asked);

  // The founders' channel comes before every command: "tell Jansen to run the tests" is a message, not a test run.
  const team = parseTeam(text, original, context.members ?? [], asked, longQuestion);
  if (team) return team;

  if (OFF_RECORD_OFF.test(text)) return { kind: 'off_record', engage: false };
  if (OFF_RECORD_ON.test(text)) return { kind: 'off_record', engage: true };
  if (PRUNE.test(text)) return { kind: 'prune_memory' };
  // "Can you add my date on Thursday to my calendar?" is a request, question mark or not.
  const event = parseCalendarAdd(text, original, context.members ?? [], context.now ?? new Date());
  if (event) return event;
  const commitment = parseCommitment(text, original, asked, context.now ?? new Date());
  if (commitment) return commitment;
  if (DIGEST.test(text)) return { kind: 'digest' };
  if (REFRESH_DOSSIER.test(text)) return withProject('refresh_dossier');
  if (!longQuestion && TRENDS.test(text)) return withProject('trends');
  if (!longQuestion && CALENDAR.test(text)) return { kind: 'calendar' };

  if (/^(?:help|commands|what can you do|what are your (?:commands|capabilities)|capabilities|how do i use (?:you|this))\b/.test(text)) return { kind: 'help' };
  if (/\b(?:neural )?diagnostic\b|\b(?:run|start|launch|play|show me) (?:the |a |your )?demo\b|\bdemo (?:sequence|mode|run)\b|\bself[- ]?test\b|show me what you (?:can do|got)|run (?:the )?(?:full )?sequence/.test(text)) return { kind: 'diagnostic' };

  const remember = /^(?:remember|note|make a note|log|jot down|save)(?: that| this)?[:,]?\s+(.+)$/.exec(text);
  if (remember?.[1]) return { kind: 'remember', note: original.slice(original.length - remember[1].length), ...(projectIn ? { project: projectIn } : {}) };

  const forget = /^(?:forget|unlearn|(?:delete|erase|remove|drop) (?:the |your |my )?(?:memory|note)(?: about| that)?)(?: that| about)?[:,]?\s+(.+)$/.exec(text);
  if (forget?.[1] && !/^(?:it|that|this|about it)$/.test(forget[1])) return { kind: 'forget', query: original.slice(original.length - forget[1].length) };

  const memory =
    /^(?:search|query|check|scan)\s+(?:my |your |the )?memor(?:y|ies)\s*(?:for|about|on|regarding)?\s*(.+)$/.exec(text) ??
    /^what do you (?:remember|know|recall) about\s+(.+)$/.exec(text) ??
    /^recall\s+(.+)$/.exec(text);
  if (memory?.[1]) return { kind: 'memory_search', query: original.slice(original.length - memory[1].length) };

  if (!longQuestion && CODE.test(text)) return withProject('code_activity');
  if (/^(?:apply|merge|land)\b.*\b(?:patch|fix|change|changes|diff|it)\b/.test(text)) return withProject('apply_patch');
  // Code commands are commands: a long question that merely mentions commits, tests or a diff goes to the model.
  if (!longQuestion) {
    if (/\b(?:run|execute|kick off|start|launch|fire(?: off)?|trigger)\b.*\b(?:tests?|test suite|suite|specs?|checks?|lint|typecheck|type check)\b/.test(text) || /^(?:the )?(?:tests?|test suite)\b/.test(text)) {
      return withProject('run_tests');
    }
    if (/\benv(?:ironment)?\b.*\b(?:drift|template|vars?|variables|keys?|check|audit|missing)\b|\bmissing (?:env|environment|config) (?:vars?|variables|keys?)\b|\.env\b/.test(text)) {
      return withProject('env_drift');
    }
    if (/\bcommit\b|\bstag(?:e|ing) plan\b|\bhow should i stage\b/.test(text)) return withProject('commit_plan');
    if (/\breview\b|\bdiff\b|\buncommitted\b|what (?:has |have )?changed|what'?s changed|\bwork in progress\b|\bwip\b/.test(text)) return withProject('review_changes');
  }

  const research =
    /^(?:research|look up|look into|find out|find|investigate|dig into|search for|search)\s+(.+)$/.exec(text) ??
    /^((?:where|why|when|how) did (?:we|i) .+)$/.exec(text) ??
    /^(what did (?:we|i) decide .+)$/.exec(text) ??
    /^(what(?:'s| is) (?:our|the) decision .+)$/.exec(text);
  if (research?.[1]) {
    const query = original.slice(original.length - research[1].length);
    return { kind: 'research', query, ...(projectIn ? { project: projectIn } : {}) };
  }

  // A request for judgement that happens to mention sales or a deadline is still a request for judgement.
  const askedForJudgement = /^(?:(?:hey|ok|okay|yo)\s+)?(?:jarvis|j\.a\.r\.v\.i\.s\.?)?[\s,.!:;-]*(?:would|should) you\b/i.test(raw.trim());
  const judgement = COUNSEL.test(text) || COUNSEL_ANYWHERE.test(text) || askedForJudgement;
  if (judgement && (longQuestion || /^(?:should|is it (?:worth|wise|smart|time|a good idea|a mistake))\b/.test(text))) {
    return { kind: 'counsel', question: original, ...(projectIn ? { project: projectIn } : {}) };
  }
  if (longQuestion) return { kind: 'ask', question: original };

  if (INVESTING.test(text)) return { kind: 'investing' };
  if (SALES.test(text)) return { kind: 'sales' };
  if (/what should (?:i|we) (?:focus|work) on|what(?:'s| is) (?:my |the )?(?:top )?priorit|where should i start|what(?:'s| is) most important|what(?:'s| is) next(?: for me)?$|plan (?:my|the) day/.test(text)) {
    return { kind: 'focus' };
  }
  if (/\bdeadlines?\b|\bdue\b|\bcountdown\b|kill[- ]?criterion|how (?:many|much) (?:days|time)|feature freeze|sales loop|key dates/.test(text)) {
    return withProject('deadlines');
  }
  if (/\bservices?\b|\bhealth\b|\buptime\b|\bservers?\b|\b(?:on|off)line\b|\bping\b|\bollama\b|\bis (?:the )?.+ (?:up|down|running|alive|healthy)\b/.test(text)) {
    return { kind: 'services' };
  }
  const statusWords = /\b(?:status|update|sitrep|progress|state|how(?:'s| is| are)|what(?:'s| is) (?:up|new|next|happening|going on) (?:with|on|for|in)|brief me on|tell me about|report on|where are we|catch me up on)\b/;
  if (projectIn && (statusWords.test(text) || words(text) <= 3)) return { kind: 'project_status', project: projectIn };
  if (/^(?:brief me|briefing|morning brief|daily brief|status(?: report)?|sitrep|report|overview|catch me up|what'?s (?:up|new|happening)|what(?:'s| is) the (?:status|situation|news)|how are we doing|how(?:'s| is) everything|give me (?:a|the) (?:rundown|summary|status|briefing)|portfolio)\b/.test(text)) {
    return { kind: 'brief' };
  }
  if (PLAYBOOK.test(text)) return withProject('playbook');
  // "Would you ship it?" is a request for judgement; the courtesy stripper removed the "would you".
  if (judgement) return { kind: 'counsel', question: original, ...(projectIn ? { project: projectIn } : {}) };
  return { kind: 'ask', question: original };
}

/** "tell Jansen…", "ask Roman to…", "log a decision…", "any messages?", "what does Jansen need?". */
function parseTeam(text: string, original: string, members: readonly SpokenMember[], asked: boolean, longQuestion = false): Intent | null {
  if (!members.length) return null;
  const post = (remainderLength: number, kind: 'note' | 'idea' | 'ask' | 'decision', to?: string): Intent | null => {
    const body = messageBody(original, remainderLength);
    if (!body.text) return null;
    const teamKind = kind === 'note' && body.imperative ? 'ask' : kind;
    return { kind: 'team_post', text: body.text, teamKind, ...(to ? { to } : {}) };
  };

  const idea = /^(?:(?:share|post|save|log) (?:an? )?idea(?: with the team)?|idea)\s*[:,-]?\s+(.+)$/.exec(text);
  if (idea?.[1] && !asked) return post(idea[1].length, 'idea');
  const decision = DECISION.exec(text);
  if (decision) {
    const clause = decision[1] ?? decision[2] ?? '';
    if (clause) return post(clause.length, 'decision');
  }
  // "We decided X, so should we…?" is a question that mentions a decision, not one to file.
  const decided = asked ? null : WE_DECIDED.exec(text);
  if (decided?.[1]) return post(decided[1].length, 'decision');
  const tell = TELL.exec(text);
  if (tell?.[1]) {
    const lead = memberLead(tell[1], members);
    if (lead?.remainder) return post(lead.remainder.length, /^remind\b/.test(text) ? 'ask' : 'note', lead.id);
  }
  const ask = ASK_MEMBER.exec(text);
  if (ask?.[1]) {
    const lead = memberLead(ask[1], members);
    if (lead?.remainder) return post(lead.remainder.length, 'ask', lead.id);
  }
  const noteFor = NOTE_FOR.exec(text);
  if (noteFor?.[1]) {
    const lead = memberLead(noteFor[1], members);
    if (lead?.remainder) return post(lead.remainder.length, 'note', lead.id);
  }
  const leave = LEAVE_FOR.exec(text);
  if (leave?.[1] && leave[2]) {
    const lead = memberLead(leave[1], members);
    if (lead && !lead.remainder) return post(leave[2].length, 'note', lead.id);
  }
  const posted = POST_TEAM.exec(text);
  if (posted?.[1]) return post(posted[1].length, 'note');

  // "What did Jansen post, and what has he shipped this week?" needs more than the board.
  if (longQuestion) return null;
  const asks = TEAM_ASKS.exec(text);
  if (asks) {
    const named = asks[1] ?? asks[2];
    const of = named ? memberIn(named, members) : undefined;
    if (!named || of) return of ? { kind: 'team_asks', of } : { kind: 'team_asks' };
  }
  const readMember = TEAM_READ_MEMBER.exec(text);
  if (readMember) {
    const from = memberIn(readMember[1] ?? readMember[2] ?? '', members);
    if (from) return { kind: 'team_read', from };
  }
  if (TEAM_READ_ANY.test(text)) {
    const from = memberIn(text, members);
    return from ? { kind: 'team_read', from } : { kind: 'team_read' };
  }
  return null;
}

/** Commands that read a checkout or run git and npm: they exist only where the code is on disk (not on the hosted HQ). */
export const CHECKOUT_INTENTS: ReadonlySet<IntentKind> = new Set(['diagnostic', 'review_changes', 'env_drift', 'run_tests', 'commit_plan', 'apply_patch']);

/** Commands the HUD offers in the palette and the help card. */
export const COMMAND_EXAMPLES: ReadonlyArray<{ say: string; kind: IntentKind; hint: string }> = [
  { say: 'Brief me', kind: 'brief', hint: 'Kill-criterion count, the next date, your co-founder and the code in three sentences' },
  { say: 'What should I focus on today?', kind: 'focus', hint: 'One action: open asks, new leads, pace, then the next step on file' },
  { say: 'How are AutoInherit sales?', kind: 'sales', hint: 'Live CRM numbers: conversations, pace, pilots, paying firms, stage moves' },
  { say: 'Any new leads?', kind: 'sales', hint: 'Website leads waiting in the CRM inbox' },
  { say: 'Tell Jansen the Reno firm wants a demo Thursday', kind: 'team_post', hint: 'Posts to the founders’ channel; he hears it if he is online' },
  { say: 'Ask Jansen to send the pilot terms', kind: 'team_post', hint: 'An ask: it stays open on the board until someone marks it done' },
  { say: 'Log a decision: the attorney pilot is free for 60 days', kind: 'team_post', hint: 'Filed as a decision both founders can find later' },
  { say: 'Any messages?', kind: 'team_read', hint: 'What your co-founder left since you last looked' },
  { say: 'What does Jansen need from me?', kind: 'team_asks', hint: 'Open asks waiting on you, oldest first' },
  { say: 'Deadlines', kind: 'deadlines', hint: 'Sales loop, paid SKU, feature freeze, kill criterion' },
  { say: 'What shipped this week?', kind: 'code_activity', hint: 'Recent commits and open pull requests on GitHub' },
  { say: 'How am I trending?', kind: 'trends', hint: 'The ledger: conversations, outreach, commits and meetings day by day, and what changed' },
  { say: "I'll call the Reno firm by Friday", kind: 'promise', hint: 'Holds you to it: overdue promises open the brief and reach your phone' },
  { say: 'What did I commit to?', kind: 'commitments', hint: 'Open promises, what is overdue, and advice I have given more than once' },
  { say: 'Done with the Reno call', kind: 'commitment_close', hint: 'Closes the matching promise or advice' },
  { say: "What's on my calendar?", kind: 'calendar', hint: 'Your personal and shared calendars: prospect meetings ahead and behind' },
  { say: 'Add my date on Thursday at 7 to my calendar', kind: 'calendar_add', hint: 'Adds it to your personal Google Calendar once you authorize' },
  { say: 'Put the Reno demo on the shared calendar Friday at 2', kind: 'calendar_add', hint: 'The calendar you and your co-founder both see' },
  { say: 'Send me the digest', kind: 'digest', hint: 'The morning digest now, and a test of your phone notifications' },
  { say: 'Refresh the AutoInherit profile', kind: 'refresh_dossier', hint: 'Drafts the venture state from live data; you authorize it' },
  { say: 'Off the record', kind: 'off_record', hint: 'Nothing you say is kept or learned until “back on the record”' },
  { say: 'Clean up your memory', kind: 'prune_memory', hint: 'Removes old conversation turns and stale brief echoes' },
  { say: 'Status on AutoInherit', kind: 'project_status', hint: 'Branch, last commit, planning position' },
  { say: 'Should we make the attorney pilot free?', kind: 'counsel', hint: 'A verdict first, measured against your own deadlines and rules' },
  { say: 'Research the launch checklist', kind: 'research', hint: 'Cited answer from the AutoInherit documents' },
  { say: 'What do you remember about the kill criterion?', kind: 'memory_search', hint: 'Hybrid BM25 + vector recall' },
  { say: 'Remember that the Reno firm prefers mornings', kind: 'remember', hint: 'A shared note both founders’ J.A.R.V.I.S. know' },
  { say: 'Review the uncommitted changes in AutoInherit', kind: 'review_changes', hint: 'Read-only diff review (on the Mac with the checkout)' },
  { say: 'Run the AutoInherit tests', kind: 'run_tests', hint: 'Executes code, so it asks for authorization (Mac only)' },
  { say: 'What can I ask?', kind: 'playbook', hint: 'The AutoInherit playbook on the panel' },
];
