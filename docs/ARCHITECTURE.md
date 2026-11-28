# Architecture

GTM Radar is a **private, single-user career-intelligence system**. It watches a set of companies and public sources, turns what it finds into *explainable* signals and scores, surfaces the few things worth acting on, and drafts (never sends) outreach.

Status words used across these docs: **Implemented** (built and covered by tests), **Partial** (built, with a stated gap), **Planned** (not built). See `IMPLEMENTATION_STATUS.md` for the per-feature list.

## Decisions (and why)

| Decision | Choice | Reason |
|---|---|---|
| App framework | Next.js 16 (App Router) + TypeScript + Tailwind v4 | As specified; one codebase for UI + API |
| Database | PostgreSQL (Supabase-compatible), SQL migrations, `postgres` driver | Relational schema, FTS + trigram built in, no vendor lock-in. Supabase is just hosted Postgres here: RLS is on with no policies so its public API exposes nothing |
| Auth | One password (`APP_PASSWORD`) + HMAC-signed, HttpOnly, SameSite=Lax session cookie, login throttling, Origin check | Single user. Supabase Auth would add a moving part for no gain; the design leaves room to add user ids later |
| Background work | **A persistent Node worker** with a Postgres-backed queue (`SELECT … FOR UPDATE SKIP LOCKED`) and a scheduler tick | Scheduled ingestion must not live in serverless functions. The worker is a plain Docker/Node process (Render/Railway/Fly/VM). `POST /api/cron/tick` is a documented, weaker fallback |
| Logic location | All domain logic in `src/server/**` (no Next imports) | The web app and the worker import the same code; API routes are thin |
| AI | Provider-agnostic `AIService` (Anthropic, Gemini, or none), forced structured output validated with zod, prompt versions, per-call logging, caching, budget caps, **deterministic fallback for every task** | Works with no key; never trusts model output blindly |
| Scoring | Deterministic, configurable, explainable model; AI supplies *judgement inputs*, code applies the rules | Reproducible, testable, auditable |
| Source access | Connector interface; only official/public APIs, feeds and robots-respecting fetches; restricted sources are registered but cannot run | Compliance + honesty about coverage |

## System overview

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js UI<br/>client pages + shared components]
  end
  subgraph Web["Web app (Vercel / Node)"]
    PROXY[proxy.ts<br/>page auth gate]
    API["/api/[...path]<br/>router → routes.ts<br/>auth · origin check · zod"]
  end
  subgraph Core["src/server (shared code)"]
    SVC[Services]
    ING[Ingestion pipeline]
    AI[AIService]
    SCORE[Scoring engine]
    CONN[Connectors]
  end
  subgraph Worker["Worker (persistent process)"]
    TICK[Scheduler tick]
    Q[Queue consumer]
  end
  DB[(PostgreSQL)]
  EXT[(Public sources<br/>ATS APIs · RSS · company sites · search index)]
  LLM[(LLM API<br/>optional)]
  MAIL[(Resend / SMTP<br/>optional)]

  UI --> PROXY --> API --> SVC
  API --> DB
  SVC --> DB
  TICK --> DB
  Q --> DB
  Q --> ING --> CONN --> EXT
  ING --> AI --> LLM
  ING --> SCORE
  SVC --> SCORE
  SVC --> MAIL
  Q --> SVC
```

## Ingestion pipeline

`Source Scheduler → Connector → Raw Data → Normalisation → Entity Matching → Deduplication → Validation → AI Classification → Signal Extraction → Scoring → Database → Dashboard & Notifications`

```mermaid
flowchart TD
  S[Scheduler tick<br/>services/scheduler.ts] -->|enqueue ingest:source| QU[(job_queue)]
  QU --> W[Worker claims job<br/>retry + backoff]
  W --> R[runSource<br/>ingestion/pipeline.ts]
  R --> GATE{runnable?<br/>enabled · credentials · circuit breaker · restricted}
  GATE -- no --> SKIP[run recorded as skipped + reason]
  GATE -- yes --> F[Connector.fetch<br/>rate limit · retry · robots.txt · per-target error isolation]
  F --> RAW[(raw_records<br/>payload + hash)]
  F --> N[Connector.normalize → NormalizedItem]
  N --> V[Validate (zod)<br/>url · title · dates]
  V --> M[Entity matching<br/>company_source → domain → name → trigram]
  M --> D[Deduplicate<br/>jobs: company+title+location · activities: canonical URL, title fingerprint, Jaccard]
  D --> DB[(jobs / activities / sightings)]
  DB --> A[Analyse: AI or rules<br/>category · summary · entities · signals · funding]
  A --> G2[Ground check: evidence quote must appear in the source text]
  G2 --> SIG[(signals, company_funding, contacts)]
  SIG --> SC[Refresh company<br/>stability · fit · job signals · opportunities · proactive]
  SC --> OPP[(opportunities + opportunity_scores)]
  OPP --> UI[Radar / Jobs / Activity]
  OPP --> DIG[Daily digest → email]
