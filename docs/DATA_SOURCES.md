# Data sources

> **Verification status (checked 2026-11-28).** After the first build, the sandbox's network allowlist was extended and the *real connectors* were run against the *real services* with `npm run live-check`, `scripts/live-pipeline.ts` and `scripts/live-jobs.ts` (fetch → normalise → dedupe → classify → score on live data). Results are in the tables below. Anything marked **not verified live** is exactly that: implemented and fixture-tested, never exercised against the real service. The Settings → Sources page keeps reporting the true outcome of every run on your own infrastructure; the app never says it is monitoring something that isn't running.
>
> Live checking found real bugs that fixtures could not (a YC file larger than the response guard, a wrong Entrackr feed URL, name/round/amount mis-parsing on real headlines, non-GTM roles scoring as opportunities). All were fixed and are covered by regression tests built from the real payloads. See *What live verification found* at the end.

## Status vocabulary (shown in the UI)

| Status | Meaning |
|---|---|
| **Active** | Enabled and the last run succeeded |
| **Connected** | Prerequisites present (credentials/targets) but disabled or never run — *not yet verified* |
| **Configured but not connected** | Missing credentials or no monitoring targets yet; nothing is collected |
| **Unavailable** | ≥ 3 consecutive failures; circuit open, retrying with exponential backoff (15 min → 12 h) |
| **Failed** | Last run failed |
| **Restricted** | Cannot be collected compliantly; cannot be enabled or run |

## Sources

### Jobs

| Source | Mechanism | Requires | Verified live? | Notes |
|---|---|---|---|---|
| Greenhouse | Public Job Board API (`boards-api.greenhouse.io`) | A board slug per company (auto-detected from the careers URL) | **Yes** — Airbnb board (200 jobs); Razorpay, Groww, Druva through the full pipeline | Official, unauthenticated API intended for this use |
| Lever | Public Postings API (`api.lever.co/v0/postings`) | Site slug per company (auto-detected) | **Yes** — Palantir (305 jobs); CRED, Meesho, Zeta through the full pipeline | Official public API |
| Ashby | Public Job Postings API (`api.ashbyhq.com/posting-api`) | Board name per company (auto-detected) | **Yes** — Ashby board (79 jobs, 4.4 MB response); Sarvam, Atlan through the full pipeline | Official public API |
| Workable | Public widget endpoint (`apply.workable.com/api/v1/widget`) | Account slug (auto-detected) | **No — HTTP 429** from the build sandbox's shared egress | Rate-limited/blocked there. **Deliberately not worked around** (no User-Agent spoofing); it is retried with backoff and `Retry-After` like every source. Unknown whether it works from your IP |
| SmartRecruiters | Public Posting API (`api.smartrecruiters.com`) | Company identifier | **Yes** — SmartRecruiters' own board (1 job with description) | Detail fetched only for plausibly senior titles |
| Company career pages | `robots.txt`-respecting fetch; detects Greenhouse/Lever/Ashby/Workable/SmartRecruiters links and reads schema.org `JobPosting` JSON-LD | A careers URL on the company | No — fixture-tested | Pages that render jobs client-side with neither signal are *reported*, not guessed at; once an ATS is detected the official API takes over |
| LinkedIn Jobs | — | — | **Restricted** | No public API; automated collection violates LinkedIn's terms. Same companies' jobs arrive via their ATS boards; individual postings can be captured manually |
| Wellfound | — | — | **Restricted** | No public API; site blocks automated access |
| Naukri | — | — | **Restricted** | No public job-search API; terms prohibit scraping |
| Instahyre | — | — | **Restricted** | Login-gated, no public feed |
| YC Work at a Startup | — | — | **Restricted** | Requires login, no API. The YC *company directory* feeds Discovery instead |

### News, funding & company activity

| Source | Mechanism | Requires | Verified live? | Notes |
|---|---|---|---|---|
| News (RSS) | RSS/Atom: Inc42, YourStory, Google News RSS searches (GTM leadership moves, expansion/launches, negative signals) | Nothing | **Yes** — 163 items, 0 feed errors | Edit the feed list in Settings → Sources |
| Funding news (RSS) | RSS/Atom: Entrackr, Google News RSS searches for Series A/B/seed in relevant categories | Nothing | **Yes** — 247 items; ~75 headlines per run became 17 genuine companies in the review queue | Entrackr's URL was wrong (404), now `entrackr.com/rss`. Unknown companies go to the **review queue**, never straight to tracking |
| Company blogs / press | Discovers each website's RSS/Atom feed (`<link rel=alternate>` or common paths), `robots.txt` respected | A company website | **No** — fixture-tested only (the same `<link rel=alternate>` discovery did find Entrackr's real feed when done by hand) | Sites without a feed are reported, not scraped |
| YC directory (discovery) | Community mirror `yc-oss.github.io/api` — India-based, active, relevant sectors → review queue | Nothing | **Yes** — 144 India-based relevant companies | **Unofficial** mirror; the live file is 11 MB (the original 8 MB guard rejected it — fixed). Availability/freshness not guaranteed |

