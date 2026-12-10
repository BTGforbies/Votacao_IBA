import { categories } from './categories.js';

const encoder = new TextEncoder();
const initializedDatabases = new WeakMap();
const electionId = 'iba-melhores-do-ano-2026';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hex = (bytes) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
const digest = async (value) => hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
const randomToken = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const validChoices = (choices) => Array.isArray(choices) && choices.length === categories.length && choices.every((n, i) => Number.isInteger(n) && n >= 0 && n < categories[i].nominees.length);
const failure = (message, status = 400) => Object.assign(new Error(message), { status });
const challengeDelay = (env) => env.ANTIBOT_TEST_DELAY_MS === '0' ? 0 : 5000;

async function clientKey(request, env) {
  if (!env.RATE_LIMIT_KEY) throw failure('Proteção da votação não configurada.', 503);
  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip) throw failure('Não foi possível verificar a conexão.', 403);
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.RATE_LIMIT_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(ip)));
}

async function rateLimit(db, key, max, period) {
  const now = Date.now();
  const row = await db.prepare('INSERT INTO abuse_limits(key, attempts, expires_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET attempts = CASE WHEN expires_at <= ? THEN 1 ELSE attempts + 1 END, expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END RETURNING attempts').bind(key, now + period, now, now).first();
  if (row.attempts > max) throw failure('Muitas tentativas. Aguarde e tente novamente.', 429);
}

async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: encoder.encode(salt), iterations: 100000, hash: 'SHA-256' }, key, 256));
}

async function parseBody(request) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) throw failure('Use JSON.', 415);
  if (Number(request.headers.get('Content-Length')) > 16384) throw failure('Solicitação muito grande.', 413);
  const reader = request.body?.getReader();
  if (!reader) throw failure('JSON inválido.');
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 16384) { await reader.cancel(); throw failure('Solicitação muito grande.', 413); }
    chunks.push(value);
  }
  const combined = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { combined.set(chunk, offset); offset += chunk.length; }
  try {
    const result = JSON.parse(new TextDecoder().decode(combined));
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
    return result;
  } catch { throw failure('JSON inválido.'); }
}

async function checkPassword(password, env, db) {
  const stored = await db.prepare('SELECT salt, hash FROM admin_credentials WHERE username = ?').bind('admin').first();
  const salt = stored?.salt || env.ADMIN_PASSWORD_SALT;
  const expected = stored?.hash || env.ADMIN_PASSWORD_HASH;
  if (!salt || !expected) throw failure('O acesso da organização não foi configurado.', 503);
  const actual = await passwordHash(password, salt);
  let diff = actual.length ^ expected.length;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ (expected.charCodeAt(i) || 0);
  return diff === 0;
}

async function getStatus(db) {
  const row = await db.prepare('SELECT is_open, closed_at FROM elections WHERE id = ?').bind(electionId).first();
  return { election_id: electionId, is_open: Boolean(row.is_open), closed_at: row.closed_at };
}

async function getDashboard(db) {
  const results = await db.batch([
    ...summaryStatements(db),
    db.prepare('SELECT is_open, closed_at FROM elections WHERE id = ?').bind(electionId),
    db.prepare('SELECT total_ballots AS total FROM vote_totals WHERE election_id = ?').bind(electionId),
    db.prepare('SELECT category_index, nominee_index, votes FROM vote_counts WHERE election_id = ?').bind(electionId),
  ]);
  const [state, total, counts] = results.slice(-3);
  const score = new Map(counts.results.map((row) => [`${row.category_index}:${row.nominee_index}`, row.votes]));
  return {
    election_id: electionId, is_open: Boolean(state.results[0].is_open), closed_at: state.results[0].closed_at,
    total_ballots: total.results[0]?.total || 0,
    results: categories.flatMap((category, i) => category.nominees.map((_, j) => ({ category_index: i, nominee_index: j, votes: score.get(`${i}:${j}`) || 0 }))),
  };
}

