/* Words and files on their way to the site. Everything is kept in this browser first, and stays until the site has it.
   One record per piece, `writing:piece:<id>`, kept by ink.js: {title, body, look, at, rev, state, slug, dirty, sent, over}
     look   the cover's number (look.js). It travels with the words, but only words can conflict
     rev    the site's revision these words grew from; 0 before the first save
     dirty  there are words here that the site may not have
     sent   marks of words that went out and were not answered: if the site turns out to have them, they are ours and nobody else's
     over   goes up when the site's words replace these, so that another tab still typing on the old ones notices */
import { localDraft, records } from './ink.js';
import { hashes, mark, oneLine, parse, plainText } from './markdown.js';
import { artOf } from './look.js';

const KEY = 'writing:piece:', FILES = 'writing:files', LIST = 'writing:list', LAST = 'writing:last', PAUSE = 1500, MOST = 1e4, SMALL = 6e4;
const shelf = f => { try { return f() } catch { return null } }, held = new Map();      // held: lists that the browser had no room for
const fromShelf = k => held.get(k) || shelf(() => JSON.parse(localStorage.getItem(k))), toShelf = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); held.delete(k) } catch { held.set(k, v) } };
const blank = d => !d || !d.title.trim() && !d.body.trim();
/* 22 characters nobody else will ever make */
export const newId = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').slice(0, 22);
export const isId = s => /^[\w-]{22}$/.test(s);

/* ---------- asking the site ----------
   away: no connection, or the site is failing. out: signed out. Anything else is an answer, and comes back with its status. */
export class Trouble extends Error { constructor(kind, more) { super(kind); Object.assign(this, { kind }, more) } }
async function ask(method, path, { json, ms = 2e4, ...more } = {}) {
  const body = json ? JSON.stringify(json) : more.body; let r;
  const send = () => fetch('/write/api/' + path, { method, redirect: 'manual', signal: AbortSignal.timeout(ms), ...more, body, headers: { ...(method !== 'GET' && { 'x-write': '1' }), ...(json && { 'Content-Type': 'application/json' }), ...more.headers } });
  try { r = await send() } catch { throw new Trouble('away') }
  if (r.type === 'opaqueredirect' || r.status === 401 || r.status === 403) throw new Trouble('out');      // Cloudflare Access answers with a redirect to its sign-in page
  const answer = r.status < 500 && r.status !== 429 && await r.json().catch(() => null); if (!answer) throw new Trouble('away');
  return { ...answer, status: r.status };
}
/* sent goes along, so that words follow an earlier save which arrived without this page hearing of it, or is still on its way.
   Browsers let a short request outlive its page, up to 64 KB of them. */
const saving = (id, d) => { const json = { title: d.title, body: d.body, look: d.look, art: d.art, base: d.rev || 0, sent: d.sent || [] }; return ask('PUT', 'pieces/' + id, { json, keepalive: new TextEncoder().encode(JSON.stringify(json)).length < SMALL }) };

/* The files a piece uses, the one on its cover too. */
const filesIn = d => { const a = artOf(d?.art); return [...new Set([...hashes(d?.body || ''), ...(a ? [a.hash] : [])])] };

/* One thing at a time for each piece and each file, in all of this browser's tabs. */
const lines = new Map();
const alone = (id, f) => { const run = () => navigator.locks ? navigator.locks.request('writing:' + id, f) : f(), p = (lines.get(id) || Promise.resolve()).then(run, run); lines.set(id, p); return p };

/* ---------- what happens, for the page to show ----------
   away, out, files, back; refused {hash}; size {id}; state {id}; split {id, to, title, open, gone}; gone {id, open} */
let tell = () => {}, storedFile = async () => null, know = () => {};

