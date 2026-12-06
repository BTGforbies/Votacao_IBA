import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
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
let requests = [];
let browser;
let ws;
const errors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/__api') {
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
      res.end(`export const config = ${JSON.stringify({ demo: mode === 'demo', supabaseUrl: mode === 'live' ? 'https://test.supabase.co' : '', supabaseKey: mode === 'live' ? 'sb_publishable_test' : '', electionId: 'iba-test' })}`);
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
  await until(`document.readyState === 'complete' && document.getElementById('mode')?.textContent === ${JSON.stringify(mode === 'demo' ? 'Votação · Demonstração' : mode === 'live' ? 'Votação oficial' : 'Votação em preparação')}`);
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
  await command('Page.addScriptToEvaluateOnNewDocument', { source: `const originalFetch = window.fetch.bind(window); window.fetch = (url, options) => originalFetch(String(url).includes('/rest/v1/rpc/') ? '/__api' : url, options);` });
  await command('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
  await navigate();
  assert.equal(await evaluate(`document.getElementById('ballot').hidden`), true);
  console.log('OK: sem banco, votação fica em preparação.');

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
  assert.equal(await evaluate(`document.getElementById('restart').hidden`), true);
  console.log('OK: falhas, votação encerrada, confirmação inválida, reenvio estável, clique duplo e comprovante persistente.');

  await evaluate('localStorage.clear()');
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
