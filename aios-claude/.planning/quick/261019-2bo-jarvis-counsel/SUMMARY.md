---
quick_id: 261019-2bo
slug: jarvis-counsel
date: 2026-10-19
executed_inline: true
status: complete
---

# Summary: J.A.R.V.I.S. counsel

## Delivered

- `dossiers.ts` (new): eight venture dossiers (LifeSwitch, GoMojo, Investor Council in depth; Roblox kit, Cleo, LifeStyle, IS101, AIOS compact) with what/model/customers/stack/state/north star/key dates/hard rules/open questions/risks/stance; `dossierContext` renders focused dossiers plus one-liners within a character budget; `dossiersMentioned` resolves ventures through the portfolio aliases.
- `jarvis-persona.ts`: `COUNSEL_RULES` in every system prompt (verdict first, measured against the owner's own commitments, prefer selling/shipping, concede, never flatter, one action today); `COUNSEL_FORMAT` and `buildCounselPrompt`.
- `intents.ts`: `counsel` and `playbook` intents, parsed last; "would/should you" survives the courtesy stripper; two new command examples.
- `workers/counsel.ts` (new): `counsel` (dossiers → recall → live portfolio → structured verdict; spoken verdict/why/next, amber card on the panel, learns from the question), `playbook` (filtered prompts as a checklist artifact), `splitCounsel` parser with a graceful fallback.
- `orchestrator.ts`: dispatch for both intents; `ask` now carries the named venture's dossier (or the one in conversation) and allows longer written answers.
- `playbook.ts` (new): 141 prompts in eleven categories, each with the command it triggers and why; `playbookFor`/`inVenture` share venture logic with the HUD; `playbookMarkdown` → `docs/JARVIS-PLAYBOOK.md` via `scripts/playbook-doc.mjs`.
- `seed-memories.ts`: 51 new source-quoted facts (87 total) about LifeSwitch pricing, rules and open questions, GoMojo pricing conflict, promises and masterplan, Investor Council integrity rules and risks.
- HUD: Skills tab → **Playbook** (venture filter, search, counsel entries marked, tools behind a toggle); ⌘K lists every playbook prompt grouped by venture; checklists and counsel render as structured cards; styles appended after the cold-boot section.
- `apps/web/src/server/runtime.ts`: the dev runtime singleton retires itself when the agents bundle hot-reloads (streams closed → HUD reconnects with a new boot id), so new intents are reachable without restarting `next dev`.

## Verification

- `tests/counsel-playbook.test.ts`: every playbook prompt parsed by the real grammar with the owner's real aliases (four collisions found and fixed), command examples, counsel grammar incl. non-theft cases, `splitCounsel`, persona stance, dossier coverage and budgets. `tests/seeds.live.test.ts`: every seed quote verified against the real file on this Mac (one line-wrapped quote found and fixed). Full suite 441/441.
- Browser: "What can I ask about GoMojo?" → 45 prompts on the panel; "Should I keep building the CRM or start selling?" → in 6.1 s on gemma4-aios: *"Stop building and start selling. The CRM Sales Core was verified ten days ago and you must hit your sales loop by October 24th. Commit the CRM work to your branch now."* with the full card (condition, two risks, next). The first probe measured the stale pre-change runtime; the runtime swap fixed that without a restart.

## Deviations

- Not committed (no commit requested).