/* ---------- the records ---------- */
const open = new Map();                                                         // the piece in the editor: id -> what piece() gave
const load = id => open.get(id)?.record() || records.get(KEY + id);
const keep = (id, more) => { const p = open.get(id); if (p) p.keep(more); else records.set(KEY + id, { title: '', body: '', ...load(id), ...more }) };
const drop = id => records.drop(KEY + id), known = () => records.keys().filter(k => k.startsWith(KEY)).map(k => k.slice(KEY.length));
const unsent = () => [...new Set([...open.keys(), ...known()])].filter(id => load(id)?.dirty);
export const has = id => !!records.get(KEY + id);
export const stateOf = id => { const d = load(id); return { state: d?.state || 'draft', slug: d?.slug || null, saved: !!d?.rev, look: d?.look, art: d?.art || '' } };

/* A piece for the editor: the store that editor() and saver() take. Set flush to the saver's, so that the last letters are here before anything is decided,
   and busy to the editor's: a picture on its way into the page must not find other words there. */
export function piece(id) {
  let draft, over, off = null; const ears = new Set();
  const use = to => { off?.(); draft?.destroy(); draft = localDraft(KEY + (id = to)); over = draft.get().over || 0; off = draft.onRemoteChange(d => { over = d.over || 0; ears.forEach(f => f(d)); tell('state', { id }) }) };
  const me = {
    flush() {}, busy: () => false, get id() { return id },
    get: () => draft.get(), record: () => { const d = draft.get(); return d.at ? d : null },
    set(words) {
      if ((draft.get().over || 0) !== over) { const from = id, { title, look, art } = draft.get(); me.move(newId()); me.keep({ look, art, ...words, rev: 0, dirty: true }); tell('split', { id: from, to: id, title, open: true }) }
      else me.keep({ ...words, dirty: true });
      remember(id); soon(); return true;                                        // the site is a second home, so running out of room here is told only when the site is away too
    },
    keep(more) { draft.set(more); if (more.over != null) over = more.over },
    /* the same page goes on as another piece */
    move(to) { open.delete(id); use(to); open.set(id, me) },
    show(words) { ears.forEach(f => f(words)) },
    onRemoteChange(f) { ears.add(f); return () => ears.delete(f) }, fromElsewhere: d => draft.fromElsewhere(d), hold: (who, on) => draft.hold(who, on),
    close() { off(); draft.destroy(); if (open.get(id) === me) open.delete(id) },
  };
  use(id); open.set(id, me); return me;
}

/* ---------- words ---------- */
/* Somebody else's words are on the site, or the piece is gone from it. The words here become a new draft, and the site's are left as they are. */
function split(id, theirs) {
  const p = open.get(id); p?.flush(); const { title, body, look, art } = load(id), to = newId(), words = { title, body, look, art, rev: 0, dirty: true };
  if (p) { p.move(to); p.keep(words) } else keep(to, words);
  if (theirs) take(id, theirs); else drop(id);
  if (last() === id) remember(to); soon(); tell('split', { id, to, title, open: !!p, gone: !theirs }); return 'split';
}
/* The site's words in place of the ones here. Only ever called when nothing here is unsent, or it has just been kept elsewhere. */
function take(id, { title, body, look, art = '', rev, state, slug }) {
  const d = load(id), same = d && d.title === title && d.body === body;
  keep(id, { title, body, look, art, rev, state, slug, dirty: false, sent: [], over: (d?.over || 0) + (d && !same ? 1 : 0) }); if (!same) open.get(id)?.show({ title, body });
}
const note = (id, d, m) => keep(id, { sent: [...(d.sent || []).filter(x => x !== m), m].slice(-24) });
const refused = new Map();                                                      // words the site will not take, so they are not sent again until they change
const send = id => alone(id, async () => {
  const d = load(id); if (!d?.dirty || !d.rev && blank(d)) return; const m = mark(d); if (refused.get(id) === m) throw new Trouble('size');
  note(id, d, m); const r = await saving(id, d);
  if (r.status === 200) { const now = load(id); if (now) keep(id, { rev: r.rev, state: r.state, slug: r.slug, sent: [], dirty: mark(now) !== m || now.look !== d.look || (now.art || '') !== (d.art || '') }); if (now && load(id).dirty) soon(); return tell('state', { id }) }
  if (r.status === 404) return split(id, null);
  if (r.status !== 409) { refused.set(id, m); tell('size', { id }); throw new Trouble('size') }
  /* These words did arrive, as the tab closed, and were written on elsewhere: nothing is lost by taking the newer ones. */
  const now = load(id); if (!open.get(id)?.busy() && mark(now) === m && d.sent?.includes(m) && now.title === r.piece.title && r.piece.body.startsWith(now.body)) return take(id, r.piece);
  return split(id, r.piece);
});
/* What the site has. Words here that were not sent stay; send() then settles it. */
const pull = id => alone(id, async () => {
  const r = await ask('GET', 'pieces/' + id), p = open.get(id); p?.flush(); const d = load(id);
  if (r.status !== 200) { if (!d?.rev) { if (!d) forget(id); return false } if (d.dirty) { split(id, null); return true } drop(id); forget(id); tell('gone', { id, open: !!p }); return false }
  know(r.media); if (d && !d.dirty && d.rev !== r.rev && p?.busy()) { stale = true; soon(); return true }
  if (!d?.dirty) take(id, r); else if (d.rev === r.rev) keep(id, { state: r.state, slug: r.slug });
  /* Pictures that are only in this browser, because the list of what to send was lost. */
  if (!d?.dirty) for (const h of filesIn(r)) if (!r.media?.[h] && !partsLeft(h).length) storedFile(h).then(f => f && takeFile(f));
  tell('state', { id }); return true;
});
/* true once the piece is in this browser, false if there is no such piece */
export const fetchPiece = pull;

