# AIOS · J.A.R.V.I.S. — AutoInherit HQ

**AutoInherit HQ now opens directly into a shared founder workspace when hosted.** Roman and Jansen have independent profiles, personal Jarvis history, shared ideas, threaded replies, decisions, and assigned asks. Messages are stored in MongoDB before delivery is confirmed. See [the current deployment guide](docs/HQ-DEPLOY.md) for the two-service CRM + HQ release.

**As of 2026-10-19 this AIOS runs one company: AutoInherit.** Every other venture is archived in
[`aios.config.json`](aios.config.json) (kept for history, off every surface: no dossier, memory,
rule or prompt about them reaches J.A.R.V.I.S. or the shared HQ; set `"archived": false` to bring
one back). It is also built for **two founders**, Roman and Jansen:

- **The founders' board** (the **Team** tab, first in the left wing): notes, asks and decisions
  either founder leaves for the other. Say *“tell Jansen the Reno firm wants a demo”*, *“ask
  Roman to send the pilot terms”*, *“log a decision: the pilot is free for 60 days”*, *“any
  messages?”*, *“what does Jansen need from me?”*. A post reaches the other founder's HUD at
  once (toast, chime, read aloud); asks stay open until someone marks them done.
- **A AutoInherit brief and focus**: the kill-criterion count and pace first, then what your
  co-founder left you, then new leads or code. *“What should I focus on today?”* starts with
  asks waiting on you.
- **Code as GitHub sees it**: *“what shipped this week?”*, *“any open pull requests?”*.
- **Hosted on Render** for both founders (`AIOS_HOSTED=1`): a sign-in per founder, Claude as
  the model, AutoInherit read through GitHub, state backed up to MongoDB, and no git, npm or
  shell at all. Your Mac links to it so both share one board and one set of notes. Step by
  step: **[docs/HQ-DEPLOY.md](docs/HQ-DEPLOY.md)**.

What follows describes the Mac build, which keeps everything that needs the checkout.

A voice-first mission control over **your** projects. A procedural 3D brain at the centre lights
up as real work moves through it: the orchestrator plans, memory recalls, the research and
coding workers read and draft against your actual repositories, and anything that executes code
or touches a repo stops at a crimson approval gate until you authorize it by voice or click.

It reads your machine, not sample data. On first load it ranks your projects by how much you
actually work on them (Claude Code sessions + commits + recency). Today that puts **AutoInherit**
first: 44 sessions, the CRM Sales Core complete, the first usable sales loop due 2026‑10‑24 and the kill‑criterion date on
2026‑12‑14 — all read live from your GSD planning files.

## Run it

```sh
cd ~/Documents/ChatGPT/AIOS/aios-claude
npm install          # once
ollama pull gemma4:26b-mlx embeddinggemma:300m   # once: the local brain (18 GB) + memory embedder (0.6 GB)
ollama create gemma4-aios -f models/gemma4-aios.Modelfile   # once: same weights, 16K window (~20 GB, not 27)
npm run jarvis       # production build + server → http://127.0.0.1:3330
```

`npm run dev` also works (slower first load). Safari and Chrome both work for talking.
No keys, accounts or cloud services are needed: your words are transcribed on this Mac by
**Whisper** (the model, ~140 MB, downloads once into `.cache/models`), replies use your Mac's
built-in **Daniel** (en‑GB) voice, and the model is your local Ollama: **Gemma 4 26B-A4B** (MLX
build) for speech and code review alike, with `embeddinggemma:300m` for memory. Without them AIOS
falls back to `gemma4:12b` / `qwen3-coder` and keyword memory. **Ctrl+C** stops the server, even with the HUD open.

