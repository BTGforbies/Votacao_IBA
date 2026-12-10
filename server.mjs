import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { categories } from './assets/categories.js';

const root = dirname(fileURLToPath(import.meta.url));
const ELECTION = 'iba-melhores-do-ano-2026';
const SESSION_MS = 8 * 60 * 60 * 1000;

export function createVotingServer({ dataDirectory = join(root, '.data'), adminPassword, electionId = ELECTION, challengeDelayMs = 5000 } = {}) {
  mkdirSync(dataDirectory, { recursive: true });
  const db = new DatabaseSync(join(dataDirectory, 'votacao.sqlite'));
  db.exec(`
    pragma journal_mode = WAL;
    pragma foreign_keys = ON;
    create table if not exists elections(id text primary key, is_open integer not null, closed_at text);
    create table if not exists ballots(id text primary key, election_id text not null references elections(id), choices text not null, submitted_at text not null);
    create index if not exists ballots_election on ballots(election_id);
    create table if not exists settings(key text primary key, value text not null);
  `);
  db.prepare('insert or ignore into elections(id, is_open) values (?, 1)').run(electionId);
  let credentials = db.prepare("select value from settings where key = 'admin'").get();
  if (!credentials) {
    const password = adminPassword || randomBytes(15).toString('base64url');
    const salt = randomBytes(24).toString('hex');
    db.prepare("insert into settings(key, value) values ('admin', ?)").run(JSON.stringify({ salt, hash: scryptSync(password, salt, 64).toString('hex') }));
    if (!adminPassword) {
      writeFileSync(join(dataDirectory, 'acesso-admin.txt'), `ACESSO AO PAINEL DA VOTAÇÃO IBA\n\nUsuário: admin\nSenha: ${password}\n\nAbra /admin.html no mesmo endereço da votação.\nGuarde este arquivo em local privado. Não envie ao GitHub.\n`, { mode: 0o600 });
    }
    credentials = db.prepare("select value from settings where key = 'admin'").get();
  }
  const credential = JSON.parse(credentials.value);
  const sessions = new Map();
  const attempts = new Map();
  const challenges = new Map();
  const voteLimits = new Map();
  const limit = (key, maximum, period) => {
    const now = Date.now();
    const previous = voteLimits.get(key);
    const value = previous?.expires > now ? previous : { count: 0, expires: now + period };
    value.count++;
    voteLimits.set(key, value);
    return value.count <= maximum;
  };
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, value] of sessions) if (value <= now) sessions.delete(key);
    for (const [key, value] of attempts) if (value.expires <= now) attempts.delete(key);
    for (const [key, value] of challenges) if (value.expires <= now) challenges.delete(key);
    for (const [key, value] of voteLimits) if (value.expires <= now) voteLimits.delete(key);
  }, 60000);
  cleanup.unref();
  const status = () => {
    const row = db.prepare('select is_open, closed_at from elections where id = ?').get(electionId);
    return { election_id: electionId, is_open: Boolean(row.is_open), closed_at: row.closed_at };
  };
  const dashboard = () => {
    const counts = categories.map((category) => category.nominees.map(() => 0));
    const rows = db.prepare('select choices from ballots where election_id = ?').all(electionId);
    for (const row of rows) JSON.parse(row.choices).forEach((choice, i) => { counts[i][choice]++; });
    return { ...status(), total_ballots: rows.length, results: counts.flatMap((nominees, category_index) => nominees.map((votes, nominee_index) => ({ category_index, nominee_index, votes }))) };
  };
  const tokenFrom = (req) => (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith('iba_session='))?.slice(12);
  const authenticated = (req) => (sessions.get(tokenFrom(req)) || 0) > Date.now();
  const json = (res, code, value) => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(value));
  };
  const body = async (req) => {
    let text = '';
    if (!req.headers['content-type']?.startsWith('application/json')) throw Object.assign(new Error('Use JSON.'), { status: 415 });
    for await (const chunk of req) {
      text += chunk.toString('utf8');
      if (Buffer.byteLength(text) > 16384) throw Object.assign(new Error('Solicitação muito grande.'), { status: 413 });
    }
    try {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
      return parsed;
    } catch { throw Object.assign(new Error('JSON inválido.'), { status: 400 }); }
  };
  const sameOrigin = (req) => {
    try { return new URL(req.headers.origin).host === req.headers.host && ['http:', 'https:'].includes(new URL(req.headers.origin).protocol); }
    catch { return false; }
  };
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'");
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (path.startsWith('/api/')) {
        if (req.method === 'POST' && !sameOrigin(req)) { json(res, 403, { message: 'Origem não autorizada.' }); return; }
        if (path === '/api/status' && req.method === 'GET') { json(res, 200, status()); return; }
        if (path === '/api/ballot-challenge' && req.method === 'POST') {
          const payload = await body(req);
          if (typeof payload.p_ballot_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.p_ballot_id)) { json(res, 400, { message: 'INVALID_BALLOT' }); return; }
          const ip = req.socket.remoteAddress;
          if (!limit(`challenge:${ip}`, 30, 3600000)) { json(res, 429, { message: 'Muitas tentativas. Aguarde e tente novamente.' }); return; }
          const token = randomBytes(32).toString('base64url');
          const now = Date.now();
          challenges.set(token, { id: payload.p_ballot_id, ip, ready: now + challengeDelayMs, expires: now + 900000 });
          json(res, 200, { challenge: token, ready_at: now + challengeDelayMs, expires_at: now + 900000 }); return;
        }
        if (path === '/api/ballots' && req.method === 'POST') {
          const payload = await body(req);
          const { p_ballot_id: id, p_election_id: election, p_choices: choices } = payload;
          if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
            || election !== electionId || !Array.isArray(choices) || choices.length !== categories.length
            || !choices.every((choice, i) => Number.isInteger(choice) && choice >= 0 && choice < categories[i].nominees.length)) {
            json(res, 400, { message: 'INVALID_BALLOT' }); return;
          }
          // Operações síncronas: não há pausa entre a checagem e a gravação.
          const existing = db.prepare('select * from ballots where id = ?').get(id);
          const serialized = JSON.stringify(choices);
          if (existing) {
            if (existing.election_id !== election || existing.choices !== serialized) { json(res, 409, { message: 'BALLOT_ALREADY_SUBMITTED' }); return; }
            json(res, 200, { receipt: existing.id, submitted_at: existing.submitted_at }); return;
          }
          const ip = req.socket.remoteAddress;
          const challenge = challenges.get(payload.p_challenge);
          if (!challenge || challenge.id !== id || challenge.ip !== ip || challenge.ready > Date.now() || challenge.expires <= Date.now()) { json(res, 403, { message: 'DESAFIO_INVALIDO' }); return; }
          if (!limit(`vote-hour:${ip}`, 12, 3600000) || !limit(`vote-day:${ip}`, 30, 86400000)) { json(res, 429, { message: 'Muitas tentativas. Aguarde e tente novamente.' }); return; }
          if (!status().is_open) { json(res, 409, { message: 'VOTING_CLOSED' }); return; }
          const submittedAt = new Date().toISOString();
          db.prepare('insert into ballots(id, election_id, choices, submitted_at) values (?, ?, ?, ?)').run(id, electionId, serialized, submittedAt);
          challenges.delete(payload.p_challenge);
          json(res, 201, { receipt: id, submitted_at: submittedAt }); return;
        }
        if (path === '/api/admin/login' && req.method === 'POST') {
          const ip = req.socket.remoteAddress;
          const attempt = attempts.get(ip);
          if (attempt && attempt.expires > Date.now() && attempt.count >= 5) {
            res.setHeader('Retry-After', Math.ceil((attempt.expires - Date.now()) / 1000));
            json(res, 429, { message: 'Muitas tentativas. Aguarde 15 minutos.' }); return;
          }
          const payload = await body(req);
          const password = typeof payload.password === 'string' ? payload.password : '';
          const hash = scryptSync(password, credential.salt, 64);
          if (payload.username !== 'admin' || !timingSafeEqual(hash, Buffer.from(credential.hash, 'hex'))) {
            const prior = attempt && attempt.expires > Date.now() ? attempt : { count: 0, expires: Date.now() + 15 * 60 * 1000 };
            attempts.set(ip, { ...prior, count: prior.count + 1 });
            json(res, 401, { message: 'Usuário ou senha incorretos.' }); return;
          }
          attempts.delete(ip);
          sessions.delete(tokenFrom(req));
          const token = randomBytes(32).toString('base64url');
          sessions.set(token, Date.now() + SESSION_MS);
          res.setHeader('Set-Cookie', `iba_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`);
          json(res, 200, { authenticated: true }); return;
        }
        if (path.startsWith('/api/admin/')) {
          if (!authenticated(req)) { json(res, 401, { message: 'Entre com a senha da organização.' }); return; }
          if (path === '/api/admin/dashboard' && req.method === 'GET') { json(res, 200, dashboard()); return; }
          if (path === '/api/admin/logout' && req.method === 'POST') {
            sessions.delete(tokenFrom(req));
            res.setHeader('Set-Cookie', 'iba_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
            json(res, 200, { authenticated: false }); return;
          }
          if (path === '/api/admin/close' && req.method === 'POST') {
            await body(req);
            db.prepare('update elections set is_open = 0, closed_at = coalesce(closed_at, ?) where id = ?').run(new Date().toISOString(), electionId);
            json(res, 200, dashboard()); return;
          }
        }
        json(res, 404, { message: 'Rota não encontrada.' }); return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
      if (path === '/assets/config.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(`export const config = Object.freeze(${JSON.stringify({ apiEnabled: true, demo: false, electionId })});`); return;
      }
      const file = path === '/' ? 'index.html' : path.slice(1);
      if (!['index.html', 'admin.html', 'gala-votacao-corrigida.html'].includes(file) && !/^assets\/[a-z0-9-]+\.(js|css)$/.test(file)) {
        res.writeHead(404).end('Página não encontrada.'); return;
      }
      let data;
      try { data = readFileSync(join(root, file)); } catch { res.writeHead(404).end(); return; }
      const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[extname(file)];
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (error) {
      if (!res.headersSent) json(res, error.status || 500, { message: error.status ? error.message : 'Não foi possível concluir a solicitação.' });
      else res.end();
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  const close = () => new Promise((done) => server.close(() => { clearInterval(cleanup); db.close(); done(); }));
  return { server, close };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8787);
  const app = createVotingServer();
  app.server.listen(port, '0.0.0.0', () => {
    console.log(`Votação IBA: http://localhost:${port}/`);
    for (const entries of Object.values(networkInterfaces())) for (const item of entries || []) {
      if (item.family === 'IPv4' && !item.internal) console.log(`Rede interna: http://${item.address}:${port}/`);
    }
    console.log(`Painel: http://localhost:${port}/admin.html`);
    console.log(`Acesso da organização: ${join(root, '.data', 'acesso-admin.txt')}`);
    writeFileSync(join(root, '.data', 'server.pid'), String(process.pid));
  });
  app.server.on('error', (error) => { console.error(`Não foi possível iniciar: ${error.message}`); process.exit(1); });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { app.close().then(() => process.exit()); });
}
