# Implementation status

Last verified: this build. **Implemented** = built and covered by automated tests. **Partial** = built with the stated gap. **Planned** = not built. "Verified live" = exercised against the real external service; **nothing external was**, because the build environment's network allowed only package registries (see `DATA_SOURCES.md`).

## Test results

| Suite | Command | Result |
|---|---|---|
| Unit (scoring, heuristics, connectors, auth, scheduling/time zones, text, location) | `npm run test:unit` | 99 passing |
| Integration (real PostgreSQL 16: pipeline, dedupe, automation, digest, AI layer with mock providers, API + auth) | `npm run test:integration` | 77 passing |
| **Vitest total** | `npm test` | **176 passing, 0 failing** |
| Browser UI (real Chromium vs the production build + real DB + labelled demo data): auth flow, Radar, drawers, score breakdown, outreach drafts, all 8 pages, jobs filtering, discover approval, source honesty, search, theme, 375 px overflow on 8 pages, control accessible names, sign-out, console errors | `npm run build && npm run test:ui` | **33/33 passing** |
| Typecheck | `npm run typecheck` | clean |
| Production build | `npm run build` | succeeds (all 8 app pages + login + API) |
| Worker smoke run (boot → migrate → tick → consume → failure handling → heartbeat) | `npm run worker` | worked (manual; not automated) |

Bugs the tests caught during the build (and which are fixed): ATS connectors never received their targets; the Bangalore/“India” double-match broke cross-board dedupe; the scheduler’s compare-and-set claim silently never matched on µs timestamps; stuck-`running` ingestion runs after a killed worker; approve-click blocked on third-party fetches; a mobile overflow from an `sr-only` element; wrong signal-origin filtering in proactive scoring.

## Features (against the brief)

| # | Area | Status | Notes |
|---|---|---|---|
| 1–2 | Profile as editable configuration | ✅ | Settings → Profile; drives profile-alignment scoring and the only facts outreach may use |
| 3 | Geography | ✅ | Editable hubs + aliases + priorities; remote-India logic; foreign-location penalty |
| 4,8 | Company tracking (all listed fields, lists, archive/prioritise/remove, manual/CSV/search/AI-assisted add) | ✅ | Funding/investors are only stored with a source; unknowns are neutral, never invented; verified vs inferred per field |
| 5 | Industry taxonomy (27 editable categories, multi-category) | ✅ | |
| 6 | Role filtering (tiers, seniority from description, junior/execution exclusion) | ✅ | Excluded roles hidden by default, shown with their reason on request |
| 7 | Modular data ingestion | 🟡 | Architecture ✅. Connectors: see `DATA_SOURCES.md` — none verified live; LinkedIn is manual capture + optional search-index only; several named job boards are restricted |
| 9 | Discovery engine with review queue | 🟡 | ✅ funding news, YC directory, AI-assisted (needs AI key), review queue, never auto-tracks, rejected never return. ⬜ investor-portfolio and non-YC accelerator sources |
| 10 | Unified activity feed with dedupe, filters, saved/reviewed | ✅ | All listed fields present; duplicates collapsed with all links kept |
| 11 | Signal detection (hiring, growth, funding, leadership, founder, negative) | ✅ | Rule-based always; AI-enhanced with grounding when a key is configured |
| 12 | 0–100 explainable scoring, bands, configurable weights | ✅ | Full breakdown stored and shown |
| 13 | Proactive opportunity detection with evidence levels | ✅ | Four distinct levels; never claims hiring without evidence |
| 14 | People intelligence | 🟡 | ✅ contacts from named people in sources + manual entry, with provenance. ⬜ no automated people discovery from LinkedIn (restricted); none invented |
| 15 | Outreach drafts (6 kinds), guardrails, manual approval only | ✅ | No send path exists anywhere |
| 16–17 | Dashboard, Jobs page | ✅ | |
| 18 | Outreach pipeline CRM (12 stages) | ✅ | |
| 19 | Daily digest + email, configurable | 🟡 | ✅ build/render/skip-empty/caps/providers/config. Resend and SMTP **not tested against live services** |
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

1. **No external service was contacted.** ATS/RSS/Brave/YC/Resend/SMTP/Anthropic/Gemini integrations are tested against fixtures and local mock servers only. Treat the first live run as the real test; the Sources page reports the truth.
2. **Default news/funding feed URLs are unverified** and may need editing (Settings → Sources).
3. **LinkedIn coverage is deliberately thin**: manual capture works fully; the search-index connector needs a Brave key and gives snippets only; there is no compliant way to monitor company pages, employee posts or LinkedIn Jobs automatically.
4. **AI is optional and untested live.** Without a key every task is rule-based (and labelled). Rule-based signal extraction is regex-driven: it will miss paraphrased announcements and can mis-parse unusual headlines; AI-read items are grounded against the source text but are still model output.
5. **Cost figures are estimates** (`AI_PRICE_IN/OUT` are rough knobs for the soft daily budget — set your provider's real prices).
6. **Investor-credibility list is a heuristic** (`scoring/company.ts`), editable only in code today.
7. **Login throttling is per process** (in memory). Behind several serverless instances the attempt limit is per instance.
8. **The cron-tick fallback cannot finish long ingestion runs** (function time limit); use the worker.
9. **Discovery “run now” and manual source runs are synchronous** when no worker is alive and can take long; with a worker they are queued.
10. **Company-name matching of free-text news** is conservative (whole-word, capitalised, ≥4 characters): it prefers missing a match to attaching news to the wrong company.
11. **Funding amounts in INR are approximated to USD** at a fixed rate and flagged by keeping the original text.
12. Pipeline drag-and-drop and several modals use native browser controls (`confirm`) — functional, not polished.
13. Per-user data isolation is not needed (single user) and not implemented; adding users means adding `user_id` columns.

## Planned / not built

Licensed LinkedIn-data-provider connector · podcast transcripts · event/conference feeds · investor-portfolio and non-YC accelerator discovery · instant (non-digest) alerts and in-app notifications · editable investor-credibility list in the UI · automated worker test · multi-user.
