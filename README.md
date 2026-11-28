# GTM Radar

A **private, single-user career-intelligence platform** for finding senior GTM / commercial / growth opportunities at Indian startups — *before* they are posted. Not a job board: it watches companies and public sources, extracts explainable signals, scores opportunities 0–100 with a full "why this score", separates **confirmed open roles** from **proactive** approaches (with an evidence level), identifies who to talk to, and drafts outreach that **you** approve and send.

- **Radar** — ranked opportunities, new relevant jobs, hiring signals, recent funding, growth signals, things needing attention.
- **Companies / Discover** — your tracked companies and lists; a review queue of discovered companies (nothing becomes tracked without your approval).
- **Activity / Jobs / People** — the deduplicated feed with original links, jobs filtered to GTM-Manager level and above, relevant contacts.
- **Outreach** — pipeline CRM (12 stages) and drafts. **Nothing is ever sent automatically.**
- **Settings** — profile, targeting, scoring weights, source health, automation, daily digest, taxonomy, data export/purge.

**Honest by design:** sources that cannot be collected compliantly (LinkedIn APIs/Jobs, Wellfound, Naukri, Instahyre, YC Work-at-a-Startup) are listed as *Restricted*; sources without credentials show *Configured but not connected*; the worker's heartbeat is shown so you know whether scheduled collection is really running; AI is optional and every task has a rule-based fallback that is labelled as such.

## Quick start

```bash
cp .env.example .env.local     # DATABASE_URL, APP_PASSWORD, SESSION_SECRET (≥32 chars)
npm install
npm run migrate && npm run seed
npm run dev                    # web   → http://localhost:3000
npm run worker                 # scheduler + queue (separate terminal)
npm test                       # 199 unit/integration tests (needs a Postgres, see docs/DEPLOYMENT.md)
npm run live-check             # real connectors vs real services (needs network)
```

## Documentation

| Doc | What it covers |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Decisions, system and pipeline diagrams, services, scoring methodology, AI layer, security |
| [`docs/COMPONENT_MAP.md`](docs/COMPONENT_MAP.md) | Pages & components, services, connectors, pipeline, AI, entities, workflows, dependencies (Mermaid) |
| [`docs/DATABASE_SCHEMA.md`](docs/DATABASE_SCHEMA.md) | Generated from the live schema |
| [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md) | Every source, its status, credentials, limits — and what was/wasn't verified live |
| [`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md) | What is implemented / partial / planned, test results, known limitations |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Supabase + Vercel + persistent worker, email, verification checklist |

Stack: Next.js 16 · TypeScript · Tailwind v4 · PostgreSQL (Supabase-compatible) · Node worker with a Postgres queue · optional Anthropic/Gemini · optional Resend/SMTP.
