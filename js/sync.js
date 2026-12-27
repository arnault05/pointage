import { merge, parseState, serialize } from './model.js';

const FILE = 'pointage.json';
const ATTEMPTS = 5;

const MESSAGES = {
  offline: 'Hors connexion. Tes heures sont gardées ici et partiront au retour du réseau.',
  auth: 'Clé GitHub refusée ou expirée. Crée-en une nouvelle et colle-la ici.',
  forbidden: 'La clé ne peut pas écrire. Donne-lui l’accès « Contents : Read and write ».',
  repo: 'Dépôt introuvable. Vérifie son nom et que la clé y a accès.',
  public: 'Ce dépôt est public : tout le monde verrait tes heures. Choisis un dépôt privé.',
  corrupt: `Le fichier ${FILE} du dépôt est illisible. Rien n’a été modifié : restaure une version précédente sur GitHub.`,
  rate: 'GitHub limite les envois pour le moment. Nouvel essai dans une minute.',
  conflict: 'Un autre appareil enregistre en même temps. Nouvel essai dans une minute.',
  server: 'GitHub ne répond pas correctement. Nouvel essai dans une minute.',
};

export class SyncError extends Error {
  constructor(code) {
    super(MESSAGES[code]);
    this.code = code;
  }
}

export function parseRepo(input) {
  const path = input.trim().replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '').replace(/\/tree\/.*$/, '').replace(/\/$/, '').replace(/\.git$/, '');
  return /^[a-z\d-]+\/(?!\.{1,2}$)[\w.-]+$/i.test(path) ? path : null;
}

function encode(text) {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}
const decode = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

function errorFor(res) {
  if (res.status === 401) return 'auth';
  if (res.status === 429 || (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after')))) return 'rate';
  if (res.status === 403) return 'forbidden';
  if (res.status === 404) return 'repo';
  if (res.status === 409 || res.status === 422) return 'conflict';
  return 'server';
}

export class GitHubStore {
  constructor({ repo, token, fetch = (...args) => globalThis.fetch(...args) }) {
    this.base = `https://api.github.com/repos/${repo}`;
    this.token = token;
    this.fetch = fetch;
  }

  async request(path, init = {}) {
    try {
      return await this.fetch(this.base + path, {
        ...init,
        cache: 'no-store', // sinon le navigateur ressert l'ancienne version pendant 60 s
        signal: AbortSignal.timeout(20000),
        headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      });
    } catch {
      throw new SyncError('offline');
    }
  }

  async json(res) {
    if (!res.ok) throw new SyncError(errorFor(res));
    return res.json();
  }

  async check() {
    const repo = await this.json(await this.request(''));
    if (!repo.private) throw new SyncError('public');
  }

  async read() {
    const res = await this.request(`/contents/${FILE}`);
    if (res.status === 404) return { text: null, sha: undefined };
    const file = await this.json(res);
    // Au-delà de 1 Mo, GitHub renvoie un contenu vide : il faut passer par le blob.
    const { content } = file.content ? file : await this.json(await this.request(`/git/blobs/${file.sha}`));
    return { text: decode(content), sha: file.sha };
  }

  async write(text, sha) {
    const message = `Pointage du ${new Date().toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`;
    await this.json(await this.request(`/contents/${FILE}`, {
      method: 'PUT',
      body: JSON.stringify({ message, content: encode(text), sha }),
    }));
  }
}

// Lit, fusionne, écrit si besoin. Renvoie l'état commun aux deux côtés.
export async function syncOnce(store, getLocal) {
  for (let attempt = 1; ; attempt++) {
    const { text, sha } = await store.read();
    let merged = getLocal();
    if (text !== null) {
      let remote;
      try { remote = parseState(text); } catch { throw new SyncError('corrupt'); }
      merged = merge(merged, remote);
    }
    const next = serialize(merged);
    if (next === text) return merged;
    try {
      await store.write(next, sha);
      return merged;
    } catch (error) {
      if (error.code !== 'conflict' || attempt === ATTEMPTS) throw error;
    }
  }
}
