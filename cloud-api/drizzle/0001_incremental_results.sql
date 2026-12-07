ALTER TABLE ballots ADD COLUMN summary_applied INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX ballots_pending_summary ON ballots(election_id, summary_applied);
--> statement-breakpoint
CREATE TABLE vote_totals (election_id TEXT PRIMARY KEY NOT NULL REFERENCES elections(id), total_ballots INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE vote_counts (election_id TEXT NOT NULL REFERENCES elections(id), category_index INTEGER NOT NULL, nominee_index INTEGER NOT NULL, votes INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (election_id, category_index, nominee_index));
