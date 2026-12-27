// Logique pure : aucun accès à la page, au réseau ou au stockage.
// Les dates sont des millisecondes ; une session en cours a `end: null`.

export const COLORS = ['#1d4ed8', '#0f766e', '#be123c', '#6d28d9', '#b45309', '#0369a1', '#4d7c0f', '#475569'];

const VERSION = 1;
const OVERLAP_TOLERANCE = 60000;

export function initialState() {
  // Identifiants fixes et updatedAt à 0 : tous les appareils partent des mêmes
  // projets, et toute modification faite ailleurs l'emporte sur eux.
  return {
    projects: [
      { id: 'mon-app', name: 'Mon app', color: COLORS[0], archived: false, createdAt: 0, updatedAt: 0 },
      { id: 'alowi', name: 'Alowi', color: COLORS[1], archived: false, createdAt: 1, updatedAt: 0 },
    ],
    sessions: [],
  };
}

/* ---------- Fichier ---------- */

const pickProject = ({ id, name, color, archived, createdAt, updatedAt }) => ({ id, name, color, archived, createdAt, updatedAt });
const pickSession = ({ id, projectId, start, end, deleted, updatedAt }) => ({ id, projectId, start, end, deleted, updatedAt });
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const sortProjects = (list) => [...list].sort((a, b) => a.createdAt - b.createdAt || byId(a, b));
const sortSessions = (list) => [...list].sort((a, b) => a.start - b.start || byId(a, b));

// Une ligne par élément : l'historique GitHub montre exactement ce qui a changé.
export function serialize(state) {
  const lines = (list) => (list.length ? `[\n${list.map((x) => JSON.stringify(x)).join(',\n')}\n]` : '[]');
  return `{"version":${VERSION},"projects":${lines(sortProjects(state.projects).map(pickProject))},"sessions":${lines(sortSessions(state.sessions).map(pickSession))}}\n`;
}

const isProject = (p) => p && typeof p.id === 'string' && typeof p.name === 'string'
  && /^#[0-9a-f]{6}$/i.test(p.color) && typeof p.archived === 'boolean'
  && Number.isFinite(p.createdAt) && Number.isFinite(p.updatedAt);
const isSession = (s) => s && typeof s.id === 'string' && typeof s.projectId === 'string'
  && Number.isFinite(s.start) && (s.end === null || Number.isFinite(s.end))
  && typeof s.deleted === 'boolean' && Number.isFinite(s.updatedAt);

// Refuse tout le fichier au moindre doute : ignorer une ligne reviendrait à
// l'effacer au prochain enregistrement.
export function parseState(text) {
  const raw = JSON.parse(text);
  if (raw?.version !== VERSION || !Array.isArray(raw.projects) || !Array.isArray(raw.sessions)
    || !raw.projects.every(isProject) || !raw.sessions.every(isSession)) {
    throw new Error('Format de fichier inconnu');
  }
  return { projects: raw.projects.map(pickProject), sessions: raw.sessions.map(pickSession) };
}

/* ---------- Fusion entre appareils ---------- */

function newest(a, b) {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
}

function mergeList(a, b) {
  const map = new Map(a.map((x) => [x.id, x]));
  for (const x of b) map.set(x.id, map.has(x.id) ? newest(map.get(x.id), x) : x);
  return [...map.values()];
}

export function merge(a, b) {
  const sessions = sortSessions(mergeList(a.sessions.map(pickSession), b.sessions.map(pickSession)));
  const live = sessions.filter((s) => !s.deleted);
  return {
    projects: sortProjects(mergeList(a.projects.map(pickProject), b.projects.map(pickProject))),
    // Un chrono encore ouvert s'arrête là où la session suivante a commencé.
    sessions: sessions.map((s) => {
      if (s.deleted || s.end !== null) return s;
      const next = live[live.indexOf(s) + 1];
      return next ? { ...s, end: next.start, updatedAt: s.updatedAt + 1 } : s;
    }),
  };
}

/* ---------- Actions ---------- */

