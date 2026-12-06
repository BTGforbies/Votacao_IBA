import { categories } from './categories.js';
import { config } from './config.js';

const $ = (id) => document.getElementById(id);
const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(config.supabaseUrl) && Boolean(config.supabaseKey);
const demo = config.demo === true;
const key = `${config.electionId}:${demo ? 'demo' : 'live'}:v1`;
let storageAvailable = true;
let sending = false;
let editing = false;
let state = { votes: categories.map(() => null), step: 0, id: crypto.randomUUID(), receipt: null };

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
  ['ballot', 'review', 'done'].forEach((name) => { $(name).hidden = name !== id; });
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
    : 'Obrigado por participar! Sua votação já foi recebida e não pode ser alterada neste navegador.';
  $('receipt').textContent = demo ? '' : `Comprovante: ${state.receipt}`;
  $('restart').hidden = !demo;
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
  $('confirm').textContent = 'Enviando votos…';
  $('send-error').textContent = '';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(`${config.supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc/submit_iba_ballot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: config.supabaseKey },
      body: JSON.stringify({ p_ballot_id: state.id, p_election_id: config.electionId, p_choices: state.votes }),
      signal: controller.signal,
    });
    const result = await response.json();
    if (!response.ok) {
      if (result.message?.includes('VOTING_CLOSED')) throw new Error('A votação foi encerrada pela organização.');
      if (result.message?.includes('BALLOT_ALREADY_SUBMITTED')) throw new Error('Este navegador já enviou uma votação. As escolhas anteriores foram mantidas.');
      throw new Error('Não foi possível registrar os votos. Tente novamente em alguns instantes.');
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
$('restart').addEventListener('click', () => {
  if (!demo) return;
  state = { votes: categories.map(() => null), step: 0, id: crypto.randomUUID(), receipt: null };
  renderCategory();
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
if (demo || configured) {
  $('mode').textContent = demo ? 'Votação · Demonstração' : 'Votação oficial';
  $('mode-note').textContent = demo
    ? 'Modo de demonstração: experimente as escolhas. Nenhum voto será enviado.'
    : 'Escolha seus destaques nas nove categorias. Suas escolhas ficam salvas neste navegador até o envio.';
  $('send-note').textContent = demo ? 'Esta demonstração não contabiliza votos oficiais.' : 'Após o envio, suas escolhas não poderão ser alteradas. Guarde seu comprovante.';
  if (state.receipt) renderDone(false);
  else renderCategory(false);
}
