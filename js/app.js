import * as m from './model.js';
import { GitHubStore, parseRepo, syncOnce } from './sync.js';

const KEY_STATE = 'pointage.etat';
const KEY_LINK = 'pointage.github';
const FORGOTTEN = 10 * 3600000;

const $ = (selector, root = document) => root.querySelector(selector);

// Crée un élément. Les textes passent toujours par des nœuds texte, jamais par du HTML.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k === 'on') el.addEventListener('click', v);
    else if (k === 'color') el.style.setProperty('--c', v);
    else if (k === 'key') el.dataset.key = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

/* ---------- État local ---------- */

function readLocal() {
  const text = localStorage.getItem(KEY_STATE);
  if (!text) return null;
  try { return m.parseState(text); } catch {
    localStorage.setItem(`${KEY_STATE}.abime`, text); // on garde une copie, au cas où
    return null;
  }
}

let state = readLocal() ?? m.initialState();
let link = JSON.parse(localStorage.getItem(KEY_LINK) ?? 'null');
let week = m.startOfWeek(Date.now());
let day = m.startOfDay(Date.now());
let today = day;
let saveFailed = false;

function adopt(next) {
  // Un autre onglet a pu écrire entre-temps : on fusionne au lieu d'écraser.
  const stored = readLocal();
  state = stored ? m.merge(next, stored) : next;
  try {
    localStorage.setItem(KEY_STATE, m.serialize(state));
    saveFailed = false;
  } catch {
    saveFailed = true;
  }
}

function change(next) {
  if (next === state) return;
  adopt(next);
  render();
  sync();
}

const project = (id) => state.projects.find((p) => p.id === id) ?? { id, name: 'Projet inconnu', color: '#475569', archived: true };

/* ---------- Synchronisation ---------- */

let status = { code: link ? 'busy' : 'none' };
let syncing = false;
let again = false;

const STATUS = {
  none: 'Connecter GitHub',
  busy: 'Envoi…',
  ok: 'Enregistré sur GitHub',
  offline: 'Hors connexion',
};

function setStatus(next) {
  status = next;
  const text = STATUS[next.code] ?? 'Non envoyé, voir pourquoi';
  if ($('#sync-text').textContent !== text) $('#sync-text').textContent = text;
  renderNotice();
}

async function sync() {
  if (!link) return setStatus({ code: 'none' });
  if (syncing) { again = true; return undefined; }
  syncing = true;
  const used = link;
  try {
    do {
      again = false;
      setStatus({ code: 'busy' });
      const merged = await syncOnce(new GitHubStore(used), () => state);
      if (link !== used) break;
      const before = m.serialize(state);
      adopt(m.merge(state, merged));
      if (m.serialize(state) !== before) render();
      if (m.serialize(state) !== m.serialize(merged)) again = true;
    } while (again);
    if (link === used) setStatus({ code: 'ok' });
  } catch (error) {
    if (link === used) setStatus({ code: error.code ?? 'server', message: error.message });
  } finally {
    syncing = false;
    if (link !== used) sync();
  }
  return undefined;
}

// Inutile d'insister toutes les minutes avec une clé refusée.
const poll = () => { if (!document.hidden && link && status.code !== 'auth') sync(); };

/* ---------- Affichage ---------- */

let live = []; // fonctions rappelées chaque seconde
const liveText = (el, text) => {
  const update = (now) => { const t = text(now); if (el.textContent !== t) el.textContent = t; };
  update(Date.now());
  live.push(update);
  return el;
};

const time = (ts) => new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const date = (ts, options) => new Date(ts).toLocaleDateString('fr-FR', options);
const capital = (s) => s[0].toUpperCase() + s.slice(1);

function render() {
  const key = document.activeElement?.dataset.key;
  live = [];
  renderNow();
  renderNotice();
  renderProjects();
  renderWeek();
  renderDay();
  if (key) $(`[data-key="${CSS.escape(key)}"]`)?.focus();
}

