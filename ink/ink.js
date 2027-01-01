/* What every part shares: small helpers, one draft in this browser, saving, titles that fit. Nothing here runs until it is called. */
import { oneLine } from './markdown.js';

export const el = (tag, cls, props) => { const n = document.createElement(tag); if (cls) n.className = cls; if (props) for (const k in props) k in n && k !== 'role' ? n[k] = props[k] : n.setAttribute(k, props[k]); return n };
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- where a draft is kept ----------
   The editor and saver() take any store with this shape. Only get and set are needed.
     get()              {title, body}
     set({title, body}) false when there is no room to keep it
     onRemoteChange(f)  f(doc) when the words change from outside this page; returns an off function
     fromElsewhere(doc) is this what onRemoteChange last gave? Then it is never saved back
     hold(who, on)      who has words not yet given to set; until then nothing from outside may replace them */
const S = JSON.stringify, shelf = f => { try { return f() } catch { return null } }, textOf = d => S([oneLine(d?.title), d?.body || '']);

/* A store in the browser's own database. act(mode, f) runs f on it and gives the result, or null when this browser keeps nothing. */
export function cupboard(name, store, keys) {
  let opened; const open = () => opened ||= new Promise(done => {
    let over = false; const no = () => { if (over) return; over = true; done(null) };
    try { const q = indexedDB.open(name, 1); q.onupgradeneeded = () => q.result.createObjectStore(store, keys); q.onsuccess = () => { if (over) return; over = true; q.result.onversionchange = () => q.result.close(); done(q.result) }; q.onerror = q.onblocked = no; setTimeout(no, 4000) } catch { no() }
  });
  const act = async (mode, f, how) => { const d = await open(); if (!d) return null; return new Promise((ok, no) => { const t = d.transaction(store, mode, how), q = f(t.objectStore(store)); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error || q.error) }) };
  return { open, act };
}

/* ---------- words in this browser ----------
   One record for each key. localStorage is quick and tells the other tabs, but it can fill up, and a browser writes it to disk when it likes: a crash has
   taken the last half minute. So each record is also copied to the browser's database within a quarter of a second, and kept in memory when there is no room.
   The newest one counts. `at` is when it was written, and only ever goes up, even when the clock goes back. `typed` is the same for its words alone. */
const words = cupboard('writing-words', 'records'), spare = new Map(), copied = new Map(), due = new Map(), reads = (s, key) => shelf(() => JSON.parse(s().getItem(key)));
const place = (key, d, text = S(d)) => {
  try { localStorage.setItem(key, text); spare.delete(key); shelf(() => sessionStorage.removeItem(key)) } catch {
    spare.set(key, d); shelf(() => sessionStorage.setItem(key, text)); if (d.dirty === false) shelf(() => localStorage.removeItem(key));      // the site has these words, so an older copy here is worse than none
  }
};
const copy = key => {
  due.delete(key); const d = records.get(key); if (!d) return;
  words.act('readwrite', s => { const q = s.get(key); q.onsuccess = () => { if (!(q.result?.at > d.at)) s.put(d, key) }; return q }, { durability: 'strict' }).then(r => { if (r !== null) copied.set(key, d.at) }).catch(() => {});
};
export const records = {
  get: key => [reads(() => sessionStorage, key), spare.get(key)].reduce((a, b) => b && (b.at || 0) > (a?.at || 0) ? b : a, reads(() => localStorage, key)),
  /* gives back what it wrote, as text */
  set(key, d) { d = { ...d, at: Math.max(Date.now(), (d.at || 0) + 1) }; const text = S(d); place(key, d, text); if (!due.has(key)) due.set(key, setTimeout(copy, 250, key)); return text },
  drop(key) { clearTimeout(due.get(key)); due.delete(key); spare.delete(key); shelf(() => localStorage.removeItem(key)); shelf(() => sessionStorage.removeItem(key)); words.act('readwrite', s => s.delete(key)).catch(() => {}) },
  /* will it be here after this tab has gone? */
  safe: key => { const at = records.get(key)?.at || 0; return copied.get(key) >= at || (reads(() => localStorage, key)?.at || 0) >= at },
  keys: () => [...new Set([...shelf(() => Object.keys(localStorage)) || [], ...spare.keys()])],
  /* Run this before anything is read: it puts back what only the database still has.
     A tab that closes can be slow to hand over its last words, and by then this one may have written the record without them. The news still brings them. */
  async recover() {
    addEventListener('storage', e => { const d = shelf(() => JSON.parse(e.newValue)), now = d?.typed && records.get(e.key); if (now && d.typed > (now.typed || 0)) records.set(e.key, { ...now, title: d.title, body: d.body, typed: d.typed, dirty: true }) });
    let keys; const all = await words.act('readonly', s => { const q = s.getAllKeys(); q.onsuccess = () => { keys = q.result }; return s.getAll() }).catch(() => null);
    all?.forEach((d, i) => { copied.set(keys[i], d.at); if (d.at > (records.get(keys[i])?.at || 0)) place(keys[i], d) });
  },
};

