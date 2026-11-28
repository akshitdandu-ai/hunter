# Database schema

> **Generated** from the live database by `scripts/gen-schema-doc.ts` (run it after adding a migration). Do not edit by hand.
> PostgreSQL 14+ (Supabase-compatible). 31 tables. Migrations live in `db/migrations/` and are applied by `npm run migrate` (also run automatically by the worker on start).

## Design notes

- **uuid primary keys**, `timestamptz` everywhere, `CHECK` constraints instead of enum types (easy to extend in a migration).
- **JSONB only where the data is genuinely flexible**: settings values, scoring breakdowns, raw connector payloads, AI outputs, entity extraction. Everything queryable is a column.
- **Provenance is a first-class concern**: activities/jobs keep the original URL; `*_sightings` tables keep every place a duplicate was seen; funding rows carry `source_url` and `verified`; companies carry `field_provenance` (verified vs inferred per field); signals carry the evidence quote and `origin` (heuristic / ai / job / manual).
- **Deduplication**: `companies` unique on `domain` and `normalized_name` (plus trigram matching in code); `jobs` unique on `(source_key, external_id)` with a `dedupe_key` (company + normalised title + location bucket) and `duplicate_of`; `activities` unique on `(source_key, external_id)` with `canonical_url`, a title-fingerprint `dedupe_key` and `duplicate_of`; `signals` unique on `(company_id, signal_type, dedupe_key)` so the same announcement reported twice is one signal.
- **Search**: generated `tsvector` columns + GIN indexes on companies, jobs, activities, contacts and opportunities; `pg_trgm` on company names.
- **Row-level security is enabled on every table with no policies**, so Supabase's public anon/auth API can read nothing; the app connects as the table owner.
- **No users table**: this is a single-user app authenticated by an environment-configured password (see ARCHITECTURE.md → Security). Adding multi-user later means adding `user_id` columns; nothing here prevents it.
- Suggested entities from the brief that are intentionally merged: *company leaders* live in `contacts` (`is_leadership`); *job sources* are `job_sightings`; *sources* are code (connectors) + `source_configs` for per-deployment config/health.

## Entity relationships

```mermaid
erDiagram
  companies ||--o{ company_funding : has
  companies ||--o{ company_sources : "monitored via"
  companies ||--o{ contacts : employs
  companies ||--o{ jobs : lists
  companies ||--o{ activities : "mentioned in"
  companies ||--o{ signals : "has"
  companies ||--o{ opportunities : "target of"
  companies }o--o{ categories : "company_category_links"
  companies }o--o{ company_lists : "company_list_members"
  activities ||--o{ activity_sightings : "seen at"
  activities ||--o{ signals : "evidence for"
  jobs ||--o{ job_sightings : "seen on"
  jobs ||--o| opportunities : "scored as"
  jobs ||--o{ signals : "evidence for"
  opportunities ||--o{ opportunity_signals : cites
  signals ||--o{ opportunity_signals : "supports"
  opportunities ||--o{ opportunity_scores : "history"
  opportunities ||--o{ outreach_messages : "drafts"
  opportunities ||--o| pipeline_records : "tracked as"
  contacts ||--o{ outreach_messages : "addressed to"
  pipeline_records ||--o{ pipeline_events : "timeline"
  ingestion_runs ||--o{ ingestion_logs : logs
  raw_records ||--o{ activities : "source of"
  digests }o--|| notifications : "sent as"
```

## Settings & taxonomy

### `app_settings`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `key` | text |  |  |
| `value` | jsonb |  |  |
| `updated_at` | timestamp with time zone |  | `now()` |