function renderNotice() {
  const box = $('#notice');
  const open = h('button', { type: 'button', key: 'notice', on: openSettings }, link ? 'Ouvrir les réglages' : 'Connecter GitHub');
  let content = null;
  if (saveFailed) content = ['Ce navigateur refuse d’enregistrer tes heures : le stockage est plein ou bloqué. ', !link && open];
  else if (!link) content = ['Tes heures sont enregistrées sur cet appareil seulement. ', open];
  else if (status.message && status.code !== 'offline') content = [`${status.message} `, open];
  box.hidden = !content;
  box.replaceChildren(...(content ?? []).filter(Boolean));
}

function renderNow() {
  const s = m.running(state);
  const band = $('#band');
  const todayTotal = (now) => m.formatDuration(m.sum(m.totals(state, m.startOfDay(now), m.addDays(now, 1), now)));
  if (!s) {
    band.style.removeProperty('--c');
    $('#now').replaceChildren(h('div', {},
      h('p', { class: 'now-name' }, 'Aucun chrono en cours'),
      liveText(h('p', { class: 'clock' }), todayTotal),
      h('p', { class: 'now-info' }, 'pointés aujourd’hui')));
    document.title = 'Pointage';
    return;
  }
  const p = project(s.projectId);
  band.style.setProperty('--c', p.color);
  const sameDay = m.startOfDay(s.start) === today;
  const since = sameDay ? time(s.start) : `${date(s.start, { weekday: 'long', day: 'numeric', month: 'long' })} à ${time(s.start)}`;
  const late = h('p', { class: 'late' }, 'Ce chrono tourne depuis plus de 10 h. Oublié ? ',
    h('button', { type: 'button', key: 'late', on: () => openSession(s) }, 'Corriger la fin'));
  $('#now').replaceChildren(
    h('div', {},
      h('p', { class: 'now-name' }, p.name),
      liveText(h('p', { class: 'clock', role: 'timer' }), (now) => m.formatClock(now - s.start)),
      liveText(h('p', { class: 'now-info' }), (now) => `Depuis ${since}. Aujourd’hui, tous projets : ${todayTotal(now)}`)),
    h('button', { type: 'button', class: 'stop', key: 'stop', on: () => change(m.stopRunning(state, Date.now())) }, 'Arrêter'),
    late);
  const update = (now) => {
    late.hidden = now - s.start < FORGOTTEN;
    document.title = `${m.formatShort(now - s.start)} · ${p.name}`;
  };
  update(Date.now());
  live.push(update);
}

function renderProjects() {
  const current = m.running(state)?.projectId;
  const spent = (p, from, to, now) => m.formatDuration(m.totals(state, from, to, now)[p.id] ?? 0);
  const info = (p) => h('p', { class: 'row-info' },
    liveText(h('span'), (now) => `Semaine ${spent(p, m.startOfWeek(now), m.addDays(m.startOfWeek(now), 7), now)}`), ' ',
    liveText(h('span'), (now) => `Total ${spent(p, 0, Infinity, now)}`));
  const row = (p) => h('li', { class: 'row', color: p.color },
    h('span', { class: 'dot' }),
    h('div', { class: 'row-main' },
      h('p', { class: 'row-name' }, p.name),
      info(p)),
    h('button', { type: 'button', class: 'plain', key: `edit-${p.id}`, 'aria-label': `Modifier ${p.name}`, on: () => openProject(p) }, 'Modifier'),
    !p.archived && (p.id === current
      ? h('button', { type: 'button', class: 'go on', key: `go-${p.id}`, 'aria-label': `Arrêter ${p.name}`, on: () => change(m.stopRunning(state, Date.now())) }, 'Arrêter')
      : h('button', { type: 'button', class: 'go', key: `go-${p.id}`, 'aria-label': `Démarrer ${p.name}`, on: () => change(m.startProject(state, p.id, Date.now())) }, 'Démarrer')));
  const active = state.projects.filter((p) => !p.archived);
  const archived = state.projects.filter((p) => p.archived);
  const wasOpen = $('#projects details')?.open;
  $('#projects').replaceChildren(
    active.length
      ? h('ul', { class: 'card' }, active.map(row))
      : h('p', { class: 'card empty' }, 'Aucun projet actif. Crée un projet pour commencer à pointer.'),
    ...(archived.length ? [h('details', { open: wasOpen },
      h('summary', {}, `Projets archivés (${archived.length})`),
      h('ul', { class: 'card' }, archived.map(row)))] : []));
}