/* One draft under this key, kept the same in every tab. Whatever else is in the record (a rev, a slug) stays with it. */
export function localDraft(key) {
  const ears = new Set(), unsaved = new Set(), off = new AbortController(); let seen, given, later = 0;
  const load = () => records.get(key) || (seen ? JSON.parse(seen) : null), get = () => load() || { title: '', body: '' }; seen = S(load());
  /* Words written in another tab. They never replace words here that are still waiting to be saved, and are never saved back (see saver). */
  const hear = () => { clearTimeout(later); later = 0; if (unsaved.size || !load()) return; const s = S(load()); if (s === seen) return; const was = seen && JSON.parse(seen); seen = s; const d = get(); if (textOf(was) === textOf(d)) return; given = textOf(d); ears.forEach(f => f(d)) };
  addEventListener('storage', e => { if (e.key === key || e.key === null) later ||= setTimeout(hear, 60) }, { signal: off.signal });
  addEventListener('pageshow', e => { if (e.persisted) hear() }, { signal: off.signal }); document.addEventListener('visibilitychange', () => { if (!document.hidden) hear() }, { signal: off.signal });
  return {
    get,
    /* false when localStorage has no room left */
    set(doc) {
      if (doc.body == null) hear();                                             // a rev or a slug goes on top of what is there, so show what another tab wrote first
      const was = load(); seen = records.set(key, { title: '', body: '', ...was, ...doc, ...(doc.body != null && { typed: Math.max(Date.now(), (was?.typed || 0) + 1) }) }); if (doc.body != null) given = null; return !spare.has(key);
    },
    onRemoteChange(f) { ears.add(f); return () => ears.delete(f) },
    fromElsewhere: d => given != null && textOf(d) === given,
    hold(who, on) { on ? unsaved.add(who) : unsaved.delete(who) },
    destroy() { off.abort(); clearTimeout(later); ears.clear() },
  };
}

/* Saves what the editor holds, soon after it changes and always before the page goes away. */
export function saver(ed, draft) {
  let t = 0, waiting = false, told = false, cost = .5; const me = {}, clear = () => { clearTimeout(t); t = 0; waiting = false; draft.hold?.(me, false) };
  const flush = () => {
    if (!waiting) return; clearTimeout(t); t = 0; const from = performance.now(), d = ed.get(); if (textOf(d) === textOf(draft.get())) return clear();
    const ok = draft.set(d); clear();                                           // only now: Firefox can stop this halfway as a tab closes, and the next to ask then tries again
    cost = cost * .7 + (performance.now() - from) * .3;
    if (ok !== false) told = false; else if (!told) { told = true; ed.note('This browser has no room left, so what you write now lasts only until this tab closes.', 'OK') }
  }, hide = () => document.hidden && flush();
  const off = ed.on('change', (_, set) => { if (set && draft.fromElsewhere?.(set)) return clear(); draft.hold?.(me, true); waiting = true; t ||= setTimeout(flush, Math.min(150, 10 + cost * 30)) });      // a short piece is saved almost at every key, a long one a few times a second
  addEventListener('pagehide', flush); addEventListener('blur', flush); document.addEventListener('visibilitychange', hide);
  const stop = () => { flush(); off(); removeEventListener('pagehide', flush); removeEventListener('blur', flush); document.removeEventListener('visibilitychange', hide) };
  ed.on('destroy', stop);
  return { flush, destroy: stop };
}

