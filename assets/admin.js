import { categories } from './categories.js';
import { config } from './config.js';
import { apiFetch, setAdminToken } from './api-client.js';

const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat('pt-BR');
let authenticated = false;
let busy = false;
let closing = false;
let closed = false;

async function request(path, payload) {
  const response = await apiFetch(`/api/admin/${path}`, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: payload === undefined ? {} : { 'Content-Type': 'application/json' },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  });
  let result;
  try { result = await response.json(); } catch { throw new Error('O servidor não confirmou a solicitação. Tente novamente.'); }
  if (!response.ok) throw Object.assign(new Error(result.message || 'Não foi possível concluir a solicitação.'), { status: response.status });
  return result;
}

function signedOut() {
  setAdminToken('');
  authenticated = false;
  $('dashboard').hidden = true;
  $('login-panel').hidden = false;
  $('recovery-panel').hidden = true;
  $('reset-panel').hidden = true;
  $('logout').hidden = true;
  $('results').replaceChildren();
  $('close-dialog').close();
}

const resetToken = new URLSearchParams(location.hash.slice(1)).get('reset');
if (resetToken) {
  history.replaceState(null, '', location.pathname + location.search);
  $('login-panel').hidden = true;
  $('reset-panel').hidden = false;
}
$('show-recovery').addEventListener('click', () => {
  $('login-panel').hidden = true;
  $('recovery-panel').hidden = false;
  $('recovery-email').focus();
});
$('back-login').addEventListener('click', () => {
  $('recovery-panel').hidden = true;
  $('login-panel').hidden = false;
});
$('recovery-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  $('recovery-message').textContent = '';
  try { $('recovery-message').textContent = (await request('password-reset/request', { email: $('recovery-email').value.trim() })).message; }
  catch (error) { $('recovery-message').textContent = error.message; }
  finally { button.disabled = false; }
});
$('reset-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  button.disabled = true;
  $('reset-message').textContent = '';
  try {
    const result = await request('password-reset/confirm', { token: resetToken, password: $('new-password').value });
    $('new-password').value = '';
    $('reset-panel').hidden = true;
    $('login-panel').hidden = false;
    $('login-error').textContent = result.message;
  } catch (error) { $('reset-message').textContent = error.message; }
  finally { button.disabled = false; }
});

function render(data) {
  if (typeof data.is_open !== 'boolean' || !Number.isSafeInteger(data.total_ballots) || data.total_ballots < 0 || data.election_id !== config.electionId
    || !Array.isArray(data.results) || data.results.length !== categories.reduce((sum, c) => sum + c.nominees.length, 0)) throw new Error('Os resultados recebidos estão incompletos. Atualize novamente.');
  const seen = new Set();
  const totals = categories.map(() => 0);
  for (const row of data.results) {
    const id = `${row.category_index}:${row.nominee_index}`;
    if (!Number.isInteger(row.category_index) || !Number.isInteger(row.nominee_index) || !categories[row.category_index]?.nominees[row.nominee_index]
      || seen.has(id) || !Number.isSafeInteger(row.votes) || row.votes < 0) throw new Error('A contagem recebida é inválida. Atualize novamente.');
    seen.add(id);
    totals[row.category_index] += row.votes;
  }
  if (totals.some((total) => total !== data.total_ballots)) throw new Error('A contagem recebida está incompleta. Atualize novamente.');
  if (closed && data.is_open) return;
  closed = !data.is_open;
  $('election-status').textContent = data.is_open ? 'Votação aberta' : 'Votação encerrada · Resultado final';
  $('ballot-count').textContent = number.format(data.total_ballots);
  $('vote-count').textContent = number.format(data.total_ballots * categories.length);
  $('updated').textContent = `Atualizado às ${new Date().toLocaleTimeString('pt-BR')}`;
  $('results').replaceChildren();
  categories.forEach((category, categoryIndex) => {
    const rows = data.results.filter((row) => row.category_index === categoryIndex).sort((a, b) => b.votes - a.votes || a.nominee_index - b.nominee_index);
    const card = document.createElement('article');
    card.className = 'panel result-card';
    const title = document.createElement('h2');
    title.textContent = category.name;
    const lead = document.createElement('p');
    lead.className = 'leader';
    const leaders = rows.filter((row) => row.votes === rows[0].votes);
    lead.textContent = data.total_ballots === 0 ? 'Aguardando os primeiros votos.'
      : leaders.length > 1 ? `Empate em primeiro: ${leaders.map((row) => category.nominees[row.nominee_index]).join(' · ')} (${number.format(rows[0].votes)} votos cada)`
      : `${data.is_open ? 'Na liderança' : 'Primeiro lugar'}: ${category.nominees[rows[0].nominee_index]} · ${number.format(rows[0].votes)} ${rows[0].votes === 1 ? 'voto' : 'votos'}`;
    const list = document.createElement('ol');
    list.className = 'rank-list';
    for (const row of rows) {
      const li = document.createElement('li');
      li.className = 'rank-row';
      const meta = document.createElement('div');
      meta.className = 'rank-meta';
      const name = document.createElement('span');
      name.className = 'rank-name';
      const position = rows.filter((other) => other.votes > row.votes).length + 1;
      name.textContent = `${data.total_ballots ? `${position}º · ` : ''}${category.nominees[row.nominee_index]}`;
      const score = document.createElement('span');
      score.className = 'rank-score';
      score.textContent = `${number.format(row.votes)} ${row.votes === 1 ? 'voto' : 'votos'}`;
      meta.append(name, score);
      const progress = document.createElement('progress');
      progress.max = data.total_ballots || 1;
      progress.value = row.votes;
      progress.setAttribute('aria-label', `${category.nominees[row.nominee_index]}: ${row.votes} votos`);
      li.append(meta, progress);
      list.append(li);
    }
    card.append(title, lead, list);
    $('results').append(card);
  });
  authenticated = true;
  $('login-panel').hidden = true;
  $('dashboard').hidden = false;
  $('logout').hidden = false;
  $('close-voting').disabled = closed || closing;
}

