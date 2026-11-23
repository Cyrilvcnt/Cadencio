CREATE TABLE checkout_attempts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  livemode INTEGER NOT NULL CHECK (livemode IN (0,1)),
  attempt_id TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  checkout_url TEXT,
  PRIMARY KEY (user_id, livemode)
);