### `categories`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `name` | text |  |  |
| `slug` | text |  |  |
| `tier` | text |  | `'primary'` |
| `keywords` | text[] |  | `'{}'[]` |
| `active` | boolean |  | `true` |
| `sort_order` | integer |  | `0` |
| `created_at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `categories_slug_key` (unique)

**Constraints:** `CHECK ((tier = ANY (ARRAY['primary'::text, 'secondary'::text])))`

### `company_lists`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `name` | text |  |  |
| `description` | text | ✓ |  |
| `color` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `company_lists_name_key` (unique)

## Companies

### `companies`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `name` | text |  |  |
| `normalized_name` | text |  |  |
| `domain` | text | ✓ |  |
| `website` | text | ✓ |  |
| `linkedin_url` | text | ✓ |  |
| `careers_url` | text | ✓ |  |
| `description` | text | ✓ |  |
| `product_description` | text | ✓ |  |
| `business_model` | text | ✓ |  |
| `target_customers` | text | ✓ |  |
| `positioning` | text | ✓ |  |
| `gtm_model` | text | ✓ |  |
| `hq_city` | text | ✓ |  |
| `hq_country` | text | ✓ | `'India'` |
| `locations` | text[] |  | `'{}'[]` |
| `founded_year` | integer | ✓ |  |
| `stage` | text |  | `'unknown'` |
| `employee_count` | integer | ✓ |  |
| `employee_size_range` | text | ✓ |  |
| `status` | text |  | `'unknown'` |
| `tracking_status` | text |  | `'tracking'` |
| `data_origin` | text |  | `'manual'` |
| `discovered_via` | text | ✓ |  |
| `discovery_reason` | text | ✓ |  |
| `recommended_tracking` | text | ✓ |  |
| `fit_score` | smallint | ✓ |  |
| `fit_confidence` | real | ✓ |  |
| `fit_breakdown` | jsonb | ✓ |  |
| `stability_score` | smallint | ✓ |  |
| `stability_assessment` | text | ✓ |  |
| `field_provenance` | jsonb |  | `'{}'` |
| `notes` | text | ✓ |  |
| `last_activity_at` | timestamp with time zone | ✓ |  |
| `last_monitored_at` | timestamp with time zone | ✓ |  |
| `created_at` | timestamp with time zone |  | `now()` |
| `updated_at` | timestamp with time zone |  | `now()` |
| `search` | tsvector | ✓ | generated |
| `is_demo` | boolean |  | `false` |

**Indexes / uniqueness:** `companies_demo_idx`, `companies_domain_uq` (unique), `companies_fit_idx`, `companies_name_trgm`, `companies_normname_uq` (unique), `companies_search_idx`, `companies_tracking_idx`

**Constraints:** `CHECK ((recommended_tracking = ANY (ARRAY['watchlist'::text, 'tracking'::text, 'priority'::text, 'reject'::text])))`; `CHECK (((founded_year >= 1900) AND (founded_year <= 2100)))`; `CHECK ((stage = ANY (ARRAY['pre_seed'::text, 'seed'::text, 'series_a'::text, 'series_b'::text, 'series_c_plus'::text, 'bootstrapped'::text, `; `CHECK ((status = ANY (ARRAY['operating'::text, 'shut_down'::text, 'acquired'::text, 'unknown'::text])))`; `CHECK ((tracking_status = ANY (ARRAY['pending_review'::text, 'watchlist'::text, 'tracking'::text, 'priority'::text, 'archived'::text, 'rejec`; `CHECK ((data_origin = ANY (ARRAY['manual'::text, 'import'::text, 'discovered'::text, 'ai_suggested'::text])))`; `CHECK (((fit_score >= 0) AND (fit_score <= 100)))`; `CHECK (((fit_confidence >= (0)::double precision) AND (fit_confidence <= (1)::double precision)))`; `CHECK (((stability_score >= 0) AND (stability_score <= 100)))`

### `company_category_links`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `company_id` | uuid |  | FK → `companies.id` (on delete cascade) |
| `category_id` | uuid |  | FK → `categories.id` (on delete cascade) |
| `is_primary` | boolean |  | `false` |
| `origin` | text |  | `'manual'` |

**Indexes / uniqueness:** `company_category_links_cat`

**Constraints:** `CHECK ((origin = ANY (ARRAY['manual'::text, 'classifier'::text, 'ai'::text])))`

### `company_list_members`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `list_id` | uuid |  | FK → `company_lists.id` (on delete cascade) |
| `company_id` | uuid |  | FK → `companies.id` (on delete cascade) |
| `added_at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `company_list_members_company`

### `company_funding`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `company_id` | uuid |  | FK → `companies.id` (on delete cascade) |
| `round` | text |  |  |
| `amount_usd` | numeric | ✓ |  |
| `amount_text` | text | ✓ |  |
| `announced_on` | date | ✓ |  |
| `investors` | text[] |  | `'{}'[]` |
| `lead_investor` | text | ✓ |  |
| `source_url` | text | ✓ |  |
| `activity_id` | uuid | ✓ | FK → `activities.id` (on delete set null) |
| `verified` | boolean |  | `false` |
| `confidence` | real | ✓ |  |
| `created_at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `company_funding_company`, `company_funding_uq` (unique)

**Constraints:** `CHECK ((round = ANY (ARRAY['pre_seed'::text, 'seed'::text, 'series_a'::text, 'series_b'::text, 'series_c'::text, 'series_d_plus'::text, 'bri`; `CHECK (((confidence >= (0)::double precision) AND (confidence <= (1)::double precision)))`

### `company_sources`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `company_id` | uuid |  | FK → `companies.id` (on delete cascade) |
| `source_key` | text |  |  |
| `identifier` | text |  |  |
| `url` | text | ✓ |  |
| `config` | jsonb |  | `'{}'` |
| `enabled` | boolean |  | `true` |
| `origin` | text |  | `'manual'` |
| `last_checked_at` | timestamp with time zone | ✓ |  |
| `last_status` | text | ✓ |  |
| `last_error` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `company_sources_company_id_source_key_identifier_key` (unique), `company_sources_key`

**Constraints:** `CHECK ((origin = ANY (ARRAY['manual'::text, 'autodetected'::text, 'import'::text])))`

## People

### `contacts`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `company_id` | uuid | ✓ | FK → `companies.id` (on delete cascade) |
| `name` | text |  |  |
| `title` | text | ✓ |  |
| `role_category` | text |  | `'other'` |
| `is_leadership` | boolean |  | `false` |
| `profile_url` | text | ✓ |  |
| `source_url` | text | ✓ |  |
| `source_type` | text | ✓ |  |
| `why_relevant` | text | ✓ |  |
| `provenance` | text |  | `'manual'` |
| `confidence` | real | ✓ |  |
| `relationship_status` | text |  | `'none'` |
| `outreach_status` | text |  | `'not_contacted'` |
| `last_contacted_at` | timestamp with time zone | ✓ |  |
| `notes` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | `now()` |
| `updated_at` | timestamp with time zone |  | `now()` |
| `search` | tsvector | ✓ | generated |

**Indexes / uniqueness:** `contacts_company`, `contacts_company_name_uq` (unique), `contacts_search_idx`

**Constraints:** `CHECK ((role_category = ANY (ARRAY['founder'::text, 'ceo'::text, 'coo'::text, 'head_gtm'::text, 'head_growth'::text, 'head_marketing'::text,`; `CHECK ((relationship_status = ANY (ARRAY['none'::text, 'follows'::text, 'connected'::text, 'warm'::text, 'close'::text])))`; `CHECK (((confidence >= (0)::double precision) AND (confidence <= (1)::double precision)))`; `CHECK ((provenance = ANY (ARRAY['manual'::text, 'extracted'::text, 'ai_inferred'::text])))`; `CHECK ((outreach_status = ANY (ARRAY['not_contacted'::text, 'drafted'::text, 'contacted'::text, 'replied'::text, 'in_conversation'::text, 'c`

## Sources & ingestion

### `source_configs`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `source_key` | text |  |  |
| `enabled` | boolean |  | `false` |
| `config` | jsonb |  | `'{}'` |
| `interval_minutes` | integer | ✓ |  |
| `last_run_at` | timestamp with time zone | ✓ |  |
| `last_success_at` | timestamp with time zone | ✓ |  |
| `last_status` | text | ✓ |  |
| `last_error` | text | ✓ |  |
| `consecutive_failures` | integer |  | `0` |
| `next_allowed_at` | timestamp with time zone | ✓ |  |
| `updated_at` | timestamp with time zone |  | `now()` |

**Constraints:** `CHECK ((last_status = ANY (ARRAY['success'::text, 'partial'::text, 'failed'::text, 'skipped'::text])))`; `CHECK (((interval_minutes IS NULL) OR (interval_minutes >= 5)))`

### `ingestion_runs`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `source_key` | text |  |  |
| `trigger` | text |  | `'schedule'` |
| `status` | text |  | `'running'` |
| `started_at` | timestamp with time zone |  | `now()` |
| `finished_at` | timestamp with time zone | ✓ |  |
| `targets` | integer |  | `0` |
| `fetched` | integer |  | `0` |
| `inserted` | integer |  | `0` |
| `updated` | integer |  | `0` |
| `duplicates` | integer |  | `0` |
| `invalid` | integer |  | `0` |
| `errors` | integer |  | `0` |
| `error_message` | text | ✓ |  |
| `details` | jsonb |  | `'{}'` |

**Indexes / uniqueness:** `ingestion_runs_source`

**Constraints:** `CHECK ((trigger = ANY (ARRAY['schedule'::text, 'manual'::text, 'discovery'::text, 'capture'::text])))`; `CHECK ((status = ANY (ARRAY['running'::text, 'success'::text, 'partial'::text, 'failed'::text, 'skipped'::text])))`

### `ingestion_logs`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | bigint |  |  |
| `run_id` | uuid | ✓ | FK → `ingestion_runs.id` (on delete cascade) |
| `level` | text |  |  |
| `message` | text |  |  |
| `data` | jsonb | ✓ |  |
| `at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `ingestion_logs_run`

**Constraints:** `CHECK ((level = ANY (ARRAY['debug'::text, 'info'::text, 'warn'::text, 'error'::text])))`

### `raw_records`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `source_key` | text |  |  |
| `external_id` | text |  |  |
| `url` | text | ✓ |  |
| `payload` | jsonb |  |  |
| `content_hash` | text |  |  |
| `fetched_at` | timestamp with time zone |  | `now()` |
| `processed_at` | timestamp with time zone | ✓ |  |

**Indexes / uniqueness:** `raw_records_fetched`, `raw_records_source_key_external_id_key` (unique)

## Feed, jobs & signals

### `activities`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `company_id` | uuid | ✓ | FK → `companies.id` (on delete set null) |
| `source_key` | text |  |  |
| `source_type` | text |  |  |
| `external_id` | text |  |  |
| `url` | text |  |  |
| `title` | text | ✓ |  |
| `content` | text | ✓ |  |
| `author` | text | ✓ |  |
| `contact_id` | uuid | ✓ | FK → `contacts.id` (on delete set null) |
| `published_at` | timestamp with time zone | ✓ |  |
| `collected_at` | timestamp with time zone |  | `now()` |
| `category` | text |  | `'other'` |
| `ai_summary` | text | ✓ |  |
| `entities` | jsonb |  | `'{}'` |
| `signal_type` | text | ✓ |  |
| `signal_strength` | smallint | ✓ |  |
| `confidence` | real | ✓ |  |
| `relevance_score` | smallint | ✓ |  |
| `is_new` | boolean |  | `true` |
| `reviewed` | boolean |  | `false` |
| `raw_record_id` | uuid | ✓ | FK → `raw_records.id` (on delete set null) |
| `canonical_url` | text | ✓ |  |
| `dedupe_key` | text |  |  |
| `content_hash` | text | ✓ |  |
| `duplicate_of` | uuid | ✓ | FK → `activities.id` (on delete set null) |
| `analysis_status` | text |  | `'pending'` |
| `analyzed_at` | timestamp with time zone | ✓ |  |
| `created_at` | timestamp with time zone |  | `now()` |
| `search` | tsvector | ✓ | generated |

**Indexes / uniqueness:** `activities_canonical`, `activities_company`, `activities_dedupe`, `activities_feed`, `activities_pending`, `activities_search_idx`, `activities_source_key_external_id_key` (unique)

**Constraints:** `CHECK ((source_type = ANY (ARRAY['news'::text, 'blog'::text, 'press_release'::text, 'linkedin_post'::text, 'linkedin_article'::text, 'founde`; `CHECK (((confidence >= (0)::double precision) AND (confidence <= (1)::double precision)))`; `CHECK (((signal_strength >= 0) AND (signal_strength <= 100)))`; `CHECK ((category = ANY (ARRAY['funding'::text, 'hiring'::text, 'product_launch'::text, 'expansion'::text, 'customer_win'::text, 'partnership`; `CHECK ((analysis_status = ANY (ARRAY['pending'::text, 'done'::text, 'failed'::text, 'skipped'::text])))`; `CHECK (((relevance_score >= 0) AND (relevance_score <= 100)))`

### `activity_sightings`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `activity_id` | uuid |  | FK → `activities.id` (on delete cascade) |
| `source_key` | text |  |  |
| `url` | text |  |  |
| `title` | text | ✓ |  |
| `seen_at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `activity_sightings_activity_id_url_key` (unique)

### `jobs`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `company_id` | uuid |  | FK → `companies.id` (on delete cascade) |
| `source_key` | text |  |  |
| `external_id` | text |  |  |
| `title` | text |  |  |
| `normalized_title` | text |  |  |
| `description` | text | ✓ |  |
| `location_raw` | text | ✓ |  |
| `locations` | text[] |  | `'{}'[]` |
| `is_remote` | boolean |  | `false` |
| `employment_type` | text | ✓ |  |
| `department` | text | ✓ |  |
| `url` | text |  |  |
| `apply_url` | text | ✓ |  |
| `posted_at` | timestamp with time zone | ✓ |  |
| `first_seen_at` | timestamp with time zone |  | `now()` |
| `last_seen_at` | timestamp with time zone |  | `now()` |
| `closed_at` | timestamp with time zone | ✓ |  |
| `status` | text |  | `'open'` |
| `user_status` | text |  | `'new'` |
| `role_tier` | smallint | ✓ |  |
| `seniority` | text | ✓ |  |
| `excluded` | boolean |  | `false` |
| `exclusion_reason` | text | ✓ |  |
| `ai_summary` | text | ✓ |  |
| `relevant_skills` | text[] |  | `'{}'[]` |
| `why_fits` | text | ✓ |  |
| `concerns` | text[] |  | `'{}'[]` |
| `recommended_action` | text | ✓ |  |
| `analysis` | jsonb | ✓ |  |
| `analysis_source` | text | ✓ |  |
| `score` | smallint | ✓ |  |
| `score_breakdown` | jsonb | ✓ |  |
| `dedupe_key` | text |  |  |
| `content_hash` | text | ✓ |  |
| `duplicate_of` | uuid | ✓ | FK → `jobs.id` (on delete set null) |
| `created_at` | timestamp with time zone |  | `now()` |
| `updated_at` | timestamp with time zone |  | `now()` |
| `search` | tsvector | ✓ | generated |

**Indexes / uniqueness:** `jobs_company`, `jobs_dedupe`, `jobs_list`, `jobs_posted`, `jobs_search_idx`, `jobs_source_key_external_id_key` (unique), `jobs_user_status`

**Constraints:** `CHECK (((score >= 0) AND (score <= 100)))`; `CHECK ((user_status = ANY (ARRAY['new'::text, 'saved'::text, 'applied'::text, 'contact_hiring_manager'::text, 'rejected'::text, 'dismissed':`; `CHECK ((role_tier = ANY (ARRAY[1, 2, 3])))`; `CHECK ((seniority = ANY (ARRAY['executive'::text, 'head'::text, 'lead'::text, 'manager'::text, 'senior_ic'::text, 'ic'::text, 'junior'::text`; `CHECK ((analysis_source = ANY (ARRAY['heuristic'::text, 'ai'::text])))`; `CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text, 'stale'::text])))`

### `job_sightings`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `job_id` | uuid |  | FK → `jobs.id` (on delete cascade) |
| `source_key` | text |  |  |
| `external_id` | text |  |  |
| `url` | text |  |  |
| `seen_at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `job_sightings_job_id_source_key_external_id_key` (unique)

### `signals`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `company_id` | uuid |  | FK → `companies.id` (on delete cascade) |
| `activity_id` | uuid | ✓ | FK → `activities.id` (on delete cascade) |
| `job_id` | uuid | ✓ | FK → `jobs.id` (on delete cascade) |
| `signal_type` | text |  |  |
| `signal_group` | text |  |  |
| `polarity` | text |  |  |
| `evidence_level` | text |  |  |
| `strength` | smallint |  |  |
| `confidence` | real |  |  |
| `summary` | text |  |  |
| `evidence_quote` | text | ✓ |  |
| `source_url` | text | ✓ |  |
| `occurred_at` | timestamp with time zone |  |  |
| `detected_at` | timestamp with time zone |  | `now()` |
| `origin` | text |  | `'heuristic'` |
| `dismissed` | boolean |  | `false` |
| `dedupe_key` | text |  |  |

**Indexes / uniqueness:** `signals_company`, `signals_company_id_signal_type_dedupe_key_key` (unique), `signals_detected`, `signals_group`

**Constraints:** `CHECK (((confidence >= (0)::double precision) AND (confidence <= (1)::double precision)))`; `CHECK ((origin = ANY (ARRAY['heuristic'::text, 'ai'::text, 'job'::text, 'manual'::text])))`; `CHECK ((signal_group = ANY (ARRAY['hiring'::text, 'growth'::text, 'funding'::text, 'leadership'::text, 'founder'::text, 'negative'::text])))`; `CHECK ((polarity = ANY (ARRAY['positive'::text, 'negative'::text])))`; `CHECK ((evidence_level = ANY (ARRAY['confirmed_open_role'::text, 'explicit_hiring_intent'::text, 'strong_inferred'::text, 'speculative'::tex`; `CHECK (((strength >= 0) AND (strength <= 100)))`

## AI

### `ai_analysis`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `target_type` | text |  |  |
| `target_id` | uuid | ✓ |  |
| `task` | text |  |  |
| `provider` | text |  |  |
| `model` | text | ✓ |  |
| `prompt_version` | text |  |  |
| `input_hash` | text |  |  |
| `output` | jsonb | ✓ |  |
| `confidence` | real | ✓ |  |
| `tokens_in` | integer | ✓ |  |
| `tokens_out` | integer | ✓ |  |
| `cost_usd` | numeric | ✓ |  |
| `latency_ms` | integer | ✓ |  |
| `status` | text |  |  |
| `error` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `ai_analysis_cache`, `ai_analysis_created`, `ai_analysis_target`

**Constraints:** `CHECK ((status = ANY (ARRAY['ok'::text, 'error'::text, 'fallback'::text])))`; `CHECK ((target_type = ANY (ARRAY['activity'::text, 'job'::text, 'company'::text, 'opportunity'::text, 'outreach'::text, 'discovery'::text]))`

## Opportunities & scoring

### `opportunities`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `company_id` | uuid |  | FK → `companies.id` (on delete cascade) |
| `job_id` | uuid | ✓ | FK → `jobs.id` (on delete cascade) |
| `kind` | text |  |  |
| `evidence_level` | text |  |  |
| `title` | text |  |  |
| `why_interesting` | text | ✓ |  |
| `suggested_approach` | text | ✓ |  |
| `suggested_action` | text | ✓ |  |
| `score` | smallint |  |  |
| `band` | text |  |  |
| `confidence` | real |  |  |
| `confidence_level` | text |  |  |
| `recommended_contact_id` | uuid | ✓ | FK → `contacts.id` (on delete set null) |
| `status` | text |  | `'new'` |
| `dismissed_reason` | text | ✓ |  |
| `first_detected_at` | timestamp with time zone |  | `now()` |
| `last_signal_at` | timestamp with time zone | ✓ |  |
| `last_scored_at` | timestamp with time zone |  | `now()` |
| `updated_at` | timestamp with time zone |  | `now()` |
| `created_at` | timestamp with time zone |  | `now()` |
| `search` | tsvector | ✓ | generated |

**Indexes / uniqueness:** `opportunities_company`, `opportunities_job_uq` (unique), `opportunities_proactive_uq` (unique), `opportunities_rank`, `opportunities_search_idx`

**Constraints:** `CHECK ((evidence_level = ANY (ARRAY['confirmed_open_role'::text, 'explicit_hiring_intent'::text, 'strong_inferred'::text, 'speculative'::tex`; `CHECK ((kind = ANY (ARRAY['formal_job'::text, 'proactive'::text])))`; `CHECK (((score >= 0) AND (score <= 100)))`; `CHECK ((band = ANY (ARRAY['exceptional'::text, 'high'::text, 'worth_pursuing'::text, 'monitor'::text, 'low'::text])))`; `CHECK (((confidence >= (0)::double precision) AND (confidence <= (1)::double precision)))`; `CHECK ((confidence_level = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text])))`; `CHECK ((status = ANY (ARRAY['new'::text, 'saved'::text, 'shortlisted'::text, 'contacted'::text, 'dismissed'::text])))`

### `opportunity_signals`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `opportunity_id` | uuid |  | FK → `opportunities.id` (on delete cascade) |
| `signal_id` | uuid |  | FK → `signals.id` (on delete cascade) |

### `opportunity_scores`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `opportunity_id` | uuid |  | FK → `opportunities.id` (on delete cascade) |
| `score` | smallint |  |  |
| `breakdown` | jsonb |  |  |
| `weights` | jsonb |  |  |
| `model_version` | text |  |  |
| `computed_at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `opportunity_scores_opp`

**Constraints:** `CHECK (((score >= 0) AND (score <= 100)))`

## Outreach & pipeline (CRM)

### `pipeline_records`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `company_id` | uuid |  | FK → `companies.id` (on delete cascade) |
| `opportunity_id` | uuid | ✓ | FK → `opportunities.id` (on delete set null) |
| `job_id` | uuid | ✓ | FK → `jobs.id` (on delete set null) |
| `contact_id` | uuid | ✓ | FK → `contacts.id` (on delete set null) |
| `role_title` | text | ✓ |  |
| `stage` | text |  | `'identified'` |
| `source` | text | ✓ |  |
| `score` | smallint | ✓ |  |
| `notes` | text | ✓ |  |
| `next_follow_up_at` | timestamp with time zone | ✓ |  |
| `interview_dates` | timestamptz[] |  | `'{}'[]` |
| `outcome` | text | ✓ |  |
| `stage_changed_at` | timestamp with time zone |  | `now()` |
| `created_at` | timestamp with time zone |  | `now()` |
| `updated_at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `pipeline_followup`, `pipeline_stage`

**Constraints:** `CHECK ((stage = ANY (ARRAY['identified'::text, 'shortlisted'::text, 'contact_identified'::text, 'outreach_drafted'::text, 'contacted'::text,`; `CHECK (((score >= 0) AND (score <= 100)))`

### `pipeline_events`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | bigint |  |  |
| `pipeline_id` | uuid |  | FK → `pipeline_records.id` (on delete cascade) |
| `type` | text |  |  |
| `data` | jsonb |  | `'{}'` |
| `at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `pipeline_events_pipeline`

**Constraints:** `CHECK ((type = ANY (ARRAY['created'::text, 'stage_change'::text, 'note'::text, 'follow_up'::text, 'interview'::text, 'outreach'::text, 'outc`

### `outreach_messages`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `company_id` | uuid |  | FK → `companies.id` (on delete cascade) |
| `opportunity_id` | uuid | ✓ | FK → `opportunities.id` (on delete set null) |
| `contact_id` | uuid | ✓ | FK → `contacts.id` (on delete set null) |
| `pipeline_id` | uuid | ✓ | FK → `pipeline_records.id` (on delete set null) |
| `kind` | text |  |  |
| `subject` | text | ✓ |  |
| `body` | text |  |  |
| `status` | text |  | `'draft'` |
| `signal_ids` | uuid[] |  | `'{}'[]` |
| `generator` | text |  | `'template'` |
| `warnings` | text[] |  | `'{}'[]` |
| `analysis_id` | uuid | ✓ | FK → `ai_analysis.id` (on delete set null) |
| `created_at` | timestamp with time zone |  | `now()` |
| `approved_at` | timestamp with time zone | ✓ |  |
| `sent_at` | timestamp with time zone | ✓ |  |
| `updated_at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `outreach_company`, `outreach_opportunity`

**Constraints:** `CHECK ((generator = ANY (ARRAY['ai'::text, 'template'::text, 'manual'::text])))`; `CHECK ((status = ANY (ARRAY['draft'::text, 'approved'::text, 'sent_manually'::text, 'discarded'::text])))`; `CHECK ((kind = ANY (ARRAY['linkedin_connection'::text, 'linkedin_followup'::text, 'founder_outreach'::text, 'hiring_manager_outreach'::text,`

### `saved_items`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `item_type` | text |  |  |
| `item_id` | uuid |  |  |
| `note` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `saved_items_item_type_item_id_key` (unique)

**Constraints:** `CHECK ((item_type = ANY (ARRAY['activity'::text, 'job'::text, 'company'::text, 'opportunity'::text, 'contact'::text])))`

## Notifications

### `notifications`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `kind` | text |  |  |
| `channel` | text |  | `'email'` |
| `subject` | text |  |  |
| `body_html` | text | ✓ |  |
| `body_text` | text | ✓ |  |
| `to_address` | text | ✓ |  |
| `status` | text |  | `'pending'` |
| `provider` | text | ✓ |  |
| `provider_id` | text | ✓ |  |
| `error` | text | ✓ |  |
| `payload` | jsonb |  | `'{}'` |
| `created_at` | timestamp with time zone |  | `now()` |
| `sent_at` | timestamp with time zone | ✓ |  |
| `read_at` | timestamp with time zone | ✓ |  |
| `dedupe_key` | text | ✓ |  |

**Indexes / uniqueness:** `notifications_created`, `notifications_dedupe_uq` (unique), `notifications_inbox`

**Constraints:** `CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text, 'skipped'::text])))`; `CHECK ((kind = ANY (ARRAY['digest'::text, 'alert'::text, 'test'::text])))`; `CHECK ((channel = ANY (ARRAY['email'::text, 'in_app'::text])))`

### `digests`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | uuid |  | `gen_random_uuid()` |
| `digest_date` | date |  |  |
| `window_start` | timestamp with time zone |  |  |
| `window_end` | timestamp with time zone |  |  |
| `content` | jsonb |  |  |
| `item_count` | integer |  |  |
| `notification_id` | uuid | ✓ | FK → `notifications.id` (on delete set null) |
| `created_at` | timestamp with time zone |  | `now()` |

**Indexes / uniqueness:** `digests_date`

## Automation

### `job_queue`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `id` | bigint |  |  |
| `queue` | text |  |  |
| `payload` | jsonb |  | `'{}'` |
| `dedupe_key` | text | ✓ |  |
| `status` | text |  | `'queued'` |
| `attempts` | integer |  | `0` |
| `max_attempts` | integer |  | `4` |
| `run_at` | timestamp with time zone |  | `now()` |
| `locked_at` | timestamp with time zone | ✓ |  |
| `locked_by` | text | ✓ |  |
| `last_error` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | `now()` |
| `finished_at` | timestamp with time zone | ✓ |  |

**Indexes / uniqueness:** `job_queue_dedupe` (unique), `job_queue_ready`

**Constraints:** `CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text, 'dead'::text])))`

### `schedules`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `key` | text |  |  |
| `enabled` | boolean |  | `true` |
| `last_run_at` | timestamp with time zone | ✓ |  |
| `next_run_at` | timestamp with time zone | ✓ |  |
| `last_status` | text | ✓ |  |
| `last_error` | text | ✓ |  |

## Internal

### `schema_migrations`

| Column | Type | Null | Default / notes |
|---|---|---|---|
| `name` | text |  |  |
| `applied_at` | timestamp with time zone |  | `now()` |