/* ---------- a title that fills its box ---------- */
let probe, listening = false; const widths = new Map(), asked = new WeakMap(), titles = new Set();
function measure(cs, words) {
  const size = parseFloat(cs.fontSize) || 16, em = v => v === 'normal' ? 'normal' : parseFloat(v) / size + 'em';
  const css = { fontFamily: cs.fontFamily, fontWeight: cs.fontWeight, fontStyle: cs.fontStyle, fontStretch: cs.fontStretch, fontVariationSettings: cs.fontVariationSettings, fontFeatureSettings: cs.fontFeatureSettings, fontVariantCaps: cs.fontVariantCaps, fontKerning: cs.fontKerning, textTransform: cs.textTransform, letterSpacing: em(cs.letterSpacing), wordSpacing: em(cs.wordSpacing) };
  const key = JSON.stringify(css), miss = words.filter(w => !widths.has(key + w));
  if (miss.length) {
    if (!probe) { probe = document.createElement('div'); probe.setAttribute('aria-hidden', 'true'); probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden;contain:strict;white-space:pre' }
    if (!probe.isConnected) document.body.append(probe);
    probe.replaceChildren(...miss.map(w => { const s = document.createElement('span'); s.textContent = w; Object.assign(s.style, css, { fontSize: '100px', position: 'absolute' }); return s }));
    if (widths.size > 4000) widths.clear();
    miss.forEach((w, i) => widths.set(key + w, probe.children[i].getBoundingClientRect().width / 100));
    probe.replaceChildren();
  }
  return w => widths.get(key + w);
}
/* fit(h1, {width, height, lines, max, min}) sets the size at which whole words fill the box, and gives {size, lines}. Call it again on change and resize. */
export function fit(h1, opts = {}) {
  if (!listening) { listening = true; document.fonts?.addEventListener?.('loadingdone', () => { widths.clear(); for (const h of titles) h.isConnected ? fit(h) : titles.delete(h) }) }
  opts = { ...asked.get(h1), ...opts }; asked.set(h1, opts); titles.add(h1);
  const { lines = 3, max = 400, min = 24 } = opts, cs = getComputedStyle(h1), size0 = parseFloat(cs.fontSize);
  const width = opts.width ?? h1.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), height = opts.height ?? Infinity;
  const words = (h1.textContent.trim() || h1.dataset.placeholder || 'Title').split(/\s+/), w = measure(cs, [...words, 'a a', 'aa']);
  const gap = w('a a') - w('aa'), W = words.map(w), lead = cs.lineHeight === 'normal' ? 1.2 : parseFloat(cs.lineHeight) / size0, long = Math.max(...W);
  const pack = lim => { let n = 1, x = 0; for (const a of W) { if (x && x + gap + a > lim) { n++; x = 0 } x += (x ? gap : 0) + a } return n };
  let size = 0, used = 1;
  for (let n = 1; n <= Math.min(lines, words.length); n++) {
    let lo = long, hi = W.reduce((a, b) => a + b + gap, 0);
    if (pack(lo) <= n) hi = lo; else for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; pack(m) <= n ? hi = m : lo = m }
    const s = Math.min(width * .994 / hi, height / (n * lead), max); if (s > size * 1.015) { size = s; used = n }
  }
  const only = width * .994 / long, least = only < min && only > min * .75 ? only : min;      // one very long word may go a little under, if that keeps it whole
  size = Math.floor(Math.max(least, size) * 4) / 4;
  const put = () => { if (h1.style.fontSize !== size + 'px') h1.style.fontSize = size + 'px' };
  const brk = long * size > width ? 'anywhere' : 'normal';                      // only when even the smallest size cannot hold the longest word
  if (h1.style.overflowWrap !== brk) h1.style.overflowWrap = brk; put();
  /* Letters pair up differently across a space than the sums above can know, so count the lines really drawn and step down until they fit. */
  if (h1.textContent.trim() && h1.isConnected) {
    const r = document.createRange(); r.selectNodeContents(h1);
    const drawn = () => { const a = r.getClientRects()[0]; return a ? Math.max(1, Math.round((r.getBoundingClientRect().height - a.height) / (lead * size)) + 1) : 0 };
    let n = drawn(); const most = Math.max(1, lines); for (let i = 0; i < 60 && (n > most || n * lead * size > height + 1) && size > least; i++) { size = Math.max(least, Math.floor(size * .985 * 4) / 4); put(); n = drawn() }
    if (n) used = n;
  }
  return { size, lines: used };
}
