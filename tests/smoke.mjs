import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { resolve, extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const browserPath = process.env.BROWSER_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(existsSync);
assert.ok(browserPath, 'Chrome/Chromium não encontrado. Defina BROWSER_PATH.');

let mode = 'preparation';
let apiMode = 'success';
let statusFails = false;
let requests = [];
let mockOpen = true;
let mockBallots = 0;
let mockTie = false;
let closeFails = false;
let remoteBearerUsed = false;
let browser;
let ws;
const errors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' http://localhost:*; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'");
  if (req.headers.origin) {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  }
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/api/status') {
      res.setHeader('Content-Type', 'application/json');
      if (statusFails) { res.writeHead(503).end(JSON.stringify({ message: 'Unavailable' })); return; }
      res.end(JSON.stringify({ election_id: 'iba-test', is_open: mockOpen, closed_at: mockOpen ? null : new Date().toISOString() }));
      return;
    }
    if (path.startsWith('/api/admin/')) {
      res.setHeader('Content-Type', 'application/json');
      if (path === '/api/admin/password-reset/confirm') {
        let body = ''; for await (const part of req) body += part;
        const input = JSON.parse(body);
        if (input.code !== 'test-only-recovery-code' || input.password.length < 12) { res.writeHead(401).end(JSON.stringify({ message: 'Código inválido ou já utilizado.' })); return; }
        res.end(JSON.stringify({ message: 'Senha redefinida. Entre com a nova senha.' })); return;
      }
      if (path === '/api/admin/login') {
        let body = ''; for await (const part of req) body += part;
        const input = JSON.parse(body);
        if (input.username !== 'admin' || input.password !== 'test-password') { res.writeHead(401).end(JSON.stringify({ message: 'Usuário ou senha incorretos.' })); return; }
        if (mode !== 'cloud') res.setHeader('Set-Cookie', 'iba_session=test-session; HttpOnly; SameSite=Strict; Path=/');
        res.end(JSON.stringify({ authenticated: true, ...(mode === 'cloud' ? { access_token: 'cloud-session-test' } : {}) })); return;
      }
      const remoteAuth = mode === 'cloud' && req.headers.authorization === 'Bearer cloud-session-test';
      if (remoteAuth) { remoteBearerUsed = true; assert.equal(req.headers.cookie, undefined); }
      if (!remoteAuth && !req.headers.cookie?.includes('iba_session=test-session')) { res.writeHead(401).end(JSON.stringify({ message: 'Entre novamente.' })); return; }
      if (path === '/api/admin/logout') {
        res.setHeader('Set-Cookie', 'iba_session=; Max-Age=0; Path=/');
        res.end(JSON.stringify({ authenticated: false })); return;
      }
      if (path === '/api/admin/close') {
        if (closeFails) { res.writeHead(503).end(JSON.stringify({ message: 'Não foi possível encerrar. Tente novamente.' })); return; }
        mockOpen = false;
      }
      res.end(JSON.stringify({ election_id: 'iba-test', is_open: mockOpen, closed_at: mockOpen ? null : new Date().toISOString(), total_ballots: mockBallots,
        results: Array.from({ length: 36 }, (_, index) => ({ category_index: Math.floor(index / 4), nominee_index: index % 4, votes: index % 4 === 0 ? mockBallots - (mockTie ? mockBallots / 2 : 0) : index % 4 === 1 && mockTie ? mockBallots / 2 : 0 })) }));
      return;
    }
    if (path === '/api/ballot-challenge') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ challenge: 'test-challenge', ready_at: Date.now(), expires_at: Date.now() + 900000 }));
      return;
    }
    if (path === '/api/ballots') {
      let body = '';
      for await (const part of req) body += part;
      const ballot = JSON.parse(body);
      requests.push(ballot);
      await sleep(150);
      res.setHeader('Content-Type', 'application/json');
      res.statusCode = apiMode === 'error' ? 503 : apiMode === 'closed' ? 400 : 200;
      res.end(JSON.stringify(apiMode === 'error' ? { message: 'Unavailable' }
        : apiMode === 'closed' ? { message: 'VOTING_CLOSED' }
        : apiMode === 'malformed' ? { receipt: 'wrong' }
        : { receipt: ballot.p_ballot_id, submitted_at: new Date().toISOString() }));
      return;
    }
    if (path === '/assets/config.js') {
      res.setHeader('Content-Type', 'text/javascript');
      res.end(`export const config = ${JSON.stringify({ demo: mode === 'demo', apiEnabled: mode === 'live' || mode === 'cloud', ...(mode === 'cloud' ? { apiBase: `http://localhost:${server.address().port}` } : {}), electionId: 'iba-test' })}`);
      return;
    }
    const file = resolve(root, '.' + decodeURIComponent(path === '/' ? '/index.html' : path));
    if (!file.startsWith(root + '/') && !file.startsWith(root + '\\')) { res.writeHead(403).end(); return; }
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
    res.setHeader('Content-Type', types[extname(file)] || 'text/plain');
    res.end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});

