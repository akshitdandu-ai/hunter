# Implementation status

Last verified: 2026-11-28. **Implemented** = built and covered by automated tests. **Partial** = built with the stated gap. **Planned** = not built. "Verified live" = exercised against the real external service. After the initial build the network allowlist was extended and most connectors were verified live (see `DATA_SOURCES.md`); the LLM providers, Resend/SMTP, Brave, Workable, career pages and company blogs were **not**.

## Test results

| Suite | Command | Result |
|---|---|---|
| Unit (scoring incl. role-function gate and investor list, heuristics incl. real-headline regressions, connectors, auth, scheduling/time zones, text, location) | `npm run test:unit` | 115 passing |
| Integration (real PostgreSQL 16: pipeline, dedupe, automation, digest, instant alerts, AI layer with mock providers, API + auth, **real worker child process**) | `npm run test:integration` | 84 passing |
| **Vitest total** | `npm test` | **199 passing, 0 failing** |
| Browser UI (real Chromium vs the production build + real DB + labelled demo data): auth flow, Radar, drawers, score breakdown, notification bell, outreach drafts, all 8 pages, jobs filtering, discover approval, source honesty, search, theme, 375 px overflow on 8 pages, control accessible names, sign-out, console errors | `npm run build && npm run test:ui` | **34/34 passing** |
| **Live** (real connectors vs real services; not part of `npm test`, needs network) | `npm run live-check`, `scripts/live-pipeline.ts`, `scripts/live-jobs.ts` | Greenhouse, Lever, Ashby, SmartRecruiters, news RSS, funding RSS, YC directory **verified**; Workable **429**; 210 real jobs from 8 Indian-startup boards and ~75 live funding headlines run end-to-end |
| Typecheck / production build | `npm run typecheck` / `npm run build` | clean |
| Worker process | `tests/integration/worker.test.ts` — spawns the real worker: boot, heartbeat, `/health`, scheduling, queue consumption, SIGTERM exit 0 | passing |

Bugs found by tests and live runs (all fixed, each with a regression test): ATS connectors never received their targets; the Bangalore/“India” double-match broke cross-board dedupe; the scheduler’s compare-and-set claim silently never matched on µs timestamps; stuck-`running` ingestion runs after a killed worker; approve-click blocked on third-party fetches; a mobile overflow from an `sr-only` element; wrong signal-origin filtering in proactive scoring; **from live data:** the YC response-size guard, a wrong Entrackr URL, company-name/round/amount mis-parsing on real headlines, same-story-many-outlets duplicates, and non-GTM roles (legal, engineering, design, HR) scoring as opportunities. A flaky auth test was also made deterministic.

## Features (against the brief)

| # | Area | Status | Notes |
|---|---|---|---|
| 1–2 | Profile as editable configuration | ✅ | Settings → Profile; drives profile-alignment scoring and the only facts outreach may use |
| 3 | Geography | ✅ | Editable hubs + aliases + priorities; remote-India logic; foreign-location penalty |
| 4,8 | Company tracking (all listed fields, lists, archive/prioritise/remove, manual/CSV/search/AI-assisted add) | ✅ | Funding/investors are only stored with a source; unknowns are neutral, never invented; verified vs inferred per field |
| 5 | Industry taxonomy (27 editable categories, multi-category) | ✅ | |
| 6 | Role filtering (tiers, seniority from description, junior/execution exclusion) | ✅ | Excluded roles hidden by default, shown with their reason on request |
| 7 | Modular data ingestion | 🟡 | Architecture ✅. **Verified live:** Greenhouse, Lever, Ashby, SmartRecruiters, news/funding RSS, YC directory. **Not verified live:** Workable (429), career pages, company blogs, Brave. LinkedIn is manual capture + optional search-index only; several named job boards are restricted |
| 9 | Discovery engine with review queue | 🟡 | ✅ funding news, YC directory, AI-assisted (needs AI key), review queue, never auto-tracks, rejected never return. ⬜ investor-portfolio and non-YC accelerator sources |
| 10 | Unified activity feed with dedupe, filters, saved/reviewed | ✅ | All listed fields present; duplicates collapsed with all links kept |
| 11 | Signal detection (hiring, growth, funding, leadership, founder, negative) | ✅ | Rule-based always; AI-enhanced with grounding when a key is configured |
| 12 | 0–100 explainable scoring, bands, configurable weights | ✅ | Full breakdown stored and shown |
| 13 | Proactive opportunity detection with evidence levels | ✅ | Four distinct levels; never claims hiring without evidence |
| 14 | People intelligence | 🟡 | ✅ contacts from named people in sources + manual entry, with provenance. ⬜ no automated people discovery from LinkedIn (restricted); none invented |
| 15 | Outreach drafts (6 kinds), guardrails, manual approval only | ✅ | No send path exists anywhere |
| 16–17 | Dashboard, Jobs page | ✅ | |
| 18 | Outreach pipeline CRM (12 stages) | ✅ | |
| 19 | Daily digest + email, configurable | 🟡 | ✅ build/render/skip-empty/caps/providers/config; **plus instant alerts** (in-app bell, optional email, once per opportunity, 7-day backlog guard). Resend and SMTP **not tested against live services** |
| 20 | Automation (schedules, retries, backoff, circuit breaker, failure isolation) | ✅ | Persistent worker + queue; cron-tick fallback |
| 21–22 | Stack, schema, migrations | ✅ | 31 tables, 2 migrations |
| 23 | Connector architecture + honest source status | ✅ | Six statuses; restricted sources cannot run |
| 24 | Global search (7 entity types) | ✅ | |
| 25 | Data quality (dedupe, provenance, no fabrication) | ✅ | |
| 26 | Security (auth, validation, secrets, export, delete) | ✅ | See limitations for the single-instance login throttle |
| 27 | UI/UX (responsive, dark/light, empty/loading/error states) | ✅ | Verified at 1360 px and 375 px |
| 28 | Dev process, phases 1–6 | ✅ | |
| 28 | Phase 7 — deploy & verify deployed app | 🟡 | Deployment assets and docs done; **not deployed** (needs your accounts) |
| 31 | Component architecture + docs | ✅ | This documentation set |

