-- E-mail campaigns ("E-mailové kampane"): Claude writes a personal e-mail and follow-ups for each chosen lead, using
-- the lead's research and a market analysis; the owner reviews and approves the campaign, then the server sends it
-- from the company mailbox (SMTP) within a daily limit and working hours. Sent e-mails are also recorded in
-- lead_emails, so Pošta counts them. Sending settings live in settings under 'outreach_settings',
-- the sender's state under 'outreach_send'.
-- Safe to run more than once, on a database that ran 0001_init.sql to 0008_mindmaps_tasks.sql.

create table if not exists outreach_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- generating: Claude is writing; review: waiting for approval; sending: approved and going out;
  -- paused: stopped by the owner; done: nothing left to send; failed: writing failed
  status text not null default 'generating'
    check (status in ('generating', 'review', 'sending', 'paused', 'done', 'failed')),
  market_report_id uuid references market_reports(id) on delete set null,
  filters jsonb not null default '{}', -- {countries, tiers, statuses, max}
  instructions text not null default '',
  follow_ups int not null default 2 check (follow_ups between 0 and 3),
  follow_up_days int not null default 4 check (follow_up_days between 2 and 21),
  log text not null default '',
  error text,
  usage jsonb not null default '{}',
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists outreach_campaigns_created_idx on outreach_campaigns (created_at desc);

create table if not exists outreach_messages (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references outreach_campaigns(id) on delete cascade,
  lead_id uuid not null references leads(id) on delete cascade,
  step int not null default 0, -- 0 = first e-mail, 1.. = follow-ups in the same thread
  to_email text,
  to_name text,
  language text,
  subject text not null default '',
  body text not null default '',
  -- draft: waiting for approval; queued: approved, goes out at scheduled_at (a follow-up gets it when the step
  -- before it is sent); sending: being sent right now; sent; skipped: left out by the owner or without an address;
  -- stopped: not sent because the company replied, opted out, the address bounced or the lead moved on; failed
  status text not null default 'draft'
    check (status in ('draft', 'queued', 'sending', 'sent', 'skipped', 'stopped', 'failed')),
  note text,
  scheduled_at timestamptz,
  sent_at timestamptz,
  message_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, lead_id, step)
);
create index if not exists outreach_messages_due_idx on outreach_messages (status, scheduled_at);
create index if not exists outreach_messages_lead_idx on outreach_messages (lead_id);
create index if not exists outreach_messages_sent_idx on outreach_messages (sent_at desc);

-- Addresses that asked not to be contacted again (the unsubscribe link, or added by hand). Kept when the lead is
-- deleted, so the address is never written to again.
create table if not exists email_optouts (
  email text primary key, -- lowercased
  lead_id uuid references leads(id) on delete set null,
  source text not null default 'link', -- link | manual
  created_at timestamptz not null default now()
);

drop trigger if exists outreach_messages_touch on outreach_messages;
create trigger outreach_messages_touch before update on outreach_messages for each row execute function touch_updated_at();

alter table outreach_campaigns enable row level security;
alter table outreach_messages enable row level security;
alter table email_optouts enable row level security;
