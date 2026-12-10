import { categories } from './categories.js';
import { config } from './config.js';
import { apiFetch } from './api-client.js';

const $ = (id) => document.getElementById(id);
const configured = config.apiEnabled === true;
const demo = config.demo === true;
function newBallotId() {
  // getRandomValues também funciona no HTTP da rede local dos celulares.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
const key = `${config.electionId}:${demo ? 'demo' : 'live'}:v1`;
let storageAvailable = true;
let sending = false;
let editing = false;
let votingOpen = null;
let ballotChallenge = null;
let state = { votes: categories.map(() => null), step: 0, id: newBallotId(), receipt: null };

const validVotes = (votes) => Array.isArray(votes) && votes.length === categories.length && votes.every((v, i) => v === null || (Number.isInteger(v) && v >= 0 && v < categories[i].nominees.length));
try {
  const saved = JSON.parse(localStorage.getItem(key));
  if (saved && validVotes(saved.votes) && /^[0-9a-f-]{36}$/i.test(saved.id)) {
    state = { ...state, ...saved, step: Number.isInteger(saved.step) ? Math.max(0, Math.min(saved.step, categories.length - 1)) : 0 };
  }
  localStorage.setItem(key, JSON.stringify(state));
} catch {
  storageAvailable = false;
}

function persist() {
  try { localStorage.setItem(key, JSON.stringify(state)); }
  catch { storageAvailable = false; storageWarning(); }
}

function storageWarning() {
  $('storage-note').hidden = storageAvailable;
  $('storage-note').textContent = demo
    ? 'O navegador não permite salvar seu progresso. Mantenha esta página aberta.'
    : 'Permita o armazenamento do site no navegador para enviar e guardar o comprovante da votação.';
}

function show(id, focus) {
  ['ballot', 'review', 'done', 'closed', 'connection'].forEach((name) => { $(name).hidden = name !== id; });
  if (focus) $(focus).focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function renderCategory(focus = true) {
  const category = categories[state.step];
  $('counter').textContent = `Categoria ${state.step + 1} de ${categories.length}`;
  $('category').textContent = category.name;
  $('fill').style.width = `${(state.step + 1) / categories.length * 100}%`;
  $('progress').setAttribute('aria-valuenow', state.step + 1);
  $('progress').setAttribute('aria-valuemax', categories.length);
  $('vote-error').textContent = '';
  $('choices').replaceChildren();
  category.nominees.forEach((name, index) => {
    const label = document.createElement('label');
    label.className = 'choice';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'candidate';
    input.value = String(index);
    input.checked = state.votes[state.step] === index;
    label.classList.toggle('selected', input.checked);
    const text = document.createElement('span');
    text.textContent = name;
    label.append(input, text);
    $('choices').append(label);
  });
  $('back').hidden = state.step === 0 && !editing;
  $('next').textContent = editing ? 'Voltar à revisão' : state.step === categories.length - 1 ? 'Revisar votos' : 'Continuar';
  persist();
  show('ballot', focus ? 'category' : null);
}

function renderReview() {
  editing = false;
  $('review-list').replaceChildren();
  categories.forEach((category, index) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.className = 'review-choice';
    button.type = 'button';
    const label = document.createElement('span');
    label.textContent = category.name;
    const value = document.createElement('strong');
    value.textContent = category.nominees[state.votes[index]] ?? 'Não selecionado';
    button.append(label, value);
    button.addEventListener('click', () => {
      if (sending) return;
      editing = true;
      state.step = index;
      renderCategory();
    });
    li.append(button);
    $('review-list').append(li);
  });
  $('send-error').textContent = '';
  show('review', 'review-heading');
}

function renderDone(focus = true) {
  $('done-heading').textContent = demo ? 'Demonstração concluída!' : 'Votos registrados!';
  $('done-message').textContent = demo
    ? 'Você experimentou todas as etapas. Nenhum voto oficial foi enviado ou contabilizado.'
    : votingOpen === false
      ? 'Seus votos foram registrados. A votação foi encerrada pela organização. Obrigado por participar!'
      : 'Obrigado por participar! Seus votos foram registrados. Você pode votar novamente quantas vezes quiser.';
  $('receipt').textContent = demo ? '' : `Comprovante: ${state.receipt}`;
  $('restart').hidden = !demo && votingOpen !== true;
  $('restart').textContent = demo ? 'Experimentar novamente' : 'Votar novamente';
  show('done', focus ? 'done-heading' : null);
}

$('choices').addEventListener('change', (event) => {
  state.votes[state.step] = Number(event.target.value);
  $('choices').querySelectorAll('label').forEach((label) => label.classList.toggle('selected', label.querySelector('input').checked));
  $('vote-error').textContent = '';
  persist();
});

$('ballot-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (state.votes[state.step] === null) {
    $('vote-error').textContent = 'Selecione um indicado para continuar.';
    $('choices').querySelector('input').focus();
    return;
  }
  if (editing || state.step === categories.length - 1) renderReview();
  else { state.step++; renderCategory(); }
});
$('back').addEventListener('click', () => {
  if (editing) renderReview();
  else if (state.step > 0) { state.step--; renderCategory(); }
});
$('edit').addEventListener('click', () => { state.step = categories.length - 1; renderCategory(); });

