import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createVotingServer } from '../server.mjs';

test('votação interna: gravação, painel protegido, encerramento e persistência', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'iba-server-'));
  const password = 'only-for-this-test-82912';
  let app;
  let origin;
  const start = async () => {
    app = createVotingServer({ dataDirectory: directory, adminPassword: password });
    await new Promise((done) => app.server.listen(0, '127.0.0.1', done));
    origin = `http://127.0.0.1:${app.server.address().port}`;
  };
  const call = async (path, payload, cookie, requestOrigin = origin) => {
    return fetch(origin + path, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: { ...(payload === undefined ? {} : { 'Content-Type': 'application/json', Origin: requestOrigin }), ...(cookie ? { Cookie: cookie } : {}) },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
  };
  const login = async () => {
    const response = await call('/api/admin/login', { username: 'admin', password });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
    return response.headers.get('set-cookie').split(';')[0];
  };
  try {
    await start();
    assert.equal((await (await call('/api/status')).json()).is_open, true);
    assert.equal((await call('/api/admin/dashboard')).status, 401);
    assert.equal((await call('/api/admin/close', {})).status, 401);
    assert.equal((await call('/.data/votacao.sqlite')).status, 404);
    assert.equal((await call('/.data/acesso-admin.txt')).status, 404);
    assert.equal((await call('/server.mjs')).status, 404);
    assert.equal((await call('/api/admin/login', null)).status, 400);
    assert.equal((await call('/api/admin/login', { username: 'admin', password: 'wrong' })).status, 401);
    const cookie = await login();
    assert.equal((await call('/api/admin/close', {}, cookie, 'https://untrusted.example')).status, 403);
    const empty = await (await call('/api/admin/dashboard', undefined, cookie)).json();
    assert.equal(empty.total_ballots, 0);
    assert.equal(empty.results.length, 36);
    assert.ok(empty.results.every((row) => row.votes === 0));

    const first = { p_ballot_id: randomUUID(), p_election_id: 'iba-melhores-do-ano-2026', p_choices: [0,1,2,3,0,1,2,3,0] };
    const response = await call('/api/ballots', first);
    assert.equal(response.status, 201);
    const receipt = await response.json();
    const retries = await Promise.all(Array.from({ length: 5 }, () => call('/api/ballots', first)));
    for (const retry of retries) assert.deepEqual(await retry.json(), receipt);
    assert.equal((await call('/api/ballots', { ...first, p_choices: [1,1,2,3,0,1,2,3,0] })).status, 409);
    assert.equal((await call('/api/ballots', { ...first, p_ballot_id: randomUUID(), p_choices: [0,1] })).status, 400);
    assert.equal((await call('/api/ballots', { ...first, p_ballot_id: randomUUID(), p_choices: [0,1,2,3,0,1,2,3,4] })).status, 400);
    const second = { ...first, p_ballot_id: randomUUID(), p_choices: [1,1,2,3,0,1,2,3,0] };
    assert.equal((await call('/api/ballots', second)).status, 201);
    const scores = await (await call('/api/admin/dashboard', undefined, cookie)).json();
    assert.equal(scores.total_ballots, 2);
    assert.equal(scores.results.find((row) => row.category_index === 0 && row.nominee_index === 0).votes, 1);
    assert.equal(scores.results.find((row) => row.category_index === 0 && row.nominee_index === 1).votes, 1);
    assert.equal(scores.results.find((row) => row.category_index === 1 && row.nominee_index === 1).votes, 2);

    const closed = await (await call('/api/admin/close', {}, cookie)).json();
    assert.equal(closed.is_open, false);
    assert.equal(closed.total_ballots, 2);
    assert.ok(closed.closed_at);
    assert.equal((await (await call('/api/status')).json()).is_open, false);
    assert.equal((await call('/api/ballots', { ...first, p_ballot_id: randomUUID() })).status, 409);
    assert.deepEqual(await (await call('/api/ballots', first)).json(), receipt);
    assert.equal((await (await call('/api/admin/close', {}, cookie)).json()).closed_at, closed.closed_at);
    assert.equal((await call('/api/admin/logout', {}, cookie)).status, 200);
    assert.equal((await call('/api/admin/dashboard', undefined, cookie)).status, 401);

    await app.close();
    app = null;
    await start();
    const newCookie = await login();
    const restored = await (await call('/api/admin/dashboard', undefined, newCookie)).json();
    assert.equal(restored.is_open, false);
    assert.equal(restored.total_ballots, 2);
    assert.equal(restored.closed_at, closed.closed_at);
  } finally {
    if (app) await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('servidor local aceita rodadas consecutivas sem desafio, espera ou Origin', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'iba-unlimited-'));
  const password = 'test-only-unlimited-password';
  const app = createVotingServer({ dataDirectory: directory, adminPassword: password });
  await new Promise((done) => app.server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  try {
    for (let i = 0; i < 40; i++) {
      const response = await fetch(origin + '/api/ballots', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ p_ballot_id: randomUUID(), p_election_id: 'iba-melhores-do-ano-2026', p_choices: [0,1,2,3,0,1,2,3,0] }) });
      assert.equal(response.status, 201);
      await response.json();
    }
    const challenge = await fetch(origin + '/api/ballot-challenge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ p_ballot_id: randomUUID() }) });
    assert.ok((await challenge.json()).ready_at <= Date.now());
    const login = await fetch(origin + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ username: 'admin', password }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const dashboard = await (await fetch(origin + '/api/admin/dashboard', { headers: { Cookie: cookie } })).json();
    assert.equal(dashboard.total_ballots, 40);
    for (let category = 0; category < 9; category++) assert.equal(dashboard.results.filter((row) => row.category_index === category).reduce((sum, row) => sum + row.votes, 0), 40);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
