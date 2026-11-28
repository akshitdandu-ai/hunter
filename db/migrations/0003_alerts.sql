-- Instant alerts + in-app notifications: read state, and a dedupe key so one opportunity alerts once.
alter table notifications add column read_at timestamptz;
alter table notifications add column dedupe_key text;
create unique index notifications_dedupe_uq on notifications (dedupe_key) where dedupe_key is not null;
create index notifications_inbox on notifications (created_at desc) where channel = 'in_app';