/* ---------- files ----------
   Each part still to be sent is "<hash>/<part>" in the list. The files themselves are in the browser's own store (media.js).
   Files fail apart from words: each waits longer after each failure. One the site refuses stays in the list, and is tried again on the next visit. */
const todo = new Set(), done = new Set(), going = new Map(), tries = new Map(), resting = new Map(), no = new Set(), partsLeft = hash => [...todo].filter(k => k.startsWith(hash));
const listed = (k, on) => { on ? todo.add(k) : todo.delete(k); const s = new Set(fromShelf(FILES)); on ? s.add(k) : s.delete(k); toShelf(FILES, [...s]) };
const rested = hash => { clearTimeout(resting.get(hash)); resting.delete(hash) };
export function takeFile({ hash, parts }) { no.delete(hash); rested(hash); for (const k in parts) if (!done.has(hash + '/' + k)) listed(hash + '/' + k, true); sendFiles() }
const sendFile = hash => {
  if (going.has(hash)) return going.get(hash);
  const p = alone(hash, async () => {
    for (let k; !no.has(hash) && (k = partsLeft(hash)[0]);) {
      const got = await storedFile(hash), part = k.split('/')[1], blob = got?.parts[part];
      if (blob) {
        const r = await ask('PUT', 'media/' + k, { body: blob, ms: 6e4 + Math.round(blob.size / 20), headers: { 'Content-Type': blob.type, ...(part === 'file' && { 'x-facts': JSON.stringify(got.facts).replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) }) } });
        if (r.status !== 200) { no.add(hash); tell('refused', { hash }); return }
        done.add(k);
      }
      listed(k, false);                                                         // sent, or not in this browser either: publishing says so if it matters
    }
    tries.delete(hash);
  }).finally(() => going.delete(hash));
  going.set(hash, p); return p;
};
/* A few at a time, so that a long film does not hold up a picture. */
function sendFiles() { for (const k of todo) { const hash = k.split('/')[0]; if (going.size >= 3) return; if (!going.has(hash) && !resting.has(hash) && !no.has(hash)) sendFile(hash).then(() => { allBack(); sendFiles() }, e => stuck(hash, e)) } }
function stuck(hash, e) {
  if (!(e instanceof Trouble)) throw e; const n = (tries.get(hash) || 0) + 1; tries.set(hash, n); rested(hash); resting.set(hash, setTimeout(() => { resting.delete(hash); sendFiles() }, after(n)));
  if (e.kind === 'out') return trouble(e);
  if (n > 1 && !fails && told !== 'files') tell(told = 'files'); sendFiles();
}
export const uploading = id => (id ? filesIn(load(id)) : [...going.keys()]).some(h => partsLeft(h).length);

