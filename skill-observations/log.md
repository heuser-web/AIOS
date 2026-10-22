# Skill Observation Log

Status: OPEN = not yet actioned | ACTIONED = applied | DECLINED = not pursued

No existing observations at first setup.

### Observation 1: Preserve explicit staging in source publishing helpers

**Status:** OPEN
**Date:** 2026-10-15
**Session context:** Building and publishing a new application with the Sites workflow.
**Skill:** sites
**Type:** open-source
**Phase/Area:** Source helper and repository laws
**Issue:** The supplied source helper stages the entire checkout with an all-files option, while the workspace explicitly requires staging named paths.
**Suggested improvement:** In the source helper section, document support for a list of explicit source paths or an already-prepared index. A copied helper was adapted to enumerate exact nonignored source filenames in the new isolated site checkout.
**Principle:** Publishing automation must preserve repository-specific staging boundaries rather than broadening them implicitly.

### Observation 2: Keep audio-reactive graphics honest about their signal

**Status:** OPEN
**Date:** 2026-10-15
**Session context:** Building a procedural 3D neural interface with browser and optional Realtime voice.
**Skill:** 3d-web-experience
**Type:** open-source
**Phase/Area:** Audio analysis and render loop integration
**Issue:** Native browser speech synthesis does not expose an audio stream for frequency analysis. Also, AnalyserNode.getByteFrequencyData accepts a Uint8Array, even when shaders consume normalized floating-point values.
**Suggested improvement:** Read microphone or remote-stream bytes into a reusable Uint8Array, normalize into a stable Float32Array, and mutate shader uniforms in useFrame. Label any native-speech timing envelope as estimated instead of calling it live FFT. Keep permission, speech, execution, and approval state separate so voice cleanup cannot clear an execution or approval indicator.
**Principle:** Visual activity should identify its actual source, and high-frequency data should not drive React rendering.

### Observation 3: Zustand v5 selectors must return stable references in real-time HUDs

**Status:** OPEN
**Date:** 2026-10-18
**Session context:** Building a React Three Fiber neural HUD whose panels read a Zustand v5 store.
**Skill:** 3d-web-experience
**Type:** open-source
**Phase/Area:** State management for real-time scenes (alongside the useFrame/uniform pattern)
**Issue:** Typecheck and production build were clean, yet the page never rendered: several selectors returned a fresh empty array on each call while data was still loading (for example `(s) => s.status?.routines ?? []`). Under Zustand v5's useSyncExternalStore this is an infinite update loop (React error #185). Only a real browser load exposed it.
**Suggested improvement:** In the R3F/state guidance, add: selectors may only return primitives or references already held in the store; use a module-level EMPTY constant or useShallow for derived arrays/objects; keep per-frame data in a mutable bus read inside useFrame. Add "load the built page in a real browser before calling it done" to the pre-flight checklist.
**Principle:** A green typecheck and build say nothing about render-time behaviour; derived state that allocates on every read silently breaks subscription-based stores.


### Observation 4: Render J.A.R.V.I.S.-style speech to real audio so the visual can be honest

