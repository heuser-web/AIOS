# LifeSwitch HQ on Render

The shared workspace lives in `heuser-web/AIOS`, branch `codex/lifeswitch-founder-workspace`. The CRM lives in the separate `heuser-web/LifeSwitch` repository. Deploying HQ does not deploy the CRM or create CRM memberships.

## What this release adds

Roman and Jansen each sign in with their own access code. Each account has editable responsibilities, focus, callsign and assistant preferences, plus private Jarvis conversation history. The main workspace is the shared conversation: messages, ideas, replies, decisions and open asks, with live updates and online presence. Jarvis can reason about shared discussion; a personal answer reaches the team only when its author shares it or explicitly commands a team post. “Remember that…” saves shared team knowledge; other personal conversation and learned notes stay account-specific.

## 1. Verify the CRM service

In Render, find the existing service for `heuser-web/LifeSwitch`. Confirm its deployed branch contains the CRM and its current commit has passed that repository’s release checks. Do not deploy an older `main` over a newer CRM release blindly.

Open its public HTTPS URL, sign in separately as each founder, and verify `/crm`. The existing configured `lifeswitch` database was checked on October 21, 2026: Roman and Jansen already have active owner memberships. Verify that the deployed CRM uses this same intended database before relying on those accounts. Do not create duplicate memberships by email.

In CRM → Settings → Team, create or retrieve a sales feed through the existing account flow. The feed supplied to HQ must start with the public HTTPS origin, never localhost. Its complete URL is a credential; enter it only as a server environment variable.

## 2. Create or update HQ

Use the root `render.yaml` Blueprint from `heuser-web/AIOS`, branch `codex/lifeswitch-founder-workspace`. Reuse an existing HQ service if one exists. The build is `npm ci && npm run build`, root directory `aios-claude`, start command `npm run start:hosted`, health path `/api/health`.

The blueprint retains the Free instance default. Free services sleep after 15 idle minutes and can take about a minute to resume. For the everyday experience requested here, choose an always-on paid instance after reviewing the cost in Render. This release does not automatically upgrade billing. [Render’s free-instance limitations](https://render.com/docs/free).

Set these in Render’s environment panel:

| Variable | Purpose |
|---|---|
| `AIOS_HOSTED=1` | Enables signed-in hosted mode |
| `AIOS_SESSION_SECRET` | Random 32+ character signing secret; Blueprint generates it |
| `AIOS_ACCESS_ROMAN` | Roman’s unique 10+ character access code |
| `AIOS_ACCESS_JANSEN` | Jansen’s different 10+ character access code |
| `AIOS_MONGODB_URI` | Database connection for HQ only |
| `AIOS_MONGODB_DB=lifeswitch_hq` | Separate HQ database; never the vault database |
| `LIFESWITCH_CRM_URL` | Public CRM URL ending in `/crm` |
| `LIFESWITCH_SALES_FEED_URL` | Private public-HTTPS sales feed URL |
| `GITHUB_TOKEN` | Fine-grained read-only access to the LifeSwitch repository |
| `OPENAI_API_KEY` | Jarvis’s open-ended reasoning (the Blueprint selects OpenAI `o3-mini`); messages work without it. For live lookups instead, set `AIOS_CLOUD_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` |
| `AIOS_GOOGLE_*` | Optional: the personal and shared Google calendars. On Roman's Mac, `npm run calendar:connect -- --print-env` prints the values |

Use a Mongo database user limited to the HQ database and allow Render’s documented outbound addresses in Atlas. Do not reuse the CRM’s vault-database credential. The blueprint also configures the model provider, spending limit and browser speech fallback.

In a shell with the service environment available, `npm run check:hosted` checks the configuration without printing secret values. Missing storage makes health checks and authenticated API requests return 503; the app never silently starts a disposable board. A storage failure is logged without connection strings.

## 3. Verify before sharing the address

1. Confirm `/api/health` returns `200 ok`.
2. Use two browser profiles: sign in as Roman in one, Jansen in the other.
3. Post an idea from Roman, reply from Jansen, and confirm both appear live.
4. Assign an ask to Jansen; complete it in his account and confirm Roman sees completion.
5. Save distinct focus/preferences in each account and reload.
6. Ask Jarvis about a shared idea, then explicitly share its answer. Confirm personal history remains separate.
7. Restart the service and confirm messages, replies, preferences and personal history remain.
8. Sign out and switch users in the same browser; confirm the correct identity and preferences.
9. Open CRM from HQ and confirm both existing CRM accounts can access the pipeline.

Only after these pass, send Jansen the URL and his access code using separate channels. This implementation does not send an invitation automatically.

## Storage and operating limits

Shared messages, replies, ask completion and read markers use individual MongoDB records. Writes are acknowledged by the database before success is returned and before the local live event. Existing `aios_state/team.json` backups migrate on startup without overwriting newer records. The board is not silently truncated at 2,000 posts. Reads currently load retained history; add pagination if the founders outgrow this small-team workspace.

Private memory and profiles are atomic local snapshots restored from Mongo before runtime initialization. API writes flush snapshots before confirming success. Snapshot compare-and-swap refuses a stale overlapping process rather than overwriting newer data. Use **one service instance**: this is a two-founder workspace, not a horizontally scaled multi-tenant service. On a snapshot conflict, hosted production stops accepting writes and retires the stale process after a short grace period; Render restarts it from current database state. Reload after the deploy completes. Background memory/routine changes are backed up every five seconds. Optional persistent-disk mode must point `AIOS_DATA_DIR` at an actual mounted persistent disk; do not enable it with `/tmp` on Render.

Changing a founder’s access code invalidates that founder’s existing sessions. Deleting the code revokes access. Rotating `AIOS_SESSION_SECRET` signs everyone out. No shell or local repository execution tools are available on HQ. CRM customer records and vault contents are not stored in the shared workspace.

## Local verification

```sh
npm run typecheck
npm test
npm run build
# With a throwaway MongoDB, never the live HQ database:
AIOS_TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm test
```

`scripts/hq-e2e.mjs` runs the two-browser workspace tests against a hosted test server. Give it `HQ_URL`, `HQ_ROMAN`, and `HQ_JANSEN`. Use temporary `AIOS_DATA_DIR` and a throwaway `AIOS_MONGODB_DB`; tests intentionally post messages and change profiles.

## Each founder's laptop

Both founders can run the full AIOS on their own laptop, linked to the HQ so they share one board:

```sh
git clone https://github.com/heuser-web/AIOS.git && cd AIOS/aios-claude
git checkout codex/lifeswitch-founder-workspace
npm install
cp .env.example apps/web/.env.local   # then fill it in
npm run jarvis                          # http://127.0.0.1:3330
```

In `apps/web/.env.local`, each founder sets `AIOS_HQ_URL` (the HQ address), `AIOS_HQ_CODE` (their own access code) and, on any laptop that is not Roman's, `AIOS_LOCAL_MEMBER` (`jansen`). `aios.config.json` is shared through git, so without `AIOS_LOCAL_MEMBER` a clone acts as Roman. The local HUD and the shared web workspace then use the same board; either founder can also just open the HQ address in a browser.
