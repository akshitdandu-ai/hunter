# Component map

Status key: ✅ implemented & tested · 🟡 partial (gap stated) · ⬜ planned (not built). Where a component is only exercised by the browser UI suite (`tests/ui/run.ts`) rather than a unit/integration test, it says so.

## 1. Frontend — pages and reusable components

```mermaid
flowchart TB
  subgraph Shell["AppShell ✅"]
    SB[Sidebar] --- TB[Topbar] --- GS[GlobalSearch]
  end
  Shell --> Radar & Companies & Discover & Activity & Jobs & People & Outreach & Settings

  Radar[Radar page] --> OC[OpportunityCard] & SC[SignalCard] & OD[OpportunityDrawer]
  OD --> SBD[ScoreBreakdown] & ODR[OutreachDraftCard]
  Companies[Companies list + detail] --> CC[CompanyCard] & CT[CompanyTable] & CF[CompanyForm] & CSV[CsvImportModal] & OC & SC
  Discover[Discover review queue] --> DC[DiscoveryCard]
  Activity[Activity feed] --> AC[ActivityCard] & CAP[CaptureModal]
  Jobs[Jobs] --> JC[JobCard] & JT[JobTable] & JD[JobDrawer] --> SBD & OD
  People[People] --> CO[ContactCard] & COF[ContactForm]
  Outreach[Outreach] --> PB[PipelineBoard] --> PC[PipelineCard] & PD[PipelineDrawer]
  Outreach --> ODR
  Settings[Settings: 8 tabs] --> SS[SourceStatusCard] & DP[DigestPreview] & CL[ChipListEditor] & Tabs

  Shared["Shared: ScoreBadge · FilterBar · LoadingState · ErrorState · EmptyState · ui/primitives"]
  Radar & Companies & Discover & Activity & Jobs & People & Outreach & Settings -.-> Shared
```

| Brief module / component | File(s) | Status |
|---|---|---|
| AppShell, Sidebar, Topbar, NotificationBell | `components/shell/{AppShell,Sidebar,Topbar,NotificationBell}.tsx` | ✅ (UI suite) |
| GlobalSearch | `components/shell/GlobalSearch.tsx` + `services/search.ts` | ✅ API tested; UI suite |
| Radar Dashboard | `app/(app)/radar/page.tsx` + `services/radar.ts` | ✅ |
| Companies | `app/(app)/companies/{page,[id]/page}.tsx`, `components/company/*` | ✅ (UI suite renders list + detail; forms/CSV tested through the API) |
| Discovery | `app/(app)/discover/page.tsx`, `components/company/DiscoveryCard.tsx` | ✅ |
| Activity Feed | `app/(app)/activity/page.tsx`, `components/activity/*` | ✅ |
| Jobs | `app/(app)/jobs/page.tsx`, `components/job/*` | ✅ |
| People | `app/(app)/people/page.tsx`, `components/people/*` | ✅ |
| Outreach Pipeline | `app/(app)/outreach/page.tsx`, `components/pipeline/*` | ✅ |
| Settings | `app/(app)/settings/page.tsx`, `components/settings/*` | ✅ |
| OpportunityCard / SignalCard | `components/opportunity/` | ✅ |
| CompanyCard / CompanyTable | `components/company/` | ✅ |
| JobCard / JobTable | `components/job/` | ✅ |
| ActivityCard / ContactCard | `components/activity/`, `components/people/` | ✅ |
| ScoreBadge / FilterBar | `components/common/` | ✅ |
| PipelineBoard | `components/pipeline/PipelineBoard.tsx` | ✅ (select + drag between stages) |
| SourceStatusCard / DigestPreview | `components/settings/` | ✅ |
| LoadingState / ErrorState / EmptyState | `components/common/states.tsx` | ✅ |

Pages are client components that read through the typed API (`lib/client/{api,hooks}.ts`); filter state lives in the URL. Theme tokens are CSS variables (light/dark), no hard-coded colours.

## 2. Backend services

```mermaid
flowchart LR
  API[api/routes.ts] --> CompanyS[CompanyService] & JobS[JobService] & ActS[ActivityService] & PeopleS[PeopleService] & OppS[OpportunityService] & OutS[OutreachService] & DiscS[DiscoveryService] & SearchS[SearchService] & NotifS[NotificationService] & SchedS[SchedulerService] & SrcR[SourceRegistry] & CRM[crm]
  ActS --> SigS[SignalService] & PeopleS & DiscS & AIS[AIService]
  JobS --> AIS
  OppS --> SigS & JobS & AIS & Scoring[scoring/*]
  DiscS --> CompanyS & OppS
  OutS --> AIS
  SchedS --> Queue[queue.ts] & Ingest[ingestion/pipeline] & NotifS & OppS & DiscS & Maint[maintenance]
  Ingest --> Conn[connectors/*] & ActS & JobS & DiscS & OppS
  SrcR --> Conn
```

All ✅ with integration tests (see `docs/ARCHITECTURE.md` for each responsibility). `SettingsService` = `services/settings.ts`; `AIService` = `services/ai.ts`.

## 3. Data-source connectors (`src/server/connectors`)

