import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../js/model.js';
import { GitHubStore, parseRepo, syncOnce } from '../js/sync.js';

const T = Date.UTC(2026, 11, 28, 9), H = 3600000;
const enc = (t) => Buffer.from(t, 'utf8').toString('base64');
const dec = (b) => Buffer.from(b, 'base64').toString('utf8');

// Faux GitHub : un dépôt, un fichier, les mêmes codes de réponse que le vrai.
function fakeGitHub({ text = null, isPrivate = true, token = 'ok', beforePut } = {}) {
  const gh = { text, rev: 1, puts: 0, big: false, down: false, readOnly: false };
  const reply = (status, body = {}) => new Response(JSON.stringify(body), { status });
  gh.fetch = async (url, init = {}) => {
    if (gh.down) throw new TypeError('Failed to fetch');
    if (init.headers.Authorization !== `Bearer ${token}`) return reply(401);
    const path = new URL(url).pathname;
    if (path === '/repos/moi/donnees') return reply(200, { private: isPrivate });
    if (path === `/repos/moi/donnees/git/blobs/r${gh.rev}`) return reply(200, { content: enc(gh.text) });
    if (path !== '/repos/moi/donnees/contents/pointage.json') return reply(404);
    if (init.method === 'PUT') {
      if (gh.readOnly) return reply(403);
      beforePut?.(gh);
      const body = JSON.parse(init.body);
      if (gh.text !== null && body.sha !== `r${gh.rev}`) return reply(409);
      gh.text = dec(body.content); gh.rev++; gh.puts++;
      return reply(200);
    }
    assert.equal(init.cache, 'no-store');
    if (gh.text === null) return reply(404);
    return reply(200, { sha: `r${gh.rev}`, content: gh.big ? '' : enc(gh.text).replace(/(.{60})/g, '$1\n') });
  };
  return gh;
}
const store = (gh, token = 'ok') => new GitHubStore({ repo: 'moi/donnees', token, fetch: gh.fetch });
const code = (c) => (e) => e.code === c;

test('accepte compte/dépôt ou une adresse GitHub', () => {
  assert.equal(parseRepo(' moi/donnees '), 'moi/donnees');
  assert.equal(parseRepo('https://github.com/moi/donnees.git'), 'moi/donnees');
  assert.equal(parseRepo('https://github.com/moi/donnees/tree/main'), 'moi/donnees');
  for (const bad of ['', 'moi', 'moi/..', 'a/b/c', 'https://exemple.fr/a/b']) assert.equal(parseRepo(bad), null, bad);
});

test('refuse un dépôt public, une mauvaise clé, un dépôt inconnu', async () => {
  await store(fakeGitHub()).check();
  await assert.rejects(store(fakeGitHub({ isPrivate: false })).check(), code('public'));
  await assert.rejects(store(fakeGitHub(), 'faux').check(), code('auth'));
  await assert.rejects(new GitHubStore({ repo: 'moi/autre', token: 'ok', fetch: fakeGitHub().fetch }).check(), code('repo'));
});

test('premier envoi, puis plus aucune écriture sans changement', async () => {
  const gh = fakeGitHub();
  const s = m.saveProject(m.startProject(m.initialState(), 'alowi', T), { name: 'Été 🚀', color: '#1d4ed8' }, T);
  await syncOnce(store(gh), () => s);
  assert.equal(gh.text, m.serialize(s));
  await syncOnce(store(gh), () => s);
  assert.equal(gh.puts, 1);
});

test('écriture concurrente : relit, fusionne, réessaie, ne perd rien', async () => {
  const phone = m.saveSession(m.initialState(), { id: 'tel', projectId: 'alowi', start: T, end: T + H }, T + H);
  const mac = m.saveSession(m.initialState(), { id: 'mac', projectId: 'mon-app', start: T + H, end: T + 2 * H }, T + 2 * H);
  let once = true;
  const gh = fakeGitHub({ text: m.serialize(m.initialState()), beforePut: (g) => { if (once) { once = false; g.text = m.serialize(phone); g.rev++; } } });
  const result = await syncOnce(store(gh), () => mac);
  assert.deepEqual(result.sessions.map((s) => s.id), ['tel', 'mac']);
  assert.deepEqual(m.parseState(gh.text).sessions.map((s) => s.id), ['tel', 'mac']);
});

test('fichier distant abîmé : erreur, rien n’est écrasé', async () => {
  const gh = fakeGitHub({ text: '{oups' });
  await assert.rejects(syncOnce(store(gh), m.initialState), code('corrupt'));
  assert.equal(gh.text, '{oups');
});

test('hors connexion et clé en lecture seule : erreurs distinctes', async () => {
  const gh = fakeGitHub();
  gh.down = true;
  await assert.rejects(syncOnce(store(gh), m.initialState), code('offline'));
  gh.down = false; gh.readOnly = true;
  await assert.rejects(syncOnce(store(gh), m.initialState), code('forbidden'));
});

test('fichier de plus de 1 Mo : lu par l’API des blobs', async () => {
  const s = m.startProject(m.initialState(), 'alowi', T);
  const gh = fakeGitHub({ text: m.serialize(s) });
  gh.big = true;
  assert.equal(m.serialize(await syncOnce(store(gh), m.initialState)), m.serialize(s));
});