/* ---------- when ---------- */
const after = n => Math.min(6e4, 2000 * 2 ** (n - 1));                          // the wait after so many failures
let timer = 0, first = 0, fails = 0, retry = false, told = null, stale = false, turn = null;
/* About 1.5 s after a pause, and at least every 10 s in a long run of typing. */
function soon() { if (retry) return; const now = Date.now(); first ||= now; clearTimeout(timer); timer = setTimeout(round, Math.max(0, Math.min(PAUSE, first + MOST - now))) }
function trouble(e) {
  if (e.kind !== 'away' && e.kind !== 'out') { if (!(e instanceof Trouble)) throw e; return }
  if (!retry) { fails++; retry = true; clearTimeout(timer); timer = setTimeout(round, after(fails)) }
  if (told !== e.kind && (fails > 1 || e.kind === 'out')) { told = e.kind; tell(e.kind) }      // one failure is often nothing, so wait for the second
}
function fine() { fails = 0; allBack() }
/* Said only when the site has the pictures too. */
function allBack() { if (!told || unsent().length || [...todo].some(k => !no.has(k.split('/')[0]))) return; told = null; if (!todo.size) tell('back') }
export const signedOut = () => told === 'out';
/* Everything unsent, whichever piece it is in. look: also ask what the site has, for the piece in the editor. */
export function round(look) {
  if (look === true) { stale = true; [...resting.keys()].forEach(rested) } if (turn) { turn.then(() => (stale || unsent().length) && !retry && soon()); return turn }
  clearTimeout(timer); timer = first = 0; retry = false; left.clear();
  return turn = (async () => {
    try {
      for (const id of unsent()) await send(id).catch(e => { if (e.kind === 'away' || e.kind === 'out' || !(e instanceof Trouble)) throw e });
      if (stale || fails) { stale = false; for (const id of [...open.keys()]) if (load(id)?.rev) await pull(id); if (fails && !open.size) await list() }
      fine(); sendFiles();
    } catch (e) { trouble(e) }
  })().finally(() => { turn = null });
}
/* The page may be going away: whatever is unsent goes out now, without waiting for its turn.
   Firefox stops a page's script while a tab closes, often in the middle of pagehide, so beforeunload comes first. Phones only have pagehide. */
const left = new Map();
function leaving() {
  open.forEach(p => p.flush());
  for (const id of unsent()) { const d = load(id), m = mark(d), all = m + '/' + d.look + '/' + d.art; if (!d.rev && blank(d) || refused.get(id) === m || left.get(id) === all) continue; left.set(id, all); note(id, d, m); saving(id, d).catch(() => {}) }
}
/* Would closing the page now lose something, or leave a file half sent? */
export const atRisk = () => unsent().some(id => !records.safe(KEY + id) && (load(id).rev || !blank(load(id)))) || going.size > 0 && !fails;

