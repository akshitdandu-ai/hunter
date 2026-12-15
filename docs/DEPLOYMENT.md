# Deployment

Three pieces: **Postgres** (Supabase or any Postgres), the **web app** (Vercel or any Node host), and the **worker** (a host that keeps a process alive). The web app and worker share one `DATABASE_URL`.

> **Status:** deployment assets are written (`Dockerfile`, `render.yaml`, CI, this guide) and the production build, migrations and worker boot are verified locally. **It has not been deployed to a real environment** — that needs your database and accounts. Follow the checklist at the end to verify your own deployment.

## 1. Database (Supabase)

1. Create a Supabase project. Copy the connection strings from *Project Settings → Database*:
   - **Worker** and migrations: the *direct* or *session pooler* string (port 5432).
   - **Web app on Vercel (serverless)**: the *transaction pooler* string (port 6543). The driver is configured with `prepare: false` for pgbouncer.
2. Apply the schema (once; the worker also does this automatically on start):
   ```bash
   DATABASE_URL='postgresql://…5432/postgres' npm run migrate
   DATABASE_URL='…' npm run seed          # editable defaults only: categories, lists, source configs (no companies, no demo data)
   ```
3. RLS is already enabled on every table with no policies, so Supabase's public API exposes nothing; the app connects as the table owner.

Any other Postgres 14+ with the `pg_trgm` and `pgcrypto` extensions works.

### Using Vercel's Supabase integration (simplest path)

If the Supabase integration is installed on your Vercel team, connect a Supabase database to the project (Vercel → project → Storage → Connect). Vercel then injects `POSTGRES_URL` (pooled) and `POSTGRES_URL_NON_POOLING`; the app accepts either in place of `DATABASE_URL` (precedence: `DATABASE_URL`, then `POSTGRES_URL`, then `POSTGRES_URL_NON_POOLING`) and strips Supabase's non-standard `supa=` URL parameter. On every deploy the `vercel-build` script (`scripts/migrate-build.ts`) applies pending migrations and seeds editable defaults — or does nothing if no database is configured, so a deploy before the database exists still succeeds and the app reports "not configured" instead of crashing. Then set `APP_PASSWORD` and `SESSION_SECRET` yourself in Vercel (keep them out of chat/logs), and redeploy.

## 2. Web app (Vercel)

1. Import the repository in Vercel (framework: Next.js; the app is at the repo root).
2. Set environment variables (Production):

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | transaction-pooler string |
| `APP_PASSWORD` | yes | your login password |
| `SESSION_SECRET` | yes | ≥ 32 random chars: `openssl rand -base64 48` |
| `APP_URL` | recommended | public URL (used for links in the digest) |
| `ANTHROPIC_API_KEY` or `GEMINI_API_KEY` | optional | enables AI analysis/outreach; otherwise rule-based |
| `AI_PROVIDER`, `AI_MODEL_FAST`, `AI_MODEL_QUALITY`, `AI_PRICE_IN`, `AI_PRICE_OUT` | optional | see `.env.example` |
| `RESEND_API_KEY` / `SMTP_URL`, `EMAIL_FROM` | optional | digest email |
| `BRAVE_SEARCH_API_KEY` | optional | LinkedIn public-index source |
| `CRON_SECRET` | only for the cron fallback | |

   Never set `AUTH_DISABLED` in production (it is ignored there anyway).
3. Deploy. Open the URL, sign in, and use **Settings → Notifications** to set your email.

Manual source runs and the `/api/cron/tick` endpoint have `maxDuration = 60`; long-running collection belongs to the worker.

## 3a. Scheduling on Vercel (what this deployment uses)

