ALTER TABLE users ADD COLUMN password_hash TEXT;
ALTER TABLE login_links ADD COLUMN pending_password TEXT;
ALTER TABLE login_links ADD COLUMN purpose TEXT NOT NULL DEFAULT 'login';
CREATE TABLE premium_previews (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE strava_states (
  hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE strava_connections (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  athlete_id TEXT NOT NULL UNIQUE,
  tokens TEXT NOT NULL,
  connected_at INTEGER NOT NULL,
  last_view INTEGER,
  refresh_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