async function submit() {
  if (sending || state.receipt) return;
  const missing = state.votes.indexOf(null);
  if (missing !== -1) { state.step = missing; renderCategory(); return; }
  if (demo) { state.receipt = 'demo'; persist(); renderDone(); return; }
  if (!configured) { $('send-error').textContent = 'A votação ainda não foi liberada pela organização.'; return; }
  persist();
  if (!storageAvailable) { $('send-error').textContent = 'Permita o armazenamento do site antes de enviar.'; return; }
  sending = true;
  $('review').setAttribute('aria-busy', 'true');
  $('review').querySelectorAll('button').forEach((button) => { button.disabled = true; });
  $('confirm').textContent = 'Verificando envio…';
  $('send-error').textContent = '';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    if (!ballotChallenge || ballotChallenge.id !== state.id || ballotChallenge.expires_at <= Date.now()) {
      const challengeResponse = await apiFetch('/api/ballot-challenge', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_ballot_id: state.id }), signal: controller.signal,
      });
      const challengeResult = await challengeResponse.json();
      if (!challengeResponse.ok) throw new Error(challengeResult.message || 'Não foi possível validar o envio. Tente novamente.');
      ballotChallenge = { ...challengeResult, id: state.id };
    }
    const delay = ballotChallenge.ready_at - Date.now();
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    $('confirm').textContent = 'Enviando votos…';
    const response = await apiFetch('/api/ballots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_ballot_id: state.id, p_election_id: config.electionId, p_choices: state.votes, p_challenge: ballotChallenge.challenge }),
      signal: controller.signal,
    });
    const result = await response.json();
    if (!response.ok) {
      if (result.message?.includes('VOTING_CLOSED')) throw new Error('A votação foi encerrada pela organização.');
      if (result.message?.includes('BALLOT_ALREADY_SUBMITTED')) throw new Error('Esta rodada já foi registrada. Atualize a página para iniciar uma nova participação.');
      if (result.message?.includes('DESAFIO_')) ballotChallenge = null;
      throw new Error(result.message || 'Não foi possível registrar os votos. Tente novamente em alguns instantes.');
    }
    if (!result || result.receipt !== state.id || typeof result.submitted_at !== 'string') throw new Error('O serviço não confirmou o recebimento. Tente enviar novamente.');
    state.receipt = result.receipt;
    persist();
    renderDone();
  } catch (error) {
    $('send-error').textContent = error.name === 'AbortError' || error instanceof TypeError
      ? 'Não foi possível confirmar o envio. Verifique sua conexão e tente novamente. Uma nova tentativa não duplica os votos.'
      : error.message;
  } finally {
    clearTimeout(timeout);
    sending = false;
    $('review').removeAttribute('aria-busy');
    $('review').querySelectorAll('button').forEach((button) => { button.disabled = false; });
    $('confirm').textContent = 'Enviar votos';
  }
}
$('confirm').addEventListener('click', submit);
$('restart').addEventListener('click', async () => {
  if (sending || $('restart').disabled) return;
  $('restart').disabled = true;
  $('restart-error').textContent = '';
  if (!demo) {
    const open = await checkStatus();
    if (open !== true) {
      if (open === null) $('restart-error').textContent = 'Não foi possível verificar a votação. Confira a conexão e tente novamente.';
      $('restart').disabled = false;
      return;
    }
  }
  editing = false;
  state = { votes: categories.map(() => null), step: 0, id: newBallotId(), receipt: null };
  ballotChallenge = null;
  renderCategory();
  $('restart').disabled = false;
});
window.addEventListener('storage', (event) => {
  if (event.key !== key || !event.newValue) return;
  try {
    const saved = JSON.parse(event.newValue);
    if (saved.id === state.id && saved.receipt && !state.receipt) {
      state.receipt = saved.receipt;
      renderDone();
    }
  } catch { /* Ignore unrelated or incomplete storage changes. */ }
});