### LinkedIn (high priority, realistically constrained)

| Method | Status | Detail |
|---|---|---|
| **Manual capture** | **Implemented** (works without any credential) | Paste a post / article / job URL + text in *Activity → Capture*. It runs through the same dedupe, AI analysis, signal extraction and scoring as automated sources. Original URL and timestamp are retained. No automated LinkedIn access is involved |
| Public search-index (Brave Search API) | Implemented — **requires `BRAVE_SEARCH_API_KEY`**; **not verified live** (no key) | Searches the public web index for recent LinkedIn posts/articles about each tracked company. Receives only title/snippet/URL the search engine already publishes — nothing is fetched from linkedin.com and no LinkedIn login is used. Coverage is partial and index-dependent |
| LinkedIn official API | **Restricted** | Reading company/member posts and search is limited to approved partner programs. Not available self-serve |
| Licensed third-party data provider | **Planned** | If you hold a contract with a provider, a connector can be added behind the same interface (see below). None is bundled, so no vendor's terms are assumed |

### Not built

Investor-portfolio pages, accelerator batch pages other than YC, podcast transcripts, events/conference announcements, Crunchbase/Tracxn-type databases (paid/licensed), Product Hunt. The architecture accepts them (below); none are implemented.

## Adding a source

1. Create `src/server/connectors/<name>.ts` exporting a `Connector` (`key`, `group`, `kind`, `fetch(ctx)` → raw items + per-target errors, `normalize(raw)` → `job | activity | company_lead | source_hint` items, optional `requiredEnv`, `defaultConfig`, `restriction`).
2. Register it in `src/server/connectors/index.ts`. A config row, scheduling, health status, run logs and the Sources UI card appear automatically.
3. Add a fixture-based test in `tests/unit/connectors.test.ts`.

The HTTP client gives every connector per-host rate limiting, exponential backoff with `Retry-After`, `robots.txt` enforcement (`respectRobots: true`), size limits and typed errors.

## Compliance principles

Only official/public APIs, feeds and `robots.txt`-permitted pages. No CAPTCHA or login bypass, no session/cookie use, no scraping of sources whose terms forbid it. Restricted sources are listed so the limitation is visible rather than hidden. Raw payloads are pruned after 45 days; job descriptions are stored as text for your own use.

## What live verification found

Run it yourself: `NODE_USE_ENV_PROXY=1 npm run live-check` (parsers on live payloads; the env var is only needed behind a proxy like the build sandbox's, where Node's `fetch` ignores `HTTPS_PROXY`).

| Finding | Fix |
|---|---|
| YC mirror is 11 MB; the 8 MB response guard made the connector impossible | Default guard 20 MB, 40 MB for YC, overridable per request |
| Entrackr feed URL was a guess and 404'd | `https://entrackr.com/rss` (found via the site's own `<link rel=alternate>`) |
| Google News headlines carry ` - Publisher`; the same funding story arrives in 5 wordings | Title cleaning; one feed item per company + funding round within 10 days, all links kept |
| Company names captured descriptors ("Jewellery brand Zavya"), investors ("Prosus"), people ("Ex-Infosys Exec") | Descriptor/possessive/person/investor handling; "X invests in Y" subject = Y; VC fund launches never enter the review queue |
| Round/amount mis-parsed ("Series B" read as "seed"; a valuation read as the amount raised; an ESOP cash-out read as funding) | First-named round wins, "pre-Series A" = seed-stage, earliest amount, valuations/ESOP ignored, "to raise" = *planned*, not funding |
| 165 of 210 real jobs counted as relevant, including Legal, Security Engineer, Product Manager, People Partner and Designer roles scoring 70+ | **Role-function gate**: clearly non-commercial functions are excluded ("Outside GTM scope"), shown on request with the reason; unclear titles are judged on the description. Relevant: 37 of 210, headed by growth, enterprise-sales, GTM-strategy, category and alliances roles |
| "East Coast" treated as in-India via the company-HQ fallback | US-region tokens added |
