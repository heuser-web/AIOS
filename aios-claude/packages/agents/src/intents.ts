import { z } from 'zod';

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
  z.object({ kind: z.literal('ask'), question: z.string().min(1) }),
]);
export type Intent = z.infer<typeof IntentSchema>;
export type IntentKind = Intent['kind'];

export interface IntentContext {
  /** Resolves a spoken or typed project reference to a project id. */
  findProject?: (text: string) => string | undefined;
}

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

const APPROVE = /^(?:yes[, ]+)?(?:authori[sz]e(?:d)?|approve(?:d)?|proceed|confirm(?:ed)?|go ahead|do it|green ?light|make it so|execute|engage|you have my authori[sz]ation|permission granted|granted|affirmative|run it)\b(.*)$/;
const DENY = /^(?:deny|denied|reject(?:ed)?|decline(?:d)?|negative|no|nope|don'?t|do not|hold off|not now|stand down|belay that|scratch that|cancel that|cancel the (?:approval|request))\b/;
const CANCEL = /^(?:cancel|stop|abort|never ?mind|halt|quiet|shush|silence|stop talking)\b/;
const KILL_ON = /\b(?:(?:engage|activate|hit|trigger|throw|flip)\s+(?:the\s+)?kill ?switch|kill ?switch(?:\s+(?:on|now|engage))?$|emergency stop|halt everything|stop everything|shut (?:it )?all down)\b/;
// Money questions about the brokerage account, never the Investor Council service ("is the investor council up" is a health check).
const INVESTING = /\binvest(?:or|ing|ment)? (?:account|portfolio|balance|returns?)\b|\binvestments\b|\b(?:trading|brokerage|paper|alpaca|stock) (?:account|portfolio|balance)\b|how much (?:am i|are we|is (?:my|the) (?:\w+ )?(?:account|portfolio)) (?:up|down)\b|\bpercent(?:age)? (?:am i |are we |is it )?(?:up|down)\b|\bp ?(?:&|and|n) ?l\b|\bequity\b|\bmy (?:stocks|positions|holdings)\b|\baccount (?:balance|value)\b/;
// LifeSwitch CRM numbers. "The first usable sales loop" stays a deadline.
const SALES = /\bsales\b(?! loop)|\bpipeline\b|\bcrm (?:numbers|stats|metrics|update|report|status)\b|\bhow many (?:conversations|leads|pilots|firms)\b|\bconversation count\b|\bpaying (?:firms?|customers?|clients?)\b|\b(?:new|any) (?:website )?leads?\b|\b(?:able to|can) (?:you )?(?:access|see|read|reach)\b.*\b(?:crm|sales)\b|\bconnected to (?:the |my )?(?:crm|lifeswitch)\b|\b(?:see|view) my (?:actual |real |live )?sales\b/;
const KILL_OFF = /\b(?:(?:release|disengage|deactivate|reset|turn off|lift)\s+(?:the\s+)?kill ?switch|kill ?switch off|resume (?:all )?operations|all clear)\b/;
// The playbook: tailored prompts, optionally for one venture ("what can I ask about GoMojo?").
const PLAYBOOK = /^(?:(?:show me |open |give me |list )?(?:the |your |my )?(?:playbook|prompt library|prompts|example prompts)|what (?:can|should|could|do) i ask(?: you)?|(?:what|which) (?:questions|prompts|things) (?:can|should|could) i ask|suggest (?:some )?(?:questions|prompts|things to ask)|things to ask|what to ask)\b/;
// Counsel: the owner wants a judgement, not a lookup. Checked last, after every command, so
// "run the tests" never becomes a debate; the model then answers verdict-first.
const COUNSEL = /^(?:should\b|is it (?:worth|wise|smart|safe|time|premature|a good idea|a mistake|a bad idea)|what do you think(?: about| of)?|what(?:'s| is) your (?:take|view|opinion|read|verdict|call|honest)|push back|challenge\b|play devil'?s advocate|devil'?s advocate|am i (?:wrong|right|crazy|missing|kidding)|are we (?:wrong|right|crazy|missing)|convince me|talk me (?:out of|into)|pros and cons|what(?:'s| is| are) the (?:risks?|downside|catch|trade-?offs?)|which (?:is|one is|one(?:'s)?|would be) (?:better|smarter|safer|first|cheaper)|would you\b|do you (?:think|believe|recommend|agree|buy)|rate my|critique\b|poke holes|be honest|give it to me straight|straight talk|tear (?:this|it|my) |sanity[- ]check|gut check|second opinion|your (?:honest )?(?:opinion|take|verdict))/;
const COUNSEL_ANYWHERE = /\b(?:or should (?:i|we)|worth it\b|(?:good|bad|terrible|smart|dumb) idea|push back on|devil'?s advocate|sanity[- ]check|gut check|second opinion|talk me out of|am i wrong|what would you do)\b/;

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

  if (/^(?:apply|merge|land)\b.*\b(?:patch|fix|change|changes|diff|it)\b/.test(text)) return withProject('apply_patch');
  if (/\b(?:run|execute|kick off|start|launch|fire(?: off)?|trigger)\b.*\b(?:tests?|test suite|suite|specs?|checks?|lint|typecheck|type check)\b/.test(text) || /^(?:the )?(?:tests?|test suite)\b/.test(text)) {
    return withProject('run_tests');
  }
  if (/\benv(?:ironment)?\b.*\b(?:drift|template|vars?|variables|keys?|check|audit|missing)\b|\bmissing (?:env|environment|config) (?:vars?|variables|keys?)\b|\.env\b/.test(text)) {
    return withProject('env_drift');
  }
  if (/\bcommit\b|\bstag(?:e|ing) plan\b|\bhow should i stage\b/.test(text)) return withProject('commit_plan');
  if (/\breview\b|\bdiff\b|\buncommitted\b|what (?:has |have )?changed|what'?s changed|\bwork in progress\b|\bwip\b/.test(text)) return withProject('review_changes');

  const research =
    /^(?:research|look up|look into|find out|find|investigate|dig into|search for|search)\s+(.+)$/.exec(text) ??
    /^((?:where|why|when|how) did (?:we|i) .+)$/.exec(text) ??
    /^(what did (?:we|i) decide .+)$/.exec(text) ??
    /^(what(?:'s| is) (?:our|the) decision .+)$/.exec(text);
  if (research?.[1]) {
    const query = original.slice(original.length - research[1].length);
    return { kind: 'research', query, ...(projectIn ? { project: projectIn } : {}) };
  }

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
  const askedForJudgement = /^(?:(?:hey|ok|okay|yo)\s+)?(?:jarvis|j\.a\.r\.v\.i\.s\.?)?[\s,.!:;-]*(?:would|should) you\b/i.test(raw.trim());
  if (COUNSEL.test(text) || COUNSEL_ANYWHERE.test(text) || askedForJudgement) return { kind: 'counsel', question: original, ...(projectIn ? { project: projectIn } : {}) };
  return { kind: 'ask', question: original };
}

/** Commands the HUD offers in the palette and the help card. */
export const COMMAND_EXAMPLES: ReadonlyArray<{ say: string; kind: IntentKind; hint: string }> = [
  { say: 'Run the neural diagnostic', kind: 'diagnostic', hint: 'Full end-to-end run on your most active project' },
  { say: 'Brief me', kind: 'brief', hint: 'Portfolio, deadlines and services in three sentences' },
  { say: 'What should I focus on today?', kind: 'focus', hint: 'Priority from deadlines, activity and open work' },
  { say: 'Status on GoMojo', kind: 'project_status', hint: 'Branch, uncommitted work, planning position' },
  { say: 'Check env drift in LifeSwitch', kind: 'env_drift', hint: 'Keys the code reads that the template never mentions' },
  { say: 'Review the uncommitted changes in GoMojo', kind: 'review_changes', hint: 'Read-only diff review' },
  { say: 'How should I commit the Roblox kit?', kind: 'commit_plan', hint: 'Explicit-path staging plan — never git add -A' },
  { say: 'Run the LifeSwitch tests', kind: 'run_tests', hint: 'Executes code, so it asks for authorization' },
  { say: 'Apply the patch', kind: 'apply_patch', hint: 'Writes a staged patch into the repo — asks first' },
  { say: 'Research the CRM AI provider decision', kind: 'research', hint: 'Cited answer from your planning docs' },
  { say: 'What do you remember about the kill criterion?', kind: 'memory_search', hint: 'Hybrid BM25 + vector recall' },
  { say: 'Remember that Reno launches after Vegas', kind: 'remember', hint: 'Writes a semantic memory' },
  { say: 'Forget that Reno launches after Vegas', kind: 'forget', hint: 'Removes the closest note you taught me' },
  { say: 'Check services', kind: 'services', hint: 'Ollama, Investor Council, Roblox proxy' },
  { say: 'How is my investor account doing?', kind: 'investing', hint: 'Equity, percent up since the start and today' },
  { say: 'How are LifeSwitch sales?', kind: 'sales', hint: 'Live CRM numbers: kill criterion, pilots, stage moves' },
  { say: 'Deadlines', kind: 'deadlines', hint: 'Live from your GSD key dates' },
  { say: 'Should I keep building the CRM or start selling?', kind: 'counsel', hint: 'A verdict first, measured against your own deadlines and rules' },
  { say: 'What can I ask about GoMojo?', kind: 'playbook', hint: 'Tailored prompts for one venture' },
];