Why this model, measured on this 36 GB M5 Max with AIOS's own prompts (grounded answers, abstaining,
a planted prompt injection, multi-step reasoning, code bugs): Gemma 4 26B scored 41/42 + 18/18 on the
harder set with ~75 ms to first word and 75–100 tok/s, using 18 GB. `gemma4:12b` scored 41/42 + 15/18
at ~300 ms and ~45 tok/s; Qwen 3.6 35B-A3B 36/42 + 12/18 in 24 GB (it misread the kill rule);
`gpt-oss:20b` obeyed the planted injection; `qwen3-coder` said "yes" to a rule it should have refused.
Thinking mode was 7–44 s to first word, too slow for voice.

### Your first minute

1. **Cold boot.** The page opens on an arc-reactor gate with a power-on self-test read from the
   live subsystems (event stream, model route, memory, portfolio, voice, Whisper, renderer, policy
   gate); a line stays pending until its check really resolves. Click or press any key: that one
   gesture unlocks audio and ignites the HUD. The reticle collapses, the hit lands (flash,
   shockwave, a synthesized sub-bass played through the same analyser that drives the brain, so
   the bloom answers a real FFT), the cortex streams in from the dark, the rings unroll, the panels
   materialise, and J.A.R.V.I.S. greets you. **Esc** skips it. It is off under reduced motion, can be
   turned off in Settings → Display, and `?boot=skip` skips it once.
2. **Tap the mic** and say *“brief me”*. It stops listening when you pause; the brain fires
   and three sentences come back. (Or hold **Space**, speak, and let go. Or type it.)
3. Press **Run neural diagnostic**. Watch it, for real, on AutoInherit:
   rank projects → plan → hybrid memory recall (amber beams) → scan the code's env reads →
   draft a `.env.local.example` patch (live diff, right panel) → `git apply --check` →
   **policy gate**: the rings lock crimson.
4. Say *“Jarvis, authorize”* or press **AUTHORIZE** — your 193-test AutoInherit unit suite runs and streams into the trace.
5. Say *“apply the patch”* when you want it in the repo — that is a second, separate authorization.