```

Safety properties (each has a test): a failing target never aborts a run; a run that fully fails opens an exponential-backoff circuit and the source shows as *Unavailable*; a board that suddenly returns zero jobs does **not** close its listings (API-glitch guard); companies in the review queue are never monitored; restricted sources can never be run or enabled.

## Services (`src/server/services`)

| Service | Responsibility |
|---|---|
| `company.ts` (CompanyService) | CRUD, dedupe-on-create, CSV import, lists, categories, sources, funding, website enrichment |
| `discovery.ts` (DiscoveryService) | Review queue, recommended tracking, approve/reject, AI-assisted suggestions (unverified) |
| `job.ts` (JobService) | Upsert + cross-board dedupe, closing vanished roles, role analysis, listing/detail/status |
| `activity.ts` (ActivityService) | Upsert + duplicate collapsing, analysis, signal/funding/contact extraction, feed queries |
| `people.ts` (PeopleService) | Contacts, role classification, extraction of named people from sources |
| `signal.ts` (SignalService) | Signal upsert (one signal per announcement), evidence levels |
| `opportunity.ts` (OpportunityService) | Recompute stability/fit, job-derived signals, formal + proactive opportunities, history |
| `outreach.ts` (OutreachService) | Draft generation with guardrails; manual approve / "sent by me" bookkeeping. **No send path exists** |
| `crm.ts` | Pipeline records, stages, events, overview |
| `search.ts` (SearchService) | Global full-text + trigram search across seven entity types |
| `notification.ts` (NotificationService) | Digest building/rendering, email providers (Resend, SMTP), notification log, **instant alerts + in-app inbox** |
| `scheduler.ts` + `queue.ts` (SchedulerService) | Schedules, timezone-correct digest timing, queue, handlers, status |
| `source-registry.ts` (SourceRegistry) | Per-source config + honest status derivation |
| `ai.ts` (AIService) | Cache → provider → validate → ground → fallback; logging; budget |
| `settings.ts`, `radar.ts`, `maintenance.ts` | Settings, dashboard aggregation, pruning/export/purge |

## Scoring methodology (0–100)

Implemented in `src/server/scoring/` (pure functions, unit-tested). Weights are configurable (Settings → Scoring) and normalised to sum to 100.

| Component | Default | What it measures |
|---|---|---|
| Role relevance | 30 | **Function gate first**: clearly non-commercial functions (legal, engineering, design, HR …) are excluded as "outside GTM scope" regardless of seniority; unclear titles are judged on the description. Then: title tier (T1/T2/T3) 6 · seniority 6 · strategic ownership 6 · GTM/commercial/growth scope 6 · market/business building 3 · founder-facing 3. Seniority is **judged from the description**, not only the title (years required, ownership, reporting line). For proactive opportunities there is no role: this component is the *inferred need*, **capped by evidence level** (explicit hiring intent 90%, strong inferred 70%, speculative 45%), reduced if a GTM leader is already visible |
| Company fit | 25 | Industry 6 · stage 5 · product relevance 4 · credibility (investors/funding) 4 · traction 3 · stability 3. **Missing data is neutral and lowers confidence; it is never invented** |
| Signal strength | 20 | Best signal counts fully, second 50%, rest 25%; each is `base points × strength × confidence`. Same announcement from several outlets = one signal |
| Timing | 15 | Exponential decay per signal type (job 10-day half-life, funding 45, growth 21, leadership 30, hiring signals 14) |
| Profile alignment | 10 | Skills 4 · industry experience 3 · GTM/commercial 2 · founder-facing 1, matched against *your* profile settings |

**Negative adjustments / caps** (each shown with its reason): junior role (−35, cap 35) · excluded title (cap 40) · below minimum level (−10/−18) · irrelevant scope (−12) · stale listing (up to −15) · closed (0) · duplicate (0) · outside target geography (−25, cap 55) · unstable company (≤ −12) · layoffs / shutdown / hiring freeze / financial difficulty etc. (confidence- and recency-weighted, ≤ −20; **one signal never disqualifies a company**) · poor company fit (−6) · low confidence (−8/−14).

Bands: 90–100 exceptional · 80–89 high priority · 70–79 worth pursuing · 60–69 monitor · <60 low. Scores are integers on purpose; every score ships with its full breakdown (`opportunity_scores.breakdown`) and the weights used.

**Evidence levels** (never blurred): *confirmed open role* (a real, relevant, open listing) · *explicit hiring intent* · *strong inferred opportunity* · *speculative opportunity*. A proactive opportunity is only created when the company is tracked, has no relevant open role, has recent positive signals, and scores above `proactiveMinScore`.

## AI layer

| Task | Prompt version | Model tier | Fallback when no AI / failure |
|---|---|---|---|
| `analyze_activity` | `analyze_activity/v1` | fast | Rule-based extractor (funding, hiring, leadership, expansion, layoffs …) |
| `analyze_job` | `analyze_job/v1` | fast | Rule-based role assessor (title tiers, seniority, description cues) |
| `classify_company` | `classify_company/v1` | fast | Keyword category matcher |
| `discover_ai` | `discover_ai/v1` | quality | Disabled (reports why) |
| `generate_outreach` | `generate_outreach/v1` | quality | Grounded templates |
| `proactive_narrative` | `proactive_narrative/v1` | fast | Template narrative from the signals |

- Prompts live in `src/server/ai/prompts.ts`; the version is stored in `ai_analysis.prompt_version` and is part of the cache key.
- Anthropic: forced tool call whose `input_schema` is the zod schema (structured output). Gemini: JSON mode + schema in the prompt. Every response is validated with zod; invalid output is retried once, then falls back.
- **Grounding:** signal evidence quotes must appear verbatim in the source text or the signal is dropped. Outreach drafts must cite a real signal id and pass guardrails (banned phrases, invented familiarity, numbers, 300-char connection limit) or a template replaces them with the reason shown.
- Cost control: cache by input hash, per-batch call cap, soft daily USD budget (`ai.dailyBudgetUsd`), fast model by default. Every call is logged (tokens, estimated cost, latency, status).
- AI output is advisory: tiers, exclusions and the final score are computed in code.

## Security

- Secrets only in environment variables; nothing is exposed to the browser. `/api/settings`, `/api/system`, `/api/sources` return no secret values (tested).
- Pages: `src/proxy.ts` redirects unauthenticated users. API: **every** route except login/logout/health/cron enforces the session in `server/api/router.ts` (tested for all main endpoints), fails closed (503) if auth isn't configured, and `AUTH_DISABLED` is ignored in production.
- Session: HMAC-SHA256 signed, 14-day expiry, constant-time password comparison, per-IP login throttling (8 failures / 15 min, in-memory — per instance), Origin check on mutating requests.
- Validation: zod on every body; SQL via parameterised tagged templates; HTML in the digest email is escaped; error responses never include SQL or stack traces.
- Data control: full JSON export (`/api/export`), per-record delete, bulk purge with typed confirmation, labelled demo data removable in one click.
- Crawling: `robots.txt` honoured for every HTML fetch, per-host rate limiting, identifiable User-Agent, no CAPTCHA/login bypass, no LinkedIn scraping.

## Repository layout

```
db/migrations/        SQL migrations (applied by scripts/migrate.ts and by the worker on start)
src/server/           framework-free domain code shared by web + worker
  api/                router + routes (the HTTP contract)
  connectors/         one file per source family + restricted stubs + registry
  ingestion/          pipeline, location parsing, entity matching, dedupe
  scoring/            role · company · opportunity · evidence
  ai/                 prompts, schemas, providers, heuristics, outreach templates/guardrails
  services/           the services listed above
src/app/              Next pages (client components) and the API catch-all
src/components/       shell, ui primitives, common, opportunity, company, job, activity, people, pipeline, settings
worker/index.ts       persistent worker
tests/unit|integration|ui|fixtures
docs/                 this documentation
```