/* ---------- the author's acts. Each throws a Trouble that says why not. ---------- */
const tried = f => async (...a) => { try { const r = await f(...a); fine(); return r } catch (e) { if (e.kind === 'away' || e.kind === 'out') { told = e.kind; trouble(e) } throw e } };
/* The answer to Publish was lost, but perhaps not the request: ask what the site has before saying anything. */
async function didIt(id, rev, e) {
  if (e.kind !== 'away') throw e; const p = await ask('GET', 'pieces/' + id).catch(() => { throw new Trouble('away', { unsure: true }) });
  if (p.state !== 'live' || p.rev !== rev) throw e; return { status: 200, slug: p.slug, url: '/writing/' + encodeURIComponent(p.slug), state: 'live' };
}
export const publish = tried(async id => {
  open.get(id)?.flush(); const again = stateOf(id).state !== 'draft'; await Promise.all(filesIn(load(id)).filter(h => partsLeft(h).length).map(sendFile));
  for (let turn = 0, sent = new Set(); turn < 6; turn++) {
    open.get(id)?.flush(); if (await send(id) === 'split') throw new Trouble('split');
    const rev = load(id).rev || 0, r = await alone(id, () => ask('POST', `pieces/${id}/publish`, { json: { rev } })).catch(e => didIt(id, rev, e));
    if (r.status === 200) { keep(id, { slug: r.slug, state: load(id).dirty ? 'edited' : 'live' }); return { ...r, again } }
    if (r.status === 409) { if (load(id).dirty) continue; await pull(id); throw new Trouble('changed') }
    if (r.error === 'title') throw new Trouble('title'); if (r.status !== 422) { await pull(id); throw new Trouble('gone') }
    /* Files the site has not got, or not whole: send them again from here, once. */
    for (const h of r.missing) { const got = !sent.has(h) && await storedFile(h); if (!got) throw new Trouble('missing'); sent.add(h); for (const k in got.parts) { done.delete(h + '/' + k); listed(h + '/' + k, true) } await sendFile(h) }
  }
  throw new Trouble('away');
});
export const takeDown = tried(async id => { const r = await alone(id, () => ask('POST', `pieces/${id}/takedown`)); if (r.status !== 200) { await pull(id); throw new Trouble('gone') } keep(id, { state: r.state, slug: r.slug }); tell('state', { id }) });
/* Gives back undo(). A piece that was never sent is only taken out of this browser. */
export const remove = tried(async id => {
  open.get(id)?.flush(); await alone(id, () => {});                            // a save on its way may be the first
  if (load(id)?.rev || load(id)?.sent?.length) { if (await send(id).catch(e => { if (e.kind !== 'size') throw e }) === 'split') throw new Trouble('split'); const r = await alone(id, () => ask('DELETE', 'pieces/' + id)); if (r.status === 409) { await pull(id); throw new Trouble('live') } }
  open.get(id)?.flush(); const was = load(id); open.get(id)?.close(); drop(id); forget(id);
  return tried(async () => { if (was?.rev) await alone(id, () => ask('POST', `pieces/${id}/restore`)); keep(id, was); soon() });
});

/* ---------- the author's list ---------- */
export const last = () => shelf(() => localStorage.getItem(LAST)), remember = id => shelf(() => localStorage.setItem(LAST, id));
const forget = id => { toShelf(LIST, (fromShelf(LIST) || []).filter(p => p.id !== id)); if (last() === id) shelf(() => localStorage.removeItem(LAST)) };
const opening = body => oneLine(parse(body.slice(0, 2000)).filter(n => n.type !== 'media').map(plainText).join(' ')).trim().slice(0, 140);
/* The last list the site gave, with what is newer in this browser on top. null if there has never been one. */
export function listNow() {
  const site = fromShelf(LIST), all = new Map((site || []).map(p => [p.id, p])); let more = false;
  for (const id of unsent()) { const d = load(id); if (!d.rev && blank(d)) continue; more = true; all.set(id, { id, title: d.title, look: d.look || 0, art: d.art || '', opening: opening(d.body), updatedAt: d.at, state: (d.state || 'draft') === 'draft' ? 'draft' : 'edited', slug: d.slug || null }) }
  return site || more ? [...all.values()].sort((a, b) => b.updatedAt - a.updatedAt) : null;
}
export async function list() { const { pieces } = await ask('GET', 'pieces'); if (!pieces) throw new Trouble('away'); toShelf(LIST, pieces); return listNow() || [] }

/* ---------- begin ---------- */
export async function start(opts) {
  ({ tell = tell, stored: storedFile = storedFile, know = know } = opts); await records.recover(); for (const k of fromShelf(FILES) || []) todo.add(k);
  /* Copies the site also has, and nobody opened for a month, need not fill the browser. */
  for (const id of known()) { const d = load(id); if (d && !d.dirty && Date.now() - d.at > 30 * 864e5 && id !== last()) drop(id) }
  addEventListener('online', () => round(true)); addEventListener('pageshow', e => e.persisted && round(true)); addEventListener('blur', () => { open.forEach(p => p.flush()); if (unsent().length) round() });
  addEventListener('beforeunload', leaving); addEventListener('pagehide', leaving); document.addEventListener('visibilitychange', () => { if (document.hidden) { open.forEach(p => p.flush()); if (unsent().length) round() } else round(true) });
  round();
}
