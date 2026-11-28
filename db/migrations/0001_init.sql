-- GTM Radar — initial schema.
-- Plain PostgreSQL 14+ (Supabase-compatible). Extensions used: pg_trgm, pgcrypto (both available on Supabase).
-- Conventions: uuid primary keys, timestamptz everywhere, CHECK constraints instead of enum types
-- (easy to extend in later migrations), JSONB only for genuinely flexible payloads.

create extension if not exists pg_trgm;
create extension if not exists pgcrypto;

create or replace function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ───────────────────────────── settings ─────────────────────────────
-- One row per settings namespace (profile, targeting, scoring, schedules, notifications, ai).
create table app_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

-- ───────────────────────────── taxonomy ─────────────────────────────
create table categories (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  slug        text not null unique,
  tier        text not null default 'primary' check (tier in ('primary','secondary')),
  keywords    text[] not null default '{}',   -- used by the classifier to tag companies/jobs
  active      boolean not null default true,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now()
);

create table company_lists (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  description text,
  color       text,
  created_at  timestamptz not null default now()
);

-- ───────────────────────────── companies ─────────────────────────────
create table companies (
  id                        uuid primary key default gen_random_uuid(),
  name                      text not null,
  normalized_name           text not null,                 -- lower-cased, suffix-stripped (dedupe key)
  domain                    text,                          -- normalised host of website (dedupe key)
  website                   text,
  linkedin_url              text,
  careers_url               text,
  description               text,
  product_description       text,
  business_model            text,
  target_customers          text,
  positioning               text,
  gtm_model                 text,
  hq_city                   text,
  hq_country                text default 'India',
  locations                 text[] not null default '{}',
  founded_year              int check (founded_year between 1900 and 2100),
  stage                     text not null default 'unknown'
                            check (stage in ('pre_seed','seed','series_a','series_b','series_c_plus','bootstrapped','public','acquired','unknown')),
  employee_count            int,
  employee_size_range       text,
  status                    text not null default 'unknown' check (status in ('operating','shut_down','acquired','unknown')),
  tracking_status           text not null default 'tracking'
                            check (tracking_status in ('pending_review','watchlist','tracking','priority','archived','rejected')),
  -- discovery provenance (only set for auto-discovered rows)
  data_origin               text not null default 'manual' check (data_origin in ('manual','import','discovered','ai_suggested')),
  discovered_via            text,
  discovery_reason          text,
  recommended_tracking      text check (recommended_tracking in ('watchlist','tracking','priority','reject')),
  -- scoring (computed, explainable)
  fit_score                 smallint check (fit_score between 0 and 100),
  fit_confidence            real check (fit_confidence between 0 and 1),
  fit_breakdown             jsonb,
  stability_score           smallint check (stability_score between 0 and 100),
  stability_assessment      text,
  -- verified vs inferred: field -> {"verified": bool, "source": url|null}
  field_provenance          jsonb not null default '{}'::jsonb,
  notes                     text,
  last_activity_at          timestamptz,
  last_monitored_at         timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  search                    tsvector generated always as (
      to_tsvector('english', coalesce(name,'') || ' ' || coalesce(description,'') || ' ' ||
                             coalesce(product_description,'') || ' ' || coalesce(hq_city,'') || ' ' ||
                             coalesce(positioning,'') || ' ' || coalesce(notes,''))
  ) stored
);
create unique index companies_domain_uq on companies (domain) where domain is not null;
create unique index companies_normname_uq on companies (normalized_name);
create index companies_name_trgm on companies using gin (normalized_name gin_trgm_ops);
create index companies_search_idx on companies using gin (search);
create index companies_tracking_idx on companies (tracking_status);
create index companies_fit_idx on companies (fit_score desc nulls last);
create trigger companies_updated before update on companies for each row execute function set_updated_at();

create table company_category_links (
  company_id  uuid not null references companies(id) on delete cascade,
  category_id uuid not null references categories(id) on delete cascade,
  is_primary  boolean not null default false,
  origin      text not null default 'manual' check (origin in ('manual','classifier','ai')),
  primary key (company_id, category_id)
);
create index company_category_links_cat on company_category_links (category_id);

