CREATE TABLE users (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('email', 'sites')),
  subject TEXT NOT NULL,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (provider, subject)
);

CREATE TABLE login_links (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX login_links_expiry ON login_links(expires_at);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX rate_limits_expiry ON rate_limits(expires_at);

CREATE TABLE training_accounts (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  profile TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(profile)),
  active_plan TEXT CHECK (active_plan IS NULL OR json_valid(active_plan)),
  archived_plans TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(archived_plans)),
  activities TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(activities)),
  goals TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(goals)),
  free_plan_used INTEGER NOT NULL DEFAULT 0 CHECK (free_plan_used IN (0, 1)),
  updated_at INTEGER NOT NULL
);

CREATE TABLE subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL,
  livemode INTEGER NOT NULL CHECK (livemode IN (0, 1)),
  status TEXT NOT NULL,
  synced_at INTEGER NOT NULL
);
CREATE INDEX subscriptions_user_mode ON subscriptions(user_id, livemode);

CREATE TABLE campaign_daily (
  day TEXT NOT NULL,
  source TEXT NOT NULL,
  campaign TEXT NOT NULL,
  visits INTEGER NOT NULL DEFAULT 0,
  onboardings INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source, campaign)
);
