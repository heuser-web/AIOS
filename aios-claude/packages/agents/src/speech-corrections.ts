/**
 * Speech-to-text knows English, not your projects. These corrections map what
 * Whisper actually hears ("Envy Drift", "roadblocks kit", "breathe me", "JAVIS")
 * onto the AIOS vocabulary before the grammar sees it. Each rule came from a
 * measured mis-hearing. Isomorphic.
 */

export interface VocabularyProject {
  name: string;
  aliases?: readonly string[];
}

const RULES: Array<[RegExp, string]> = [
  // Wake word.
  [/^\s*(?:hey |ok |okay )?(?:jarvis|j\.?a\.?r\.?v\.?i\.?s|javis|jarvas|jarvus|jervis|jarviss|garvis|travis|charvis|davis)\b[\s.,!:;-]*/i, 'Jarvis, '],
  // Commands.
  [/\b(?:breathe|breed|brie|brief|bree?f?) me\b/gi, 'brief me'],
  [/\bneuro[\s-]?diagnostics?\b/gi, 'neural diagnostic'],
  [/\b(?:envy|n\.?\s?v\.?|and v|in v|e\.?\s?n\.?\s?v\.?|enve?|environment)\s+(?:drift(?:ing|s|ed)?|drith|drif)\b/gi, 'env drift'],
  [/\benv drift (?=[A-Z])/g, 'env drift in '],
  [/\bauthori[sz]e\b/gi, 'authorize'],
  [/\b(?:a\s?thorize|author eyes|authorized it)\b/gi, 'authorize'],
  [/\bkill[\s-]?switch(?:es)?\b/gi, 'kill switch'],
  // Projects.
  [/\b(?:road ?blocks?|row ?blocks?|roblocks|rob ?lox|robloxs)\b/gi, 'Roblox'],
  [/\b(?:gomorrah|go ?mojo|gomo ?jo|go moho|gumojo|go mo jo)\b/gi, 'GoMojo'],
  // The venture's name, said as two words, and its former name (said out of habit).
  [/\bauto[ -]?inherit(?:s)?\b/gi, 'AutoInherit'],
  [/\b(?:life ?switch(?:es)?)\b/gi, 'AutoInherit'],
  [/\b(?:tag|tagged)\s?dat[ae]\s*(?:2(?:\.0)?|two|too|to)?(?:\s*(?:point|dot)\s*(?:oh|o|zero))?\b/gi, 'TagData2.0'],
  [/\b(?:life ?style)\b/gi, 'LifeStyle'],
  [/\b(?:i\.?\s?s\.?\s?(?:101|one oh one|one zero one))\b/gi, 'IS101'],
  [/\b(?:investor counsel|investor council)\b/gi, 'Investor Council'],
];

/** Applies the vocabulary rules, then canonicalizes known project names and aliases. */
export function correctTranscript(text: string, projects: readonly VocabularyProject[] = []): string {
  let out = text.replace(/\s+/g, ' ').trim();
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement);
  for (const project of projects) {
    for (const alias of [project.name, ...(project.aliases ?? [])]) {
      if (alias.length < 4) continue;
      const loose = alias
        .split(/\s+/)
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('\\s?');
      out = out.replace(new RegExp(`\\b${loose}\\b`, 'gi'), (match) => (match.replace(/\s/g, '').toLowerCase() === project.name.replace(/\s/g, '').toLowerCase() ? project.name : match));
    }
  }
  return out.replace(/,\s*,/g, ',').replace(/\s+([.,!?])/g, '$1').replace(/^Jarvis, ([.,!?]|$)/, 'Jarvis').trim();
}
