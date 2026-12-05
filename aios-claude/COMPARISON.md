# Same brief, two builds

`../aios-site` is the OpenAI build of the J.A.R.V.I.S. brief (left untouched); this folder is the
Claude build. Everything below about the OpenAI build is taken from its own code and its own
notes (`aios-site/knowledge/jarvis.md`, `aios-site/knowledge/verification.md`, `README.md`).

| | OpenAI build (`aios-site`) | Claude build (`aios-claude`) |
|---|---|---|
| **About your projects** | Generic AIOS. The demo is GoMojo, run on supplied homepage markup; it “does not contact a real website or repo.” | Reads your eight active projects live (git, GSD planning, Claude session activity, services, deadlines). AutoInherit ranks #1 because you use it most (44 sessions). |
| **The diagnostic demo** | Illustrative conversion proposal; approving creates a local artifact. | Real work on AutoInherit: finds 6 env keys the code reads but the template omits, drafts a patch, proves it with `git apply --check`, then — after you authorize — runs your actual 193-test suite. |
| **Running it** | Sites/Vinext app on Cloudflare D1 with ChatGPT sign-in; local authenticated API needs the Sites preview identity and a local D1 binding. | `npm run jarvis` → `127.0.0.1:3330`. No keys, no sign-in. |
| **Talking to it** | Browser speech recognition behind a hold-to-speak button (Chrome sends audio to Google; Safari needs Dictation), or paid OpenAI Realtime. | Whisper on your Mac: the same in Safari and Chrome, and no audio leaves the machine. Tap the mic and talk (it stops when you pause), or hold Space. Live captions, ~0.4 s per command, project-name mis-hearings corrected. Verified with real recorded speech in Chromium. |
| **Voice → brain** | Mic is real FFT. Browser TTS is shown as an estimated “speech envelope”. | Mic is real FFT, and so is J.A.R.V.I.S.'s own voice: replies are rendered with the macOS *Daniel* voice and analysed by an `AnalyserNode` that drives `uAudioBass` / `uAudioTreble`. |
| **Language model** | Deterministic skills; model routing is a recommendation until a provider is connected. | Your local Ollama answers open questions and synthesizes research (`gemma4:12b`), and summarizes diffs (`qwen3-coder`). Claude/OpenAI are opt-in, hard-capped per session. |
| **Memory** | “Keyword memory retrieval” in the connected runtime. | Five tiers, BM25 + vector fused by RRF; 36 curated facts re-verified against their source lines; 384 cited chunks of your docs. |
| **Browser verification** | “Browser visual, microphone, mobile, and actual GPU/shader verification remain unperformed.” | 20/20 checks in real Chromium: WebGL renders 5,730 points, crimson gate engages, AUTHORIZE runs the real suite, **0 React commits across 360 rendered frames**, mic FFT via a fake device, **the full voice loop** (a recorded “Jarvis, brief me.” played into a fake mic → local Whisper → spoken answer, by tap and by holding Space), kill switch, workbench, mobile, WebGL-less fallback, zero console errors. Screenshots in `artifacts/e2e/`. |
| **Tests** | 95 Vitest tests across 8 suites. | 117 Vitest tests across 12 suites, including a hermetic end-to-end run on a throwaway git repo (gate → tests → second gate → patch applied → kill switch), live runs against your repos, and real speech through local Whisper. |
| **60 fps law** | Implemented; “a 60 fps target is not a measured guarantee.” | Implemented and measured (see above). |

## Where the OpenAI build is ahead

- It is built to be **hosted**: Cloudflare Workers + D1, ChatGPT sign-in, per-owner data
  isolation, and backend tests for owner isolation and concurrent approvals.
- It ships more **integration scaffolding**: a PostgreSQL/pgvector schema with RLS, an Inngest
  workflow factory and an outbound local worker (none of them connected, per its own notes).

The Claude build is deliberately local and single-user: it binds to loopback, guards every API
call with a per-boot token, and puts real effects (running your tests, writing a patch) behind
single-use approvals bound to a hash of the exact arguments you saw.

## The bug you caught

**You couldn't talk to J.A.R.V.I.S.** The mic button only worked while held (a click did
nothing), Space didn't work from the command box, there was no sign the mic was listening, and
recognition depended on the browser's cloud service. In Safari that service needs Dictation, and
its refusal was misread as a blocked mic, which disabled the button. The OpenAI build has the
same hold-only button and browser recognizer. The fix replaced the whole input path: local
Whisper, tap or hold, a listening pill with a live level meter, and an error message for every
failure. Each step is checked in a real browser with recorded speech. Fixing it also turned up
three more of mine: Ctrl+C couldn't stop the server while a tab was open; `npm test` wrote
into your live `.aios` memory and outbox; and dates were UTC, so after 5 pm Pacific “today” was
tomorrow and memories were stamped seven hours ahead.

## Bugs the Claude build caught in itself

Verification was not a formality. While testing this build I found and fixed:

- an infinite render loop (Zustand v5 selectors returning a fresh `[]`) that would have
  blanked the page on first load;
- the bare word “demo” launching the diagnostic (“apply the patch to demo” ran the wrong workflow);
- `API_KEY` being pronounced “A.P.I. K.E.Y.”;
- trace steps left showing a lock after you had already authorized them;
- push-to-talk showing the voice/chime tap instead of your microphone after a proactive interrupt;
- a mobile layout where the top bar rendered mid-page.
