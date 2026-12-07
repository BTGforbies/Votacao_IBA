import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { pbkdf2Sync, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker from '../cloud-api/worker.mjs';
import { categories } from '../assets/categories.js';
import { categories as cloudCategories } from '../cloud-api/categories.js';

test('API online: CORS, autenticação, votos, apuração e encerramento atômico', async () => {
  assert.deepEqual(cloudCategories, categories);
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../cloud-api/drizzle/0000_voting.sql', import.meta.url), 'utf8'));
  const adapter = {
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
  const password = 'test-password-736351';
  const env = { DB: adapter, ADMIN_PASSWORD_SALT: 'salt-for-local-tests', ADMIN_PASSWORD_HASH: pbkdf2Sync(password, 'salt-for-local-tests', 100000, 32, 'sha256').toString('hex') };
  const origin = 'https://btgforbies.github.io';
  const call = (path, payload, token, requestOrigin = origin) => worker.fetch(new Request(`https://api.example.test${path}`, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: { Origin: requestOrigin, ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  }), env);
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
    const closed = await (await call('/api/admin/close', {}, token)).json();
    assert.equal(closed.is_open, false);
    assert.equal(closed.total_ballots, 2);
    assert.ok(closed.closed_at);
    const late = await Promise.all(Array.from({ length: 10 }, () => call('/api/ballots', { ...first, p_ballot_id: randomUUID() })));
    assert.ok(late.every((response) => response.status === 409));
    assert.deepEqual(await (await call('/api/ballots', first)).json(), receipt);
    assert.equal((await (await call('/api/admin/close', {}, token)).json()).closed_at, closed.closed_at);
    assert.equal((await (await call('/api/admin/dashboard', undefined, token)).json()).total_ballots, 2);
    await call('/api/admin/logout', {}, token);
    assert.equal((await call('/api/admin/dashboard', undefined, token)).status, 401);
  } finally { sqlite.close(); }
});
