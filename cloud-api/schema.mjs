// Migração apenas de estrutura. A eleição é criada como dado de aplicação.
export const schema = [
  'CREATE TABLE elections (id TEXT PRIMARY KEY NOT NULL, is_open INTEGER NOT NULL, closed_at TEXT)',
  'CREATE TABLE ballots (id TEXT PRIMARY KEY NOT NULL, election_id TEXT NOT NULL REFERENCES elections(id), choices TEXT NOT NULL CHECK(json_valid(choices) AND json_array_length(choices) = 9), submitted_at TEXT NOT NULL)',
  'CREATE INDEX ballots_election ON ballots(election_id)',
  'CREATE TABLE admin_sessions (token_hash TEXT PRIMARY KEY NOT NULL, expires_at INTEGER NOT NULL)',
  'CREATE TABLE login_attempts (ip TEXT PRIMARY KEY NOT NULL, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL)',
];

// Estrutura adicional para apuração incremental, sem alterar a migração inicial.
export const summarySchema = [
  'ALTER TABLE ballots ADD COLUMN summary_applied INTEGER NOT NULL DEFAULT 0',
  'CREATE INDEX ballots_pending_summary ON ballots(election_id, summary_applied)',
  'CREATE TABLE vote_totals (election_id TEXT PRIMARY KEY NOT NULL REFERENCES elections(id), total_ballots INTEGER NOT NULL DEFAULT 0)',
  'CREATE TABLE vote_counts (election_id TEXT NOT NULL REFERENCES elections(id), category_index INTEGER NOT NULL, nominee_index INTEGER NOT NULL, votes INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (election_id, category_index, nominee_index))',
];

export const securitySchema = [
  'CREATE TABLE abuse_limits (key TEXT PRIMARY KEY NOT NULL, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL)',
  'CREATE INDEX abuse_limits_expiry ON abuse_limits(expires_at)',
  'CREATE TABLE ballot_challenges (token_hash TEXT PRIMARY KEY NOT NULL, ballot_id TEXT NOT NULL, ip_hash TEXT NOT NULL, issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at TEXT)',
  'CREATE INDEX ballot_challenges_expiry ON ballot_challenges(expires_at)',
  'CREATE TABLE admin_credentials (username TEXT PRIMARY KEY NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL)',
  'CREATE TABLE password_resets (token_hash TEXT PRIMARY KEY NOT NULL, expires_at INTEGER NOT NULL, used_at TEXT)',
  'CREATE INDEX password_resets_expiry ON password_resets(expires_at)',
];