await mkdir(join(root, '.qa'), { recursive: true });
const profile = await mkdtemp(join(root, '.qa', 'browser-'));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
let nextId = 0;
const pending = new Map();
function command(method, params = {}) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ': ' + result.exceptionDetails.exception?.description);
  return result.result.value;
}
async function until(expression) {
  for (let i = 0; i < 150; i++) {
    if (await evaluate(expression)) return;
    await sleep(50);
  }
  throw new Error(`Condição não atingida: ${expression}`);
}
const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
async function navigate() {
  await command('Page.navigate', { url: origin + '/?mode=' + mode });
  await until(`document.readyState === 'complete' && document.getElementById('mode')?.textContent === ${JSON.stringify(mode === 'demo' ? 'Votação · Demonstração' : mode === 'live' || mode === 'cloud' ? mockOpen ? 'Votação oficial' : 'Votação encerrada' : 'Votação em rede interna')}`);
}
async function fillBallot() {
  for (let i = 0; i < 9; i++) {
    await click(`#choices input[value="${i % 4}"]`);
    await click('#next');
  }
  assert.equal(await evaluate(`document.getElementById('review').hidden`), false);
}

try {
  browser = spawn(browserPath, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', windowsHide: true });
  let port;
  for (let i = 0; i < 150; i++) {
    try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; }
    catch { await sleep(100); }
  }
  assert.ok(port, 'O navegador não iniciou.');
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, reject) => { ws.onopen = r; ws.onerror = reject; });
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
    const waiter = pending.get(message.id);
    if (waiter) {
      clearTimeout(waiter.timer);
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    }
  };
  await command('Runtime.enable');
  await command('Page.enable');
  await command('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(crypto, 'randomUUID', { value: undefined });` });
  await command('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
  await navigate();
  assert.equal(await evaluate(`document.getElementById('ballot').hidden`), true);
  console.log('OK: cópia estática informa o uso da rede interna.');

  mode = 'demo';
  await navigate();
  await click('#next');
  assert.match(await evaluate(`document.getElementById('vote-error').textContent`), /Selecione/);
  await click('#choices input[value="2"]');
  await click('#next');
  await command('Page.reload', { ignoreCache: true });
  await until(`document.getElementById('counter')?.textContent === 'Categoria 2 de 9'`);
  await click('#back');
  assert.equal(await evaluate(`document.querySelector('#choices input:checked').value`), '2');
  await fillBallot();
  assert.equal(await evaluate(`document.querySelectorAll('#review-list li').length`), 9);
  await click('.review-choice');
  await click('#choices input[value="3"]');
  await click('#next');
  assert.match(await evaluate(`document.querySelector('#review-list strong').textContent`), /Israel Pedrosa/);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await click('#confirm');
  await until(`!document.getElementById('done').hidden`);
  assert.match(await evaluate(`document.getElementById('done-message').textContent`), /Nenhum voto oficial/);
  assert.equal(requests.length, 0);
  await click('#restart');
  assert.equal(await evaluate(`document.querySelector('#choices input:checked')`), null);
  console.log('OK: seleção obrigatória, progresso, revisão, edição, celular e demonstração.');

  mode = 'live';
  await navigate();
  await fillBallot();
  apiMode = 'error';
  await click('#confirm');
  await until(`document.getElementById('send-error').textContent.length > 0`);
  assert.equal(await evaluate(`document.getElementById('done').hidden`), true);
  apiMode = 'closed';
  await click('#confirm');
  await until(`document.getElementById('send-error').textContent.includes('encerrada')`);
  apiMode = 'malformed';
  await click('#confirm');
  await until(`document.getElementById('send-error').textContent.includes('não confirmou')`);
  apiMode = 'success';
  const before = requests.length;
  await evaluate(`document.getElementById('confirm').click(); document.getElementById('confirm').click();`);
  await until(`!document.getElementById('done').hidden`);
  assert.equal(requests.length, before + 1);
  assert.ok(requests.every((r) => r.p_ballot_id === requests[0].p_ballot_id));
  assert.deepEqual(requests.at(-1).p_choices, [0,1,2,3,0,1,2,3,0]);
  const receipt = await evaluate(`document.getElementById('receipt').textContent`);
  assert.match(receipt, new RegExp(requests[0].p_ballot_id));
  await command('Page.reload', { ignoreCache: true });
  await until(`!document.getElementById('done')?.hidden`);
  assert.equal(await evaluate(`document.getElementById('receipt').textContent`), receipt);
  assert.equal(await evaluate(`document.getElementById('restart').hidden`), false);
  const firstRoundId = requests.at(-1).p_ballot_id;
  const firstRoundChoices = requests.at(-1).p_choices;
  const beforeRestart = requests.length;
  statusFails = true;
  await click('#restart');
  await until(`document.getElementById('restart-error').textContent.length > 0`);
  assert.equal(await evaluate(`document.getElementById('done').hidden`), false);
  assert.equal(requests.length, beforeRestart);
  statusFails = false;
  await click('#restart');
  await until(`!document.getElementById('ballot').hidden`);
  assert.equal(await evaluate(`document.querySelector('#choices input:checked')`), null);
  await fillBallot();
  await click('#confirm');
  await until(`!document.getElementById('done').hidden`);
  assert.notEqual(requests.at(-1).p_ballot_id, firstRoundId);
  assert.deepEqual(requests.at(-1).p_choices, firstRoundChoices);
  assert.equal(requests.length, beforeRestart + 1);
  mockOpen = false;
  await click('#restart');
  await until(`document.getElementById('restart').hidden`);
  assert.equal(await evaluate(`document.getElementById('done').hidden`), false);
  assert.equal(requests.length, beforeRestart + 1);
  mockOpen = true;
  console.log('OK: várias rodadas no mesmo navegador, novo comprovante, escolhas limpas, falha de conexão e encerramento respeitado.');
  console.log('OK: falhas, votação encerrada, confirmação inválida, reenvio estável, clique duplo e comprovante persistente.');

  await evaluate('localStorage.clear()');
  await command('Page.navigate', { url: origin + '/admin.html' });
  await until(`document.readyState === 'complete' && document.getElementById('login-button') && !document.getElementById('login-button').disabled`);
  await evaluate(`document.getElementById('password').value='wrong'; document.getElementById('login-button').click();`);
  await until(`document.getElementById('login-error').textContent.includes('incorretos')`);
  await evaluate(`document.getElementById('password').value='test-password'; document.getElementById('login-button').click();`);
  await until(`!document.getElementById('dashboard').hidden`);
  assert.equal(await evaluate(`document.querySelectorAll('.result-card').length`), 9);
  assert.equal(await evaluate(`document.querySelectorAll('.rank-row').length`), 36);
  assert.match(await evaluate(`document.querySelector('.leader').textContent`), /Aguardando/);
  mockBallots = 4;
  await click('#refresh');
  await until(`document.getElementById('ballot-count').textContent==='4'`);
  assert.equal(await evaluate(`document.getElementById('vote-count').textContent`), '36');
  assert.match(await evaluate(`document.querySelector('.leader').textContent`), /Gladys Alencar.*4 votos/);
  mockTie = true;
  await click('#refresh');
  await until(`document.querySelector('.leader').textContent.includes('Empate')`);
  assert.equal(await evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
  await click('#close-voting');
  await click('#cancel-close');
  assert.equal(mockOpen, true);
  await click('#close-voting');
  closeFails = true;
  await click('#confirm-close');
  await until(`document.getElementById('close-error').textContent.length > 0`);
  assert.equal(mockOpen, true);
  closeFails = false;
  await click('#confirm-close');
  await until(`document.getElementById('election-status').textContent.includes('Resultado final')`);
  assert.equal(await evaluate(`document.getElementById('close-voting').disabled`), true);
  const screenshot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  await writeFile(join(root, '.qa', 'admin-preview.png'), Buffer.from(screenshot.data, 'base64'));
  await click('#logout');
  await until(`!document.getElementById('login-panel').hidden`);
  await navigate();
  assert.equal(await evaluate(`document.getElementById('closed').hidden`), false);
  console.log('OK: login, painel, zeros, liderança, empate, celular, confirmação, falha de encerramento, resultado final e saída.');

  mockOpen = true;
  mode = 'cloud';
  await navigate();
  await fillBallot();
  await click('#confirm');
  await until(`!document.getElementById('done').hidden`);
  await command('Page.navigate', { url: origin + '/admin.html' });
  await until(`document.readyState === 'complete' && document.getElementById('login-button') && !document.getElementById('login-button').disabled`);
  await click('#show-recovery');
  await evaluate(`document.getElementById('recovery-code').value='wrong'; document.getElementById('recovery-password').value='new-test-password-123'; document.querySelector('#recovery-form button[type=submit]').click();`);
  await until(`document.getElementById('recovery-message').textContent.includes('inválido')`);
  await evaluate(`document.getElementById('recovery-code').value='test-only-recovery-code'; document.querySelector('#recovery-form button[type=submit]').click();`);
  await until(`!document.getElementById('login-panel').hidden`);
  assert.match(await evaluate(`document.getElementById('login-error').textContent`), /Senha redefinida/);
  await evaluate(`document.getElementById('password').value='test-password'; document.getElementById('login-button').click();`);
  await until(`!document.getElementById('dashboard').hidden`);
  assert.equal(remoteBearerUsed, true);
  await click('#logout');
  await until(`!document.getElementById('login-panel').hidden`);
  console.log('OK: API em outra origem, preflight CORS, votos online e painel com token sem cookies de terceiros.');
  await evaluate('localStorage.clear()');
  mode = 'live';
  await command('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage blocked'); } });` });
  await navigate();
  await fillBallot();
  const count = requests.length;
  await click('#confirm');
  assert.match(await evaluate(`document.getElementById('send-error').textContent`), /armazenamento/);
  assert.equal(requests.length, count);
  assert.equal(errors.length, 0, JSON.stringify(errors));
  console.log('OK: armazenamento indisponível tratado, sem exceções JavaScript.');
  console.log('Todos os testes de navegador passaram.');
} finally {
  if (ws) ws.close();
  if (browser) {
    const stopped = new Promise((r) => browser.once('exit', r));
    browser.kill();
    await Promise.race([stopped, sleep(3000)]);
  }
  await new Promise((r) => server.close(r));
  try { await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Chrome may briefly retain cache files on Windows. */ }
}
