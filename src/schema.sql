-- Rekindle database. Safe to run on every start.

-- Per-deal settings kept by Rekindle (Campfire tags can't hold custom fields).
CREATE TABLE IF NOT EXISTS deal_settings (
  deals_tag_id   bigint PRIMARY KEY,
  approver_email text,
  updated_by     text NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Every approve / send-back decision. The fingerprint identifies exactly
-- which lines and amounts were approved; if they change, the deal needs
-- approving again.
CREATE TABLE IF NOT EXISTS approvals (
  id           bigserial PRIMARY KEY,
  deals_tag_id bigint NOT NULL,
  fingerprint  text NOT NULL,
  decision     text NOT NULL CHECK (decision IN ('approved', 'sent_back')),
  actor_email  text NOT NULL,
  note         text,
  amount_cents bigint NOT NULL,
  line_ids     bigint[] NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS approvals_deal_idx ON approvals (deals_tag_id, created_at DESC, id DESC);

-- Who did what, for the record.
CREATE TABLE IF NOT EXISTS audit_log (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  actor_email text NOT NULL,
  action      text NOT NULL,
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- Deal setup edited on the Deals screen (added after the first release).
ALTER TABLE deal_settings ADD COLUMN IF NOT EXISTS deals_tag_name text;
ALTER TABLE deal_settings ADD COLUMN IF NOT EXISTS billing_type text;
ALTER TABLE deal_settings ADD COLUMN IF NOT EXISTS customer jsonb;
DO $$ BEGIN
  ALTER TABLE deal_settings ADD CONSTRAINT deal_settings_billing_type_check
    CHECK (billing_type IS NULL OR billing_type IN ('Deal', 'Fund', 'Allocation', 'Expense'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Owners of Allocation deals, effective-dated. Saving a deal's owners
-- replaces its rows; the audit log keeps what changed.
CREATE TABLE IF NOT EXISTS allocation_owners (
  id           bigserial PRIMARY KEY,
  deals_tag_id bigint NOT NULL,
  customer     jsonb NOT NULL,
  percent      numeric(9,4) NOT NULL CHECK (percent > 0 AND percent <= 100),
  start_date   date,
  end_date     date,
  updated_by   text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (start_date IS NULL OR end_date IS NULL OR start_date <= end_date)
);
CREATE INDEX IF NOT EXISTS allocation_owners_deal_idx ON allocation_owners (deals_tag_id);

-- Per-line prints of what was approved (lineId -> print), so a deal stays
-- approved while its lines are invoiced and drop off.
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS line_prints jsonb;

-- Invoices Rekindle creates in Campfire. One row per invoice, moving through
-- creating -> created -> pdf_attached -> complete, so a failed step can be
-- retried without creating the invoice twice.
CREATE TABLE IF NOT EXISTS invoice_runs (
  id                  bigserial PRIMARY KEY,
  ref                 text NOT NULL UNIQUE,
  customer_tag_id     bigint NOT NULL,
  customer_name       text NOT NULL,
  client_id           bigint,
  entity_id           bigint,
  total_cents         bigint NOT NULL,
  invoice_date        date NOT NULL,
  due_date            date NOT NULL,
  status              text NOT NULL CHECK (status IN ('creating', 'created', 'pdf_attached', 'complete', 'failed', 'unknown')),
  campfire_invoice_id bigint,
  invoice_number      text,
  error               text,
  pdf                 bytea,
  payload             jsonb,
  created_by          text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Each bill-line share on an invoice. The unique key is what stops the same
-- share being billed twice, even with two clicks at once.
CREATE TABLE IF NOT EXISTS invoice_items (
  id              bigserial PRIMARY KEY,
  run_id          bigint NOT NULL REFERENCES invoice_runs (id) ON DELETE CASCADE,
  line_id         bigint NOT NULL,
  bill_id         bigint NOT NULL,
  customer_tag_id bigint NOT NULL,
  cents           bigint NOT NULL,
  percent         numeric(9,4) NOT NULL,
  UNIQUE (line_id, customer_tag_id)
);
CREATE INDEX IF NOT EXISTS invoice_items_run_idx ON invoice_items (run_id);

-- Rekindle's OAuth connection to Campfire (one per deployment for now).
-- Tokens are encrypted by the app before they get here.
CREATE TABLE IF NOT EXISTS campfire_connection (
  id             int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  access_token   text NOT NULL,
  refresh_token  text,
  token_type     text NOT NULL DEFAULT 'Bearer',
  expires_at     timestamptz,
  scope          text,
  workspace      jsonb,
  connected_by   text NOT NULL,
  connected_at   timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Campfire users linked to their Rekindle email (each person links once from
-- inside Campfire), so admin rights and deal approvals follow them there.
CREATE TABLE IF NOT EXISTS campfire_user_links (
  campfire_user_id text PRIMARY KEY,
  workspace        text,
  email            text NOT NULL,
  linked_at        timestamptz NOT NULL DEFAULT now()
);

-- Admins added on the Settings screen (as well as REKINDLE_ADMINS on Render).
CREATE TABLE IF NOT EXISTS rekindle_admins (
  email     text PRIMARY KEY,
  added_by  text NOT NULL,
  added_at  timestamptz NOT NULL DEFAULT now()
);

-- Reclass: the expense account each Recharge Category's unbilled expenses move to.
CREATE TABLE IF NOT EXISTS reclass_accounts (
  category_tag_id bigint PRIMARY KEY,
  category_name   text NOT NULL,
  account_id      bigint NOT NULL,
  account_label   text,
  updated_by      text NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Reclass runs: one Campfire journal entry moving Expense lines off 13190.
CREATE TABLE IF NOT EXISTS reclass_runs (
  id                bigserial PRIMARY KEY,
  ref               text NOT NULL UNIQUE,
  entity_id         bigint,
  je_date           date NOT NULL,
  total_cents       bigint NOT NULL,
  status            text NOT NULL CHECK (status IN ('creating', 'created', 'complete', 'failed', 'unknown')),
  campfire_je_id    bigint,
  je_number         text,
  error             text,
  payload           jsonb,
  created_by        text NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
-- Each bill line can be reclassed once.
CREATE TABLE IF NOT EXISTS reclass_items (
  id       bigserial PRIMARY KEY,
  run_id   bigint NOT NULL REFERENCES reclass_runs (id) ON DELETE CASCADE,
  line_id  bigint NOT NULL UNIQUE,
  bill_id  bigint NOT NULL,
  cents    bigint NOT NULL
);

-- Billback Customer tag -> Campfire customer, for tags Rekindle created
-- (Campfire's API doesn't let an app set a tag's customer).
CREATE TABLE IF NOT EXISTS billback_customer_links (
  tag_id       bigint PRIMARY KEY,
  customer_id  bigint NOT NULL,
  created_by   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Each deal's Billing Group tag (Campfire tag group "Billing Group").
ALTER TABLE deal_settings ADD COLUMN IF NOT EXISTS billing_group jsonb;

-- Allocations by $ amount: the amount each owner was entered with (the %
-- is worked out from the amounts and kept beside them), with enough
-- decimals that worked-out shares still total 100%.
ALTER TABLE allocation_owners ADD COLUMN IF NOT EXISTS amount numeric(18,2);
ALTER TABLE allocation_owners ALTER COLUMN percent TYPE numeric(14,10);

-- Saved allocations: a named split reused by several Allocation deals.
-- A deal using one has deal_settings.allocation_id set and no owners of its own.
CREATE TABLE IF NOT EXISTS saved_allocations (
  id          bigserial PRIMARY KEY,
  name        text NOT NULL,
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS saved_allocations_name_idx ON saved_allocations (lower(name));
CREATE TABLE IF NOT EXISTS saved_allocation_owners (
  id            bigserial PRIMARY KEY,
  allocation_id bigint NOT NULL REFERENCES saved_allocations (id) ON DELETE CASCADE,
  customer      jsonb NOT NULL,
  amount        numeric(18,2),
  percent       numeric(14,10) NOT NULL CHECK (percent > 0 AND percent <= 100),
  start_date    date,
  end_date      date,
  CHECK (start_date IS NULL OR end_date IS NULL OR start_date <= end_date)
);
CREATE INDEX IF NOT EXISTS saved_allocation_owners_idx ON saved_allocation_owners (allocation_id);
ALTER TABLE deal_settings ADD COLUMN IF NOT EXISTS allocation_id bigint;

-- A saved allocation that has split a line on an invoice or reclass can't be deleted.
ALTER TABLE saved_allocations ADD COLUMN IF NOT EXISTS used_at timestamptz;

-- Billing back time (at cost). Each time entry is imported (CSV, the time
-- API, ...), valued at the employee's Hourly Cost Rate (a custom field on
-- their Campfire Employee payee, saved here so later rate changes don't touch
-- it), then posted to the unbilled account by a time journal entry. Once
-- posted it is billed back like a bill line: allocated, approved, invoiced.
--   imported -> posted -> billed (or expensed)
CREATE TABLE IF NOT EXISTS time_runs (
  id              bigserial PRIMARY KEY,
  ref             text NOT NULL UNIQUE,
  entity_id       bigint,
  je_date         date NOT NULL,
  total_cents     bigint NOT NULL,
  status          text NOT NULL CHECK (status IN ('creating', 'complete', 'failed', 'unknown')),
  campfire_je_id  bigint,
  je_number       text,
  error           text,
  payload         jsonb,
  created_by      text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS time_entries (
  id              bigserial PRIMARY KEY,
  entry_key       text NOT NULL UNIQUE,   -- source + external id, or the row's own fields: the same entry is never imported twice
  source          text NOT NULL,
  external_id     text,
  entry_date      date NOT NULL,
  employee_email  text,
  employee_name   text NOT NULL,
  vendor_id       bigint,
  hours           numeric(7,2) NOT NULL CHECK (hours > 0),
  rate_cents      bigint NOT NULL CHECK (rate_cents > 0),
  cost_cents      bigint NOT NULL CHECK (cost_cents > 0),
  deals_tag_id    bigint NOT NULL,
  deals_tag_name  text NOT NULL,
  department_id   bigint,
  description     text,
  status          text NOT NULL DEFAULT 'imported' CHECK (status IN ('imported', 'posted', 'billed', 'expensed')),
  time_run_id     bigint REFERENCES time_runs (id),
  imported_by     text NOT NULL,
  imported_at     timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS time_entries_status_idx ON time_entries (status);
CREATE INDEX IF NOT EXISTS time_entries_run_idx ON time_entries (time_run_id);

-- Other tags a time entry carries (Class, Location, ... one import column per
-- tag group): [{ id, group, name }], put on its journal entry and invoice lines.
ALTER TABLE time_entries ADD COLUMN IF NOT EXISTS tags jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Workspace settings kept per customer (tag group and tag IDs, accounts, the
-- invoice product, time billing), edited on Settings. They win over Render
-- variables and config/rekindle.json, so a new customer needs no repo edits.
CREATE TABLE IF NOT EXISTS app_settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_by  text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Personal API keys, for the time API and the MCP connector. Only a hash is
-- kept; the key is shown once. scope: time (log and see your own time) or
-- admin (anyone's time, unbilled amounts, cost rates).
CREATE TABLE IF NOT EXISTS api_keys (
  id            bigserial PRIMARY KEY,
  name          text NOT NULL,
  email         text NOT NULL,
  scope         text NOT NULL,
  key_hash      text NOT NULL UNIQUE,
  prefix        text NOT NULL,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);
-- time: own time; shared: a connector many people share (Ember), anyone's
-- time, hours only; admin: everything.
DO $$ BEGIN
  ALTER TABLE api_keys DROP CONSTRAINT IF EXISTS api_keys_scope_check;
  ALTER TABLE api_keys ADD CONSTRAINT api_keys_scope_check CHECK (scope IN ('time', 'shared', 'admin'));
END $$;
