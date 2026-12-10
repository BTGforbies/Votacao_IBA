CREATE TABLE abuse_limits (key TEXT PRIMARY KEY NOT NULL, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX abuse_limits_expiry ON abuse_limits(expires_at);
--> statement-breakpoint
CREATE TABLE ballot_challenges (token_hash TEXT PRIMARY KEY NOT NULL, ballot_id TEXT NOT NULL, ip_hash TEXT NOT NULL, issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at TEXT);
--> statement-breakpoint
CREATE INDEX ballot_challenges_expiry ON ballot_challenges(expires_at);
--> statement-breakpoint
CREATE TABLE admin_credentials (username TEXT PRIMARY KEY NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE password_resets (token_hash TEXT PRIMARY KEY NOT NULL, expires_at INTEGER NOT NULL, used_at TEXT);
--> statement-breakpoint
CREATE INDEX password_resets_expiry ON password_resets(expires_at);
