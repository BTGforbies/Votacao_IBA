import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash, createHmac, pbkdf2Sync, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker from '../cloud-api/worker.mjs';
import { categories } from '../assets/categories.js';
import { categories as cloudCategories } from '../cloud-api/categories.js';

function databaseAdapter(sqlite) {
  return {
    withSession() { return this; },
    prepare(sql) {
      let bindings = [];
      return {
        bind(...values) { bindings = values; return this; },
        async first() { return sqlite.prepare(sql).get(...bindings) || null; },
        async run() { return { success: true, meta: sqlite.prepare(sql).run(...bindings) }; },
        _all() { return { success: true, results: sqlite.prepare(sql).all(...bindings) }; },
      };
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try { const results = statements.map((s) => s._all()); sqlite.exec('COMMIT'); return results; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
}

test('API online: CORS, autenticação, votos, apuração e encerramento atômico', async () => {
  assert.deepEqual(cloudCategories, categories);
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../cloud-api/drizzle/0000_voting.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../cloud-api/drizzle/0001_incremental_results.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../cloud-api/drizzle/0002_security.sql', import.meta.url), 'utf8'));
  const adapter = databaseAdapter(sqlite);
  const password = 'test-password-736351';
  const env = { DB: adapter, ADMIN_PASSWORD_SALT: 'salt-for-local-tests', ADMIN_PASSWORD_HASH: pbkdf2Sync(password, 'salt-for-local-tests', 100000, 32, 'sha256').toString('hex') };
  const origin = 'https://btgforbies.github.io';
  const call = async (path, payload, token, requestOrigin = origin) => {
    return worker.fetch(new Request(`https://api.example.test${path}`, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: { Origin: requestOrigin, ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    }), env);
  };
  try {
    const preflight = await worker.fetch(new Request('https://api.example.test/api/admin/login', { method: 'OPTIONS', headers: { Origin: origin } }), env);
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
    assert.match(preflight.headers.get('Access-Control-Allow-Headers'), /Authorization/);
    assert.equal((await call('/api/status', undefined, undefined, 'https://attacker.example')).status, 403);
    const status = await call('/api/status');
    assert.equal(status.status, 200);
    assert.equal((await status.json()).is_open, true);
    assert.equal((await call('/api/admin/dashboard')).status, 401);
    assert.equal((await call('/api/admin/close', {})).status, 401);
    assert.equal((await call('/api/admin/login', null)).status, 400);
    assert.equal((await call('/api/admin/login', { username: 'admin', password: 'wrong' })).status, 401);
    const login = await call('/api/admin/login', { username: 'admin', password });
    assert.equal(login.status, 200);
    const token = (await login.json()).access_token;
    assert.match(token, /^[a-zA-Z0-9_-]{43}$/);
    const dashboard = await (await call('/api/admin/dashboard', undefined, token)).json();
    assert.equal(dashboard.total_ballots, 0);
    assert.equal(dashboard.results.length, 36);
    assert.ok(dashboard.results.every((row) => row.votes === 0));

    const first = { p_ballot_id: randomUUID(), p_election_id: 'iba-melhores-do-ano-2026', p_choices: [0,1,2,3,0,1,2,3,0] };
    const receipt = await (await call('/api/ballots', first)).json();
    assert.equal(receipt.receipt, first.p_ballot_id);
    const retries = await Promise.all(Array.from({ length: 5 }, () => call('/api/ballots', first)));
    for (const retry of retries) assert.deepEqual(await retry.json(), receipt);
    assert.equal((await call('/api/ballots', { ...first, p_choices: [1,1,2,3,0,1,2,3,0] })).status, 409);
    assert.equal((await call('/api/ballots', { ...first, p_ballot_id: randomUUID(), p_choices: [0,1] })).status, 400);
    assert.equal((await call('/api/ballots', { ...first, p_ballot_id: randomUUID(), p_choices: [0,1,2,3,0,1,2,3,4] })).status, 400);
    assert.equal((await call('/api/ballots', { ...first, p_ballot_id: randomUUID(), p_choices: [null,1,2,3,0,1,2,3,0] })).status, 400);
    assert.equal((await call('/api/ballots', { ...first, p_ballot_id: randomUUID(), p_choices: [1,1,2,3,0,1,2,3,0] })).status, 201);
    const scores = await (await call('/api/admin/dashboard', undefined, token)).json();
    assert.equal(scores.total_ballots, 2);
    assert.equal(scores.results.find((row) => row.category_index === 0 && row.nominee_index === 0).votes, 1);
    assert.equal(scores.results.find((row) => row.category_index === 0 && row.nominee_index === 1).votes, 1);
    assert.equal(scores.results.find((row) => row.category_index === 1 && row.nominee_index === 1).votes, 2);
    // Rodadas intencionais podem repetir exatamente as escolhas. Cada uma tem seu comprovante.
    for (let batch = 0; batch < 20; batch++) {
      const size = batch === 19 ? 48 : 50;
      const replies = await Promise.all(Array.from({ length: size }, () => call('/api/ballots', { ...first, p_ballot_id: randomUUID() })));
      assert.ok(replies.every((reply) => reply.status === 201));
    }
    const many = await (await call('/api/admin/dashboard', undefined, token)).json();
    assert.equal(many.total_ballots, 1000);
    assert.equal(many.results.find((row) => row.category_index === 0 && row.nominee_index === 0).votes, 999);
    for (let category = 0; category < 9; category++) assert.equal(many.results.filter((row) => row.category_index === category).reduce((sum, row) => sum + row.votes, 0), 1000);
    const stable = await (await call('/api/admin/dashboard', undefined, token)).json();
    assert.deepEqual(stable, many);
    const closed = await (await call('/api/admin/close', {}, token)).json();
    assert.equal(closed.is_open, false);
    assert.equal(closed.total_ballots, 1000);
    assert.ok(closed.closed_at);
    const late = await Promise.all(Array.from({ length: 10 }, () => call('/api/ballots', { ...first, p_ballot_id: randomUUID() })));
    assert.ok(late.every((response) => response.status === 409));
    assert.deepEqual(await (await call('/api/ballots', first)).json(), receipt);
    assert.equal((await (await call('/api/admin/close', {}, token)).json()).closed_at, closed.closed_at);
    assert.equal((await (await call('/api/admin/dashboard', undefined, token)).json()).total_ballots, 1000);
    await call('/api/admin/logout', {}, token);
    assert.equal((await call('/api/admin/dashboard', undefined, token)).status, 401);
  } finally { sqlite.close(); }
});

test('apuração incremental preserva os votos anteriores à migração e incorpora envios em transição', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../cloud-api/drizzle/0000_voting.sql', import.meta.url), 'utf8'));
  const election = 'iba-melhores-do-ano-2026';
  sqlite.prepare('INSERT INTO elections(id, is_open) VALUES (?, 1)').run(election);
  const record = () => sqlite.prepare('INSERT INTO ballots(id, election_id, choices, submitted_at) VALUES (?, ?, ?, ?)').run(randomUUID(), election, JSON.stringify([0,1,2,3,0,1,2,3,0]), new Date().toISOString());
  record(); record(); record();
  sqlite.exec(readFileSync(new URL('../cloud-api/drizzle/0001_incremental_results.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../cloud-api/drizzle/0002_security.sql', import.meta.url), 'utf8'));
  const password = 'migration-test-password';
  const env = { DB: databaseAdapter(sqlite), ADMIN_PASSWORD_SALT: 'test-salt', ADMIN_PASSWORD_HASH: pbkdf2Sync(password, 'test-salt', 100000, 32, 'sha256').toString('hex') };
  const call = (path, payload, token) => worker.fetch(new Request('https://api.example.test/api/admin/' + path, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: { Origin: 'https://btgforbies.github.io', ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  }), env);
  try {
    const token = (await (await call('login', { username: 'admin', password })).json()).access_token;
    const before = await (await call('dashboard', undefined, token)).json();
    assert.equal(before.total_ballots, 3);
    assert.equal(before.results.find((row) => row.category_index === 0 && row.nominee_index === 0).votes, 3);
    assert.deepEqual(await (await call('dashboard', undefined, token)).json(), before);
    // Um envio de uma instância antiga durante a atualização também é contabilizado uma vez.
    record();
    const after = await (await call('dashboard', undefined, token)).json();
    assert.equal(after.total_ballots, 4);
    assert.equal(after.results.find((row) => row.category_index === 0 && row.nominee_index === 0).votes, 4);
    assert.deepEqual(await (await call('dashboard', undefined, token)).json(), after);
  } finally { sqlite.close(); }
});

test('rodadas livres sem desafio, compatibilidade e recuperação de senha de uso único', async () => {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of ['0000_voting.sql', '0001_incremental_results.sql', '0002_security.sql']) sqlite.exec(readFileSync(new URL(`../cloud-api/drizzle/${file}`, import.meta.url), 'utf8'));
  const password = 'old-test-password-123';
  const recoveryCode = 'test-only-recovery-code';
  const env = { DB: databaseAdapter(sqlite), ADMIN_PASSWORD_SALT: 'security-test-salt', ADMIN_PASSWORD_HASH: pbkdf2Sync(password, 'security-test-salt', 100000, 32, 'sha256').toString('hex'), RATE_LIMIT_KEY: 'security-test-rate-key', RECOVERY_CODE_HASH: createHash('sha256').update(recoveryCode).digest('hex') };
  const origin = 'https://btgforbies.github.io';
  const call = (path, payload, ip = '192.0.2.10') => worker.fetch(new Request(`https://api.example.test${path}`, { method: 'POST', headers: { Origin: origin, 'CF-Connecting-IP': ip, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }), env);
  const ballot = { p_ballot_id: randomUUID(), p_election_id: 'iba-melhores-do-ano-2026', p_choices: [0,1,2,3,0,1,2,3,0] };
  try {
    assert.equal((await call('/api/ballots', ballot)).status, 201);
    const challenge = await (await call('/api/ballot-challenge', { p_ballot_id: ballot.p_ballot_id })).json();
    assert.ok(challenge.ready_at <= Date.now());
    assert.equal((await call('/api/ballots', { ...ballot, p_challenge: challenge.challenge }, '192.0.2.11')).status, 200);
    assert.equal((await call('/api/ballots', { ...ballot, p_challenge: challenge.challenge })).status, 200);
    assert.equal((await call('/api/ballots', { ...ballot, p_ballot_id: randomUUID(), p_challenge: challenge.challenge })).status, 201);
    // Limites antigos já esgotados não podem impedir novas rodadas.
    const connection = createHmac('sha256', env.RATE_LIMIT_KEY).update('192.0.2.10').digest('hex');
    for (const prefix of ['vote-hour', 'vote-day', 'challenge']) sqlite.prepare('INSERT INTO abuse_limits(key, attempts, expires_at) VALUES (?, ?, ?)').run(`${prefix}:${connection}`, 100000, Date.now() + 86400000);
    for (let i = 0; i < 40; i++) {
      const id = randomUUID();
      const next = await (await call('/api/ballot-challenge', { p_ballot_id: id })).json();
      const response = await call('/api/ballots', { ...ballot, p_ballot_id: id, p_challenge: next.challenge });
      assert.equal(response.status, 201);
    }
    const bot = await worker.fetch(new Request('https://api.example.test/api/ballots', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...ballot, p_ballot_id: randomUUID() }) }), { DB: env.DB });
    assert.equal(bot.status, 201);
    assert.equal((await worker.fetch(new Request('https://api.example.test/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password }) }), env)).status, 403);
    const priorSession = (await (await call('/api/admin/login', { username: 'admin', password })).json()).access_token;
    assert.equal((await call('/api/admin/password-reset/confirm', { code: 'wrong-code', password: 'new-test-password-123' })).status, 401);
    assert.equal((await call('/api/admin/password-reset/confirm', { code: recoveryCode, password: 'new-test-password-123' })).status, 200);
    assert.equal((await call('/api/admin/password-reset/confirm', { code: recoveryCode, password: 'another-password-123' })).status, 401);
    assert.equal((await worker.fetch(new Request('https://api.example.test/api/admin/dashboard', { headers: { Origin: origin, Authorization: `Bearer ${priorSession}` } }), env)).status, 401);
    assert.equal((await call('/api/admin/login', { username: 'admin', password })).status, 401);
    assert.equal((await call('/api/admin/login', { username: 'admin', password: 'new-test-password-123' })).status, 200);
  } finally { sqlite.close(); }
});