function renderWeek() {
  const days = Array.from({ length: 7 }, (_, i) => m.addDays(week, i));
  const end = m.addDays(week, 7);
  const thisWeek = week === m.startOfWeek(today);
  const range = `${date(week, { day: 'numeric', month: 'short' })} au ${date(days[6], { day: 'numeric', month: 'short', year: 'numeric' })}`;
  $('#h-week').textContent = thisWeek ? 'Cette semaine' : `Semaine du ${range}`;
  $('#week-next').disabled = thisWeek;
  $('#week-now').disabled = thisWeek && day === today;

  const here = m.totals(state, week, end, Date.now());
  const currentId = thisWeek ? m.running(state)?.projectId : undefined;
  const rows = state.projects.filter((p) => here[p.id] || p.id === currentId);
  for (const id of Object.keys(here)) if (!rows.some((p) => p.id === id)) rows.push(project(id));

  const cell = (get, props = {}) => {
    const el = liveText(h('td', props), (now) => { const ms = get(now); return ms ? m.formatShort(ms) : '–'; });
    const update = () => el.classList.toggle('zero', el.textContent === '–');
    update();
    live.push(update);
    return el;
  };
  const sel = (d) => (d === day ? 'sel' : undefined);

  $('#week').replaceChildren(h('div', { class: 'card' }, h('table', {},
    h('thead', {}, h('tr', {},
      h('th', { scope: 'col' }, 'Projet'),
      days.map((d) => h('th', { scope: 'col', class: sel(d) },
        h('button', { type: 'button', key: `day-${d}`, 'aria-pressed': String(d === day), 'aria-label': `Voir le ${date(d, { weekday: 'long', day: 'numeric', month: 'long' })}`, on: () => { day = d; render(); } },
          date(d, { weekday: 'short' }).replace('.', ''), h('b', {}, String(new Date(d).getDate()))))),
      h('th', { scope: 'col' }, 'Total'))),
    h('tbody', {}, rows.map((p) => h('tr', { color: p.color },
      h('th', { scope: 'row', title: p.name }, h('span', { class: 'cell-name' }, h('span', { class: 'dot' }), h('span', {}, p.name))),
      days.map((d) => cell((now) => m.totals(state, d, m.addDays(d, 1), now)[p.id], { class: sel(d) })),
      cell((now) => m.totals(state, week, end, now)[p.id])))),
    h('tfoot', {}, h('tr', {},
      h('th', { scope: 'row' }, 'Total'),
      days.map((d) => cell((now) => m.sum(m.totals(state, d, m.addDays(d, 1), now)), { class: sel(d) })),
      cell((now) => m.sum(m.totals(state, week, end, now))))))));
}

function renderDay() {
  $('#h-day').textContent = capital(date(day, { weekday: 'long', day: 'numeric', month: 'long' }));
  $('#add-session').disabled = day > today || !state.projects.length;
  const next = m.addDays(day, 1);
  const list = m.daySessions(state, day, Date.now());
  if (!list.length) {
    $('#day').replaceChildren(h('p', { class: 'card empty' }, day > today ? 'Ce jour n’est pas encore arrivé.' : 'Aucune session ce jour-là.'));
    return;
  }
  $('#day').replaceChildren(h('ul', { class: 'card' }, list.map(({ session: s }) => {
    const p = project(s.projectId);
    const from = s.start < day ? (s.end === null ? 'Depuis la veille' : 'De la veille') : s.end === null ? `Depuis ${time(s.start)}` : `De ${time(s.start)}`;
    const to = s.end === null ? ', en cours' : s.end > next ? ' au lendemain' : ` à ${time(s.end)}`;
    const label = from + to;
    return h('li', { class: 'row', color: p.color },
      h('span', { class: 'dot' }),
      h('div', { class: 'row-main' },
        h('p', { class: 'row-name' }, p.name),
        h('p', { class: 'row-info' }, label)),
      liveText(h('span', { class: 'row-ms' }), (now) => m.formatDuration(m.totals({ sessions: [s] }, day, next, now)[s.projectId] ?? 0)),
      h('button', { type: 'button', class: 'plain', key: `session-${s.id}`, 'aria-label': `Modifier la session ${p.name}, ${label}`, on: () => openSession(s) }, 'Modifier'));
  })));
}