storageWarning();
if (demo) {
  $('mode').textContent = demo ? 'Votação · Demonstração' : 'Votação oficial';
  $('mode-note').textContent = demo
    ? 'Modo de demonstração: experimente as escolhas. Nenhum voto será enviado.'
    : 'Escolha seus destaques nas nove categorias. Suas escolhas ficam salvas neste navegador até o envio.';
  $('send-note').textContent = demo ? 'Esta demonstração não contabiliza votos oficiais.' : 'Após o envio, suas escolhas não poderão ser alteradas. Guarde seu comprovante.';
  if (state.receipt) renderDone(false);
  else renderCategory(false);
}

let statusTask = null;
let initialized = false;
async function checkStatus() {
  if (!configured || demo || sending) return null;
  if (statusTask) return statusTask;
  statusTask = fetchStatus();
  try { return await statusTask; }
  finally { statusTask = null; }
}
async function fetchStatus() {
  $('retry-status').disabled = true;
  try {
    const response = await apiFetch('/api/status', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    const status = await response.json();
    if (!response.ok || typeof status.is_open !== 'boolean' || status.election_id !== config.electionId) throw new Error('Status inválido');
    votingOpen = status.is_open;
    $('restart-error').textContent = '';
    $('mode').textContent = status.is_open ? 'Votação oficial' : 'Votação encerrada';
    $('mode-note').textContent = status.is_open
      ? 'Escolha seus destaques nas nove categorias. Você pode participar quantas vezes quiser.'
      : 'O recebimento de novos votos foi encerrado pela organização.';
    if (state.receipt) renderDone(false);
    else if (!status.is_open) show('closed', initialized ? 'closed-heading' : null);
    else if (!initialized || !$('connection').hidden || !$('closed').hidden) renderCategory(false);
    initialized = true;
    return status.is_open;
  } catch {
    if (!initialized) {
      $('mode').textContent = 'Conexão indisponível';
      $('mode-note').textContent = 'Não foi possível verificar se a votação está aberta.';
      show('connection');
    }
    return null;
  } finally {
    $('retry-status').disabled = false;
  }
}
$('retry-status').addEventListener('click', checkStatus);
if (configured && !demo) {
  $('mode').textContent = 'Consultando votação';
  checkStatus();
  setInterval(() => { if (!document.hidden && !state.receipt) checkStatus(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkStatus(); });
} else if (!demo) {
  $('mode').textContent = 'Votação em rede interna';
  $('mode-note').textContent = 'Para votar, abra o endereço da rede interna fornecido pela organização.';
}
