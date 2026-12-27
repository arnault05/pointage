import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../js/model.js';

const at = (...a) => new Date(...a).getTime();
const H = 3600000, MIN = 60000;
const T = at(2026, 11, 28, 9); // lundi 28 décembre 2026, 9 h
const live = (s) => s.sessions.filter((x) => !x.deleted);

test('au départ : Mon app et Alowi, aucune session', () => {
  const s = m.initialState();
  assert.deepEqual(s.projects.map((p) => p.name), ['Mon app', 'Alowi']);
  assert.equal(m.running(s), undefined);
});

test('démarrer un projet arrête celui en cours', () => {
  let s = m.startProject(m.initialState(), 'mon-app', T);
  s = m.startProject(s, 'alowi', T + H);
  assert.equal(live(s).length, 2);
  assert.equal(live(s)[0].end, T + H);
  assert.equal(m.running(s).projectId, 'alowi');
});

test('redémarrer le projet déjà en cours ne change rien', () => {
  const s = m.startProject(m.initialState(), 'alowi', T);
  assert.equal(m.startProject(s, 'alowi', T + H), s);
});

test('arrêter fixe la fin, jamais avant le début', () => {
  const s = m.startProject(m.initialState(), 'alowi', T);
  assert.equal(live(m.stopRunning(s, T + H))[0].end, T + H);
  assert.equal(live(m.stopRunning(s, T - H))[0].end, T);
});

test('une session qui passe minuit est répartie sur deux jours', () => {
  const s = m.saveSession(m.initialState(), { projectId: 'alowi', start: at(2026, 11, 28, 23), end: at(2026, 11, 29, 1, 30) }, T);
  const d = at(2026, 11, 28), d2 = m.addDays(d, 1);
  assert.equal(m.totals(s, d, d2, T).alowi, H);
  assert.equal(m.totals(s, d2, m.addDays(d2, 1), T).alowi, 1.5 * H);
  assert.equal(m.daySessions(s, d2, T)[0].ms, 1.5 * H);
});

test('le chrono en cours compte jusqu’à maintenant', () => {
  const s = m.startProject(m.initialState(), 'alowi', T);
  assert.equal(m.totals(s, m.startOfDay(T), m.addDays(T, 1), T + 2 * H).alowi, 2 * H);
});

test('la semaine commence le lundi, y compris vue du dimanche', () => {
  assert.equal(m.startOfWeek(at(2027, 0, 3, 22)), at(2026, 11, 28));
  assert.equal(m.startOfWeek(at(2026, 11, 28)), at(2026, 11, 28));
});

test('les jours suivent le calendrier au changement d’heure', () => {
  assert.equal(m.addDays(at(2026, 2, 29), 1), at(2026, 2, 30));
  assert.equal(m.addDays(at(2026, 9, 25), 1), at(2026, 9, 26));
});

test('fusion : la modification la plus récente gagne, dans les deux sens', () => {
  const base = m.startProject(m.initialState(), 'alowi', T, 'x');
  const stopped = m.stopRunning(base, T + H);
  for (const r of [m.merge(base, stopped), m.merge(stopped, base)]) {
    assert.equal(live(r)[0].end, T + H);
  }
});

test('fusion : une session supprimée ne réapparaît pas', () => {
  const base = m.saveSession(m.initialState(), { id: 'x', projectId: 'alowi', start: T, end: T + H }, T + H);
  const gone = m.deleteSession(base, 'x', T + 2 * H);
  assert.equal(live(m.merge(gone, base)).length, 0);
  assert.equal(live(m.merge(base, gone)).length, 0);
});

test('fusion : deux chronos lancés hors connexion, un seul reste actif', () => {
  const a = m.startProject(m.initialState(), 'alowi', T, 'a');
  const b = m.startProject(m.initialState(), 'mon-app', T + H, 'b');
  const r = m.merge(a, b);
  assert.equal(live(r).length, 2);
  assert.equal(live(r).find((s) => s.id === 'a').end, T + H);
  assert.equal(m.running(r).id, 'b');
  assert.equal(m.serialize(r), m.serialize(m.merge(b, a)));
  assert.equal(m.serialize(m.merge(r, a)), m.serialize(r));
});

test('fusion : un chrono oublié s’arrête au début de la session suivante, même terminée', () => {
  const a = m.startProject(m.initialState(), 'alowi', T, 'a');
  const b = m.stopRunning(m.startProject(m.initialState(), 'mon-app', T + H, 'b'), T + 2 * H);
  const r = m.merge(a, b);
  assert.equal(m.running(r), undefined);
  assert.equal(live(r).find((s) => s.id === 'a').end, T + H);
});

test('fusion : les projets de départ n’écrasent pas un projet renommé', () => {
  const p = m.initialState().projects[0];
  const renamed = m.saveProject(m.initialState(), { ...p, name: 'Super app' }, T);
  assert.equal(m.merge(m.initialState(), renamed).projects[0].name, 'Super app');
  assert.equal(m.merge(renamed, m.initialState()).projects.length, 2);
});

test('archiver garde les heures et arrête le chrono du projet', () => {
  let s = m.startProject(m.initialState(), 'alowi', T);
  s = m.saveProject(s, { ...s.projects.find((p) => p.id === 'alowi'), archived: true }, T + H);
  assert.equal(m.running(s), undefined);
  assert.equal(m.totals(s, 0, Infinity, T + 5 * H).alowi, H);
});

test('nom de projet vide ou déjà pris : refusé', () => {
  assert.throws(() => m.saveProject(m.initialState(), { name: '  ', color: '#1d4ed8' }, T));
  assert.throws(() => m.saveProject(m.initialState(), { name: 'ALOWI ', color: '#1d4ed8' }, T));
});

test('chevauchement détecté, sauf avec soi-même ou à moins d’une minute', () => {
  const s = m.saveSession(m.initialState(), { id: 'x', projectId: 'alowi', start: T, end: T + H }, T);
  assert.equal(m.findOverlap(s, { start: T + 30 * MIN, end: T + 2 * H }, T + 9 * H).id, 'x');
  assert.equal(m.findOverlap(s, { start: T + H, end: T + 2 * H }, T + 9 * H), undefined);
  assert.equal(m.findOverlap(s, { start: T + H - 30000, end: T + 2 * H }, T + 9 * H), undefined);
  assert.equal(m.findOverlap(s, { id: 'x', start: T, end: T + 2 * H }, T + 9 * H), undefined);
});

test('aller-retour du fichier, et refus d’un fichier abîmé', () => {
  const s = m.startProject(m.initialState(), 'alowi', T);
  assert.equal(m.serialize(m.parseState(m.serialize(s))), m.serialize(s));
  for (const bad of ['', '{', '[]', '{"version":1}', '{"version":99,"projects":[],"sessions":[]}',
    '{"version":1,"projects":[],"sessions":[{"id":"x","start":"hier"}]}']) {
    assert.throws(() => m.parseState(bad), undefined, bad);
  }
});

test('formats', () => {
  assert.equal(m.formatDuration(0), '0 min');
  assert.equal(m.formatDuration(45 * MIN), '45 min');
  assert.equal(m.formatDuration(6.5 * H), '6 h 30');
  assert.equal(m.formatDuration(2 * H + 5 * MIN), '2 h 05');
  assert.equal(m.formatShort(6.5 * H), '6:30');
  assert.equal(m.formatClock(H + 24 * MIN + 7000), '01:24:07');
});