function summaryStatements(db, ballotId) {
  const filter = ballotId ? ' AND b.id = ?' : '';
  const bindings = ballotId ? [electionId, ballotId] : [electionId];
  // Os três comandos sempre rodam juntos em batch(): cada rodada entra na apuração uma vez.
  // O índice de pendências também incorpora os votos anteriores à migração, sem recontagem periódica.
  return [
    db.prepare(`INSERT INTO vote_totals(election_id, total_ballots) SELECT b.election_id, count(*) FROM ballots b WHERE b.election_id = ? AND b.summary_applied = 0${filter} GROUP BY b.election_id ON CONFLICT(election_id) DO UPDATE SET total_ballots = total_ballots + excluded.total_ballots`).bind(...bindings),
    db.prepare(`INSERT INTO vote_counts(election_id, category_index, nominee_index, votes) SELECT b.election_id, CAST(j.key AS INTEGER), CAST(j.value AS INTEGER), count(*) FROM ballots b, json_each(b.choices) j WHERE b.election_id = ? AND b.summary_applied = 0${filter} GROUP BY b.election_id, j.key, j.value ON CONFLICT(election_id, category_index, nominee_index) DO UPDATE SET votes = votes + excluded.votes`).bind(...bindings),
    db.prepare(`UPDATE ballots AS b SET summary_applied = 1 WHERE b.election_id = ? AND b.summary_applied = 0${filter}`).bind(...bindings),
  ];
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const allowed = new Set([env.FRONTEND_ORIGIN || 'https://btgforbies.github.io', url.origin]);
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' };
    if (origin && allowed.has(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
      headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
    }
    const respond = (code, payload) => new Response(payload === null ? null : JSON.stringify(payload), { status: code, headers });
    try {
      if (origin && !allowed.has(origin)) return respond(403, { message: 'Origem não autorizada.' });
      if (request.method === 'OPTIONS') return respond(204, null);
      if (!url.pathname.startsWith('/api/')) return respond(200, { service: 'Votação IBA', frontend: 'https://btgforbies.github.io/Votacao_IBA/' });
      if (request.method === 'POST' && !origin) return respond(403, { message: 'Origem não autorizada.' });
      if (!env.DB) throw failure('O banco de votos está indisponível.', 503);
      const db = env.DB.withSession ? env.DB.withSession('first-primary') : env.DB;
      let initialization = initializedDatabases.get(env.DB);
      if (!initialization) {
        initialization = db.prepare('INSERT OR IGNORE INTO elections(id, is_open) VALUES (?, ?)').bind(electionId, env.INITIAL_OPEN === 'false' ? 0 : 1).run();
        initializedDatabases.set(env.DB, initialization);
        initialization.catch(() => initializedDatabases.delete(env.DB));
      }
      await initialization;

      if (url.pathname === '/api/status' && request.method === 'GET') return respond(200, await getStatus(db));
      if (url.pathname === '/api/ballot-challenge' && request.method === 'POST') {
        const { p_ballot_id: id } = await parseBody(request);
        if (typeof id !== 'string' || !uuid.test(id)) throw failure('INVALID_BALLOT');
        const ip = await clientKey(request, env);
        const now = Date.now();
        await db.batch([
          db.prepare('DELETE FROM ballot_challenges WHERE expires_at <= ?').bind(now),
          db.prepare('DELETE FROM abuse_limits WHERE expires_at <= ?').bind(now),
        ]);
        await rateLimit(db, `challenge:${ip}`, env.ANTIBOT_TEST_LIMITS === 'unlimited' ? 100000 : 30, 3600000);
        const token = randomToken();
        await db.prepare('INSERT INTO ballot_challenges(token_hash, ballot_id, ip_hash, issued_at, expires_at) VALUES (?, ?, ?, ?, ?)').bind(await digest(token), id, ip, now, now + 900000).run();
        return respond(200, { challenge: token, ready_at: now + challengeDelay(env), expires_at: now + 900000 });
      }
      if (url.pathname === '/api/ballots' && request.method === 'POST') {
        const { p_ballot_id: id, p_election_id: election, p_choices: choices, p_challenge: challenge } = await parseBody(request);
        if (typeof id !== 'string' || !uuid.test(id) || election !== electionId || !validChoices(choices)) throw failure('INVALID_BALLOT');
        const serialized = JSON.stringify(choices);
        const previous = await db.prepare('SELECT id, election_id, choices, submitted_at FROM ballots WHERE id = ?').bind(id).first();
        if (previous) {
          if (previous.election_id !== election || previous.choices !== serialized) throw failure('BALLOT_ALREADY_SUBMITTED', 409);
          return respond(200, { receipt: previous.id, submitted_at: previous.submitted_at });
        }
        if (typeof challenge !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(challenge)) throw failure('DESAFIO_NECESSARIO', 403);
        const ip = await clientKey(request, env);
        const now = Date.now();
        const challengeHash = await digest(challenge);
        const useMarker = randomToken();
        const valid = await db.prepare('SELECT token_hash FROM ballot_challenges WHERE token_hash = ? AND ballot_id = ? AND ip_hash = ? AND used_at IS NULL AND expires_at > ? AND issued_at <= ?').bind(challengeHash, id, ip, now, now - challengeDelay(env)).first();
        if (!valid) throw failure('DESAFIO_INVALIDO', 403);
        await rateLimit(db, `vote-hour:${ip}`, env.ANTIBOT_TEST_LIMITS === 'unlimited' ? 100000 : 12, 3600000);
        await rateLimit(db, `vote-day:${ip}`, env.ANTIBOT_TEST_LIMITS === 'unlimited' ? 100000 : 30, 86400000);
        const submittedAt = new Date().toISOString();
        // Condição e gravação no mesmo comando: o encerramento vale mesmo com envios simultâneos.
        const savedBatch = await db.batch([
          db.prepare('UPDATE ballot_challenges SET used_at = ? WHERE token_hash = ? AND ballot_id = ? AND ip_hash = ? AND used_at IS NULL AND expires_at > ? AND issued_at <= ?').bind(useMarker, challengeHash, id, ip, now, now - challengeDelay(env)),
          db.prepare('INSERT INTO ballots(id, election_id, choices, submitted_at) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM elections WHERE id = ? AND is_open = 1) AND EXISTS (SELECT 1 FROM ballot_challenges WHERE token_hash = ? AND used_at = ?) ON CONFLICT(id) DO NOTHING RETURNING id, submitted_at').bind(id, electionId, serialized, submittedAt, electionId, challengeHash, useMarker),
          ...summaryStatements(db, id),
        ]);
        const inserted = savedBatch[1].results[0];
        if (inserted) return respond(201, { receipt: inserted.id, submitted_at: inserted.submitted_at });
        const saved = await db.prepare('SELECT * FROM ballots WHERE id = ?').bind(id).first();
        if (saved) {
          if (saved.election_id !== election || saved.choices !== serialized) throw failure('BALLOT_ALREADY_SUBMITTED', 409);
          return respond(200, { receipt: saved.id, submitted_at: saved.submitted_at });
        }
        throw failure('VOTING_CLOSED', 409);
      }
      if (url.pathname === '/api/admin/password-reset/request' && request.method === 'POST') {
        if (!env.ADMIN_RECOVERY_EMAIL || !env.RESEND_API_KEY || !env.RESET_FROM_EMAIL) throw failure('Recuperação por e-mail ainda não configurada.', 503);
        const input = await parseBody(request);
        const ip = await clientKey(request, env);
        await db.prepare('DELETE FROM password_resets WHERE expires_at <= ?').bind(Date.now()).run();
        await rateLimit(db, `reset:${ip}`, 3, 3600000);
        const accepted = { message: 'Se o e-mail estiver autorizado, você receberá instruções para redefinir a senha.' };
        if (typeof input.email !== 'string' || input.email.trim().toLowerCase() !== env.ADMIN_RECOVERY_EMAIL.toLowerCase()) return respond(200, accepted);
        const token = randomToken();
        const tokenHash = await digest(token);
        await db.prepare('INSERT INTO password_resets(token_hash, expires_at) VALUES (?, ?)').bind(tokenHash, Date.now() + 900000).run();
        const link = `${env.FRONTEND_ADMIN_URL || 'https://btgforbies.github.io/Votacao_IBA/admin.html'}#reset=${encodeURIComponent(token)}`;
        const mailed = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: env.RESET_FROM_EMAIL, to: [env.ADMIN_RECOVERY_EMAIL], subject: 'Redefinir senha da votação IBA', text: `Use este link em até 15 minutos para escolher uma nova senha:\n\n${link}\n\nSe você não solicitou a mudança, ignore esta mensagem.` }) });
        if (!mailed.ok) throw failure('Não foi possível enviar o e-mail agora.', 503);
        return respond(200, accepted);
      }
      if (url.pathname === '/api/admin/password-reset/confirm' && request.method === 'POST') {
        if (!env.ADMIN_RECOVERY_EMAIL || !env.RESEND_API_KEY || !env.RESET_FROM_EMAIL) throw failure('Recuperação por e-mail ainda não configurada.', 503);
        const { token, password } = await parseBody(request);
        if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(token) || typeof password !== 'string' || password.length < 12 || password.length > 200) throw failure('Link inválido ou senha muito curta. Use pelo menos 12 caracteres.');
        const now = Date.now();
        const tokenHash = await digest(token);
        const salt = randomToken();
        const hash = await passwordHash(password, salt);
        const useMarker = randomToken();
        const changed = await db.batch([
          db.prepare('UPDATE password_resets SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING token_hash').bind(useMarker, tokenHash, now),
          db.prepare('INSERT INTO admin_credentials(username, salt, hash) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM password_resets WHERE token_hash = ? AND used_at = ?) ON CONFLICT(username) DO UPDATE SET salt = excluded.salt, hash = excluded.hash').bind('admin', salt, hash, tokenHash, useMarker),
          db.prepare('DELETE FROM admin_sessions WHERE EXISTS (SELECT 1 FROM password_resets WHERE token_hash = ? AND used_at = ?)').bind(tokenHash, useMarker),
        ]);
        if (!changed[0].results.length) throw failure('Link inválido ou expirado.', 400);
        return respond(200, { message: 'Senha redefinida. Entre com a nova senha.' });
      }
      if (url.pathname === '/api/admin/login' && request.method === 'POST') {
        const input = await parseBody(request);
        const now = Date.now();
        const ip = await digest(request.headers.get('CF-Connecting-IP') || 'unknown');
        const attempts = await db.prepare('INSERT INTO login_attempts(ip, attempts, expires_at) VALUES (?, 1, ?) ON CONFLICT(ip) DO UPDATE SET attempts = CASE WHEN expires_at <= ? THEN 1 ELSE attempts + 1 END, expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END RETURNING attempts').bind(ip, now + 900000, now, now).first();
        if (attempts.attempts > 5) throw failure('Muitas tentativas. Aguarde 15 minutos.', 429);
        const correct = await checkPassword(typeof input.password === 'string' ? input.password : '', env, db);
        if (input.username !== 'admin' || !correct) throw failure('Usuário ou senha incorretos.', 401);
        const token = randomToken();
        await db.batch([
          db.prepare('DELETE FROM login_attempts WHERE ip = ? OR expires_at < ?').bind(ip, now),
          db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').bind(now),
          db.prepare('INSERT INTO admin_sessions(token_hash, expires_at) VALUES (?, ?)').bind(await digest(token), now + 28800000),
        ]);
        return respond(200, { authenticated: true, access_token: token });
      }
      if (url.pathname.startsWith('/api/admin/')) {
        const token = request.headers.get('Authorization')?.match(/^Bearer ([a-zA-Z0-9_-]{43})$/)?.[1];
        const tokenHash = token ? await digest(token) : '';
        const session = tokenHash ? await db.prepare('SELECT expires_at FROM admin_sessions WHERE token_hash = ?').bind(tokenHash).first() : null;
        if (!session || session.expires_at <= Date.now()) throw failure('Entre com a senha da organização.', 401);
        if (url.pathname === '/api/admin/dashboard' && request.method === 'GET') return respond(200, await getDashboard(db));
        if (url.pathname === '/api/admin/logout' && request.method === 'POST') {
          await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(tokenHash).run();
          return respond(200, { authenticated: false });
        }
        if (url.pathname === '/api/admin/close' && request.method === 'POST') {
          await parseBody(request);
          await db.prepare('UPDATE elections SET is_open = 0, closed_at = coalesce(closed_at, ?) WHERE id = ?').bind(new Date().toISOString(), electionId).run();
          return respond(200, await getDashboard(db));
        }
      }
      return respond(404, { message: 'Rota não encontrada.' });
    } catch (error) {
      return respond(error.status || 500, { message: error.status ? error.message : 'Não foi possível concluir a solicitação.' });
    }
  },
};
