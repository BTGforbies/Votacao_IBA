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