`vercel.json` registers a Vercel Cron job that calls `GET /api/cron/tick?every=1440&budgetMs=50000` once a day at 02:30 UTC (08:00 IST — the digest time) with `Authorization: Bearer $CRON_SECRET` (set `CRON_SECRET` in the project's environment). Each tick runs one scheduler pass and drains due queue jobs for up to ~50 s, and records an interval-aware heartbeat so the app's "Scheduler running" indicator is truthful (it allows 2.5 intervals before reporting the scheduler as offline). Vercel Cron works even though Vercel's deployment protection blocks outside callers. Notes and limits:

- **Cron frequency depends on your Vercel plan: Hobby allows once a day only** (a more frequent expression makes the whole deploy fail validation — this happened); Pro allows every minute (then use e.g. `*/15 * * * *` with `every=15`). On Hobby, add a more frequent external driver (see 3b) or run the persistent worker.
- A tick is a serverless function with a time limit (`maxDuration` 60 s). Short jobs (feeds, a handful of ATS boards, scoring, digest) fit; a very long ingestion run can be cut off — its queue job is then recovered and retried. Digest and schedules fire at the first tick after their due time (≤ 15 min late).
- Prefer the persistent worker below when you can host one; both can coexist safely (the scheduler claims slots with compare-and-set and the queue uses `SKIP LOCKED`).

## 3. Worker (persistent scheduling)

The worker runs the scheduler tick (every 30 s), the queue consumers (retry with exponential backoff, dead-letter after 4 attempts), and writes a heartbeat so the UI can tell you honestly whether scheduled collection is running. Do **not** run it on serverless.

**Render, step by step (about 5 minutes, ~$7/month — Render has no free worker tier):**

1. Open <https://render.com/deploy?repo=https://github.com/akshitdandu-ai/hunter> and sign in to Render. It reads `render.yaml` and proposes one **Background Worker** (`gtm-radar-worker`, Docker, `starter` plan).
2. Fill **`DATABASE_URL`** with your Supabase **session-pooler / non-pooling** connection string — the same database the web app uses. In Supabase: *Project Settings → Database → Connection string → Session pooler* (host `aws-…pooler.supabase.com`, **port 5432**, user `postgres.<project-ref>`). (Vercel hides the integration's values after creation; Supabase shows them. Do **not** use the direct `db.<ref>.supabase.co` host — it is IPv6-only — and avoid the port-6543 transaction pooler for the worker.) Leave the other variables blank unless you use them; the worker needs its own copy of any AI/email keys because it runs analysis and sends the digest.
3. Click **Apply / Create**. The first deploy builds the image, applies pending migrations, starts the scheduler tick and queue consumers.
4. Within ~1 minute the app's top bar should switch from **Scheduler offline** to **Scheduler running** (Settings → Automation shows the heartbeat). If it does not, check the worker's logs on Render — a wrong `DATABASE_URL` is the usual cause and is logged on start.

The Vercel daily cron can stay enabled; it and the worker coordinate safely (compare-and-set schedule claims, `SKIP LOCKED` queue). The container contents were verified from a clean production-only install before this guide was written.

**Render (reference)** — `render.yaml` is included: *New → Blueprint*, then fill the `sync: false` variables (at minimum `DATABASE_URL`, plus whatever AI/email keys you use on the web app, because analysis and the digest run in the worker). The worker applies pending migrations on boot.

**Railway / Fly.io / VM** — build the `Dockerfile` (or `npm ci && npm run worker`) and run it with the same environment. Set `PORT` if the platform requires an HTTP health port; the worker answers `200` there.

```bash
docker build -t gtm-radar-worker . && docker run --env-file .env.local gtm-radar-worker
```

**No worker available?** Use the GitHub Actions scheduler in §3b.

## 3b. Free scheduler: GitHub Actions

`.github/workflows/cron-tick.yml` calls `GET /api/cron/tick?every=30&budgetMs=50000` every ~20 minutes with `Authorization: Bearer <CRON_SECRET>` (and Vercel's automation-bypass header if the site is behind Vercel Authentication). Each tick runs one scheduler pass and drains due jobs for ~50 s. GitHub cron is best-effort (runs can be delayed by minutes) and a tick is a serverless function, so very long ingestion runs can be cut off and are retried. Add three repository secrets (GitHub → repo → Settings → Secrets and variables → Actions → *New repository secret*):

| Secret | Value |
|---|---|
| `APP_URL` | your production URL, no trailing slash (e.g. `https://hunter-mesa-9ae2.vercel.app`) |
| `CRON_SECRET` | the same value as the `CRON_SECRET` environment variable on the app |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | needed only while Vercel Authentication protects the URL: Vercel project → Settings → Deployment Protection → *Protection Bypass for Automation* |

Then run the workflow once manually (Actions → *Scheduled tick* → *Run workflow*). A green run prints `HTTP 200` and the tick result; the app's top bar changes to **Scheduler running**. Until the first two secrets exist the workflow skips itself with a notice instead of failing.

### Schedules (all configurable in Settings → Automation)

| Schedule | Default | Does |
|---|---|---|
| Job monitoring | 5 h | Greenhouse/Lever/Ashby/Workable/SmartRecruiters/career pages |
| Company activity | 8 h | Company blogs, LinkedIn public-index search |
| Funding & news | 24 h | News + funding RSS |
| Discovery | 24 h | YC directory + AI-assisted suggestions → review queue |
| Recalculation | 12 h (and after every ingestion for touched companies) | Re-analyse pending, rescore everything |
| Digest | daily at 08:00 `Asia/Kolkata` | Build + email (skipped when nothing clears the bar) |
| Maintenance | 24 h | Prune raw data/logs, mark stale jobs |

Each source also has its own minimum interval (floor 15 min) to respect rate limits.

## 4. Email

Set `RESEND_API_KEY` (+ `EMAIL_FROM` on a verified domain — without one Resend only allows `onboarding@resend.dev`) or `SMTP_URL`. Set the destination in Settings → Notifications and press **Send test email**. Failures are recorded in the notification log with the provider's error; with no provider or recipient the digest is logged as *skipped*, never reported as sent.

## 5. Verify your deployment

1. `GET /api/health` → `{"ok":true,"db":true,"auth":true}`.
2. Sign in; the header shows **Worker running** within ~1 minute of the worker starting (otherwise a banner says scheduled collection is not active).
3. Settings → Sources: add a company with a careers URL (Companies → Add), then **Run now** on its ATS source. The card should turn **Active** — *this is your live test of that connector*. A source that fails shows its real error.
4. Settings → Notifications → **Send test email**.
5. Optional: `npm run live-check` from the worker host (add `NODE_USE_ENV_PROXY=1` behind an HTTP proxy) runs the real connectors against the real services and prints what came back — a quick check that your egress works.
6. Optional: `npm run seed:demo` loads clearly-labelled fictional data to explore the UI; remove it in Settings → Data.

## Local development

```bash
cp .env.example .env.local             # set DATABASE_URL, APP_PASSWORD, SESSION_SECRET (or AUTH_DISABLED=true locally)
npm install
npm run migrate && npm run seed        # optionally: npm run seed:demo
npm run dev                            # http://localhost:3000
npm run worker                         # in another terminal: scheduler + queue
npm test                               # unit + integration (needs TEST_DATABASE_URL, default postgres://postgres@localhost:5433/gtm_radar_test)
```