| Keys | |
|---|---|
| Tap the **mic** | hands-free: listens until you pause (tap again to send early) |
| Hold **Space** or the mic | push-to-talk: release to send (works from the empty command box; interrupts J.A.R.V.I.S.) |
| **⌘K** | command palette (every command and project action) |
| **⌘⇧K** | global kill switch: aborts running work, voids approvals, blocks execution |
| **/** | focus the command box · **Esc** cancel listening / stop speaking / close |

Things to say: *“status on GoMojo”*, *“what should I focus on today?”*, *“how should I commit
the Roblox kit?”*, *“review the uncommitted changes in GoMojo”*, *“research the CRM AI provider
decision”*, *“what do you remember about the kill criterion?”*, *“remember that Reno launches
after Vegas”*, *“forget that Reno launches after Vegas”*, *“check services”*, *“deadlines”*. Turn on **Wake word** to talk hands-free; it
only acts on phrases that start with “Jarvis”.

## What is real

- **Your portfolio, live** (`packages/portfolio`): git status/log via `--no-optional-locks`
  (never touches your index), GSD `STATE.md` position, key dates and open questions, Claude Code
  session counts (file names only — transcripts are never opened), and health checks of the
  services you run (Ollama, Investor Council API, Roblox Claude proxy). Projects live in
  [`aios.config.json`](aios.config.json).
- **Env drift → patch**: finds keys your code reads (`process.env.X`, aliases, destructuring,
  `import.meta.env`) that the template never documents, quotes the code comment that explains
  each one, writes a git-applicable patch into the AIOS outbox, and proves it applies.
  On AutoInherit it finds `CRM_AI_PROVIDER`, `CRM_AI_MODEL`, `ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY`, `SIGNATURE_PROVIDER` and `AI_SORT_MODEL` — the CRM launch checklist tells
  you to set some of these, yet the template doesn't list them.
- **Reviews and commit plans**: read-only diff review (credentials, conflict markers, debug
  output, data churn, big removals) with an optional local model summary; commit plans
  group files by area and stage **explicit paths only — never `git add -A`**.
- **Five-tier memory** (`packages/memory`): working · episodic · semantic · procedural ·
  archival, retrieved by meaning with a local embedding model (`embeddinggemma:300m`, vectors
  cached in `.aios/embeddings.json`) fused by reciprocal rank (k=60) with BM25 hits that contain
  every query term, so exact names still win. On paraphrased questions over the curated facts it
  ranks the right one first 18/22 times (keyword + hashed vectors: 14/22). If Ollama is off it falls
  back to BM25 + hashed vectors. 36 curated facts from your docs are re-checked against the exact
  source line at boot (stale ones are flagged); 384 archival chunks from your READMEs, CLAUDE.md
  and planning files are cited by `path:line`.
- **Learns from conversation**: say something durable in passing (*“we're pushing Reno to January
  15th”*) and J.A.R.V.I.S. files it as a dated note. The local model proposes the fact; it is kept
  only if its quote appears word for word in what you said. *“Forget that…”* removes the note and
  every conversation turn and episode that repeated it. Dates handed to the model carry their weekday
  and distance (*2026-11-07 (Saturday, in 20 days)*), because local models guess calendar arithmetic.
- **Voice that drives the brain honestly**: replies are synthesized to real audio and played
  through a Web Audio `AnalyserNode`, so `uAudioBass` (cortex swell, core glow) and
  `uAudioTreble` (spark speed) come from a true FFT of J.A.R.V.I.S.'s voice. Your mic is a real
  FFT too. The browser-voice fallback exposes no audio, so it is labelled **WORD-TIMED
  ENVELOPE** rather than passed off as FFT.
- **Listening that works in any browser and stays on your Mac**: an AudioWorklet captures raw
  audio, a voice-activity detector ends hands-free turns when you pause, and Whisper
  (`base.en`, ONNX) transcribes it inside the AIOS server in ~0.4 s. Live captions appear while
  you talk. A vocabulary layer fixes measured mis-hearings before the grammar sees them
  (*“Gomorrah”* → GoMojo, *“roadblocks kit”* → Roblox kit, *“breathe me”* → brief me). A pill
  above the dock always says what the mic is doing, and if it can't hear you, exactly what to fix.
- **Vocal Brevity Law in code**: every spoken reply is cut to ≤ 3 sentences / 60 words;
  code, lists and URLs go to the panels, never to your ears.
- **Proactive interrupts**: background routines (service watch, repo watch, deadline watch,
  approval reminders, memory verification) pulse the brainstem and speak up when something
  changes — *“Pardon the interruption, Boss: the Investor Council API just stopped answering.”*,
  a new commit landing in GoMojo, or a key date reaching 14, 7, 3, 2, 1 or 0 days.

## Your other repos and live numbers

- **Every folder you've opened in Cursor** joins the board at boot (`discovery.cursor` in
  [`aios.config.json`](aios.config.json)). AIOS reads Cursor's `workspaceStorage/*/workspace.json`
  for the folder paths and file times only — Cursor's databases and chat transcripts are never
  opened. Discovered projects get git status, reviews, commit plans, docs in memory and GSD
  planning; they never get a test script or a patch target (add them to `projects` by hand for
  that). Folders inside `~/Library` (iCloud), `~/Applications` and temp space are skipped, as are
  folders that only hold other repos. Hide one with `discovery.exclude`. Restart to pick up new ones.
  Cursor agent chats count toward activity next to Claude Code sessions.
- **Investor account** (`feeds.investing`): AIOS asks your running Investor Council API for
  `/api/account` and `/api/positions` — it holds no Alpaca keys of its own. "Percent up" is
  measured from `startingEquity` ($100,000, Alpaca's paper default; change it if you reset the
  account to another amount). Say *"how is my investor account doing?"*. The **Investing watch**
  routine speaks up when the day moves past 1, 2, 3 or 5%.
- **AutoInherit sales** (`feeds.sales`): live CRM numbers through AutoInherit's private sales link —
  conversations against the kill criterion and pace, the pipeline by stage, pilots, paying firms,
  new website leads and the last 14 days of stage moves. Counts and firm names only: no people,
  emails, phone numbers or notes. To connect it: in the CRM open **Settings ▸ Team ▸ Sales link**,
  press **Make my sales link**, and put the link in `apps/web/.env.local` as
  `AUTOINHERIT_SALES_FEED_URL` (it is shown once; **Make a new link** or **Turn off** kills the old
  one at once). Say *"how are AutoInherit sales?"*. The **Sales watch** routine announces stage
  moves to Conversation, demo, Pilot, Paying or Lost, each new conversation, and new website leads.
  Firm names never go into model prompts; only the totals do.
- Both show under **Apps ▸ Live numbers** in the HUD and in *"brief me"*.

## Counsel, dossiers and the playbook

J.A.R.V.I.S. is an advisor, not a search box. Every system prompt now carries the **counsel
rules**: lead with a verdict, cite the fact that decides it, name the one condition that would
change it, measure every plan against your own commitments (the kill criterion, the sales-loop
date, the ±10% budget band, paper-only trading, never `git add -A`, Gemini banned, the CRM never
reads vault content), prefer selling and shipping over building, concede what is right, never
flatter, and end with one action for today.

- **Counsel.** Ask for a judgement — *“Should I keep building the CRM or start selling?”*, *“Push
  back on adding a native app before 200 subscribers”*, *“Give it to me straight: can I trust the
  backtests?”* — and the verdict, reason and next step are spoken while the full counsel (verdict,
  why, condition, risks, next) lands on the right panel as an amber card. Measured on this Mac:
  about six seconds on the local model.
- **Dossiers** (`packages/agents/src/dossiers.ts`): what each venture is, how it makes money, who
  buys, the stack, where it stands as of 2026-10-19, its north star, key dates, the hard rules you
  set, open questions, risks and how J.A.R.V.I.S. should push you on it. The ventures a question
  names get their full dossier in the model's context; the rest ride along as one line each.
- **Grounded memory.** 87 curated facts (up from 36) about AutoInherit, GoMojo and the Investor
  Council, each re-verified at boot against the exact line of your own documents it came from.
- **The playbook** (`docs/JARVIS-PLAYBOOK.md`, the **Playbook** tab in the left wing, and ⌘K): 141
  prompts tailored to your companies, filterable by venture and searchable. Every one is parsed by
  the real command grammar in a test, so a prompt listed there is a prompt that works. *“What can
  I ask about GoMojo?”* opens the GoMojo slice on the panel.

## What it keeps over time, and how it reaches you

AIOS used to see only *now*. It now keeps a record, holds you to what you say, looks things up
before it answers, and speaks up when no HUD is open.

- **The ledger** (`.aios/ledger.json`, `packages/agents/src/ledger.ts`): one row per day of the
  numbers that decide the company — conversations, outreach touches, pilots, paying firms, commits
  and Claude sessions in the last 7 days, how far the working branch is ahead of main, prospect
  meetings, and each founder's board posts, commits and CRM moves. Counts only. From it AIOS says
  *“No new conversations in twelve days, while nine commits and fourteen Claude sessions went into
  the code this week.”* Say *“how am I trending?”* for the table.
- **Commitments** (`.aios/commitments.json`): *“I'll call the Reno firm by Friday”* is held; once
  the date passes it opens your brief and reaches your phone until you say *“done with the Reno
  call”* or *“drop the promise to …”*. The next action every answer ends with is tracked as
  **advice**; the same advice given again (by meaning, once an hour at most) counts up, and the
  model is told *“you already said this four times since October 26”*, so it escalates or changes
  course instead of repeating itself. *“What did I commit to?”* lists both.
- **A model that looks things up** (`agent-tools.ts`): open questions and counsel can call
  read-only lookups — sales, trends, commitments, code (including the commit log), calendar,
  memory and documents, the founders' board, the venture profile — through the same policy gateway
  and audit log as everything else; each lookup lights up in the trace. Gemma 4 does this locally
  (Ollama tool calling); with `AIOS_CLOUD_PROVIDER=anthropic` Claude does it, each round reserved
  against the budget. Long questions and requests for judgement now reach the model instead of
  whichever keyword command they mention (*“…is that the right split ten days from the kill
  criterion?”* is counsel, not the deadlines list).
- **Live state beats the dossier**: every answer carries the venture's state computed now (branch
  and gap to main, planning position, dates passed and coming, the ledger, overdue promises,
  repeated advice). The hand-written dossiers are labelled as such; *“refresh the AutoInherit
  profile”* drafts a new State paragraph from live data and applies it only after you authorize it
  (`dossier.update` is approval-gated). The dossier watch reminds you weekly once a profile is two
  weeks old.
- **Google Calendar, personal and shared**: `npm run calendar:connect` signs in to Google once,
  creates a shared calendar (your team's name) and shares it with your co-founder, who gets
  Google's invitation and sees it on their phone. Then: *“add my date on Thursday at 7 to my
  calendar”* (personal), *“put the Reno demo on the shared calendar Friday at 2”* (shared),
  *“schedule a sync with Jansen Monday at 9”* (a co-founder in the event makes it shared). Every
  event is shown on an approval card exactly as it will be written and lands only when you say
  *“authorize”*; no invitations are e-mailed. *“What's on my calendar?”* reads both, plus any
  iCal links in `AIOS_CALENDAR_ICS`. Meetings with outsiders (or sales-sounding titles) count as
  prospect meetings; when you had some this week and the CRM's conversation count did not move,
  the brief says to log them. Only the founder who connected may write to their personal calendar;
  either founder may write to the shared one.
  - One-time Google setup (about five minutes, the script prints it too): create a Cloud project,
    enable the Google Calendar API, set the OAuth consent screen to **Internal** (Workspace; else
    External and *Publish app*, because sign-ins of External apps left in Testing expire after
    7 days), create an OAuth client of type **Desktop app**, download its JSON, then
    `npm run calendar:connect -- --client ~/Downloads/client_secret_….json`.
  - Scopes are the narrow ones: events on calendars you own, the calendar AIOS creates, and its
    sharing — not "see and permanently delete all your calendars". The sign-in lives in
    `.aios/google-calendar.json` (owner-only, git-ignored); `--status` checks it, `--print-env`
    prints the `AIOS_GOOGLE_*` lines for the hosted HQ.
- **Always on and on your phone**: `npm run service:install` runs AIOS as a launchd agent with
  `AIOS_ALWAYS_ON=1`, so the routines run with no HUD open. Interrupts go to your push channels
  when nobody is watching (warnings by default, quiet 22:00–07:00 except critical, at most six an
  hour), and the **morning digest** goes out at 8 (`AIOS_DIGEST_AT`). Private channels (macOS
  notification, iMessage to yourself) get the full text; third-party ones (ntfy, Telegram, a
  webhook) get counts without firm names, people or meeting titles. *“Send me the digest”* sends it
  now. `npm run service:status`, `service:restart` after code changes, `service:uninstall`.
- **Memory hygiene**: answers draw on notes, curated facts and documents, not on old briefs (whose
  numbers are stale by definition); a curated fact whose source line changed is marked unverified
  instead of passed off as true; the conversation in context is the last six hours. *“Off the
  record”* keeps nothing for two hours; *“clean up your memory”* removes conversation turns older
  than a week and episode logs older than a month (decisions, notes, facts and documents stay).
  Learning skips requests and small talk.

### Neural Core v2

The brain is now a brain. Over the 5,730-point cloud sits a **holographic cortex skin** generated
from the same anatomy (19,736 vertices, gyri crests glow and sulci fall dark, a fresnel rim, energy
veins drifting across the surface, cerebellum and brainstem included), a **plasma memory core**
inside the temporal shells that burns with J.A.R.V.I.S.'s bass and with every recall, and
**shockwaves** that ripple out of a lobe's hub through skin and synapses each time it fires. Every
repository orbits the brain as a **satellite** in its accent colour, hotter with recent commits;
the one J.A.R.V.I.S. is working on pulses and is linked to the prefrontal cortex, and clicking a
label asks for its status. The outer telemetry ring now reads the next deadline and your live sales
or investor numbers. All of it is uniform-driven in `useFrame` — still no React render per frame —
and all of it fades in with the cold boot. There is no generated texture or model here: Higgsfield
had no credits on 2026-10-19, so the skin is procedural; a generated matcap or mesh can drop into
`brain-surface.ts` later without touching the rest.

In development the server runtime retires itself when the agents code hot-reloads (`apps/web/src/server/runtime.ts`):
every HUD reconnects, sees a new boot id and voids its approval cards, exactly as after a restart.

## How it maps to the brief

| Brief | Where |
|---|---|
| Step 1 · deps (three, R3F, drei, postprocessing, framer-motion, lucide, zustand) | `apps/web/package.json` |
| Step 2 · Zustand neural bus (`voiceState`, `activeLobes`, `audioFrequencyData`, `pendingApprovals`, `liveTranscript`) | `apps/web/src/lib/jarvis/store.ts` (+ a mutable `brainBus` for per-frame data) |
| Step 3 · procedural brain: dual-ellipsoid hemispheres with fissure, simplex gyri/sulci, cerebellum, brainstem, 5,730 points, 9,876 synapses, 3 counter-rotating telemetry rings, raycast lobe selection | `apps/web/src/components/jarvis/NeuralBrainCore.tsx`, `brain-geometry.ts`, `brain-shaders.ts` |
| Neural Core v2 · holographic cortex skin (19,736 vertices, shared anatomy), plasma memory core, lobe shockwaves, project satellites with the active-project link, live telemetry ring text | `brain-surface.ts`, `SURFACE_*`/`CORE_*`/`SATELLITE_*`/`LINK_*` in `brain-shaders.ts`, `CortexSurface`/`MemoryCore`/`Satellites` in `NeuralBrainCore.tsx` |
| Counsel (verdict-first judgement), dossiers, the 141-prompt playbook, 87 verified seed memories | `packages/agents/src/workers/counsel.ts`, `dossiers.ts`, `playbook.ts`, `seed-memories.ts`, `docs/JARVIS-PLAYBOOK.md` |
| Region colours & thresholds (prefrontal z>0.4 cyan, left x<−0.1 emerald, right x>0.1 violet, inner core amber, y<−0.4 ice blue, crimson lock) | `classifyRegion()` in `brain-geometry.ts`, tested point by point |
| `uAudioBass`, `uAudioTreble`, `uSystemState` mutated in `useFrame` | `NeuralBrainCore.tsx` (`Cortex`), `lib/jarvis/audio.ts` |
| Step 4 · voice engine with adapters (server TTS, ElevenLabs, browser TTS, SpeechRecognition, OpenAI Realtime/WebRTC) | `apps/web/src/lib/jarvis/voice-engine.ts` |
| Persona: dry wit, callsign (Boss/Sir/…), brevity law, proactive interrupts | `packages/agents/src/jarvis-persona.ts` |
| Step 5 · orchestrator → lobes → workers → policy gate | `packages/agents/src/orchestrator.ts`, `workers/*`, `packages/policies` |
| Step 6 · one-click diagnostic (voice briefing → lobe activation → memory beams → live diff → voice/click gate) | `packages/agents/src/demo.ts` |
| HUD vs Workbench, top bar (status, waveform, router badge, cost ticker, ⌘⇧K), left wing (trace with ms timers + ARMS tabs), right wing (memory synapses + approval card), dock (PTT, wake word, text, ⌘K) | `apps/web/src/app/page.tsx`, `components/MissionControl.tsx`, `components/jarvis/*` |
| Zod everywhere: commands, decisions, every streamed event, push events, API responses | `packages/agents/src/events.ts`, `status.ts`; validated on both ends |

## Safety model

- **Hosted HQ** (`AIOS_HOSTED=1`): every page and API call needs a signed, HttpOnly session
  cookie from a founder's access code (`AIOS_ACCESS_<NAME>`, 10+ characters; deleting it
  revokes that founder at once), a per-session token embedded in the page, and a same-origin
  request. Sign-in is throttled. The repository tools (`git.*`, `env.*`, `patch.*`, `tests.run`)
  are not registered at all, so nothing can run a process on the server; commands that need
  them answer “that runs on Roman's Mac”. Loopback services are not probed. Details in
  [docs/HQ-DEPLOY.md](docs/HQ-DEPLOY.md).
- On a Mac it binds to **127.0.0.1** only. Every API call needs a loopback `Host`, same-origin
  `Origin`/`Sec-Fetch-Site`, and a per-boot token embedded in the page (defeats CSRF and DNS
  rebinding). Security headers forbid framing.
- Tools are registered with a tier and **unknown tools are denied**:
  `AUTO` (read-only) · `SCOPED` (AIOS sandbox: outbox, memory) · `APPROVAL_REQUIRED`
  (`tests.run`, `patch.apply`). Approvals are single-use, expire, and bind to a SHA-256 of the
  exact arguments you were shown; replays and mismatches are refused and audited.
- Child processes: only `git` and `npm`, no shell, inside registered project roots, in their
  own process group (timeouts and the kill switch stop the whole tree), with a minimal
  environment so no keys leak into your tests.
- Never reads real `.env` files, keys or certificates. Audit log (`.aios/audit.jsonl`) is
  append-only and redacted.
- Push notifications are opt-in. The Mac channels run `/usr/bin/osascript` with a fixed script and
  the text passed as arguments after `--` (no shell, nothing spliced into the script, a minimal
  environment). Third-party channels never receive firm names, people or meeting titles. Calendar
  and push addresses are credentials: they live in the environment and are never logged or spoken.
- Model lookups are read-only gateway tools; the one tool that changes what the model believes
  (`dossier.update`) needs your authorization like a patch does.
- Cloud models are **opt-in** (`AIOS_CLOUD_PROVIDER`) and capped per server session by a
  worst-case reservation (`AIOS_SESSION_BUDGET_USD`, default $0.50). Claude defaults to
  `claude-opus-5-5` at low effort with server-side refusal fallback. Local inference costs $0
  and the cost ticker says so.

## Configure

- **Projects / services**: [`aios.config.json`](aios.config.json) — paths, docs to index, GSD
  planning files, the one npm script AIOS may run per project, env template + scan dirs.
- **Cursor discovery and live feeds**: `discovery` and `feeds` in the same file; the sales link
  goes in `apps/web/.env.local` as `AUTOINHERIT_SALES_FEED_URL`.
- **Optional keys**: copy [`.env.example`](.env.example) to `apps/web/.env.local`
  (Anthropic or OpenAI cloud route, ElevenLabs voice, OpenAI Realtime).
- **Settings panel** (⚙): callsign (Boss, Sir, Ma'am, Chief, Captain, Roman or custom), macOS voice,
  speaking rate, speech engine, **speech recognition** (Auto / Local Whisper / browser),
  **microphone**, proactive voice, reduced motion, low-power brain.

### If J.A.R.V.I.S. can't hear you

The pill above the dock names the problem. The usual fixes:
- **Blocked mic**: allow it for `127.0.0.1` (the mic icon in Chrome's address bar, or Safari ▸
  Settings for This Website ▸ Microphone), and make sure your browser is switched on under
  System Settings ▸ Privacy & Security ▸ Microphone.
- **Silent mic**: pick the right input in ⚙ ▸ Speech recognition ▸ Microphone (or System
  Settings ▸ Sound ▸ Input).
- **After an update**: restart the server (`Ctrl+C`, then `npm run jarvis`) and reload the page.

## Verify

```sh
npm run typecheck   # strict TS across all packages and the app
npm test            # 518 tests: policies, memory, grammar, brevity, parsers, geometry, voice
                    # (WAV, resampling, voice-activity detection, mis-hearing fixes), a hermetic
                    # end-to-end run on a throwaway repo, live runs on your repos and on real
                    # speech through local Whisper; and the ledger and trends, commitments and
                    # due dates, the calendar (.ics), push policy, the Claude and Ollama tool
                    # loops and budget gating for lookups
npm run build
AIOS_DATA_DIR=$(mktemp -d) npm start &   # throwaway state: the e2e run drafts a real patch
npm run e2e               # 20 checks in real Chromium + screenshots in artifacts/e2e/, including
                          # the full voice loop: a recorded "Jarvis, brief me." played into a fake
                          # mic → Whisper → answer, by tapping the mic and by holding Space

# The hosted HQ, two founders in two browsers (19 checks + screenshots in artifacts/hq-e2e/):
AIOS_HOSTED=1 AIOS_SESSION_SECRET=$(openssl rand -base64 36) AIOS_ACCESS_ROMAN=roman-test-code \
  AIOS_ACCESS_JANSEN=jansen-test-code AIOS_DATA_DIR=$(mktemp -d) PORT=3340 npm run start:hosted &
HQ_ROMAN=roman-test-code HQ_JANSEN=jansen-test-code node scripts/hq-e2e.mjs
```

`tests/hosted.test.ts` runs the hosted runtime against a mocked GitHub, `tests/team-link.test.ts`
links a Mac runtime to the real `/api/link` route, and `tests/state-sync.test.ts` round-trips
the state through MongoDB when `AIOS_TEST_MONGODB_URI` points at a throwaway database.

## Limits, plainly

- Local Whisper is English-only (`base.en`, chosen over `small.en`, which measured 3× slower and no
  more accurate on these commands; override with `AIOS_WHISPER_MODEL`). The browser recognizer
  remains an option in Settings (Chrome sends audio to Google; Safari to Apple and needs
  Dictation on). Typing always works. OpenAI Realtime and ElevenLabs are implemented but
  **unverified here** (no keys were used).
- The routine scheduler is in-process — not Inngest. It runs while a HUD is open, or always with
  `AIOS_ALWAYS_ON=1` (the launchd service). On Render's free tier the HQ still sleeps after 15 idle
  minutes, so its routines pause too.
- Google Calendar writes go through the connecting founder's account; the co-founder's own
  personal calendar is not connected (only the shared one). iMessage pushes
  ask macOS for permission to control Messages the first time; the Claude tool loop is verified
  against a scripted SDK client (no key was used), the local Gemma loop against your real repos.
- The ledger starts the day it is installed: week-over-week comparisons need a week of rows.
- Memory search needs `embeddinggemma:300m` pulled for retrieval by meaning (else hashed n-grams); pgvector isn't used.
- Model weights don't change from use: “learning” is the memory layer above, not fine-tuning.
- The hosted HQ is for a small team (the founders in `team`), not a multi-tenant service: one
  server process, database-backed messages with confirmed writes, plus private memory/profile snapshots
  flushed on API writes (background routine changes sync every 5 seconds), and on Render's free tier a one-minute wake-up after 15 idle minutes. Routines
  run there only while someone has the HQ open, as on the Mac.
- On the hosted HQ, J.A.R.V.I.S. hears you through the browser's recognizer (Chrome sends audio
  to Google; Safari to Apple) and speaks with the browser's voice; local Whisper and the Daniel
  voice are Mac-only. Learning facts from conversation needs the local model, so it happens on
  the Mac only; “remember that…” works everywhere.
- The console shows one `THREE.Clock` deprecation warning that comes from inside React Three Fiber.

State lives in `.aios/` (memory, audit log, outbox, announced interrupts) — delete it to start fresh.
