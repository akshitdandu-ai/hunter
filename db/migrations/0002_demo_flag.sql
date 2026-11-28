-- Demo data must always be clearly labelled and removable. Demo companies carry is_demo = true;
-- demo jobs/activities use source_key = 'demo'.
alter table companies add column is_demo boolean not null default false;
create index companies_demo_idx on companies (is_demo) where is_demo;