create table company_list_members (
  list_id     uuid not null references company_lists(id) on delete cascade,
  company_id  uuid not null references companies(id) on delete cascade,
  added_at    timestamptz not null default now(),
  primary key (list_id, company_id)
);
create index company_list_members_company on company_list_members (company_id);

create table company_funding (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references companies(id) on delete cascade,
  round          text not null check (round in ('pre_seed','seed','series_a','series_b','series_c','series_d_plus','bridge','debt','grant','accelerator','strategic','unknown')),
  amount_usd     numeric,                       -- null when not reported / not convertible
  amount_text    text,                          -- as reported, e.g. "Rs 40 crore"
  announced_on   date,
  investors      text[] not null default '{}',
  lead_investor  text,
  source_url     text,
  activity_id    uuid,                          -- FK added below (activities defined later)
  verified       boolean not null default false,  -- true only when a cited source states it
  confidence     real check (confidence between 0 and 1),
  created_at     timestamptz not null default now()
);
create unique index company_funding_uq on company_funding (company_id, round, coalesce(announced_on, '1900-01-01'::date));
create index company_funding_company on company_funding (company_id, announced_on desc);

-- A company's attachment to a connector target, e.g. greenhouse:razorpay, rss:https://…/feed
create table company_sources (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references companies(id) on delete cascade,
  source_key      text not null,
  identifier      text not null,
  url             text,
  config          jsonb not null default '{}'::jsonb,
  enabled         boolean not null default true,
  origin          text not null default 'manual' check (origin in ('manual','autodetected','import')),
  last_checked_at timestamptz,
  last_status     text,
  last_error      text,
  created_at      timestamptz not null default now(),
  unique (company_id, source_key, identifier)
);
create index company_sources_key on company_sources (source_key) where enabled;

-- ───────────────────────────── people ─────────────────────────────
create table contacts (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid references companies(id) on delete cascade,
  name                text not null,
  title               text,
  role_category       text not null default 'other'
                      check (role_category in ('founder','ceo','coo','head_gtm','head_growth','head_marketing','chief_of_staff','commercial_lead','bu_lead','hiring_manager','recruiter','other')),
  is_leadership       boolean not null default false,
  profile_url         text,
  source_url          text,
  source_type         text,
  why_relevant        text,
  provenance          text not null default 'manual' check (provenance in ('manual','extracted','ai_inferred')),
  confidence          real check (confidence between 0 and 1),
  relationship_status text not null default 'none' check (relationship_status in ('none','follows','connected','warm','close')),
  outreach_status     text not null default 'not_contacted'
                      check (outreach_status in ('not_contacted','drafted','contacted','replied','in_conversation','closed')),
  last_contacted_at   timestamptz,
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  search              tsvector generated always as (
      to_tsvector('simple', coalesce(name,'') || ' ' || coalesce(title,'') || ' ' || coalesce(why_relevant,'') || ' ' || coalesce(notes,''))
  ) stored
);
create unique index contacts_company_name_uq on contacts (company_id, lower(name));
create index contacts_search_idx on contacts using gin (search);
create index contacts_company on contacts (company_id);
create trigger contacts_updated before update on contacts for each row execute function set_updated_at();

-- ───────────────────────────── source configuration + ingestion ─────────────────────────────
-- Connector *code* lives in src/server/connectors; this table holds per-deployment config and health.
create table source_configs (
  source_key           text primary key,
  enabled              boolean not null default false,
  config               jsonb not null default '{}'::jsonb,
  interval_minutes     int check (interval_minutes is null or interval_minutes >= 5),
  last_run_at          timestamptz,
  last_success_at      timestamptz,
  last_status          text check (last_status in ('success','partial','failed','skipped')),
  last_error           text,
  consecutive_failures int not null default 0,
  next_allowed_at      timestamptz,             -- circuit breaker: do not run before this time
  updated_at           timestamptz not null default now()
);