const stamp = (now, previous) => Math.max(now, (previous?.updatedAt ?? 0) + 1);

const put = (list, item) => (list.some((x) => x.id === item.id)
  ? list.map((x) => (x.id === item.id ? item : x))
  : [...list, item]);

export const running = (state) => state.sessions.find((s) => !s.deleted && s.end === null);

export function saveSession(state, { id = crypto.randomUUID(), projectId, start, end }, now) {
  const previous = state.sessions.find((s) => s.id === id);
  const session = { id, projectId, start, end, deleted: false, updatedAt: stamp(now, previous) };
  return { ...state, sessions: sortSessions(put(state.sessions, session)) };
}

export function deleteSession(state, id, now) {
  const s = state.sessions.find((x) => x.id === id);
  if (!s) return state;
  return { ...state, sessions: put(state.sessions, { ...s, deleted: true, updatedAt: stamp(now, s) }) };
}

export function stopRunning(state, now) {
  const s = running(state);
  return s ? saveSession(state, { ...s, end: Math.max(now, s.start) }, now) : state;
}

export function startProject(state, projectId, now, id) {
  const current = running(state);
  if (current?.projectId === projectId) return state;
  const start = Math.max(now, current?.start ?? 0);
  return saveSession(stopRunning(state, start), { id, projectId, start, end: null }, now);
}

export function saveProject(state, { id = crypto.randomUUID(), name, color, archived = false }, now) {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (!clean) throw new Error('Donne un nom au projet.');
  const same = (p) => p.id !== id && p.name.toLocaleLowerCase('fr') === clean.toLocaleLowerCase('fr');
  if (state.projects.some(same)) throw new Error(`Un projet « ${clean} » existe déjà.`);
  const previous = state.projects.find((p) => p.id === id);
  const project = { id, name: clean, color, archived, createdAt: previous?.createdAt ?? now, updatedAt: stamp(now, previous) };
  const next = archived && running(state)?.projectId === id ? stopRunning(state, now) : state;
  return { ...next, projects: sortProjects(put(next.projects, project)) };
}

// Les champs de saisie sont à la minute près : on tolère moins d'une minute.
export function findOverlap(state, { id, start, end }, now) {
  return state.sessions.find((s) => !s.deleted && s.id !== id
    && Math.min(end ?? now, s.end ?? now) - Math.max(start, s.start) >= OVERLAP_TOLERANCE);
}

/* ---------- Totaux ---------- */

export function startOfDay(ts) {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

// Par le calendrier et non par 24 h : un jour de changement d'heure en compte 23 ou 25.
export function addDays(ts, n) {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

export const startOfWeek = (ts) => addDays(ts, -((new Date(ts).getDay() + 6) % 7));

const within = (s, from, to, now) => Math.max(0, Math.min(s.end ?? now, to) - Math.max(s.start, from));

export function totals(state, from, to, now) {
  const result = {};
  for (const s of state.sessions) {
    if (s.deleted) continue;
    const ms = within(s, from, to, now);
    if (ms) result[s.projectId] = (result[s.projectId] ?? 0) + ms;
  }
  return result;
}

export const sum = (byProject) => Object.values(byProject).reduce((a, b) => a + b, 0);

export function daySessions(state, day, now) {
  const to = addDays(day, 1);
  return sortSessions(state.sessions)
    .filter((s) => !s.deleted && s.start < to && (s.start >= day || within(s, day, to, now) > 0))
    .map((session) => ({ session, ms: within(session, day, to, now) }));
}

/* ---------- Affichage ---------- */

const two = (n) => String(n).padStart(2, '0');
const split = (ms) => [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60];

export function formatDuration(ms) {
  const [h, min] = split(ms);
  if (!h) return `${min} min`;
  return min ? `${h} h ${two(min)}` : `${h} h`;
}

export function formatShort(ms) {
  const [h, min] = split(ms);
  return `${h}:${two(min)}`;
}

export const formatClock = (ms) => split(Math.max(0, ms)).map(two).join(':');