## Known limitations (read these)

1. **Not everything was verified live.** Verified: Greenhouse, Lever, Ashby, SmartRecruiters, news RSS, funding RSS, YC directory. **Not verified:** Workable (HTTP 429 from the build sandbox; not circumvented), career-page and company-blog connectors (fixture-tested only), Brave Search, Anthropic/Gemini, Resend/SMTP. The first run on your infrastructure is the real test; the Sources page reports the truth.
2. **Rule-based extraction is regex-driven.** On ~75 real funding headlines it now yields correct company, round and amount for the clear cases (17 genuine companies), but it will miss paraphrased announcements and can mis-parse unusual ones. Rule-based role relevance is title/description heuristics: on 210 real jobs it produced a sensible top list, but a few borderline roles (e.g. marketing-execution managers) still surface as "monitor". AI mode should improve this but is untested live.
3. **LinkedIn coverage is deliberately thin**: manual capture works fully; the search-index connector needs a Brave key and gives snippets only; there is no compliant way to monitor company pages, employee posts or LinkedIn Jobs automatically.
4. **Cost figures are estimates** (`AI_PRICE_IN/OUT` are rough knobs for the soft daily budget — set your provider's real prices).
5. **Login throttling is per process** (in memory). Behind several serverless instances the attempt limit is per instance.
6. **Scheduling on Vercel Hobby runs through ONE daily cron tick (~50 s), not a persistent worker** — far below the intended 4–6 h job cadence unless you add a more frequent driver (GitHub Actions tick, Vercel Pro cron) or the persistent worker. Long ingestion runs can be cut off by the function time limit (they are recovered and retried), and schedules fire up to 15 minutes late. A persistent worker (`render.yaml`) removes both limits.
7. **Discovery "run now" and manual source runs are synchronous** when no worker is alive and can take long; with a worker they are queued. Approving a discovered company queues its website enrichment as a job (worker, or *Process queue now*).
8. **Company-name matching of free-text news** is conservative (whole-word, capitalised, ≥4 characters): it prefers missing a match to attaching news to the wrong company.
9. **Funding amounts in INR are approximated to USD** at a fixed rate; the original text is kept alongside.
10. **The investor-credibility list is a heuristic you control** (Settings → Targeting); the defaults are a judgement call, not a ranking.
11. Pipeline drag-and-drop and several confirmations use native browser controls — functional, not polished.
12. Single-user by design; per-user isolation is not implemented (adding users means adding `user_id` columns).
13. **Not deployed.** Deployment assets and docs exist; deploying needs your Supabase/Vercel/worker-host accounts and secrets.

## Planned / not built

Licensed LinkedIn-data-provider connector · podcast transcripts · event/conference feeds · investor-portfolio and non-YC accelerator discovery · multi-user.

*Delivered since the first status report:* instant alerts + in-app notification bell, editable investor-credibility list, automated worker-process test, live connector verification, role-function gate.