async function refresh() {
  if (busy || closing || !config.apiEnabled) return;
  busy = true;
  $('refresh').disabled = true;
  try {
    render(await request('dashboard'));
    $('dashboard-error').textContent = '';
  } catch (error) {
    if (error.status === 401) {
      if (authenticated) $('login-error').textContent = 'Sua sessão terminou. Entre novamente.';
      signedOut();
    } else if (authenticated) $('dashboard-error').textContent = 'Não foi possível atualizar. Os números abaixo são da última consulta. Tente novamente.';
    else $('login-error').textContent = 'Não foi possível conectar ao servidor. Verifique se ele está ligado.';
  } finally { busy = false; $('refresh').disabled = false; }
}

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy || !config.apiEnabled) return;
  busy = true;
  $('login-button').disabled = true;
  $('login-error').textContent = '';
  try {
    const login = await request('login', { username: $('username').value.trim(), password: $('password').value });
    setAdminToken(login.access_token);
    $('password').value = '';
    closed = false;
    render(await request('dashboard'));
  } catch (error) {
    $('login-error').textContent = error.status ? error.message : 'Não foi possível conectar. Verifique sua rede e tente novamente.';
  } finally { busy = false; $('login-button').disabled = false; }
});
$('refresh').addEventListener('click', refresh);
$('logout').addEventListener('click', async () => {
  if (busy || closing) return;
  busy = true;
  try { await request('logout', {}); signedOut(); }
  catch { $('dashboard-error').textContent = 'Não foi possível sair. Tente novamente.'; }
  finally { busy = false; }
});
$('close-voting').addEventListener('click', () => {
  if (closed || closing) return;
  $('close-error').textContent = '';
  $('close-dialog').showModal();
});
$('cancel-close').addEventListener('click', () => { if (!closing) $('close-dialog').close(); });
$('close-dialog').addEventListener('cancel', (event) => { if (closing) event.preventDefault(); });
$('confirm-close').addEventListener('click', async () => {
  if (closing || closed) return;
  closing = true;
  $('confirm-close').disabled = true;
  $('cancel-close').disabled = true;
  $('close-voting').disabled = true;
  $('close-error').textContent = '';
  try {
    const result = await request('close', {});
    if (result.is_open !== false) throw new Error('O servidor não confirmou o encerramento. Consulte o status antes de tentar novamente.');
    render(result);
    $('close-dialog').close();
  } catch (error) {
    if (error.status === 401) { signedOut(); $('login-error').textContent = 'Entre novamente para encerrar a votação.'; }
    else $('close-error').textContent = error.message || 'Não foi possível confirmar o encerramento. Tente novamente.';
  } finally {
    closing = false;
    $('confirm-close').disabled = false;
    $('cancel-close').disabled = false;
    $('close-voting').disabled = closed;
  }
});
if (!config.apiEnabled) {
  $('setup-note').hidden = false;
  $('login-button').disabled = true;
  $('username').disabled = true;
  $('password').disabled = true;
} else {
  if (!resetToken) refresh();
  setInterval(() => { if (authenticated && !document.hidden) refresh(); }, 5000);
  document.addEventListener('visibilitychange', () => { if (authenticated && !document.hidden) refresh(); });
}
