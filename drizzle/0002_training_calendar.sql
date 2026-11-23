ALTER TABLE training_accounts
ADD COLUMN scheduled_sessions TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(scheduled_sessions));
