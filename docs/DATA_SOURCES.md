# Data sources

> **Read this first — verification status.** The environment this was built in could only reach package registries; its egress proxy blocked every job-board, news and search host. **No connector has been exercised against a live endpoint.** Each connector is implemented against that source's *documented* public API and tested against **synthetic fixtures** that mirror the documented response shape (`tests/fixtures/README.md`). That proves the parsing, error handling, rate limiting and dedupe logic — not that the live service still behaves exactly as documented. The first real run on your infrastructure is the live test; the **Settings → Sources** page reports the true outcome per source (Active / Failed / Unavailable), and the app never says it is monitoring something that isn't running.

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
| Greenhouse | Public Job Board API (`boards-api.greenhouse.io`) | A board slug per company (auto-detected from the careers URL) | No — fixture-tested | Official, unauthenticated API intended for this use |
| Lever | Public Postings API (`api.lever.co/v0/postings`) | Site slug per company (auto-detected) | No — fixture-tested | Official public API |
| Ashby | Public Job Postings API (`api.ashbyhq.com/posting-api`) | Board name per company (auto-detected) | No — fixture-tested | Official public API |
| Workable | Public widget endpoint (`apply.workable.com/api/v1/widget`) | Account slug (auto-detected) | No — fixture-tested | Publicly exposed but less formally documented |
| SmartRecruiters | Public Posting API (`api.smartrecruiters.com`) | Company identifier | No — fixture-tested | Detail fetched only for plausibly senior titles |
| Company career pages | `robots.txt`-respecting fetch; detects Greenhouse/Lever/Ashby/Workable/SmartRecruiters links and reads schema.org `JobPosting` JSON-LD | A careers URL on the company | No — fixture-tested | Pages that render jobs client-side with neither signal are *reported*, not guessed at; once an ATS is detected the official API takes over |
| LinkedIn Jobs | — | — | **Restricted** | No public API; automated collection violates LinkedIn's terms. Same companies' jobs arrive via their ATS boards; individual postings can be captured manually |
| Wellfound | — | — | **Restricted** | No public API; site blocks automated access |
| Naukri | — | — | **Restricted** | No public job-search API; terms prohibit scraping |
| Instahyre | — | — | **Restricted** | Login-gated, no public feed |
| YC Work at a Startup | — | — | **Restricted** | Requires login, no API. The YC *company directory* feeds Discovery instead |

### News, funding & company activity

| Source | Mechanism | Requires | Verified live? | Notes |
|---|---|---|---|---|
| News (RSS) | RSS/Atom: Inc42, YourStory, Google News RSS searches (GTM leadership moves, expansion/launches, negative signals) | Nothing | No | Default feed URLs are starting points, **unverified from the build environment**; edit them in Settings → Sources |
| Funding news (RSS) | RSS/Atom: Entrackr, Google News RSS searches for Series A/B/seed in relevant categories | Nothing | No | Unknown companies found here go to the **review queue**, never straight to tracking |
| Company blogs / press | Discovers each website's RSS/Atom feed (`<link rel=alternate>` or common paths), `robots.txt` respected | A company website | No — fixture-tested | Sites without a feed are reported, not scraped |
| YC directory (discovery) | Community mirror `yc-oss.github.io/api` — India-based, active, relevant sectors → review queue | Nothing | No — fixture-tested | **Unofficial** mirror; availability/freshness not guaranteed |

### LinkedIn (high priority, realistically constrained)

| Method | Status | Detail |
|---|---|---|
| **Manual capture** | **Implemented** (works without any credential) | Paste a post / article / job URL + text in *Activity → Capture*. It runs through the same dedupe, AI analysis, signal extraction and scoring as automated sources. Original URL and timestamp are retained. No automated LinkedIn access is involved |
| Public search-index (Brave Search API) | Implemented — **requires `BRAVE_SEARCH_API_KEY`**; not live-tested | Searches the public web index for recent LinkedIn posts/articles about each tracked company. Receives only title/snippet/URL the search engine already publishes — nothing is fetched from linkedin.com and no LinkedIn login is used. Coverage is partial and index-dependent |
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
