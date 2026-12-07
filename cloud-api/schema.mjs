// Migração apenas de estrutura. A eleição é criada como dado de aplicação.
export const schema = [
  'CREATE TABLE elections (id TEXT PRIMARY KEY NOT NULL, is_open INTEGER NOT NULL, closed_at TEXT)',
  'CREATE TABLE ballots (id TEXT PRIMARY KEY NOT NULL, election_id TEXT NOT NULL REFERENCES elections(id), choices TEXT NOT NULL CHECK(json_valid(choices) AND json_array_length(choices) = 9), submitted_at TEXT NOT NULL)',
  'CREATE INDEX ballots_election ON ballots(election_id)',
  'CREATE TABLE admin_sessions (token_hash TEXT PRIMARY KEY NOT NULL, expires_at INTEGER NOT NULL)',
  'CREATE TABLE login_attempts (ip TEXT PRIMARY KEY NOT NULL, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL)',
];