| Connector | File | Kind | Status |
|---|---|---|---|
| Greenhouse, Lever, Ashby, SmartRecruiters | `ats.ts` | targeted (per company) | ✅ fixture-tested **and verified live** |
| Workable | `ats.ts` | targeted | ✅ fixture-tested; 🟡 live: HTTP 429 from the build sandbox, not verified |
| Company career pages (+ATS auto-detection, JSON-LD) | `careers.ts` | targeted | ✅ fixture-tested; 🟡 not verified live |
| News RSS, Funding RSS | `feeds.ts` | feed | ✅ fixture-tested **and verified live** |
| Company blogs/press (feed autodiscovery) | `feeds.ts` | targeted | ✅ fixture-tested; 🟡 not verified live |
| LinkedIn manual capture | `linkedin.ts` | manual | ✅ works with no credentials |
| LinkedIn public search index (Brave) | `linkedin.ts` | targeted, needs `BRAVE_SEARCH_API_KEY` | 🟡 fixture-tested, needs credentials |
| YC directory (community mirror) | `discovery.ts` | feed (discovery) | ✅ fixture-tested **and verified live** (unofficial mirror) |
| LinkedIn API/Jobs, Wellfound, Naukri, Instahyre, YC Work-at-a-Startup | `restricted.ts` | restricted | ✅ registered; cannot be enabled or run |
| Podcasts, events, investor portfolios, other accelerators, licensed DBs | — | — | ⬜ |
| Shared HTTP client (rate limit, backoff, `Retry-After`, robots.txt) | `http.ts`, `robots.ts` | infra | ✅ |

## 4. Ingestion pipeline

Diagram and per-stage notes: `ARCHITECTURE.md → Ingestion pipeline`. Stages → code: scheduler `services/scheduler.ts` · connector fetch `connectors/*` · raw data `raw_records` · normalisation `Connector.normalize` · entity matching `ingestion/entity-match.ts` · deduplication `ingestion/dedupe.ts` + `services/{job,activity}.ts` · validation `ingestion/pipeline.ts` (zod) · AI classification `services/ai.ts` · signal extraction `services/{activity,signal}.ts` · scoring `scoring/*` via `services/opportunity.ts` · dashboard/notifications `services/{radar,notification}.ts`. ✅

## 5. AI analysis components

```mermaid
flowchart LR
  T[Task: analyze_activity · analyze_job · classify_company · discover_ai · generate_outreach · proactive_narrative] --> RUN[runAi]
  RUN --> CACHE{cache hit?<br/>task+prompt version+input hash}
  CACHE -- yes --> OUT
  CACHE -- no --> BUD{budget / batch cap / provider?}
  BUD -- none --> FB[Deterministic fallback<br/>ai/heuristics.ts · ai/outreach.ts]
  BUD -- ok --> PROV[Provider: Anthropic tool-call · Gemini JSON mode]
  PROV --> VAL[zod validation + 1 retry] --> GR[Grounding: quotes must be in source · outreach guardrails]
  GR -- fail --> FB
  GR --> OUT[Result + ai_analysis log row]
  FB --> OUT
```
✅ all of it, tested against local mock providers (live provider calls are untested — no credentials in the build environment).

## 6. Database entities

Full generated reference: `DATABASE_SCHEMA.md` (31 tables, ER diagram). ✅ with migration tests via every integration test.

## 7. Scheduled workflows

```mermaid
sequenceDiagram
  participant W as Worker (30s tick)
  participant S as schedules table
  participant Q as job_queue
  participant H as Handlers
  W->>S: due? (compare-and-set claim on last_run_at)
  S-->>W: key, next_run_at
  W->>Q: enqueue ingest:<source> / discovery / recalc / digest / maintenance (dedupe_key)
  loop consumers (x2)
    W->>Q: claim next (SKIP LOCKED)
    Q-->>H: job
    alt success
      H-->>Q: done
    else error
      H-->>Q: retry with backoff 30s·2^n, dead after 4
    end
  end
```
Schedules: jobs · activity · news/funding · discovery · recalc · digest · maintenance. ✅ (queue, scheduler, handlers, DST-safe digest timing tested). The worker process itself is covered by an automated test that spawns it for real (boot, migrate, heartbeat, `/health`, tick, consume, SIGTERM exit 0).

## 8. Notification workflows

```mermaid
flowchart LR
  D[digest schedule<br/>08:00 local tz] --> B[buildDigest<br/>tracked companies · ≥ min score · alert types · last 24h]
  B --> E{empty?}
  E -- yes & skipIfEmpty --> X[not sent; recorded as no digest]
  E -- no --> R[render html+text, escaped]
  R --> P{provider + recipient?}
  P -- none --> SK[(notification: skipped + reason)]
  P -- resend/smtp --> SEND[send] --> NL[(notifications: sent / failed + provider error)]
```
✅ tested incl. caps (≤ 15, best item per company, never padded), min score, alert types, HTML escaping, Resend request shape and failure recording against a local mock server (live Resend/SMTP untested). **Instant alerts** (in-app bell, optional email; once per opportunity, ≥ alert score, role first seen ≤ 7 days, tracked companies only) ✅ tested.

## 9. Dependencies between components

- `src/server/**` has **no** dependency on Next.js or the UI; the UI depends only on the HTTP contract (`api/routes.ts`).
- Layering (no cycles): `domain/settings-schema` → `scoring`, `ai/*`, `connectors` → `services` → `ingestion/pipeline` → `scheduler`/`api`.
- Connectors know nothing about scoring, the database or the UI; they return normalised items. The pipeline is the only place that joins them.
- Scoring is pure (inputs in, explanation out); `opportunity.ts` is the only service that loads data for it.
- The worker and the web app share code and the database only — no direct communication; the worker reports liveness through a heartbeat row.