/* ---------- Fenêtres ---------- */

const two = (n) => String(n).padStart(2, '0');
function toInput(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}
// Champ non touché : on garde l'heure d'origine à la seconde près.
const fromInput = (value, original) => (original && value === toInput(original) ? original : new Date(value).getTime());

function setupDialog(id, onSubmit) {
  const dialog = $(id);
  const form = $('form', dialog);
  $('[data-close]', dialog).addEventListener('click', () => dialog.close());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    $('.error', dialog).textContent = '';
    const button = $('[type=submit]', form);
    button.disabled = true;
    try {
      await onSubmit(form.elements);
      dialog.close();
    } catch (error) {
      $('.error', dialog).textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  return dialog;
}
function show(dialog) {
  $('.error', dialog).textContent = '';
  dialog.showModal();
}

let editedSession = null;
const sessionDialog = setupDialog('#session-dialog', ({ project: select, start, end }) => {
  const now = Date.now();
  const open = editedSession?.end === null;
  if (!start.value) throw new Error('Indique une heure de début.');
  if (!end.value && !open) throw new Error('Indique une heure de fin.');
  const candidate = {
    id: editedSession?.id,
    projectId: select.value,
    start: fromInput(start.value, editedSession?.start),
    end: end.value ? fromInput(end.value, editedSession?.end) : null,
  };
  if (candidate.start > now || candidate.end > now) throw new Error('Cette heure n’est pas encore passée.');
  if (candidate.end !== null && candidate.end < candidate.start) throw new Error('La fin doit être après le début.');
  const other = m.findOverlap(state, candidate, now);
  if (other) {
    const until = other.end === null ? 'en cours' : `${time(other.start)} à ${time(other.end)}`;
    throw new Error(`Ces heures chevauchent une session ${project(other.projectId).name} du ${date(other.start, { day: 'numeric', month: 'long' })} (${until}).`);
  }
  change(m.saveSession(state, candidate, now));
});
$('[data-delete]', sessionDialog).addEventListener('click', () => {
  const p = project(editedSession.projectId);
  if (!window.confirm(`Supprimer cette session ${p.name} ?`)) return;
  sessionDialog.close();
  change(m.deleteSession(state, editedSession.id, Date.now()));
});

function openSession(session) {
  editedSession = session;
  const { project: select, start, end } = $('form', sessionDialog).elements;
  const choices = state.projects.filter((p) => !p.archived || p.id === session?.projectId);
  if (session && !choices.some((p) => p.id === session.projectId)) choices.push(project(session.projectId));
  select.replaceChildren(...choices.map((p) => h('option', { value: p.id }, p.name)));
  if (session) select.value = session.projectId;
  start.value = session ? toInput(session.start) : `${toInput(day).slice(0, 10)}T09:00`;
  end.value = session ? (session.end === null ? '' : toInput(session.end)) : `${toInput(day).slice(0, 10)}T10:00`;
  $('#session-title').textContent = session ? 'Modifier la session' : 'Ajouter une session';
  $('[data-running]', sessionDialog).hidden = session?.end !== null;
  $('[data-delete]', sessionDialog).hidden = !session;
  show(sessionDialog);
}

let editedProject = null;
const projectDialog = setupDialog('#project-dialog', ({ name, color }) => {
  change(m.saveProject(state, { id: editedProject?.id, archived: editedProject?.archived, name: name.value, color: color.value }, Date.now()));
});
$('.swatches', projectDialog).append(...m.COLORS.map((c, i) => h('input', { type: 'radio', name: 'color', value: c, color: c, 'aria-label': `Couleur ${i + 1}` })));
$('[data-archive]', projectDialog).addEventListener('click', () => {
  try {
    change(m.saveProject(state, { ...editedProject, archived: !editedProject.archived }, Date.now()));
    projectDialog.close();
  } catch (error) {
    $('.error', projectDialog).textContent = error.message;
  }
});

function openProject(p) {
  editedProject = p;
  const { name, color } = $('form', projectDialog).elements;
  const used = state.projects.filter((x) => !x.archived).map((x) => x.color);
  name.value = p?.name ?? '';
  color.value = p?.color ?? m.COLORS.find((c) => !used.includes(c)) ?? m.COLORS[0];
  $('#project-title').textContent = p ? 'Modifier le projet' : 'Nouveau projet';
  $('[data-archive]', projectDialog).hidden = !p;
  $('[data-archive]', projectDialog).textContent = p?.archived ? 'Réactiver' : 'Archiver';
  show(projectDialog);
}

const settingsDialog = setupDialog('#settings-dialog', async ({ repo, token }) => {
  const name = parseRepo(repo.value);
  if (!name) throw new Error('Écris le dépôt sous la forme compte/depot.');
  const key = token.value.trim() || (link?.repo === name ? link.token : '');
  if (!key) throw new Error('Colle ta clé GitHub.');
  const next = { repo: name, token: key };
  await new GitHubStore(next).check();
  localStorage.setItem(KEY_LINK, JSON.stringify(next));
  link = next;
  token.value = '';
  sync();
});
settingsDialog.addEventListener('close', () => { $('form', settingsDialog).elements.token.value = ''; });
$('[data-disconnect]', settingsDialog).addEventListener('click', () => {
  localStorage.removeItem(KEY_LINK);
  link = null;
  settingsDialog.close();
  setStatus({ code: 'none' });
});

function openSettings() {
  const { repo, token } = $('form', settingsDialog).elements;
  repo.value = link?.repo ?? '';
  token.placeholder = link ? 'Clé déjà enregistrée' : 'github_pat_…';
  $('#settings-state').textContent = !link ? 'Tes heures seront les mêmes sur ton Mac et ton téléphone.'
    : status.message ?? `Connecté à ${link.repo}.`;
  $('.steps', settingsDialog).hidden = Boolean(link) && status.code !== 'auth';
  $('[data-disconnect]', settingsDialog).hidden = !link;
  show(settingsDialog);
}

/* ---------- Démarrage ---------- */

$('#sync').addEventListener('click', openSettings);
$('#add-project').addEventListener('click', () => openProject(null));
$('#add-session').addEventListener('click', () => openSession(null));
const goWeek = (n) => {
  week = m.addDays(week, 7 * n);
  day = week === m.startOfWeek(today) ? today : week;
  render();
};
$('#week-prev').addEventListener('click', () => goWeek(-1));
$('#week-next').addEventListener('click', () => goWeek(1));
$('#week-now').addEventListener('click', () => { day = today; week = m.startOfWeek(today); render(); });

function tick() {
  const now = Date.now();
  if (m.startOfDay(now) !== today) { // minuit est passé, ou l'appareil sort de veille
    const followed = day === today;
    today = m.startOfDay(now);
    if (followed) { day = today; week = m.startOfWeek(today); }
    render();
  }
  for (const update of live) update(now);
}
setInterval(tick, 1000);
setInterval(poll, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); poll(); } });
window.addEventListener('online', poll);
window.addEventListener('storage', (event) => {
  if (event.key === KEY_LINK) { link = JSON.parse(event.newValue ?? 'null'); sync(); }
  if (event.key === KEY_STATE && event.newValue) { state = m.merge(state, readLocal() ?? state); render(); }
});

setStatus(status);
render();
sync();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
