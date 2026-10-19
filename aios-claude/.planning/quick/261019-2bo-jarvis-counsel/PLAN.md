---
quick_id: 261019-2bo
slug: jarvis-counsel
date: 2026-10-19
executed_inline: true
status: complete
---

# Quick task: J.A.R.V.I.S. counsel — dossiers, a pushy persona, and a tested playbook

**Why inline:** the spec is the owner's own words ("pushy, not a yes-man, not a contrarian, dialed in on all my companies, a very detailed set of prompts") plus the repositories themselves; the deliverable is a synthesis of those repos that the orchestrator must hold in one context.

## Goal

Make J.A.R.V.I.S. materially smarter about LifeSwitch, GoMojo and the Investor Council, opinionated in the way the owner asked for, and give the owner a large, tailored, *working* prompt library.

## Tasks

1. **Dossiers** — one structured dossier per configured venture (what, model, customers, stack, state, north star, key dates, hard rules, open questions, risks, stance), rendered into model context within a 16K-window budget. → verify: every configured project has a dossier; focused context ≤ 9,000 chars.
2. **Persona** — counsel rules in every system prompt; a counsel format (VERDICT / WHY / CONDITION / RISKS / NEXT). → verify: persona tests.
3. **Grammar** — `counsel` and `playbook` intents, checked last so no existing command is stolen; "would/should you" survives courtesy stripping. → verify: grammar tests including the collision cases.
4. **Counsel worker** — recall + dossiers + live portfolio → verdict-first completion; spoken verdict/why/next, written card on the panel; `ask` also gets dossiers. → verify: parser unit tests, live browser run on the local model.
5. **Playbook** — 140+ prompts across eleven categories, each parsed by the real grammar with the owner's real aliases in a test; Playbook tab with venture filter and search; ⌘K entries; generated `docs/JARVIS-PLAYBOOK.md`. → verify: table-driven parse test, browser screenshots.
6. **Seed memories** — ~50 new source-quoted facts; a live test verifies every quote against the file on this Mac. → verify: seeds live test.
7. **Dev runtime swap** — the server singleton retires itself when agents code hot-reloads, so new intents are reachable without a process restart. → verify: counsel answers in the browser after the change without restarting `next dev`.

## Out of scope

Cloud model routing changes; the OpenAI build.