create table ingestion_runs (
  id            uuid primary key default gen_random_uuid(),
  source_key    text not null,
  trigger       text not null default 'schedule' check (trigger in ('schedule','manual','discovery','capture')),
  status        text not null default 'running' check (status in ('running','success','partial','failed','skipped')),
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  targets       int not null default 0,
  fetched       int not null default 0,
  inserted      int not null default 0,
  updated       int not null default 0,
  duplicates    int not null default 0,
  invalid       int not null default 0,
  errors        int not null default 0,
  error_message text,
  details       jsonb not null default '{}'::jsonb
);
create index ingestion_runs_source on ingestion_runs (source_key, started_at desc);

create table ingestion_logs (
  id        bigserial primary key,
  run_id    uuid references ingestion_runs(id) on delete cascade,
  level     text not null check (level in ('debug','info','warn','error')),
  message   text not null,
  data      jsonb,
  at        timestamptz not null default now()
);
create index ingestion_logs_run on ingestion_logs (run_id, id);

-- Raw payloads as fetched, kept for provenance / reprocessing (pruned by the maintenance schedule).
create table raw_records (
  id            uuid primary key default gen_random_uuid(),
  source_key    text not null,
  external_id   text not null,
  url           text,
  payload       jsonb not null,
  content_hash  text not null,
  fetched_at    timestamptz not null default now(),
  processed_at  timestamptz,
  unique (source_key, external_id)
);
create index raw_records_fetched on raw_records (fetched_at);

-- ───────────────────────────── activities (feed) ─────────────────────────────
create table activities (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid references companies(id) on delete set null,
  source_key      text not null,
  source_type     text not null check (source_type in ('news','blog','press_release','linkedin_post','linkedin_article','founder_post','job_posting','funding','website','manual','other')),
  external_id     text not null,
  url             text not null,                     -- original source URL (always retained)
  title           text,
  content         text,
  author          text,
  contact_id      uuid references contacts(id) on delete set null,
  published_at    timestamptz,
  collected_at    timestamptz not null default now(),
  category        text not null default 'other'
                  check (category in ('funding','hiring','product_launch','expansion','customer_win','partnership','leadership_change','acquisition','layoff','news','other')),
  ai_summary      text,
  entities        jsonb not null default '{}'::jsonb,
  signal_type     text,
  signal_strength smallint check (signal_strength between 0 and 100),
  confidence      real check (confidence between 0 and 1),
  relevance_score smallint check (relevance_score between 0 and 100),
  is_new          boolean not null default true,
  reviewed        boolean not null default false,
  raw_record_id   uuid references raw_records(id) on delete set null,
  canonical_url   text,
  dedupe_key      text not null,                     -- normalised title fingerprint
  content_hash    text,
  duplicate_of    uuid references activities(id) on delete set null,
  analysis_status text not null default 'pending' check (analysis_status in ('pending','done','failed','skipped')),
  analyzed_at     timestamptz,
  created_at      timestamptz not null default now(),
  search          tsvector generated always as (
      to_tsvector('english', coalesce(title,'') || ' ' || coalesce(content,'') || ' ' || coalesce(ai_summary,'') || ' ' || coalesce(author,''))
  ) stored,
  unique (source_key, external_id)
);
create index activities_company on activities (company_id, published_at desc);
create index activities_feed on activities (published_at desc nulls last) where duplicate_of is null;
create index activities_dedupe on activities (dedupe_key);
create index activities_canonical on activities (canonical_url);
create index activities_pending on activities (analysis_status) where analysis_status = 'pending';
create index activities_search_idx on activities using gin (search);

alter table company_funding add constraint company_funding_activity_fk foreign key (activity_id) references activities(id) on delete set null;

-- Every place an announcement was seen (cross-posted / syndicated duplicates keep their links).
create table activity_sightings (
  id           uuid primary key default gen_random_uuid(),
  activity_id  uuid not null references activities(id) on delete cascade,
  source_key   text not null,
  url          text not null,
  title        text,
  seen_at      timestamptz not null default now(),
  unique (activity_id, url)
);

