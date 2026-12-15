-- Accounts, the Pro entitlement copy and handled webhook events.
-- The whole database can be rebuilt from Polar, so it needs no backup.
CREATE TABLE IF NOT EXISTS schema_migrations (
  name text PRIMARY KEY,                 -- file name of a migration that already ran
  applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS users (
  google_sub text PRIMARY KEY,           -- stable Google account ID
  email text NOT NULL,                   -- email verified by Google, used to find the Polar customer
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sign_in_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS pro_entitlements (
  google_sub text PRIMARY KEY,           -- no foreign key: a webhook can arrive before the users row
  polar_customer_id text UNIQUE,         -- the linked Polar customer
  is_pro boolean NOT NULL,
  source text NOT NULL CHECK (source IN ('state','webhook')),
  checked_at timestamptz NOT NULL        -- time used by the cache rules
);
CREATE TABLE IF NOT EXISTS polar_webhook_events (
  webhook_id text PRIMARY KEY,           -- webhook-id header, blocks repeated deliveries
  event_type text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS polar_webhook_events_received_at
  ON polar_webhook_events (received_at); -- used to delete records older than 30 days