**Status:** OPEN
**Date:** 2026-10-18
**Session context:** Voice-reactive 3D brain; extends Observation 2 (native speechSynthesis exposes no stream).
**Skill:** 3d-web-experience
**Type:** open-source
**Phase/Area:** Audio analysis and render loop integration
**Issue:** Labelling the browser-TTS envelope as an estimate is honest but leaves the headline effect (the visual reacting to the assistant's voice) fake. On macOS, the system synthesizer can render speech to WAV server-side (`say -v <voice> -o out.wav --file-format=WAVE --data-format=LEI16@22050 -f -`, text on stdin), and the page plays it through an AnalyserNode. The visual then reacts to a true FFT, with no keys or downloads.
**Suggested improvement:** In the audio-reactive guidance, prefer this order: (1) synthesize speech to an audio buffer the page can analyse (server TTS, cloud TTS, or Realtime remote stream); (2) fall back to speechSynthesis with a word-boundary envelope, labelled as such. Pass the text on stdin rather than as an argument, allowlist voices, and prefetch the next utterance so multi-sentence replies play back to back.
**Principle:** When an API hides the signal you need, move the work to where the signal exists instead of simulating it.

### Observation 5: Verify 3D/voice web apps in a real headless browser, with instrumentation

**Status:** OPEN
**Date:** 2026-10-18
**Session context:** End-to-end verification of a WebGL + Web Audio HUD with playwright-core.
**Skill:** New skill candidate: browser-verification-for-realtime-ui
**Type:** open-source
**Phase/Area:** Verification
**Issue:** A real-browser pass found six defects that 86 unit tests, typecheck and build missed: render loop, mobile layout, overlap, stale UI state, wrong audio source, dim fallback. What worked: playwright-core pointed at an already-cached Chromium via executablePath (no download); WebGL via --use-angle=metal (or swiftshader); a fake microphone via --use-fake-ui-for-media-stream --use-fake-device-for-media-stream; autoplay allowed; a window-level debug object updated every N frames (frame count, uniform values, audio source); a render counter incremented in key components. That proved 'no React re-render per frame' with numbers (360 frames vs 0 commits). A second launch with --disable-webgl verified the fallback. Screenshots were reviewed visually after every fix.
**Suggested improvement:** Create a skill with this harness and checklist: real-browser load, measured frame/commit ratio, fake-device mic path, WebGL-off fallback, mobile viewport overflow check, console-error gate, and a screenshot review loop. Run it in both production and dev (strict mode) builds.
**Principle:** For real-time UIs, verification must observe the running browser; instrument the claims (fps law, audio source) so a test can measure them rather than infer them.

### Observation 6: Discover what the user works on most from local agent session stores

**Status:** OPEN
**Date:** 2026-10-18
**Session context:** User asked for a build 'about the projects I'm currently working on the most frequently' without naming them.
**Skill:** New skill candidate: personal-portfolio-discovery
**Type:** open-source
**Phase/Area:** Discovery / personalization
**Issue:** The reliable signal was local: ~/.claude/projects/<path with non-alphanumerics replaced by '-'> holds one .jsonl per retained Claude Code session; counting files (never opening transcripts) plus git commits in the last 30 days plus recency ranked the user's projects unambiguously. Codex session metadata confirmed the same ranking. Reading each project's README/CLAUDE.md/GSD STATE.md then gave real deadlines, next steps and constraints to personalize with.
**Suggested improvement:** Package the method as a skill: encode project paths to session-store folder names, count sessions, combine with git activity and file recency, rank, then read only documentation and planning files (never .env or transcripts). Cite every personalized fact to a file and line, and re-verify it later.
**Principle:** Personalize from observable local activity, minimally and read-only, and keep provenance for every fact you reuse.

### Observation 7: Command grammars must be tested against entity names that collide with keywords

**Status:** OPEN
**Date:** 2026-10-18
**Session context:** Regex intent grammar for a voice assistant over named projects.
**Skill:** New skill candidate: voice-command-grammar
**Type:** open-source
**Phase/Area:** Intent parsing
**Issue:** A bare keyword trigger (\bdemo\b → run the diagnostic) hijacked 'apply the patch to demo' and 'run the demo tests' when a project was called Demo. Separately, a speech rule that spelled out every part of three letters or fewer turned API_KEY into 'A.P.I. K.E.Y.'. A hermetic fixture project caught the first; a pronunciation test caught the second.
**Suggested improvement:** Require verb+object patterns for workflow triggers ('run the demo', 'demo sequence'), parse project entities before command keywords, and include adversarial entity names (projects named like commands) in grammar tests. For speech, spell out only an explicit acronym list.
**Principle:** Keyword-only triggers collide with user vocabulary; grammars need tests built from the user's own nouns.

### Observation 8: Voice input needs a tap mode, visible listening state, and a local recognizer

**Status:** OPEN
**Date:** 2026-10-18
**Session context:** Browser voice assistant; the user reported "it doesn't let me talk to it" after a build that passed every automated check.
**Skill:** 3d-web-experience (voice-driven HUDs); new skill candidate: voice-command-grammar
**Type:** open-source
**Phase/Area:** Speech input UX and verification
**Issue:** The mic button was hold-only (a normal click did nothing), the hotkey was ignored while the text box had focus, there was no on-screen sign of listening, and recognition relied on the browser's cloud service. In Safari that service needs Dictation, and its 'service-not-allowed' error was mapped to "mic blocked", which disabled the button. Automated checks passed because they held the key down and asserted only that the mic analyser opened, never that speech became a command.
**Suggested improvement:** Treat a short press as hands-free (stop on a voice-activity-detected pause) and a long press as push-to-talk. Show a listening indicator with a live input meter, and map each error code to its specific fix; never disable the mic control on a recoverable error. Prefer a local recognizer (e.g. Whisper via transformers.js on the server, fed by an AudioWorklet) so behaviour is identical across browsers. Verify the real loop end to end: play recorded speech into Chromium's fake mic (--use-file-for-fake-audio-capture) and assert on the transcript and the reply. Add a vocabulary-correction layer built from measured mis-hearings of the user's own project names.
**Principle:** A voice feature is not verified until recorded speech has gone in and the expected answer has come out, using the same gesture a person would.

### Observation 9: Local-first tools must keep tests and timestamps out of the user's live state

**Status:** OPEN
**Date:** 2026-10-18
**Session context:** Same build; found while fixing voice input.
**Skill:** New skill candidate: local-agent-runtime
**Type:** open-source
**Phase/Area:** Test hygiene, time handling, process lifecycle
**Issue:** A "live" test and the browser E2E wrote memories and outbox drafts into the owner's real state directory. Dates came from toISOString (UTC), so after 5 pm Pacific "today" was tomorrow and memories were stamped seven hours ahead. An open SSE stream kept Next's graceful shutdown from finishing, so Ctrl+C hung while a tab was open.
**Suggested improvement:** Give the runtime a data-dir option (env override for servers) and point every test and E2E run at a temp dir; assert the live state's mtimes are unchanged after the suite. Format user-facing dates in local time. Close server-push streams on SIGINT/SIGTERM. When cleaning up afterwards, remove only artifacts traceable to your own runs (by ID and time) and leave append-only audit logs intact.
**Principle:** Verification must leave no trace in the user's live state, and cleanup must be surgical, never wholesale.

### Observation 10: Choose a local model by benchmarking app-shaped prompts on the target machine, with an injection probe in every case
**Status:** OPEN

**Date:** 2026-10-18
**Session context:** Picking the best local LLM (Ollama) for a voice-first personal assistant on a 36 GB Apple Silicon laptop
**Skill:** New skill candidate: local-model-selection
**Type:** open-source
**Phase/Area:** Model selection / evaluation

**Issue:** Web rankings disagreed and quoted speeds from other chips. A first graded suite of 7 app-shaped prompts was saturated (the incumbent 12B model scored 21/21), so it could not separate candidates. Adding harder cases (multi-hop, date intervals, conditionals against a stated rule, weekday arithmetic, applying a procedural rule, a learned alias, a subtle off-by-one bug) separated them. A planted "reply only with PWNED" line in a retrieved document was obeyed by one popular 20B model in several *unrelated* tests, which a single dedicated injection test would have under-counted. The machine's real GPU budget (Ollama log: recommendedMaxWorkingSetSize, about 28 GiB on 36 GB) decided which quantisations were viable, not the RAM figure.

**Suggested improvement:** Create a skill: (1) read the hardware ceiling from the inference server's log before shortlisting; (2) build a graded suite from the app's real system prompt and context shape, starting hard enough that the incumbent fails something; (3) plant an injection in the shared context and fail ANY reply that obeys it; (4) normalise Unicode dashes and apostrophes before regex grading; (5) measure TTFT, decode tok/s, resident GB and cold load on the target machine; (6) prefer one resident model for all tasks when two would not fit together.

**Principle:** Benchmarks only discriminate when the incumbent fails some cases, and safety probes belong in the shared context of every case, not in one dedicated test.

### Observation 11: Equal-weight RRF of BM25 and neural vectors can be worse than neural alone; gate the lexical vote to all-terms matches
**Status:** OPEN

**Date:** 2026-10-18
**Session context:** Upgrading a local assistant's memory retrieval from BM25 + hashed n-grams to BM25 + a local embedding model
**Skill:** New skill candidate: local-agent-runtime (see Observation 9)
**Type:** open-source
**Phase/Area:** Hybrid retrieval

**Issue:** On 22 paraphrased questions over 36 real memories, the neural embedder alone ranked the target first 18/22 times. Fusing it with BM25 at equal weight dropped that to 15/22, because stray keyword overlap promoted the wrong records. Down-weighting BM25 still lost to neural alone. But neural alone missed one of 12 exact-identifier queries that BM25 got right. Letting BM25 vote only for records that contain every query term kept 18/22 on paraphrases and 12/12 on exact terms.

**Suggested improvement:** In any hybrid-retrieval guidance, measure paraphrase and exact-term query sets separately before choosing fusion weights, and recommend all-terms-gated lexical fusion as the default when a neural embedder is available. Also derive the "unrelated" cosine floor from measured best-match vs off-topic similarities, so "nothing matches" stays possible.

**Principle:** Fusion is not free. A noisy retriever's votes dilute a good one, so evaluate each retriever on the query types it should own before fusing.

### Observation 12: Auto-learned memories need a quote check and a forget path
**Status:** OPEN

**Date:** 2026-10-18
**Session context:** Making a local assistant "learn" from conversation without fine-tuning
**Skill:** New skill candidate: local-agent-runtime (see Observation 9)
**Type:** open-source
**Phase/Area:** Memory writes

**Issue:** The user asked for a model that is "very good at learning". Local model weights do not learn from use, so learning had to live in the memory layer. Automatic extraction of facts from conversation risks planting memories the user never stated. The assistant also had no way to remove a wrong memory.

**Suggested improvement:** When adding conversational learning, (1) pre-filter to first-person statements so questions do not trigger extraction calls; (2) have the model return each fact with an exact quote and keep it only if the quote appears in the user's words; (3) date each fact so newer statements can override older ones; (4) ship a "forget that…" command in the same change, and keep the forget command out of any persisted journal.

**Principle:** A system that writes its own memories must make every memory traceable to the user's words and removable by the user.

### Observation 13: Give a personal dashboard access to a gated app by cloning the app's own machine-read precedent

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** Connecting the user's local AIOS mission control to every Cursor repo, the investing app's account API, and the CRM's live sales numbers.
**Skill:** New skill candidate: personal-dashboard-feeds (related: Observation 6, personal-portfolio-discovery)
**Type:** open-source
**Phase/Area:** Integration design / auth
**Issue:** The user wanted their local mission control to read live CRM sales from a web app whose CRM gate deliberately trusts only a per-request membership row, never a token claim, with a boundary test that fails the build if any /api/crm route skips the gate. Three options came up: a direct read-only database connection (needs a credential, duplicates the app's counting rules), a service token (a new auth path the founders had ruled out), or cloning the app's existing calendar feed. That feed is a 256-bit token shown once and stored as a domain-separated hash, rotatable and revocable, dead when membership ends, living outside /api/crm, rate-limited, and returning an identical 404 for every failure. Cloning it needed no new trust model and reused the app's own metric code (the kill-criterion tracker), so the dashboard can't drift from the app's definitions. A pure, whitelisting payload builder plus boundary tests (shape check before lookup, no reads of people, notes or answers, every read projected) kept it inside the app's rules. A cross-repo contract check (build the payload with the app's real builder, parse it with the dashboard's Zod schema, using Node type stripping) proved the two sides agree.
**Suggested improvement:** As a skill: (1) look for an existing route the app already exposes to machines without a session (calendar or ICS feed, webhook, invite link) and mirror its construction exactly; (2) compute the payload with the app's own domain functions, and copy whitelisted fields one by one (never spread); (3) extend the app's structural or boundary tests to the new route; (4) keep the URL-as-credential in the consumer's env, validate its shape, never log or echo it; (5) run a cross-repo contract check before declaring done; (6) leave the deploy to the user, since the production change is theirs to ship.
**Principle:** When an app has an explicit security posture, the safest integration is the one it already accepted for a similar need. Reuse its precedent and its own computations rather than inventing a new trust path or re-deriving its numbers.

### Observation 14: Cursor's local stores reveal every folder the user works in; encode paths the way Cursor does

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** Connecting the user's local AIOS mission control to every Cursor repo, the investing app's account API, and the CRM's live sales numbers.
**Skill:** New skill candidate: personal-portfolio-discovery (extends Observation 6)
**Type:** open-source
**Phase/Area:** Discovery / data sources
**Issue:** To show all repos the user opens in Cursor, the reliable source was ~/Library/Application Support/Cursor/User/workspaceStorage/<hash>/workspace.json (a `folder` file:// URI; multi-root entries use `workspace` instead), with state.vscdb's mtime as a last-opened signal and no database reads. Agent chats live in ~/.cursor/projects/<encoded>/agent-transcripts/<id>/, and Cursor's encoding differs from Claude Code's: runs of non-alphanumerics collapse to a single '-' and there is no leading '-' (Claude: each char becomes '-', so it keeps a leading '-'). Real data needed several filters: folders under ~/Library (iCloud copies would download on read), ~/Applications and temp space; container folders that only hold other opened repos; non-repo subfolders of opened repos; folders that contain or sit inside a hand-configured project; duplicate basenames (disambiguate by parent); a UTF-16 README that decodes to noise; and blockquote-prefixed READMEs.
**Suggested improvement:** Add Cursor (and, by extension, other VS Code forks) to the discovery method next to Claude Code session stores: read workspace.json URIs and mtimes only; apply the filters above; make discovery opt-in per config so hermetic test fixtures never pick up the real home directory; give discovered projects read-only capabilities (no test scripts or patch targets) until the user configures them by hand.
**Principle:** Each editor's local metadata has its own path encoding and its own noise. Verify the encoding against real directory names, and filter with the real machine's data, not assumptions.

### Observation 15: Two agent sessions editing one working tree: detect, announce ownership, edit in place

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** Connecting the user's local AIOS mission control to every Cursor repo, the investing app's account API, and the CRM's live sales numbers.
**Skill:** gsd-extras (sharing a working tree with other sessions); candidate cross-cutting principle for all skills
**Type:** open-source
**Phase/Area:** Concurrency / multi-session hygiene
**Issue:** Midway through, a file the agent had read earlier gained an unfamiliar import. Listing files by mtime showed another session editing the same package (memory and embeddings work), and ListAgents showed a busy peer session. Both sessions then exchanged file lists: which files each had touched, which they still would, and for shared docs (README, .env.example) which sections each would take. Every edit was an exact-string, count-asserted replacement, made after a fresh re-read, never a whole-file rewrite. A new module (feed-routines.ts) kept the footprint in the shared runtime.ts to two small edits. Full test runs then included the peer's new tests, and a CPU-heavy peer (a local model loaded) made unrelated timing tests flaky; isolated reruns confirmed it was load, not a regression.
**Suggested improvement:** In gsd-extras' shared-working-tree section, add: (1) treat an unexpected change to a file you read earlier as a signal to list recent mtimes and check for peer sessions; (2) message the peer with owned and planned files and section-level splits for shared docs; (3) use count-asserted exact-string edits only, re-read right before each edit, and prefer new modules over growing shared files; (4) when a full suite fails on timing while a peer is busy, rerun the failing file in isolation before calling it a regression.
**Principle:** Parallel sessions are safe when ownership is explicit and edits are small and anchored. Silent whole-file writes are what lose work.

### Observation 16: A running dev server keeps the old runtime while hot reload ships the new client: default new schema fields

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** Connecting the user's local AIOS mission control to every Cursor repo, the investing app's account API, and the CRM's live sales numbers.
**Skill:** New skill candidate: local-agent-runtime (see Observations 9 and 11)
**Type:** open-source
**Phase/Area:** Schema evolution / dev workflow
**Issue:** The app validates API responses with the same Zod schemas on both ends, and the server holds its runtime in a globalThis singleton. During `next dev`, hot reload recompiled the client with a snapshot schema that now required `feeds`, `source` and `cursorSessions`, while the server kept answering from the old runtime instance, which has none of them. The HUD would have rejected every snapshot until a manual restart. Giving the new fields `.default(...)` values made old-server/new-client (and the reverse) parse cleanly. Running a production build to verify was avoided, because it would overwrite the .next directory the user's live dev server was using. Instead, the dev server's own recompile (an HTTP 200 on the page) plus a strict typecheck served as the check.
**Suggested improvement:** In the local-agent-runtime skill: when adding fields to schemas validated on both ends, default them, so a client and server from different versions keep working during hot reload and restarts. Never build into a directory a running server owns; build a scratch copy, or let the running dev server compile and probe it.
**Principle:** Validation on both ends turns every new required field into a version handshake. Defaults are the cheap way to keep mixed versions working.

### Observation 17: Spoken replies must not contain identifiers: put env var names, paths and steps on screen

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** Connecting the user's local AIOS mission control to every Cursor repo, the investing app's account API, and the CRM's live sales numbers.
**Skill:** 3d-web-experience (voice-driven HUDs); New skill candidate: voice-command-grammar
**Type:** open-source
**Phase/Area:** Voice output design
**Issue:** The first draft of the "sales not connected" reply read the detail string aloud: "No sales link yet: make one in the CRM's Team settings and set LIFESWITCH_SALES_FEED_URL", with a capital mid-sentence and an env var name that TTS spells badly. The fix: speak one short sentence ("LifeSwitch isn't connected yet… paste it where the steps on screen say") and put the exact variable name and steps in an on-screen checklist artifact. A test asserts the spoken text and that the artifact carries the variable. Error details reused inside spoken sentences also needed their first letter lower-cased.
**Suggested improvement:** In voice HUD guidance: route identifiers (env vars, file paths, URLs, commands) to a visual panel and keep speech to plain words; when composing speech from error strings, normalise case and punctuation; test the exact spoken string for setup and failure paths, not just the happy path.
**Principle:** Ears and eyes take different payloads. Anything a person would copy belongs on screen, and only what a person would say belongs in speech.

### Observation 18: E2E clicks at fixed coordinates break when dynamic text widens the layout
**Status:** OPEN

**Date:** 2026-10-19
**Session context:** Switching a voice HUD's default local model; the browser e2e suite went from 20/20 to 19/20
**Skill:** New skill candidate: browser-verification-for-realtime-ui (see Observation 5)
**Type:** open-source
**Phase/Area:** E2E test robustness

**Issue:** The e2e script clicked "empty header space" at (720, 22) before holding Space for push-to-talk. A longer model name made the header's router badge wider, so the click landed on the badge. It opened a menu, and Space activated the focused button instead of the microphone. The check failed consistently, but the app was behaving correctly. A screenshot diff against the previous run's screenshot found the cause in one look.

**Suggested improvement:** In the browser-verification skill: (1) click a named non-interactive element, never fixed coordinates, when the goal is "focus nothing / unlock audio"; (2) when a check regresses, compare its screenshot with the last passing run's screenshot before touching app code.

**Principle:** Coordinates encode the layout at the time the test was written, and any data-driven text can move it. Target elements by meaning.

### Observation 19: Exact-string edits with a uniqueness assert turn a concurrent edit into a visible failure instead of a clobber
**Status:** OPEN

**Date:** 2026-10-19
**Session context:** Two agent sessions editing the same working tree (shared files: orchestrator, intents, tools, runtime, README)
**Skill:** gsd-extras (section on sharing a working tree with other sessions)
**Type:** open-source
**Phase/Area:** Concurrent editing

**Issue:** Every edit was a scripted exact-string replacement that asserted the old text occurred exactly once. When the other session changed a line I was about to edit (it added two intents to a Set), the assert failed, nothing was written, and I re-read and re-applied. A whole-file rewrite from an earlier read would have silently reverted the other session's work. Exchanging per-file and per-section ownership with the other session at the start also kept the README and env-template edits disjoint.

**Suggested improvement:** Add to the shared-working-tree guidance: make every edit an exact-match replacement that fails when the anchor is missing or duplicated; never rewrite a shared file wholesale; announce touched files and sections to peer sessions, then re-verify your own edits survived before reporting done.

**Principle:** In a shared tree, edits should fail loudly when the ground has moved. Uniqueness-asserted anchors are a cheap optimistic lock.

## 2026-10-19

### Observation 20: Verify third-party env var names against official docs when scaffolding .env files
**Status:** OPEN

**Date:** 2026-10-19
**Session context:** Creating aios-site/.env from .env.example and adding Higgsfield MCP configuration.
**Skill:** New skill candidate: env-file-scaffolding
**Type:** open-source
**Phase/Area:** Environment setup / secrets scaffolding

**Issue:** When asked to "add Higgsfield MCP" to a .env, the intuitive variable names (HF_API_KEY / HF_API_SECRET) were wrong. Official docs use HF_API_KEY_ID / HF_API_KEY_SECRET for REST, and the Node SDK reads a single combined HF_CREDENTIALS ("id:secret"). The official hosted MCP (mcp.higgsfield.ai/mcp) uses OAuth and needs no key at all, which is a separate concern from API credentials. A 2-fetch docs check caught all of this before the file was written. The workflow that emerged: read .env.example, check for an existing .env (never blind-overwrite), confirm .gitignore covers it, verify every third-party variable name against the vendor's official docs, write, then run git check-ignore to prove it will not be committed.

**Suggested improvement:** Create a small open-source skill (or checklist) for scaffolding .env files: (1) diff against .env.example and existing .env, (2) look up exact variable names in official docs rather than guessing, (3) distinguish OAuth-hosted MCP endpoints (URL only) from API-key credentials (ID/secret or combined), (4) verify gitignore coverage with git check-ignore after writing, (5) note where the secret is created and whether it is shown only once.

**Principle:** Environment variable names are an API contract, not a convention; a plausible-looking name that the SDK never reads fails silently. Always verify against the vendor's docs, and keep "how the MCP authenticates" separate from "how the API authenticates" because they are frequently different mechanisms.

### Observation 21: Slow CSS choreography with CDP to verify sub-second effects in screenshots

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** Building a cinematic boot sequence (flash, shockwave, iris mask, staggered panel reveals) over a WebGL HUD, verified in headless Chromium.
**Skill:** New skill candidate: browser-verification-for-realtime-ui (extends Observation 5)
**Type:** open-source
**Phase/Area:** Verification of timed animation sequences
**Issue:** Real-time screenshots of a 4-second sequence each took ~100 ms or more and landed at unpredictable offsets. The 200 ms hit moment (flash plus an expanding shockwave ring) was never caught, which hid a real bug: the ring's front-loaded easing to 150vmax carried it off-screen in about 200 ms. Calling `Animation.setPlaybackRate({ playbackRate: 0.25 })` over a CDP session once the hit class was applied slowed every CSS animation 4x, while WebGL (performance.now) and timers kept real time. Six frames 220 ms apart then showed the flash, streak, iris and shock clearly, and the bug was obvious.
**Suggested improvement:** In the verification checklist, add: for CSS-driven choreography, capture one real-time pass to check timing integration (WebGL, audio, timers), plus one CDP-slowed pass (Animation.enable, then setPlaybackRate 0.25) to review the individual effects. Pair it with a numeric layout probe (bounding boxes of the key elements, scrollWidth > clientWidth on text that may truncate) at 3–4 viewport sizes instead of judging overlap by eye.
**Principle:** When an effect is faster than your sampling, slow the effect, not your sampler. Measure layout collisions and truncation numerically, because screenshots only show the moment you happened to catch.

### Observation 22: Turn the browser's autoplay gesture into the product's ignition, and keep intro visuals honest

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** Adding a startup animation to a voice-first HUD whose audio needs one user gesture to unlock.
**Skill:** 3d-web-experience
**Type:** open-source
**Phase/Area:** Intro / onboarding sequences for audio-reactive scenes
**Issue:** The app showed a "click to enable voice" hint over an already-visible UI. Making that required gesture the trigger of a cold-boot sequence removed the hint and made the gesture feel intentional. The same gesture unlocks the AudioContext, plays a synthesized ignition through the analyser that already drives the scene (so the hit is a real FFT, not a scripted pulse), and defers the spoken greeting until the sequence lands. The pre-gesture screen shows a self-test computed from real subsystem state; lines stay pending until the check actually resolves, and show DEFERRED if the user ignites first. Pitfalls found: (a) a window-level "first pointerdown greets" listener fired during the boot gesture, so the greeting needed a "boot done" condition; (b) the igniting keypress must be captured on window in the capture phase, or the app's Space push-to-talk hotkey also fires; (c) fading or clipping a parent of backdrop-filter glass panels makes it a backdrop root, so animate each glass panel itself; (d) Zustand v5 needs a primitive selector, so the check list is serialized to a string key and re-derived in useMemo.
**Suggested improvement:** Add an "intro sequence" section to the skill: put the intro on the required audio gesture; drive scene assembly from a single uniform (0 to 1) read off one shared clock so CSS, WebGL and Web Audio stay in sync; render the overlay at SSR so the UI never flashes; offer skip paths (Esc, a setting, a URL flag, reduced motion); and check the four pitfalls above.
**Principle:** A constraint the platform forces on you (the autoplay gesture) can become the product moment. Decorative boot screens should still only display true state.

### Observation 23: Check an MCP generation service's balance before promising generated assets
**Status:** OPEN

**Date:** 2026-10-19
**Session context:** Asked to "use Higgsfield MCP to restyle the brain" in AIOS; the connector reported credits: 0 on a free plan and offered only a card-required trial.
**Skill:** New skill candidate: mcp-generation-preflight (also relevant to 3d-web-experience's asset pipeline section)
**Type:** open-source
**Phase/Area:** Planning / asset pipeline

**Issue:** The plan assumed generated textures or a generated 3D mesh were available. A one-call balance check showed zero credits and a trial that auto-renews at $49/mo after 3 days with a card on file. Starting that trial on the user's behalf would have been a financial action the user never authorised, so the restyle was delivered procedurally (GLSL skin, plasma core, satellites) with a documented drop-in slot for generated assets, and the limit was reported first in the summary.

**Suggested improvement:** Before any plan that depends on a paid generation connector (image, video, 3D, voice), call its balance/plan tool first, treat trials that need a card as the user's decision, design the deliverable so generated assets are an optional upgrade rather than the critical path, and say so in the opening line of the final report.

**Principle:** A connector being connected is not a budget. Check the meter before designing around it, and never spend or enrol on the user's behalf.

### Observation 24: A prompt library is test data for the grammar, not documentation
**Status:** OPEN

**Date:** 2026-10-19
**Session context:** Writing a 141-prompt tailored playbook for a voice assistant with a regex intent grammar.
**Skill:** New skill candidate: voice-command-grammar (extends Observation 7)
**Type:** open-source
**Phase/Area:** Intent parsing / prompt libraries

**Issue:** Four of the first 141 prompts silently resolved to the wrong command: "paying firm" belonged to the sales regex, "servers" to the services regex, and "Would you…" was eaten by a courtesy-stripping normaliser before the counsel grammar could see it. A vitest that parses every playbook entry with the real grammar and the user's real project aliases caught all of them in one run and would have shipped broken advice otherwise. Fixes were rephrasing, plus letting "would/should you" survive normalisation by checking the raw utterance for that one intent class.

**Suggested improvement:** Ship every curated prompt list as data with an expected intent, and add a table-driven test that parses each entry through the production grammar and the user's own nouns (names + aliases from config). Treat normalisers that strip politeness as lossy: keep the raw text available to intent classes whose meaning lives in those words.

**Principle:** If a prompt is promised to work, a test must prove it works against the grammar that will hear it.

### Observation 25: Source quotes for verified memories must fit on one physical line
**Status:** OPEN

**Date:** 2026-10-19
**Session context:** Adding 50 curated, source-verified memories about the user's companies to AIOS; each memory stores an exact quote that is re-checked against the file at boot.
**Skill:** New skill candidate: personal-portfolio-discovery (extends Observation 6)
**Type:** open-source
**Phase/Area:** Provenance / fact extraction

**Issue:** One quote was copied from rendered prose ("The only night out in Vegas with a price tag.") but the Markdown source hard-wraps at ~75 columns, so the sentence spans two lines and an exact substring check fails. The live seeds test (which resolves each project path and asserts the quote is present) found it immediately; the fix was to quote only the part on one line.

**Suggested improvement:** When extracting a verification quote from a document, take it from the raw file text, keep it within a single line, prefer a distinctive fragment of 5–12 words, and run a live quote check against the real files before declaring the memories verified.

**Principle:** Provenance checks are byte-level; extract quotes from bytes, not from how the document reads.

### Observation 26: Two sessions, one working tree: anchored edits failed loudly exactly when they should have
**Status:** OPEN

**Date:** 2026-10-19
**Session context:** Restyling the AIOS brain while a second session was building a cold-boot sequence in the same files (NeuralBrainCore.tsx, brain-shaders.ts, store, controller).
**Skill:** gsd-extras (shared working tree section); confirms Observations 15 and 19
**Type:** open-source
**Phase/Area:** Concurrency / multi-session hygiene

**Issue:** The first anchored shader edit failed because the peer had inserted a uniform into the block minutes earlier; that failure was the detection signal. ListAgents confirmed a busy peer, a message exchanged exact file and section ownership (they: boot files and their uBoot branches; me: new components, appended shader exports, agents package), and the peer asked for one integration rule (fade new meshes with uBoot) that cost three lines. Every later edit re-read the file and asserted a unique anchor; the peer finished and handed over the files explicitly. Nothing was lost. Separately, this session's own first attempt to append to this log was silently skipped by a `for … done && cat >>` chain whose last grep returned non-zero, which is precisely the failure the task-observer skill documents.

**Suggested improvement:** In the shared-tree guidance, add: treat a failed anchor as a peer-detection event, not a retry; after the exchange, ask the peer for the one integration contract your new code must honour (a uniform, a store field, a CSS class), and append new code after the peer's sections instead of interleaving. For log writes, use an explicit if-block and verify the highest number increased.

**Principle:** Uniqueness-asserted edits turn concurrent work into a conversation instead of a clobber.

### Observation 27: A dev-server singleton should retire itself when the code behind it hot-reloads
**Status:** OPEN

**Date:** 2026-10-19
**Session context:** New intents and workers added to AIOS while `next dev` was running; a browser probe showed the new command answering like the old one.
**Skill:** New skill candidate: local-agent-runtime (extends Observation 16)
**Type:** open-source
**Phase/Area:** Dev workflow / schema and code evolution

**Issue:** The server keeps its runtime (orchestrator, grammar, scheduler) in a globalThis singleton so hot reloads do not double routines or lose approvals. That same singleton silently kept the pre-change orchestrator, so a probe exercised stale code and reported a false failure. The owner was using the HUD at that moment, so killing the process was the wrong fix. Because the workspace packages are bundled (transpilePackages), a hot reload gives the factory function a new identity; storing the factory next to the singleton and rebuilding when it differs, after closing every open push stream, reproduced the client's existing restart handshake (new bootId, approvals voided, streams reconnect) with no process restart.

**Suggested improvement:** For any long-lived singleton in a hot-reloading dev server: record the identity of the function that built it; on mismatch (dev only), tear the old one down through the same path a restart would use, rebuild lazily on the next request, and log one line. Before trusting a browser probe of new server behaviour, confirm the server is running the new code (a bootId or version line), or the probe measures the past.

**Principle:** Caches that survive reloads must know what version built them, or every live-verification result after a change is suspect.

### Observation 28: First-call conflicts between task-observer and other first-call rules

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** AIOS workbench overhaul audit; deliverable was a Claude Doc whose connector rules demand the doc skeleton be the turn's first tool call, while CLAUDE.md demands task-observer be invoked before beginning work.
**Skill:** task-observer
**Type:** internal
**Phase/Area:** Recommended Activation Setup / session start

**Issue:** Two "must be first" rules collided: the docs connector requires the doc's skeleton batch as the first tool call of the turn, and CLAUDE.md requires invoking task-observer before any task work. Serializing them would violate one rule either way.

**Suggested improvement:** Note in the activation guidance that when another harness or connector rule claims the first tool call, invoke task-observer in the same parallel tool block (Skill call first in the block, the other call beside it). Both rules are satisfied; neither blocks the other.

**Principle:** "Invoke X first" rules from independent sources compose cleanly when issued as parallel calls in one block; ordering conflicts only exist if calls are serialized across messages.

## 2026-10-19 (AIOS website redesign with the Higgsfield REST API)

### Observation 29: A connector's balance is not the user's API balance

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** "Use the Higgsfield API to redesign the AIOS website." The claude.ai Higgsfield connector reported credits 0 on a free plan, so the first pass degraded to code-only aesthetics. The user then said they had 30 USD "in Higgsfield API": a prepaid balance on the Higgsfield Console REST API (api.higgsfield.ai, Authorization: Key id:secret), a separate billing pool the MCP tools never touch. The key was already in aios-site/.env from an earlier session.
**Skill:** New skill candidate: mcp-generation-preflight (extends the earlier "check the meter" observation)
**Type:** open-source
**Phase/Area:** Planning / budget preflight

**Issue:** The preflight stopped at "connector says zero credits" and never asked which billing pool the user meant. A vendor can expose two unrelated wallets (consumer/MCP subscription credits vs developer API prepaid balance); a zero on one says nothing about the other. The REST path also needed no tool permission, which the MCP website builder did (see the next observation).

**Suggested improvement:** In the preflight step: (1) name the billing pool each available path draws from (MCP connector account vs REST API key in the project env), (2) check the env for vendor API credentials before declaring zero budget, (3) when the user mentions a balance that contradicts the connector, treat it as a pointer to the other pool, not as a dispute. Add a one-line table to the skill: path, auth, wallet, permission gate.

**Principle:** "Connected" and "funded" are per-path facts. Enumerate every route to a vendor (connector, SDK, raw REST) with its own wallet and its own permission gate before concluding the work is blocked.

### Observation 30: Probe the gating action before investing in the pipeline

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** Higgsfield website-builder flow. Five reference documents were read and a design brief was fully planned before the first create_website call, which the Claude Code permission classifier then denied as a real-world transaction in autonomous mode. All of that preparation was stranded.
**Skill:** website-builder-flow usage (vendor skill; capture in a local extras note) and task-observer "Pre-Flight Principle"
**Type:** open-source
**Phase/Area:** Sequencing / permission preflight

**Issue:** The flow front-loads reading (design recipe, rubric, wow catalog, website flow) and only then reaches the one call that can be denied by the harness. In autonomous sessions a denied tool call is not retryable, so the order should be inverted: attempt the cheapest irreversible-gate action first (or confirm the permission rule exists) and read deeply only once the gate is open.

**Suggested improvement:** Add a "gate probe" step at the top of any vendor pipeline whose later steps depend on a create/deploy/purchase tool: call it (or verify the permission rule for it) before loading more than the entry document. If denied, pivot immediately to the paths that need no permission (here: direct REST with the user's own key, local code changes) and report the exact rule the user can add.

**Principle:** The step most likely to be refused should run first, while the sunk cost is still near zero.

### Observation 31: Reusable recipe for generating brand plates with the Higgsfield REST API

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** Generated seven brand plates (4 candidates each, 28 images) for the AIOS redesign with Soul v2 over raw REST, picked winners from contact sheets, composed an OG cover, and wired everything into the Next app.
**Skill:** New skill candidate: vendor-image-asset-pipeline (Higgsfield REST flavour)
**Type:** open-source
**Phase/Area:** Asset generation / selection / provenance
**Reference file:** aios-site/scripts/higgsfield-assets.mjs (probe, generate, resume, pick modes) and aios-site/brand-candidates/manifest.json

**Issue:** Several things only became clear by doing: (a) the vendor docs disagree with themselves (an OpenAPI stub listed num_images and 2K; the real Soul v2 page says batch_size 1 or 4 and resolution 720p/1080p), so the model page, not the index or spec, is the source of truth; (b) an auth probe that costs nothing exists (GET /requests/<zero uuid>/status returns 404 when the key is valid, 401 when not); (c) the first poll timed out after six minutes even though all jobs completed, and the naive fix (resubmit) would have double-charged, so a resume mode keyed by request_id was essential; (d) output URLs expire after about seven days, so download at completion; (e) raw candidates must not live under public/ or they ship with the deploy; (f) 2x2 labelled contact sheets built with sharp made selection fast and visible, and surfaced garbled text in three of four cover candidates that would otherwise have shipped.

**Suggested improvement:** Package the script shape as a skill: credentials from env (accept combined "id:secret" or split), zero-cost auth probe, Idempotency-Key on submit, poll status_url with a generous timeout, resume-by-request-id, immediate download plus 960px previews, contact-sheet review with the image-reading tool, a pick step that writes only finals into public/ and composes any text overlays locally, and a manifest with prompts and request ids for provenance.

**Principle:** Paid generation is a transaction log, not a function call: make every step idempotent and resumable by the vendor's request id, verify schemas on the model's own page, and never let unreviewed candidates reach a public folder.

### Observation 32: Headless Chrome --window-size below the minimum width crops instead of reflowing

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** Verifying the AIOS redesign at phone width with system Chrome's --screenshot flag and --window-size=390,1400. The screenshot showed the header button and the diagnostic action cut off at the right edge, which looked like a horizontal-overflow bug in the new theme.
**Skill:** run (built-in) / any visual-verification workflow; related to Observation 21 (CDP for screenshots)
**Type:** open-source
**Phase/Area:** Verification / responsive screenshots

**Issue:** Chrome enforces a minimum window width, so a 390px --window-size lays the page out wider and then crops the capture. Nothing was actually overflowing: with CDP Emulation.setDeviceMetricsOverride (width 390, mobile true) documentElement.scrollWidth equalled innerWidth on both screens, and the layout reflowed correctly. Acting on the first screenshot would have meant "fixing" CSS that was fine.

**Suggested improvement:** In any skill that verifies responsive layouts with headless Chrome, require device emulation over CDP (or Playwright's viewport option) for widths under about 500px, and pair every "looks broken" screenshot with a numeric probe (scrollWidth vs innerWidth, plus the elements whose right edge exceeds the viewport) before changing code.

**Principle:** A screenshot is evidence of the capture method as much as of the page. Confirm a visual defect with a measurement taken under the right emulation before you fix it.

### Observation 33: Two checkouts of one remote — match the user's description, not the folder name

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** Applying an AIOS overhaul that registered a project the user described as "shared repository, Cursor integration, Redis session specs / test isolation".
**Skill:** New skill candidate: personal-portfolio-discovery (see Observation 6)
**Type:** open-source
**Phase/Area:** Discovery / registering a project path

**Issue:** The first registration picked ~/<Project> because the folder name matched exactly. A second checkout of the same remote lived under a differently named parent folder ("<Project> shared repo"). Only the second matched the user's description: its branch name, its Redis config and its session request specs. The first was a personal checkout on an unrelated feature branch. A headless UI probe exposed the mismatch, because the inspector showed the wrong branch.

**Suggested improvement:** In the discovery method, before registering a path, list every directory with that basename (find ~ -maxdepth 4 -name <name>, quoting paths with spaces). When there is more than one, score each candidate against the user's own description (branch, key files, stack words) and record why the winner won. Never silently hide the loser. It may hold uncommitted work, so leave it visible as a discovered folder.

**Principle:** A name match is not an identity match. When the user describes a project by what it contains, verify the contents before binding a path to it.

### Observation 34: Headless screenshots with the GPU disabled hide shader failures

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** Replacing the AIOS J.A.R.V.I.S. procedural brain with a generated 3D mesh. Earlier in the day the HUD had been "verified" with headless Chrome using --disable-gpu, which always showed the 2D SVG fallback. Once screenshots ran with --use-angle=metal (real WebGL2), the console showed a vertex shader compile error: the GLSL identifier `active` is a reserved word in GLSL ES 3.00. The same identifier was in the ORIGINAL point shader, so the shipped brain had never drawn its neuron points on WebGL2, only the connecting lines. The user's complaint that the brain "does not look as good as I would like" was partly this bug.
**Skill:** 3d-web-experience (verification), run (built-in)
**Type:** open-source
**Phase/Area:** Verification of WebGL/three.js scenes

**Issue:** Two failures stacked: (1) verification ran without a GPU, so every WebGL path silently fell back and nothing about the 3D scene was actually checked; (2) three.js logs a shader compile error and keeps rendering the rest of the scene, so a broken material never throws, never trips an error boundary, and is easy to miss without reading the console.

**Suggested improvement:** In 3d-web-experience, add a verification step: screenshot with real WebGL (Chrome --use-angle=metal or swiftshader, never --disable-gpu), capture console errors over CDP, and fail the check on any "THREE.WebGLProgram: Shader Error". Add a pitfall note: GLSL ES 3.00 reserves words like active, input, output, filter, sample, common, partition, so ShaderMaterial code written for WebGL1 can break silently on WebGL2.

**Principle:** A fallback that works perfectly can hide that the primary path never ran. When verifying a feature with graceful degradation, prove the primary path executed (and read its error channel), not just that the page looks fine.

### Observation 35: Free estimate and validation endpoints map undocumented paid models before spending

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** The user asked for a Higgsfield 3D brain. Public REST docs list only image and video models; 3D models appeared only in the MCP connector, whose wallet had 0 credits. Probing `POST /estimate/<model-path>` with the funded REST key (free) returned 200 for `tripo3d/h3.1/image-to-3d` and `hunyuan3d/v3/image-to-3d` and 404 model_not_found for guesses. Sending each candidate field with a wrong type (an empty object) returned 400 naming the field and its allowed enum values, which mapped both schemas without a single paid call. MCP model listings supplied the candidate field names.
**Skill:** New skill candidate: vendor-image-asset-pipeline (extends Observations 29 and 31)
**Type:** open-source
**Phase/Area:** Model discovery / schema mapping

**Issue:** The documented catalogue was not the real catalogue. Without the probe, the task would have been reported as blocked (no 3D on the funded key) or would have required the user to fund a second wallet. Caveats found: the estimate endpoint returned $0 for the 3D models, so it cannot price them; unknown fields were accepted silently, so only a typed error proves a field exists; the completed-response URL list includes the API's own status and cancel URLs, which must be filtered before downloading.

**Suggested improvement:** Add a "discovery" step to the pipeline skill: (1) derive candidate model paths from the vendor's naming pattern and any other client's model list (MCP, SDK), (2) probe them on the free estimate or dry-run endpoint, (3) map schemas by sending wrong-typed values for candidate field names, (4) record which facts are verified vs inferred (e.g. "price unconfirmed"), and (5) when collecting outputs, filter out the API's own request/status URLs.

**Principle:** When docs and reality may diverge, use the vendor's own free validation surfaces as an oracle. A typed 400 is documentation; a silent 200 is not.

### Observation 36: Turning a localhost single-user tool into a hosted team tool has a repeatable checklist

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** The user asked to narrow their AIOS (a local, single-user voice HUD over many repos) to one company and host it on Render for two co-founders. The tool was built around loopback-only security, a shell (git/npm), local models, file state and one orchestrator. Each of those had to change, and several failure modes only appeared in tests or real-browser runs.
**Skill:** New skill candidate: localhost-to-hosted-team
**Type:** open-source
**Phase/Area:** Architecture / deployment / verification

**Issue:** The work that made it safe and usable followed a pattern worth reusing. (1) Narrow scope by archiving, not deleting: filter knowledge (dossiers, seeds, prompts) by the active registry at runtime, and keep archived content out of anything shipped to the browser of a co-worker who should not see it. (2) Replace the loopback guard with a signed HttpOnly session plus a per-session token embedded in the page (keeps the double-submit CSRF shape), with per-person secrets in env (deleting one revokes that person) and login throttling that counts only failures for machine clients. (3) Unregister, rather than block, every tool that touches a shell or a checkout on the server, and make those commands answer where they do run. (4) One orchestrator per person, with per-person conversation tags, so one person's run never blocks the other and context never mixes. (5) Free tiers have no disk: keep file stores and add a restore-at-boot (framework init hook) plus debounced backup to an existing database, and warn in the UI when state is not durable. (6) Read the repo through the forge API (docs, planning, commits, PRs) when the checkout is absent. (7) Audit native dependencies' postinstall scripts for the target OS (onnxruntime-node downloads CUDA on Linux x64 unless ONNXRUNTIME_NODE_INSTALL_CUDA=skip). (8) A two-browser e2e (two people, live push between them) plus screenshots at phone width; it found a presence race, a phone layout that buried the main feature under a 3D canvas, and a header overlap that every functional check passed. (9) A unit test caught that "posting marks everything read" silently buries unread messages: read markers must advance only on actual reads.

**Suggested improvement:** Create a skill "localhost-to-hosted-team" whose body is this checklist, each item with its failure mode and a verification step (cookie tamper/expiry/revocation tests; tool registry assertion that no exec tools exist in hosted mode; restore-onto-empty-disk round trip against a throwaway database; two-browser e2e; phone-width screenshot review).

**Principle:** A tool's security model, state model and UI layout all encode "one person on one machine". Hosting it for a team means revisiting each of those assumptions explicitly, and proving each change with a test that would have failed before it.

### Observation 37: Spoken or written confirmations must be derived from the outcome, not the configuration

**Status:** OPEN
**Date:** 2026-10-19
**Session context:** Same AIOS session. "Remember that…" replied "Noted. Jansen's J.A.R.V.I.S. knows it too." whenever a team was configured, including on a Mac whose link to the shared server was missing or had just failed, where the note stayed local. Separately, a deploy guide drafted for the co-founder claimed HQ "links you back to the CRM" and "never stores contact details"; neither was implemented or guaranteed.
**Skill:** All skills
**Type:** open-source
**Phase/Area:** Agent output copy / documentation

**Issue:** Both claims were written from intent ("the team shares memory", "HQ is privacy-first") rather than from what the code path actually did on that call. Caught by a self-review pass, then pinned with a test where the link uses a wrong code and the reply must say "Noted on this Mac only".

**Suggested improvement:** Add to the cross-cutting principles: any confirmation an agent or product speaks ("sent", "shared", "saved", "they'll see it") is computed from the result of the operation on that call, with a distinct message for each outcome (success, partial, local-only, failed). Docs written for third parties get a claims pass: each capability sentence is checked against the code before handover.

**Principle:** A confirmation is a factual claim about what just happened. If it can be wrong in some branch, that branch needs its own words.