-- ───────────────────────────── jobs ─────────────────────────────
create table jobs (
  id                   uuid primary key default gen_random_uuid(),
  company_id           uuid not null references companies(id) on delete cascade,
  source_key           text not null,
  external_id          text not null,
  title                text not null,
  normalized_title     text not null,
  description          text,
  location_raw         text,
  locations            text[] not null default '{}',
  is_remote            boolean not null default false,
  employment_type      text,
  department           text,
  url                  text not null,                 -- original posting URL
  apply_url            text,
  posted_at            timestamptz,
  first_seen_at        timestamptz not null default now(),
  last_seen_at         timestamptz not null default now(),
  closed_at            timestamptz,
  status               text not null default 'open' check (status in ('open','closed','stale')),
  user_status          text not null default 'new'
                       check (user_status in ('new','saved','applied','contact_hiring_manager','rejected','dismissed')),
  -- classification (heuristic and/or AI) — see jobs.analysis
  role_tier            smallint check (role_tier in (1,2,3)),
  seniority            text check (seniority in ('executive','head','lead','manager','senior_ic','ic','junior','intern','unknown')),
  excluded             boolean not null default false,
  exclusion_reason     text,
  ai_summary           text,
  relevant_skills      text[] not null default '{}',
  why_fits             text,
  concerns             text[] not null default '{}',
  recommended_action   text,
  analysis             jsonb,                           -- full structured assessment used for scoring
  analysis_source      text check (analysis_source in ('heuristic','ai')),
  score                smallint check (score between 0 and 100),
  score_breakdown      jsonb,
  dedupe_key           text not null,                   -- company + normalised title + location bucket
  content_hash         text,
  duplicate_of         uuid references jobs(id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  search               tsvector generated always as (
      to_tsvector('english', coalesce(title,'') || ' ' || coalesce(description,'') || ' ' || coalesce(location_raw,'') || ' ' || coalesce(department,''))
  ) stored,
  unique (source_key, external_id)
);
create index jobs_company on jobs (company_id);
create index jobs_dedupe on jobs (dedupe_key);
create index jobs_list on jobs (score desc nulls last) where duplicate_of is null and status = 'open';
create index jobs_posted on jobs (posted_at desc nulls last);
create index jobs_user_status on jobs (user_status);
create index jobs_search_idx on jobs using gin (search);
create trigger jobs_updated before update on jobs for each row execute function set_updated_at();

-- Every board a job was seen on.
create table job_sightings (
  id           uuid primary key default gen_random_uuid(),
  job_id       uuid not null references jobs(id) on delete cascade,
  source_key   text not null,
  external_id  text not null,
  url          text not null,
  seen_at      timestamptz not null default now(),
  unique (job_id, source_key, external_id)
);

-- ───────────────────────────── AI analysis log ─────────────────────────────
create table ai_analysis (
  id             uuid primary key default gen_random_uuid(),
  target_type    text not null check (target_type in ('activity','job','company','opportunity','outreach','discovery')),
  target_id      uuid,
  task           text not null,
  provider       text not null,            -- anthropic | gemini | heuristic
  model          text,
  prompt_version text not null,
  input_hash     text not null,
  output         jsonb,
  confidence     real,
  tokens_in      int,
  tokens_out     int,
  cost_usd       numeric(10,6),
  latency_ms     int,
  status         text not null check (status in ('ok','error','fallback')),
  error          text,
  created_at     timestamptz not null default now()
);
create index ai_analysis_target on ai_analysis (target_type, target_id, task, created_at desc);
create index ai_analysis_cache on ai_analysis (task, prompt_version, input_hash) where status = 'ok';
create index ai_analysis_created on ai_analysis (created_at);

-- ───────────────────────────── signals ─────────────────────────────
create table signals (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references companies(id) on delete cascade,
  activity_id     uuid references activities(id) on delete cascade,
  job_id          uuid references jobs(id) on delete cascade,
  signal_type     text not null,
  signal_group    text not null check (signal_group in ('hiring','growth','funding','leadership','founder','negative')),
  polarity        text not null check (polarity in ('positive','negative')),
  evidence_level  text not null check (evidence_level in ('confirmed_open_role','explicit_hiring_intent','strong_inferred','speculative')),
  strength        smallint not null check (strength between 0 and 100),
  confidence      real not null check (confidence between 0 and 1),
  summary         text not null,
  evidence_quote  text,
  source_url      text,
  occurred_at     timestamptz not null,
  detected_at     timestamptz not null default now(),
  origin          text not null default 'heuristic' check (origin in ('heuristic','ai','job','manual')),
  dismissed       boolean not null default false,
  dedupe_key      text not null,
  unique (company_id, signal_type, dedupe_key)
);
create index signals_company on signals (company_id, occurred_at desc) where not dismissed;
create index signals_detected on signals (detected_at desc);
create index signals_group on signals (signal_group, polarity);

-- ───────────────────────────── opportunities ─────────────────────────────
create table opportunities (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references companies(id) on delete cascade,
  job_id              uuid references jobs(id) on delete cascade,
  kind                text not null check (kind in ('formal_job','proactive')),
  evidence_level      text not null check (evidence_level in ('confirmed_open_role','explicit_hiring_intent','strong_inferred','speculative')),
  title               text not null,
  why_interesting     text,
  suggested_approach  text,
  suggested_action    text,
  score               smallint not null check (score between 0 and 100),
  band                text not null check (band in ('exceptional','high','worth_pursuing','monitor','low')),
  confidence          real not null check (confidence between 0 and 1),
  confidence_level    text not null check (confidence_level in ('high','medium','low')),
  recommended_contact_id uuid references contacts(id) on delete set null,
  status              text not null default 'new' check (status in ('new','saved','shortlisted','contacted','dismissed')),
  dismissed_reason    text,
  first_detected_at   timestamptz not null default now(),
  last_signal_at      timestamptz,
  last_scored_at      timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  search              tsvector generated always as (
      to_tsvector('english', coalesce(title,'') || ' ' || coalesce(why_interesting,'') || ' ' || coalesce(suggested_approach,''))
  ) stored
);
create unique index opportunities_job_uq on opportunities (job_id) where job_id is not null;
create unique index opportunities_proactive_uq on opportunities (company_id) where kind = 'proactive';
create index opportunities_rank on opportunities (score desc) where status <> 'dismissed';
create index opportunities_company on opportunities (company_id);
create index opportunities_search_idx on opportunities using gin (search);
create trigger opportunities_updated before update on opportunities for each row execute function set_updated_at();

create table opportunity_signals (
  opportunity_id uuid not null references opportunities(id) on delete cascade,
  signal_id      uuid not null references signals(id) on delete cascade,
  primary key (opportunity_id, signal_id)
);

-- Score history. Breakdown is the explanation shown in the UI; weights are snapshotted so old scores stay interpretable.
create table opportunity_scores (
  id             uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references opportunities(id) on delete cascade,
  score          smallint not null check (score between 0 and 100),
  breakdown      jsonb not null,
  weights        jsonb not null,
  model_version  text not null,
  computed_at    timestamptz not null default now()
);
create index opportunity_scores_opp on opportunity_scores (opportunity_id, computed_at desc);

-- ───────────────────────────── outreach + pipeline ─────────────────────────────
create table pipeline_records (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references companies(id) on delete cascade,
  opportunity_id   uuid references opportunities(id) on delete set null,
  job_id           uuid references jobs(id) on delete set null,
  contact_id       uuid references contacts(id) on delete set null,
  role_title       text,
  stage            text not null default 'identified'
                   check (stage in ('identified','shortlisted','contact_identified','outreach_drafted','contacted','replied','conversation','interview','offer','rejected','closed','not_pursuing')),
  source           text,
  score            smallint check (score between 0 and 100),
  notes            text,
  next_follow_up_at timestamptz,
  interview_dates  timestamptz[] not null default '{}',
  outcome          text,
  stage_changed_at timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index pipeline_stage on pipeline_records (stage);
create index pipeline_followup on pipeline_records (next_follow_up_at) where next_follow_up_at is not null;
create trigger pipeline_updated before update on pipeline_records for each row execute function set_updated_at();

create table pipeline_events (
  id           bigserial primary key,
  pipeline_id  uuid not null references pipeline_records(id) on delete cascade,
  type         text not null check (type in ('created','stage_change','note','follow_up','interview','outreach','outcome')),
  data         jsonb not null default '{}'::jsonb,
  at           timestamptz not null default now()
);
create index pipeline_events_pipeline on pipeline_events (pipeline_id, at desc);

-- Drafts only. Nothing in this system sends outreach; the user copies a draft and marks it sent by hand.
create table outreach_messages (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references companies(id) on delete cascade,
  opportunity_id uuid references opportunities(id) on delete set null,
  contact_id     uuid references contacts(id) on delete set null,
  pipeline_id    uuid references pipeline_records(id) on delete set null,
  kind           text not null check (kind in ('linkedin_connection','linkedin_followup','founder_outreach','hiring_manager_outreach','email','followup')),
  subject        text,
  body           text not null,
  status         text not null default 'draft' check (status in ('draft','approved','sent_manually','discarded')),
  signal_ids     uuid[] not null default '{}',     -- the signals the message cites
  generator      text not null default 'template' check (generator in ('ai','template','manual')),
  warnings       text[] not null default '{}',     -- guardrail findings shown to the user
  analysis_id    uuid references ai_analysis(id) on delete set null,
  created_at     timestamptz not null default now(),
  approved_at    timestamptz,
  sent_at        timestamptz,
  updated_at     timestamptz not null default now()
);
create index outreach_company on outreach_messages (company_id, created_at desc);
create index outreach_opportunity on outreach_messages (opportunity_id);
create trigger outreach_updated before update on outreach_messages for each row execute function set_updated_at();

create table saved_items (
  id          uuid primary key default gen_random_uuid(),
  item_type   text not null check (item_type in ('activity','job','company','opportunity','contact')),
  item_id     uuid not null,
  note        text,
  created_at  timestamptz not null default now(),
  unique (item_type, item_id)
);

-- ───────────────────────────── notifications + digests ─────────────────────────────
create table notifications (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('digest','alert','test')),
  channel       text not null default 'email' check (channel in ('email','in_app')),
  subject       text not null,
  body_html     text,
  body_text     text,
  to_address    text,
  status        text not null default 'pending' check (status in ('pending','sent','failed','skipped')),
  provider      text,
  provider_id   text,
  error         text,
  payload       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  sent_at       timestamptz
);
create index notifications_created on notifications (created_at desc);

create table digests (
  id              uuid primary key default gen_random_uuid(),
  digest_date     date not null,
  window_start    timestamptz not null,
  window_end      timestamptz not null,
  content         jsonb not null,
  item_count      int not null,
  notification_id uuid references notifications(id) on delete set null,
  created_at      timestamptz not null default now()
);
create index digests_date on digests (digest_date desc);

-- ───────────────────────────── queue + scheduler ─────────────────────────────
create table job_queue (
  id           bigserial primary key,
  queue        text not null,
  payload      jsonb not null default '{}'::jsonb,
  dedupe_key   text,
  status       text not null default 'queued' check (status in ('queued','running','done','failed','dead')),
  attempts     int not null default 0,
  max_attempts int not null default 4,
  run_at       timestamptz not null default now(),
  locked_at    timestamptz,
  locked_by    text,
  last_error   text,
  created_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create unique index job_queue_dedupe on job_queue (dedupe_key) where dedupe_key is not null and status in ('queued','running');
create index job_queue_ready on job_queue (run_at) where status = 'queued';

create table schedules (
  key          text primary key,
  enabled      boolean not null default true,
  last_run_at  timestamptz,
  next_run_at  timestamptz,
  last_status  text,
  last_error   text
);

-- ───────────────────────────── security: no anonymous API access ─────────────────────────────
-- The app connects as the table owner (bypasses RLS). Enabling RLS with no policies blocks Supabase's public anon/auth API.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;
