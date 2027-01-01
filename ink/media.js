/* Files. Where they are kept, what they look like, and how a picture, a loop or a player is drawn. */
import { parse, write, settle as decide, dressing, hex, vector, PRINTS } from './markdown.js';
import { cupboard, el, reduced } from './ink.js';

const breathe = () => window.scheduler?.yield ? scheduler.yield() : new Promise(r => setTimeout(r));
class Refusal extends Error {}

/* ---------- the cupboard: blobs in IndexedDB, plain facts in localStorage so that a page can lay itself out at once ---------- */
const FACTS = 'writing:media', PARTS = ['file', 'poster', 'mask', 'small', 'clear', ...PRINTS];
let facts = {}; const readFacts = () => { try { facts = { ...JSON.parse(localStorage.getItem(FACTS)), ...facts } } catch {} }; readFacts();
const keepFacts = (hash, f) => { if (only) return void (facts[hash] = f); try { facts = { ...facts, ...JSON.parse(localStorage.getItem(FACTS)) } } catch {} facts[hash] = f; try { localStorage.setItem(FACTS, JSON.stringify(facts)) } catch {} };
const memory = new Map(), cup = cupboard('writing', 'media', { keyPath: 'hash' }), act = cup.act; let lasting = true;      // false once files can only live in memory
const full = e => /quota/i.test(e?.name + e?.message);
async function put(rec) {
  if (!await cup.open()) { memory.set(rec.hash, rec); lasting = false; return }
  try { await act('readwrite', s => s.put(rec)) } catch (e) {
    if (full(e)) throw e;
    try {                                                                       // some private windows refuse Blobs but take plain bytes
      const flat = { ...rec }; for (const k of PARTS) if (rec[k]) flat[k] = { bytes: await rec[k].arrayBuffer(), type: rec[k].type };
      await act('readwrite', s => s.put(flat));
    } catch (e2) { if (full(e2)) throw e2; memory.set(rec.hash, rec); lasting = false }
  }
}
async function take(hash) {
  if (only) return null; if (memory.has(hash)) return memory.get(hash);
  const r = await act('readonly', s => s.get(hash)).catch(() => null); if (!r) return null;
  for (const k of PARTS) if (r[k] && !(r[k] instanceof Blob)) r[k] = new Blob([r[k].bytes], { type: r[k].type }); return r;
}

/* ---------- the seam to the site ----------
   onStored(f): f({hash, facts, parts: {file, poster?, mask?, small?}}) with Blobs, each time a file is taken in, whether or not it was known, and when a mask
   is made later for a drawing (then parts holds only the mask). Returns an off function. stored(hash) gives the same again, or null, say after a reload.
   elsewhere(f): f(hash, part) is the address of a file this browser does not have. only: never look in this browser, for pages that visitors read.
   know({hash: facts}): what the caller knows about files, needed before one can be drawn. Figures waiting for them are drawn at once. */
const heard = new Set(), partsOf = r => Object.fromEntries(PARTS.filter(k => r[k]).map(k => [k, r[k]]));
const tell = (hash, facts, parts) => heard.forEach(f => f({ hash, facts, parts }));
const onStored = f => { heard.add(f); return () => heard.delete(f) };
const stored = async hash => { const r = await take(hash); return r && { hash, facts: r.facts, parts: partsOf(r) } };
let site = null, only = false; const elsewhere = (f, alone = false) => { site = f; only = alone };
const know = all => { for (const h in all) { const had = factsOf('media/' + h); keepFacts(h, { ...all[h], ...had }); if (!had) isBack('media/' + h) } };

/* ---------- one entry per file, holding its object URLs ---------- */
const entries = new Map(), alias = new Map();
const real = src => alias.get(src) || (src?.startsWith('pending:') ? '' : src || '');
/* Pictures still being stored get their real names on the way to Markdown. */
const toMarkdown = nodes => write(nodes.map(n => n.type === 'media' ? { ...n, attrs: { ...n.attrs, src: real(n.attrs.src) } } : n));
function entry(ref) {
  ref = real(ref); let e = entries.get(ref); if (!e) entries.set(ref, e = { ref, urls: {}, held: 0, t: 0 }); return e;
}
function factsOf(ref) {
  const m = /^media\/([\w-]+)$/.exec(real(ref)); if (!m) return null;
  if (!facts[m[1]]) readFacts(); return facts[m[1]] || null;
}
/* part: file | poster | mask. Resolves to a URL, or null if there is no such file. */
function url(ref, part = 'file') {
  const e = entry(ref); if (e.urls[part]) return Promise.resolve(e.urls[part]);
  return (e['wait_' + part] ||= find(e, part)).then(u => { delete e['wait_' + part]; return u });
}
async function find(e, part) {
  const half = /^(\w+)@(\d)$/.exec(part);
  if (half) {                                                                   // the same picture halved so many times, for browsers that skip pixels
    try { const u = await url(e.ref, half[1]), i = u && await loadImage(u); if (!i) return null; const b = await blobOf(shrink(i, i.naturalWidth, i.naturalHeight, .5 ** half[2], 5), 'image/png'); return e.urls[part] = URL.createObjectURL(b) } catch { return null }
  }
  const hash = /^media\/([\w-]+)$/.exec(e.ref)?.[1]; if (!hash) return null;
  const r = await take(hash); if (r?.facts && !facts[hash]) keepFacts(hash, r.facts); const f = factsOf(e.ref);
  const has = r ? r[part] : site && f && (part === 'file' || f[part]); if (has) return e.urls[part] ||= r ? URL.createObjectURL(has) : site(hash, part);
  if (!f || only && part !== 'mask') return null; if (part === 'clear' || PRINTS.includes(part)) return await make(e.ref, part) ? e.urls[part] : null;
  if (part !== 'mask') return null; const u = await url(e.ref); return u && (e.urls.mask = await maskUrl(f, u, hash));
}
const hold = ref => { const e = entry(ref); e.held++; clearTimeout(e.t); return e };
const let_go = ref => { const e = entry(ref); if (--e.held > 0) return; e.t = setTimeout(() => { if (e.held > 0) return; for (const k in e.urls) if (e.urls[k]?.startsWith('blob:')) URL.revokeObjectURL(e.urls[k]); e.urls = {} }, 30000) };

/* ---------- looking at pixels ---------- */
const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
const pen = c => c.getContext('2d', { willReadFrequently: true });
const blobOf = (c, type = 'image/png', q) => new Promise(r => c.toBlob(r, type, q));
const loadImage = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => (i.decode ? i.decode().catch(() => {}) : Promise.resolve()).then(() => ok(i)); i.onerror = no; i.src = src });
/* Safari's engine shrinks a big picture by dropping pixels, which breaks fine lines on an ordinary screen. Hand it one near the size it is drawn at. */
const skips = /AppleWebKit/.test(navigator.userAgent) && !/Chrom/.test(navigator.userAgent);
function crisp(pic, ref, part, wide, set) {
  if (!skips || !('ResizeObserver' in window)) return () => {}; let had = 0, on = true;
  const ro = new ResizeObserver(async () => {
    const px = pic.clientWidth * devicePixelRatio, k = px && devicePixelRatio < 2 ? Math.max(0, Math.min(5, Math.floor(Math.log2(wide / px) + .02))) : had; if (k === had) return; had = k;
    const u = await url(ref, k ? part + '@' + k : part); if (u) await loadImage(u).catch(() => {}); if (on && had === k && u) set(u);
  });
  ro.observe(pic); return () => { on = false; ro.disconnect() };
}
const lum = (r, g, b) => (.2126 * r + .7152 * g + .0722 * b) / 255;
const away = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 441;

/* Halved again and again, so that every browser averages pixels and coloured text fringes cancel out. */
function shrink(img, w, h, k, most = 3) {
  let n = 0; while (k * 2 ** (n + 1) <= 1.001 && n < most) n++; let c = canvas(w * k * 2 ** n, h * k * 2 ** n), x = pen(c); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
  while (n--) { const s = canvas(n ? c.width / 2 : w * k, n ? c.height / 2 : h * k); x = pen(s); x.drawImage(c, 0, 0, s.width, s.height); c = s } return c;
}
/* A big filled shape in a real colour is a logo or a badge, and its colour is the point of it. */
const badge = (on, W, H, c) => (Math.max(...c) - Math.min(...c)) / 255 >= .25 && solid(on, W, H) > .4;
/* How much of what is marked lies well inside a mark: near 0 for lines and letters, near 1 for filled areas. */
function solid(on, W, H) {
  const r = Math.max(2, Math.round(Math.max(W, H) * .014)); let n = 0, deep = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (on(y * W + x)) { n++; if (x >= r && y >= r && x < W - r && y < H - r && on(y * W + x - r) && on(y * W + x + r) && on((y - r) * W + x) && on((y + r) * W + x)) deep++ }
  return deep / (n || 1);
}
/* What kind of picture is this?
   ink:   one ink on a clear, white or black ground. how: alpha (the file is its own stencil), dark or light (which end of the scale is ink).
   plate: a graphic in several colours on a clear or white ground; it needs something light behind it.
   photo: everything else. It has its own ground. */
function look(img, w, h) {
  const k = Math.min(1, 440 / Math.max(w, h)), c = shrink(img, w, h, k), x = pen(c), W = c.width, H = c.height;
  const d = x.getImageData(0, 0, W, H).data, N = W * H, photo = { tone: 'photo' };
  const ring = []; for (let i = 0; i < W; i++) ring.push(i, (H - 1) * W + i); for (let i = 1; i < H - 1; i++) ring.push(i * W, i * W + W - 1);
  const clearRing = ring.filter(i => d[i * 4 + 3] < 24).length / ring.length; let clearAll = 0; for (let i = 0; i < N; i++) if (d[i * 4 + 3] < 24) clearAll++;
  const clear = clearRing > .5 || clearAll / N > .3;
  let ground;
  if (clear) {
    let x0 = W, x1 = -1, y0 = H, y1 = -1, solid = 0, light = 0, seen = 0, sum = [0, 0, 0], sw = 0;
    for (let i = 0; i < N; i++) {
      const a = d[i * 4 + 3]; if (a < 24) continue; const q = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]];
      if (a > 240) { solid++; const X = i % W, Y = i / W | 0; if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y }
      seen++; if (lum(...q) > .72) light++; if (a > 90) { sw++; for (let j = 0; j < 3; j++) sum[j] += q[j] }
    }
    if (!seen) return { ...photo, empty: true };
    if (solid > N * .2 && solid / ((x1 - x0 + 1) * (y1 - y0 + 1)) > .94) return photo;        // a window with a shadow, a sticker with round corners
    const mean = sum.map(v => v / (sw || 1)); let off = 0;
    for (let i = 0; i < N; i++) if (d[i * 4 + 3] > 90 && away([d[i * 4], d[i * 4 + 1], d[i * 4 + 2]], mean) > .16) off++;
    if (off / (sw || 1) < .02 && seen / N < .6) return badge(i => d[i * 4 + 3] > 90, W, H, mean) ? { tone: 'plate', how: 'alpha' } : { tone: 'ink', how: 'alpha', ...(lum(...mean) > .6 && { dark: true }) };
    const dark = light / seen > .3 && (() => {                                    // pale lines need a dark ground; pale boxes with dark outlines do not
      const L = i => lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]), on = i => d[i * 4 + 3] > 90; let n = 0; for (let i = 0; i < N; i++) if (on(i) && L(i) < .3) n++;
      n /= sw || 1; return n < .06 && (n < .002 || solid(i => on(i) && L(i) > .72, W, H) < .5);
    })();
    ground = dark ? [17, 17, 17] : [255, 255, 255];
    const one = !dark && oneInk(d, W, H, ground, true);
    if (one && even(img, w, h, k, d, W, H, ground, one)) return { tone: badge(i => away(over(d, i, ground), ground) > .09, W, H, one) ? 'plate' : 'ink', how: 'dark', g: ground, i: one };
    return dark ? { tone: 'plate', dark: true } : { tone: 'plate' };
  }
  const bins = {}; for (const i of ring) { const key = (d[i * 4] >> 4) + ',' + (d[i * 4 + 1] >> 4) + ',' + (d[i * 4 + 2] >> 4); (bins[key] ||= []).push(i) }
  const top = Object.values(bins).sort((a, b) => b.length - a.length)[0]; ground = [0, 1, 2].map(j => top.reduce((s, i) => s + d[i * 4 + j], 0) / top.length);
  const flat = ring.filter(i => away([d[i * 4], d[i * 4 + 1], d[i * 4 + 2]], ground) < .05).length / ring.length, L = lum(...ground), chroma = (Math.max(...ground) - Math.min(...ground)) / 255;
  const paper = L > .84 && chroma < .14, black = L < .12;
  if (flat < .85 || !(paper || black)) return photo;
  let same = 0; for (let i = 0; i < N; i++) if (away([d[i * 4], d[i * 4 + 1], d[i * 4 + 2]], ground) < .05) same++;
  if (same / N < .22) return photo;
  const one = oneInk(d, W, H, ground);
  if (one && even(img, w, h, k, d, W, H, ground, one)) return { tone: badge(i => away(over(d, i, ground), ground) > .09, W, H, one) ? black ? 'photo' : 'plate' : 'ink', how: black ? 'light' : 'dark', g: ground.map(Math.round), i: one };
  return paper ? { tone: 'plate', ground: hex(ground) } : photo;
}
const over = (d, i, g) => { const a = d[i * 4 + 3] / 255; return [0, 1, 2].map(j => d[i * 4 + j] * a + g[j] * (1 - a)) };
/* The single ink, if every mark lies on the line between it and the ground. */
function oneInk(d, W, H, g) {
  const marks = []; let far = 0;
  for (let i = 0; i < W * H; i++) { const p = over(d, i, g), a = away(p, g); if (a > .09) { marks.push([p, a]); if (a > far) far = a } }
  if (marks.length < 20 || marks.length / (W * H) > .62) return null;
  const deep = marks.filter(m => m[1] > far * .82), ink = [0, 1, 2].map(j => deep.reduce((s, m) => s + m[0][j], 0) / deep.length);
  if (Math.abs(lum(...ink) - lum(...g)) < .3) return null;
  const v = ink.map((c, j) => c - g[j]), vv = v[0] ** 2 + v[1] ** 2 + v[2] ** 2; let off = 0;
  for (const [p] of marks) { const t = v.reduce((s, c, j) => s + c * (p[j] - g[j]), 0) / vv; if (away(p, g.map((c, j) => c + v[j] * t)) > .085) off++ }
  return off / marks.length < .02 ? ink.map(Math.round) : null;
}
/* Flat marks, not shading: seen at full size where the picture is busiest, soft slopes between grey neighbours mean a photograph. */
function even(img, w, h, k, d, W, H, g, ink) {
  const cell = 24, spots = []; for (let y = 0; y < H; y += cell) for (let x = 0; x < W; x += cell) { let n = 0; for (let j = y; j < Math.min(H, y + cell); j += 2) for (let i = x; i < Math.min(W, x + cell); i += 2) if (away(over(d, j * W + i, g), g) > .09) n++; spots.push([n, x, y]) }
  spots.sort((a, b) => b[0] - a[0]); const P = 160, c = canvas(P, P), x = pen(c), v = ink.map((q, j) => q - g[j]), vv = v[0] ** 2 + v[1] ** 2 + v[2] ** 2; let grey = 0, marks = 0;
  for (const [, sx, sy] of [0, 3, 8, 16].map(n => spots[n]).filter(Boolean)) {
    x.clearRect(0, 0, P, P); const cx = Math.max(0, Math.round(Math.min(w - P, sx / k))), cy = Math.max(0, Math.round(Math.min(h - P, sy / k))); x.drawImage(img, -cx, -cy, w, h);
    const q = x.getImageData(0, 0, P, P).data, t = new Float32Array(P * P); for (let i = 0; i < P * P; i++) { const p = over(q, i, g); t[i] = (v[0] * (p[0] - g[0]) + v[1] * (p[1] - g[1]) + v[2] * (p[2] - g[2])) / vv }
    for (let j = 1; j < P - 1; j++) for (let i = 1; i < P - 1; i++) { const o = j * P + i, z = t[o]; if (z < .06) continue; marks++; if (z > .9) continue; const m = Math.max(Math.abs(t[o - 1] - z), Math.abs(t[o + 1] - z), Math.abs(t[o - P] - z), Math.abs(t[o + P] - z)); if (m > .0025 && m < .05) grey++ }
  }
  return grey / (marks || 1) < .3;
}
/* Darkness becomes opacity: a stencil to be painted in the page's own ink. Worked in strips so typing never waits for it. */
async function stencil(img, w, h, f, vector) {
  const k = vector ? 2600 / Math.max(w, h) : Math.min(1, 3000 / Math.max(w, h)), c = canvas(w * k, h * k), x = pen(c); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
  const g = f?.g || [255, 255, 255], i = f?.i || [0, 0, 0], v = i.map((q, j) => q - g[j]), vv = (v[0] ** 2 + v[1] ** 2 + v[2] ** 2) || 1, strip = 160;
  for (let y = 0; y < c.height; y += strip) {
    const im = x.getImageData(0, y, c.width, Math.min(strip, c.height - y)), d = im.data;
    for (let p = 0; p < d.length; p += 4) { const a = d[p + 3] / 255, t = a * (v[0] * (d[p] - g[0]) + v[1] * (d[p + 1] - g[1]) + v[2] * (d[p + 2] - g[2])) / vv; d[p] = d[p + 1] = d[p + 2] = 0; d[p + 3] = Math.max(0, Math.min(1, (t - .035) / .93)) * 255 }
    x.putImageData(im, 0, y); await breathe();
  }
  return blobOf(c);
}
async function maskUrl(f, src, hash) {
  try {
    const img = await loadImage(src), w = f?.w || img.naturalWidth, h = f?.h || img.naturalHeight; let how = f?.how ? f : look(img, w, h);
    if (!how.how) how = { how: 'dark', g: [255, 255, 255], i: [0, 0, 0] };
    if (how.how === 'alpha') return src;
    const mask = await stencil(img, w, h, how, vector(f));
    if (!only) { const known = { ...f, mask: true }; keepFacts(hash, known); take(hash).then(r => r && put({ ...r, mask, facts: known })).catch(() => {}); tell(hash, known, { mask }) }
    return URL.createObjectURL(mask);
  } catch { return null }
}

/* ---------- printing a picture ----------
   A print is a stencil too, twice as fine as it is shown, so that one is right for every size. Dark parts are opaque. */
const PITCH = 12, BIG = 2160;
const printed = f => { const long = Math.max(f.w, f.h); return vector(f) ? BIG : Math.round(Math.min(BIG, Math.max(900, long * 2))) };
/* How dark each pixel is, 0 to 1, stretched so that a dull picture still has a light and a dark end, and sharpened a little. */
async function darkness(img, w, h) {
  const c = canvas(w, h), x = pen(c); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, w, h);
  const N = w * h, d = new Float32Array(N), bins = new Uint32Array(256);
  for (let y = 0; y < h; y += 160) { const n = Math.min(160, h - y), q = x.getImageData(0, y, w, n).data; for (let i = 0, o = y * w; i < q.length; i += 4, o++) { const L = lum(q[i], q[i + 1], q[i + 2]); d[o] = L; bins[L * 255 | 0]++ } await breathe() }
  const at = p => { let n = 0; for (let i = 0; i < 256; i++) if ((n += bins[i]) >= N * p) return i / 255; return 1 };
  let a = at(.01), b = at(.985); if (b - a < .5) { const m = (a + b) / 2; a = Math.max(0, m - .25); b = Math.min(1, m + .25) }
  for (let i = 0; i < N; i++) d[i] = 1 - Math.max(0, Math.min(1, (d[i] - a) / (b - a)));
  const s = Math.max(1, Math.round(w / 700)), out = new Float32Array(N);
  for (let y = 0; y < h; y++) { const u = Math.max(0, y - s) * w, v = Math.min(h - 1, y + s) * w, o = y * w; for (let i = 0; i < w; i++) { const z = d[o + i], near = (d[u + i] + d[v + i] + d[o + Math.max(0, i - s)] + d[o + Math.min(w - 1, i + s)]) / 4; out[o + i] = Math.max(0, Math.min(1, z + (z - near) * .7)) } if (y % 200 === 199) await breathe() }
  return out;
}
/* For each point of one cell of the screen, the share of the cell that is inked before it. Round dots that meet in the shadows, leaving round gaps. */
const CELL = 64; let ranks;
const dotRanks = () => {
  if (ranks) return ranks; const s = new Float32Array(CELL * CELL), cos = i => Math.cos(2 * Math.PI * i / CELL); for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) s[y * CELL + x] = cos(x) + cos(y);
  const order = [...s.keys()].sort((a, b) => s[b] - s[a]); ranks = new Float32Array(CELL * CELL); order.forEach((k, i) => { ranks[k] = i / order.length }); return ranks;
};
const SCREEN = {
  dots: () => { const r = dotRanks(), k = CELL / PITCH / Math.SQRT2; return (x, y) => r[((x - y + 6e3) * k & CELL - 1) * CELL + ((x + y) * k & CELL - 1)] },
  lines: () => { const a = 38 * Math.PI / 180, sx = Math.sin(a) / PITCH, cy = Math.cos(a) / PITCH; return (x, y) => { const v = x * sx + y * cy; return Math.abs(v - Math.round(v)) * 2 } },
};
async function screened(img, f, print) {
  const long = print === 'clear' ? Math.min(2000, Math.max(f.w, f.h)) : print === 'tint' ? Math.min(1500, printed(f)) : printed(f), k = long / Math.max(f.w, f.h), w = Math.max(1, Math.round(f.w * k)), h = Math.max(1, Math.round(f.h * k));
  if (print === 'clear') { const c = canvas(w, h); pen(c).imageSmoothingQuality = 'high'; pen(c).drawImage(img, 0, 0, w, h); return blobOf(c, f.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp', .86) }
  const c = canvas(w, h), x = pen(c);
  if (print === 'grain') {                                                      // a dot or a gap for every third pixel, each passing on what it got wrong to its neighbours
    const W = Math.ceil(w / 3), H = Math.ceil(h / 3), d = await darkness(img, W, H), s = canvas(W, H), im = pen(s).createImageData(W, H); let seed = 7; const chance = () => (seed = seed * 16807 % 2147483647) / 2147483647 - .5;
    for (let y = 0; y < H; y++) { const back = y & 1, go = back ? -1 : 1; for (let n = 0; n < W; n++) { const i = back ? W - 1 - n : n, o = y * W + i, v = d[o], on = v > .5 + chance() * .36, e = v - on; if (on) im.data[o * 4 + 3] = 255; const r = i + go; if (r >= 0 && r < W) { d[o + go] += e * 7 / 16; if (y < H - 1) d[o + W + go] += e / 16 } if (y < H - 1) { d[o + W] += e * 5 / 16; if (i - go >= 0 && i - go < W) d[o + W - go] += e * 3 / 16 } } }
    pen(s).putImageData(im, 0, 0); x.imageSmoothingEnabled = false; x.drawImage(s, 0, 0, W * 3, H * 3); return blobOf(c);
  }
  const d = await darkness(img, w, h), rank = SCREEN[print]?.();
  for (let y = 0; y < h; y += 100) {
    const n = Math.min(100, h - y), im = x.createImageData(w, n);
    for (let j = 0; j < n; j++) for (let i = 0; i < w; i++) { const o = (y + j) * w + i, v = Math.min(.95, (d[o] - .03) / .97), a = rank ? .5 + (v - rank(i, y + j)) * 6 : v; im.data[(j * w + i) * 4 + 3] = v <= .012 ? 0 : Math.round(Math.max(0, Math.min(1, a)) * 24) / 24 * 255 }      // few levels, so the file is small
    x.putImageData(im, 0, y); await breathe();
  }
  return blobOf(c);
}
/* Makes one copy of a picture, unless it is there already, and keeps it with the picture. false if it cannot be made. */
const making = new Map();
function make(ref, print) {
  ref = real(ref); const key = ref + print; if (making.has(key)) return making.get(key);
  const p = (async () => {
    const hash = /^media\/([\w-]+)$/.exec(ref)?.[1], e = entry(ref); if (e.urls[print]) return true; let r = hash && await take(hash); const f = factsOf(ref); if (!f) return false;
    if (r ? r[print] : f[print]) { e.urls[print] = r ? URL.createObjectURL(r[print]) : site(hash, print); return true }
    const src = await url(ref), img = await loadImage(src), blob = await screened(img, f, print); if (!blob) return false;
    /* A picture that came from the site is kept here too: that is where the copy is sent from. */
    r ||= { hash, file: await (await fetch(src)).blob(), name: '', at: Date.now() }; const known = { ...factsOf(ref), [print]: true };
    await put({ ...await take(hash) || r, [print]: blob, facts: known }); keepFacts(hash, known); e.urls[print] = URL.createObjectURL(blob); tell(hash, known, { [print]: blob }); await loadImage(e.urls[print]).catch(() => {}); return true;
  })().catch(() => false).finally(() => making.delete(key));
  making.set(key, p); return p;
}

/* ---------- taking a file in ---------- */
const nameOf = (f, first) => { const n = (f.name || '').trim(); return !n || /^(image|blob)(\.\w+)?$/.test(n) ? first ? 'That file' : 'that file' : n.length > 48 ? n.slice(0, 30) + '…' + n.slice(-14) : n };
const sizeOf = n => n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n > 1e6 ? Math.round(n / 1e6) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
/* Width and height from the first bytes, so that room can be made before the picture is ready. */
function sizeIn(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), s = String.fromCharCode(...b.subarray(0, 30)); let w = 0, h = 0;
  try {
    if (s.startsWith('\x89PNG')) { w = v.getUint32(16); h = v.getUint32(20) } else if (s.startsWith('GIF8')) { w = v.getUint16(6, true); h = v.getUint16(8, true) }
    else if (s.startsWith('\xff\xd8')) { for (let i = 2; i < b.length - 9;) { if (b[i] !== 255) { i++; continue } const m = b[i + 1]; if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { h = v.getUint16(i + 5); w = v.getUint16(i + 7); break } i += m === 255 ? 1 : 2 + (m === 1 || (m >= 0xd0 && m <= 0xd9) ? 0 : v.getUint16(i + 2)) } }
    else if (s.startsWith('RIFF') && s.slice(12, 16) === 'VP8X') { w = 1 + (v.getUint32(24, true) & 0xffffff); h = 1 + (v.getUint32(27, true) >> 0 & 0xffffff) }
    else if (s.startsWith('RIFF') && s.slice(12, 16) === 'VP8 ') { w = v.getUint16(26, true) & 0x3fff; h = v.getUint16(28, true) & 0x3fff }
  } catch {}
  return w && h ? { w, h } : null;
}
async function sniff(file) {
  const b = new Uint8Array(await file.slice(0, 4096).arrayBuffer()), s = String.fromCharCode(...b), at = (t, i) => s.startsWith(t, i);
  const anim = /ANIM|acTL/.test(s.slice(0, 2048));
  if (at('\x89PNG', 0)) return { type: 'image/png', anim }; if (at('\xff\xd8\xff', 0)) return { type: 'image/jpeg' }; if (at('GIF8', 0)) return { type: 'image/gif', gif: 1 };
  if (at('RIFF', 0) && at('WEBP', 8)) return { type: 'image/webp', anim };
  if (at('\x1aE\xdf\xa3', 0)) return { type: 'video/webm', video: 1 };
  if (at('ftyp', 4)) { const brand = s.slice(8, 12), all = s.slice(8, 48); if (/avif|avis/.test(all)) return { type: 'image/avif', anim: brand === 'avis' }; if (/hei[cfsx]|mif1|hev[cx]/.test(all)) return { type: 'image/heic' }; return { type: 'video/mp4', video: 1 } }
  if (/^\s*(\ufeff|\xef\xbb\xbf)?\s*(<\?xml|<!--|<!DOCTYPE svg|<svg)/i.test(s) && /<svg[\s>]/i.test(s + (s.length === 4096 ? await file.text() : ''))) return { type: 'image/svg+xml', svg: 1 };
  if (/^(moov|mdat|wide|free|skip)$/.test(s.slice(4, 8))) return { type: 'video/mp4', video: 1 };
  if (/^image\//.test(file.type)) return { type: file.type }; if (/^video\//.test(file.type)) return { type: file.type, video: 1 };
  return null;
}
async function hashOf(file) {
  const part = 4 << 20, small = file.size <= part * 4, src = small ? file : new Blob([file.slice(0, part), file.slice(file.size / 2 | 0, (file.size / 2 | 0) + part), file.slice(-part), String(file.size)]), buf = await src.arrayBuffer();
  if (crypto.subtle) return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)).slice(0, 12), b => b.toString(16).padStart(2, '0')).join('');
  let a = 0xdeadbeef ^ file.size, z = 0x41c6ce57; for (const b of new Uint8Array(buf)) { a = Math.imul(a ^ b, 2654435761); z = Math.imul(z ^ b, 1597334677) } return (a >>> 0).toString(16).padStart(8, '0') + (z >>> 0).toString(16).padStart(8, '0') + file.size.toString(16);
}
/* An SVG with a real size, so every browser can rasterise it. It is only ever shown as an image, so nothing in it runs. */
async function svgFile(file) {
  const doc = new window.DOMParser().parseFromString(await file.text(), 'image/svg+xml'), r = doc.documentElement; if (r.localName !== 'svg' || doc.querySelector('parsererror')) throw new Error('svg');
  const U = { px: 1, '': 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, em: 16, rem: 16, ex: 8 }, len = v => { const m = /^\s*([\d.]+(?:e[+-]?\d+)?)\s*([a-z]*)\s*$/i.exec(v || ''); return m && U[m[2].toLowerCase()] ? m[1] * U[m[2].toLowerCase()] : 0 };
  await (await import('./bare.js')).bareSvg(doc, async b => { const u = URL.createObjectURL(b); try { const i = await loadImage(u); return await redraw(i, i.naturalWidth || 300, i.naturalHeight || 150, b.type === 'image/jpeg' ? b.type : 'image/png') } finally { URL.revokeObjectURL(u) } }); const vb = (r.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number); let w = len(r.getAttribute('width')), h = len(r.getAttribute('height'));
  if (!(w && h)) { if (vb[2] && vb[3]) { if (w) h = w * vb[3] / vb[2]; else if (h) w = h * vb[2] / vb[3]; else [w, h] = [vb[2], vb[3]] } else { w ||= 300; h ||= 150 } }
  if (!vb[3]) r.setAttribute('viewBox', `0 0 ${w} ${h}`); r.setAttribute('width', w); r.setAttribute('height', h); if (!r.getAttribute('xmlns')) r.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const out = d => new Blob([new XMLSerializer().serializeToString(d)], { type: 'image/svg+xml' }), all = q => [...doc.getElementsByTagName('*')].filter(n => q.test(n.localName)), blob = out(doc);
  /* Moving? Then also make a still of it, as it looks when it has drawn itself. */
  const moves = all(/^(animate|animateTransform|animateMotion|set)$/), anim = moves.length > 0 || /@keyframes/.test(all(/^style$/).map(n => n.textContent).join()); let still = blob;
  if (anim) {
    for (const m of moves) {
      const to = m.getAttribute('to'), vals = (m.getAttribute('values') || '').split(';').map(v => v.trim()).filter(Boolean), stays = m.getAttribute('fill') === 'freeze' || m.localName === 'set', v = vals.length ? vals[stays ? vals.length - 1 : vals.length >> 1] : to;
      const id = (m.getAttribute('href') || m.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '').slice(1), on = id ? all(/./).find(n => n.id === id) : m.parentNode, k = m.getAttribute('attributeName');
      if (on?.setAttribute && v && k) { if (m.localName === 'animateTransform') { if (stays && m.getAttribute('additive') !== 'sum') on.setAttribute('transform', `${m.getAttribute('type') || 'translate'}(${v})`) } else if (m.localName !== 'animateMotion') { on.setAttribute(k, v); if (on.style?.getPropertyValue(k)) on.style.setProperty(k, v) } }
    }
    moves.forEach(m => m.remove()); const st = doc.createElementNS('http://www.w3.org/2000/svg', 'style'); st.textContent = '*{animation-play-state:paused!important;animation-delay:-99998.7s!important;transition:none!important}'; r.append(st); still = out(doc);
  }
  /* Web text inside a drawing stops a page from reading its pixels, so look at the drawing without it. */
  const web = all(/^foreignObject$/); let bare = still; if (web.length) { web.forEach(n => n.remove()); bare = out(doc) }
  return { blob, w, h, anim, still, bare, web: web.length > 0 };
}
/* Is there an audible track? Walks MP4 boxes or looks for a WebM audio codec, then listens if the clip is short. */
async function hasSound(file, type, dur) {
  const bytes = async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer()), str = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s }; let track = false;
  if (type === 'video/webm') track = /A_(OPUS|VORBIS|AAC|PCM|MPEG|FLAC)/.test(str(await bytes(0, 1 << 20)));
  else for (let at = 0, n = 0; at < file.size && n < 200; n++) {
    const h = await bytes(at, at + 16), v = new DataView(h.buffer); if (h.length < 8) break; let size = v.getUint32(0); const kind = str(h.slice(4, 8)); if (size === 1 && h.length >= 16) size = Number(v.getBigUint64(8)); if (!size) size = file.size - at; if (size < 8) break;
    if (kind === 'moov') { track = /hdlr[^]{8}soun/.test(str(await bytes(at, Math.min(at + size, at + (16 << 20))))); break } at += size;
  }
  if (!track || dur > 12 || file.size > 60e6) return track;
  try { const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext, a = await new Ctx(1, 8000, 8000).decodeAudioData(await file.arrayBuffer()); for (let c = 0; c < a.numberOfChannels; c++) { const s = a.getChannelData(c); for (let i = 0; i < s.length; i += 7) if (Math.abs(s[i]) > .002) return true } return false } catch { return true }
}
const once = (t, ok, bad = 'error', ms = 15000) => new Promise((r, no) => { const end = f => () => { clearTimeout(k); r = r && (f(), null) }, k = setTimeout(end(() => no(new Error('slow'))), ms), a = end(() => r()), b = end(() => no(new Error('bad'))); t.addEventListener(ok, a, { once: true }); if (bad) t.addEventListener(bad, b, { once: true }) });
/* A seek is done before its frame is painted; wait for the frame. */
const shown = v => new Promise(r => { const t = setTimeout(r, 250); v.requestVideoFrameCallback?.(() => { clearTimeout(t); r() }) });
async function film(src) {
  const v = el('video'); v.muted = v.playsInline = true; v.preload = 'auto'; v.src = src; v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none;z-index:-1'; document.body.append(v);
  try {
  await once(v, 'loadedmetadata'); if (!v.videoWidth) throw new Error('no picture');
  if (!isFinite(v.duration)) { v.currentTime = 1e7; await once(v, 'durationchange', null, 4000).catch(() => {}) }
  const dur = isFinite(v.duration) ? v.duration : 0, w = v.videoWidth, h = v.videoHeight; let poster = null, best = 0;
  try {
    const k = Math.min(1, 1600 / Math.max(w, h)), c = canvas(w * k, h * k), x = pen(c);
    for (const t of [Math.min(.04, dur / 2), dur * .2, dur * .5]) {               // the first frame, unless it is black
      v.currentTime = t; await once(v, 'seeked', 'error', 5000); if (v.readyState < 2) await once(v, 'canplay', 'error', 4000).catch(() => {});
      await shown(v); x.drawImage(v, 0, 0, c.width, c.height); const s = canvas(16, 16); pen(s).drawImage(c, 0, 0, 16, 16); const d = pen(s).getImageData(0, 0, 16, 16).data; let L = 0; for (let i = 0; i < 1024; i += 4) L += lum(d[i], d[i + 1], d[i + 2]) / 256; best = Math.max(best, L); if (L > .035) break;
    }
    if (best > .002) poster = await blobOf(c, 'image/jpeg', .86);
  } catch {}
  return { w, h, dur, poster };
  } finally { v.remove(); v.removeAttribute('src'); v.load() }
}
/* File in, reference out. Throws a Refusal whose message can be shown as it stands. */
const missed = new Map();                                                      // figures waiting for a file this browser had lost
const whenBack = (ref, f) => { let s = missed.get(ref); if (!s) missed.set(ref, s = new Set()); s.add(f); return () => s.delete(f) };
const isBack = ref => { const s = missed.get(ref); missed.delete(ref); s?.forEach(f => f()) };
addEventListener('online', () => [...missed.keys()].forEach(isBack));
/* What the site takes. Any other picture this browser can show is redrawn as one that every browser can. */
const SHOWN = /^(image\/(png|jpeg|gif|webp|avif|svg\+xml)|video\/(mp4|webm|quicktime))$/, MOST = 95e6;
const redraw = (img, w, h, type) => { const c = canvas(w, h); pen(c).drawImage(img, 0, 0); return blobOf(c, type, .92) };
/* A copy for lists, where a picture is never wider than this. None if it would hardly be lighter. */
async function smaller(f, from) {
  if (from.size < 6e4) return null; const u = URL.createObjectURL(from);
  try { const i = await loadImage(u), w = i.naturalWidth || f.w, h = i.naturalHeight || f.h, b = await blobOf(shrink(i, w, h, Math.min(1, 800 / w), 5), from.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp', .82); return b?.size < from.size * .7 ? b : null } catch { return null } finally { URL.revokeObjectURL(u) }
}
async function store(file) {
  const kind = await sniff(file).catch(() => null); if (!kind) throw new Refusal(`${nameOf(file, 1)} isn’t a picture or a video.`);
  if (file.size > MOST) throw new Refusal(`${nameOf(file, 1)} is too big (${sizeOf(file.size)}), so it wasn’t added. Files can be up to ${sizeOf(MOST)}.`);
  const hash = await hashOf(file), ref = 'media/' + hash, known = facts[hash], had = known && await take(hash); if (had) { tell(hash, known, partsOf(had)); isBack(ref); return { ref, facts: known } }
  if (kind.video && !SHOWN.test(kind.type)) throw new Refusal(`Not every browser can play ${nameOf(file)}, so try an MP4 or WebM copy.`);
  let blob = new Blob([file], { type: kind.type }), f, poster = null, mask = null, small = null, u;
  try {
    /* What it says about where and when it was taken is never sent (bare.js). A picture that can't be cleaned is redrawn, and a film is refused. */
    const clean = kind.svg || !SHOWN.test(kind.type) ? blob : await (await import('./bare.js')).bare(blob, kind.type); if (clean) blob = clean; else if (kind.video) throw new Error('unknown'); else kind.redraw = true;
    if (kind.video) { u = URL.createObjectURL(blob); const v = await film(u); poster = v.poster; f = { w: v.w, h: v.h, type: kind.type, tone: 'photo', dur: +v.dur.toFixed(2), sound: await hasSound(blob, kind.type, v.dur), poster: !!poster } }
    else {
      let size; if (kind.svg) { size = await svgFile(file); blob = size.blob }
      u = URL.createObjectURL(blob); const img = await loadImage(u), w = size?.w || img.naturalWidth, h = size?.h || img.naturalHeight; if (!w || !h) throw new Error('empty');
      if (kind.redraw || !SHOWN.test(kind.type)) { kind.gif = kind.anim = false; kind.type = /hei[cf]|tiff|jpeg/.test(kind.type) ? 'image/jpeg' : 'image/png'; blob = await redraw(img, w, h, kind.type); URL.revokeObjectURL(u); u = URL.createObjectURL(blob) }
      let anim = kind.anim; if (kind.gif) { const b = new Uint8Array(await blob.arrayBuffer()); let n = 0; for (let i = 0; i < b.length - 3 && n < 2; i++) if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 2] === 4) n++; anim = n > 1 }
      let seen; if (!kind.svg) seen = look(img, w, h);
      else {
        let b; try { if (size.bare === blob) seen = look(img, w, h); else { b = URL.createObjectURL(size.bare); seen = look(await loadImage(b), w, h) } } catch { seen = { tone: 'plate' } } finally { if (b) URL.revokeObjectURL(b) }
        if (seen.empty) seen = { tone: 'plate' }; if (size.web) seen = { tone: seen.tone === 'ink' && !seen.g ? 'plate' : seen.tone === 'ink' ? seen.how === 'light' ? 'photo' : 'plate' : seen.tone, ...(seen.dark && { dark: true }), ...(seen.g && seen.how === 'dark' && { ground: hex(seen.g) }), fixed: true };
        if (size.anim) { anim = true; poster = size.still }
      }
      delete seen.empty; if (anim && seen.how !== 'alpha') seen.fixed = true;     // moving pictures cannot be turned into a stencil
      if (anim && seen.tone === 'ink' && !(kind.svg && seen.how === 'alpha')) { seen.tone = 'plate'; if (seen.how === 'light') seen.tone = 'photo'; if (seen.g && seen.how === 'dark') seen.ground = hex(seen.g); delete seen.how }
      f = { w: Math.round(w), h: Math.round(h), type: kind.type, ...seen, ...(anim && { anim: true }) };
      if (poster) f.poster = true; else if (anim) { const c = canvas(w, h); pen(c).drawImage(img, 0, 0, w, h); poster = await blobOf(c); f.poster = true }
      if (f.tone === 'ink' && f.how !== 'alpha') { mask = await stencil(img, w, h, f, kind.svg); f.mask = true }
    }
    small = await smaller(f, poster || mask || blob); if (small) f.small = true;
  } catch (e) {
    if (u) URL.revokeObjectURL(u);
    throw new Refusal(kind.video ? `This browser can’t play ${nameOf(file)}, so try an MP4 or WebM copy.` : `This browser can’t show ${nameOf(file)}, so try a JPEG or PNG copy.`);
  }
  try { await put({ hash, file: blob, poster, mask, small, name: file.name || '', facts: f, at: Date.now() }) } catch { URL.revokeObjectURL(u); throw new Refusal(file.size > 4e7 ? `${nameOf(file, 1)} is too big for this browser (${sizeOf(file.size)}), so it wasn’t added.` : `This browser has no room left for ${nameOf(file)} (${sizeOf(file.size)}), so it wasn’t added.`) }
  keepFacts(hash, f); const e = entry(ref); Object.assign(e.urls, { file: u, ...(poster && { poster: URL.createObjectURL(poster) }), ...(f.tone === 'ink' && { mask: mask ? URL.createObjectURL(mask) : u }) });
  await Promise.all([e.urls.mask, poster && e.urls.poster].filter(Boolean).map(s => loadImage(s).catch(() => {})));                     // ready to paint the moment it lands
  tell(hash, f, partsOf({ file: blob, poster, mask, small })); isBack(ref); return { ref, facts: f };
}
/* A file known only later: a stand-in reference now, the real one when it is stored. */
let later = 0; const waiting = new Map(), hints = new Map(), loading = new Set();
const pend = (file, size) => { const id = 'pending:' + ++later, p = store(file).then(r => { alias.set(id, r.ref); return r }); if (size) hints.set(id, size); loading.add(id); p.catch(() => {}).then(() => loading.delete(id)); waiting.set(id, p); return id };

/* ---------- what a figure is ---------- */
const settle = a => decide(a, factsOf(a.src), hints.get(a.src));
function dress(fig, s) {
  const { data, vars } = dressing(s); fig.className = 'media'; for (const k of ['vector', 'tall', 'plate', 'held']) if (!(k in data)) delete fig.dataset[k]; Object.assign(fig.dataset, data);
  fig.style.removeProperty('--own'); for (const k in vars) fig.style.setProperty(k, vars[k]);
}

/* ---------- drawing it ---------- */
const nearby = new WeakMap(), near = 'IntersectionObserver' in window ? new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { near.unobserve(e.target); const l = nearby.get(e.target); nearby.delete(e.target); l?.forEach(f => f()) } }, { rootMargin: '900px 0px' }) : null;
const loops = new Map(), onstage = 'IntersectionObserver' in window ? new IntersectionObserver(es => { for (const e of es) loops.get(e.target)?.(e.isIntersecting) }, { threshold: .2 }) : null;
let keyed = false; document.addEventListener('keydown', () => { keyed = true }, true); document.addEventListener('pointerdown', () => { keyed = false }, true);
const players = new Set(); document.addEventListener('visibilitychange', () => loops.forEach(f => f()));
const ICON = {
  play: '<path d="M7 4.6v14.8L19.4 12z"/>', pause: '<path d="M6.5 5h4v14h-4zM13.5 5h4v14h-4z"/>', again: '<path d="M12 5V1.8L6.9 6.1 12 10.4V7.2a5.4 5.4 0 1 1-5.4 5.4H4.4A7.6 7.6 0 1 0 12 5z"/>',
  sound: '<path d="M4 9v6h4l5 4.4V4.6L8 9zM15.6 8.2a5 5 0 0 1 0 7.6l1.3 1.5a7 7 0 0 0 0-10.6z"/>', mute: '<path d="M4 9v6h4l5 4.4V4.6L8 9zM21.4 9.9 20 8.5l-2.1 2.1-2.1-2.1-1.4 1.4 2.1 2.1-2.1 2.1 1.4 1.4 2.1-2.1 2.1 2.1 1.4-1.4-2.1-2.1z"/>',
  full: '<path d="M4 4h7v2.2H6.2V11H4zM20 20h-7v-2.2h4.8V13H20z"/>', small: '<path d="M11 11H4V8.8h4.8V4H11zM13 13h7v2.2h-4.8V20H13z"/>',
};
const icon = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;
const btn = (cls, name, label = '') => { const b = el('button', cls, { type: 'button', 'aria-label': label }); if (name) b.innerHTML = icon(name); b._n = name; b.set = (n, l) => { if (b._n !== n) { b._n = n; b.innerHTML = icon(n) } b.setAttribute('aria-label', l) }; return b };
const clock = t => { t = Math.max(0, Math.floor(t || 0)); return `${t / 60 | 0}:${String(t % 60).padStart(2, '0')}` };

/* Returns {box, destroy}. box is the picture itself, already the right shape; its contents arrive when it is near the screen.
   Given the box the server made, it is brought to life instead: what is there stays, and only what is missing is added. */
function draw(a, s, { zoom, still, gone, box: made, name = a.alt } = {}) {
  const box = made || el('div', 'box'), undo = [], ref = a.src, alt = a.alt || ''; let live = true;
  const destroy = () => { live = false; near?.unobserve(box); undo.forEach(f => f()); let_go(ref) }; const e = hold(ref), f = s.facts;
  if (!f) { if (gone && real(ref)) url(ref).then(u => live && gone(factsOf(ref) ? u : null)); return { box, destroy } }
  const say = (n, src) => { if (src) n.src = src; else if (live) gone?.(null) };
  const now = part => e.urls[part], there = q => made?.querySelector(q), pic = there('.pic') || el('div', 'pic'); if (!made) box.append(pic); there('noscript')?.remove();
  const when = go => { if (now(s.print || 'file') && (s.print || s.tone !== 'ink' || now('mask')) || !near || still) go(); else { const l = nearby.get(box); if (l) l.push(go); else { nearby.set(box, [go]); near.observe(box) } } };

  if (s.kind === 'image' || s.kind === 'anim' || still) {
    const old = there('.pic>img'), img = old || el('img', '', { alt, decoding: now('file') ? 'sync' : 'async', draggable: false }); if (!old) { img.width = f.w; img.height = f.h; pic.append(img) }
    img.onerror = () => { if (live && img.src) { gone?.(null) } };
    const part = s.print || (s.kind !== 'image' && (still || reduced()) ? 'poster' : 'file');
    if (s.tone === 'ink') {
      const paint = there('.paint') || el('span', 'paint', { 'aria-hidden': 'true' }), painted = paint.style.visibility === 'visible'; if (!paint.isConnected) pic.append(paint);
      const set = u => { if (!live) return; pic.classList.toggle('bare', !u); if (!u) return; const v = `url("${u}")`; paint.style.webkitMaskImage = v; paint.style.maskImage = v; paint.style.visibility = 'visible' };
      const own = s.print || (part === 'poster' ? 'poster' : 'mask'); pic.ink = set; if (!painted || own === 'poster') when(() => now(own) ? set(now(own)) : url(ref, own).then(set));
      if (s.print) { const k = (s.print === 'tint' ? Math.min(1500, printed(f)) : printed(f)) / Math.max(f.w, f.h); when(() => undo.push(crisp(pic, ref, s.print, f.w * k, set))) }
      else if (!(vector(f) && f.how === 'alpha')) when(() => undo.push(crisp(pic, ref, 'mask', f.how === 'alpha' ? f.w : f.w * (vector(f) ? 2600 / Math.max(f.w, f.h) : Math.min(1, 3000 / Math.max(f.w, f.h))), set)));
    }
    if (!old || part === 'poster') when(() => now(part) ? say(img, now(part)) : url(ref, part).then(async u => live && say(img, u || await url(ref))));
    if (s.tone !== 'ink' && !vector(f) && (s.kind === 'image' || part === 'poster')) when(() => undo.push(crisp(pic, ref, part, s.video ? Math.min(f.w, f.w * 1600 / Math.max(f.w, f.h)) : f.w, u => { img.src = u })));
    if (s.kind === 'anim' && !still) {                                            // a button that stops it, or with reduced motion lets it run
      let on = part === 'file', tap = 0; const b = btn('ink-play'), show = () => { box.classList.toggle('runs', on); b.set(on ? 'pause' : 'play', on ? 'Stop animation' : 'Play animation') }; show(); box.append(b);
      pic.addEventListener('click', () => { box.classList.add('near'); clearTimeout(tap); tap = setTimeout(() => box.classList.remove('near'), 2600) }); undo.push(() => clearTimeout(tap));
      b.onclick = async ev => { ev.stopPropagation(); on = !on; show(); const u = await url(ref, on ? 'file' : 'poster'); if (live) { say(img, u); pic.ink?.(u) } };
    }
    if (zoom && s.kind === 'image') { const b = el('button', 'ink-zoom', { type: 'button', 'aria-label': name ? `See larger: ${name}` : 'See larger' }); b.onclick = () => zoom(box); pic.append(b) }
    return { box, destroy };
  }

  const v = there('.pic>video') || el('video'); v.controls = v.autoplay = false; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'metadata'; v.width = f.w; v.height = f.h; if (alt) v.setAttribute('aria-label', alt); v.tabIndex = -1; v.disablePictureInPicture = true; if (!v.isConnected) pic.prepend(v);
  const poster = u => { if (u && live) { if (!v.poster) v.poster = u; let i = there('.pic>.still'); if (!i) { i = el('img', 'still', { alt: '', draggable: false }); i.src = u; pic.append(i) } const off = () => i.remove(); v.addEventListener('playing', () => v.requestVideoFrameCallback ? v.requestVideoFrameCallback(off) : v.addEventListener('timeupdate', off, { once: true }), { once: true }); v.addEventListener('seeked', () => shown(v).then(off), { once: true }) } };
  if (f.poster) when(() => now('poster') ? poster(now('poster')) : url(ref, 'poster').then(poster));
  let tries = 0; v.onerror = () => {                                             // a decoder can stumble when many films wake at once: try again, and only call the file lost if it is
    if (!live || !v.src) return; if (tries++ < 2) return setTimeout(() => { if (!live || !v.src) return; const on = box.classList.contains('runs') || s.kind === 'loop'; v.load(); if (on) s.kind === 'loop' ? loops.get(box)?.() : v.play().catch(() => {}) }, 500 * tries);
    (/^blob:/.test(v.src) ? url(ref) : Promise.resolve(null)).then(u => { if (live && !u) gone?.(null) });
  };
  undo.push(() => { v.pause(); v.removeAttribute('src'); v.load() });

  if (s.kind === 'loop') {
    v.muted = v.defaultMuted = v.loop = true; v.setAttribute('muted', '');
    let seen = false, ran = false, want = !reduced(), tap = 0; const b = btn('ink-pause', 'pause', 'Pause'), big = btn('ink-play', 'play', 'Play'); box.append(b, big);
    const show = () => { const on = want && !v.paused; ran ||= on; box.classList.toggle('runs', on); box.classList.toggle('held', !want); b.set(want ? 'pause' : 'play', want ? 'Pause' : 'Play'); big.hidden = want || ran; b.hidden = !big.hidden };
    const go = vis => { if (vis != null) seen = vis; if (!v.src) return; if (want && seen && !document.hidden) v.play().catch(e => { if (e.name === 'NotAllowedError' && live) { want = false; show() } }); else v.pause() };
    const flip = ev => { ev?.stopPropagation(); want = !want; seen = true; go(); show(); box.dispatchEvent(new CustomEvent('ink-touch')) };
    b.onclick = big.onclick = flip; v.onplay = v.onpause = show; show();
    pic.addEventListener('click', () => { box.classList.add('near'); clearTimeout(tap); tap = setTimeout(() => box.classList.remove('near'), 2600) });
    when(() => { const set = u => { if (!live) return; if (!v.src) say(v, u); go() }; now('file') ? set(now('file')) : url(ref).then(set) });
    loops.set(box, go); onstage ? onstage.observe(box) : go(true); undo.push(() => { loops.delete(box); onstage?.unobserve(box); clearTimeout(tap) });
    return { box, destroy };
  }

  /* the player */
  const big = btn('ink-play', 'play', alt ? `Play: ${alt}` : 'Play video'), bar = el('div', 'ink-bar', { role: 'group', 'aria-label': 'Video controls' }), pp = btn('', 'play', 'Play'), line = el('input', '', { type: 'range', min: 0, max: Math.max(.1, f.dur || 1), step: .05, value: 0, 'aria-label': 'Where in the video' }), time = el('span', 'time'), snd = btn('', 'sound', 'Turn sound off'), fs = btn('', 'full', 'Full screen');
  bar.append(pp, line, time); if (f.sound) bar.append(snd); if (document.fullscreenEnabled || document.webkitFullscreenEnabled || v.webkitEnterFullscreen) bar.append(fs); box.append(big, bar); v.preload = 'none';
  let begun = false, rest = 0, dragging = false, raf = 0, goal = null, awake = false, finger = false; const total = () => isFinite(v.duration) && v.duration || f.dur || 0;
  const paint = () => { const t = goal ?? v.currentTime, T = total(); if (!dragging) line.value = t; line.style.setProperty('--at', T ? t / T : 0); time.textContent = `${clock(t)} / ${clock(T)}`; line.setAttribute('aria-valuetext', `${clock(t)} of ${clock(T)}`) };
  const tick = () => { paint(); raf = v.paused ? 0 : requestAnimationFrame(tick) };
  const sleep = () => { if (!v.paused && !(keyed && bar.matches(':focus-within'))) box.classList.remove('awake') };                                       // the bar waits only for someone steering it by keyboard
  const wake = () => { box.classList.add('awake'); clearTimeout(rest); if (!v.paused) rest = setTimeout(sleep, 2200) };
  const show = () => { const on = !v.paused, end = v.ended, had = document.activeElement === big; box.classList.toggle('runs', on); box.classList.toggle('begun', begun); pp.set(on ? 'pause' : end ? 'again' : 'play', on ? 'Pause' : end ? 'Play again' : 'Play'); if (had && begun && !end) pp.focus({ preventScroll: true }); big.hidden = begun && !end; big.set(end ? 'again' : 'play', end ? 'Play again' : big.getAttribute('aria-label')); wake() };
  const src = async () => { if (begun) v.preload = 'auto'; if (!v.src) { const u = now('file') || await url(ref); if (!live) return false; say(v, u); if (!u) return false } return true };
  const play = async () => { const had = now('file') || await url(ref); if (!had) return gone?.(null); await src(); players.forEach(p => p !== v && p.pause()); begun = true; const reads = !big.hidden && !box.closest('.ProseMirror'); v.play().catch(() => {}); if (!raf) raf = requestAnimationFrame(tick); show(); if (reads) pp.focus({ preventScroll: true }) };
  let held = false; const flip = () => { if (v.paused) { held = false; return play() } held = v.seeking; v.pause(); if (held) setTimeout(() => { held = false }, 1500) };      // WebKit can start again by itself when paused in the middle of a jump
  const seek = async t => {
    goal = Math.max(0, Math.min(total(), t)); begun = true; paint(); show(); if (!await src()) return;
    if (v.readyState < 1) await once(v, 'loadedmetadata').catch(() => {}); if (goal != null && live && v.readyState) { v.currentTime = goal; goal = null }
  };
  when(() => url(ref).then(u => { if (!live) return; if (!u) gone?.(null); else if (!f.poster) { v.preload = 'metadata'; say(v, u + '#t=0.01') } }));
  big.onclick = pp.onclick = ev => { ev.stopPropagation(); flip() }; box.addEventListener('pointerdown', ev => { awake = box.classList.contains('awake'); finger = ev.pointerType !== 'mouse' }, true);
  pic.addEventListener('click', () => { if (!begun) return; if (box.closest('.ProseMirror') || (finger && !awake && !v.paused)) wake(); else flip() });      // on a phone the first tap brings the controls back
  line.oninput = () => { dragging = true; seek(+line.value) }; line.onchange = () => { dragging = false };
  snd.onclick = () => { v.muted = !v.muted; snd.set(v.muted ? 'mute' : 'sound', v.muted ? 'Turn sound on' : 'Turn sound off') };
  const fsNow = () => document.fullscreenElement === box || document.webkitFullscreenElement === box;
  const max = () => { if (fsNow()) return (document.exitFullscreen || document.webkitExitFullscreen).call(document); const go = box.requestFullscreen || box.webkitRequestFullscreen; src().then(() => go && (document.fullscreenEnabled || document.webkitFullscreenEnabled) ? Promise.resolve(go.call(box)).catch(() => {}) : v.webkitEnterFullscreen?.()) };
  fs.onclick = max; const fsc = () => fs.set(fsNow() ? 'small' : 'full', fsNow() ? 'Leave full screen' : 'Full screen'); document.addEventListener('fullscreenchange', fsc);
  v.onplay = () => { if (held) v.pause(); show() }; v.onpause = v.onended = show; v.onloadedmetadata = () => { line.max = total(); paint() }; v.onseeked = paint;
  box.addEventListener('pointermove', wake); box.addEventListener('focusin', wake); box.addEventListener('pointerleave', ev => ev.pointerType === 'mouse' && sleep());
  box.addEventListener('keydown', ev => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.target.closest('.ink-tools')) return; const k = ev.key; let did = true;
    if (k === 'ArrowLeft' || k === 'ArrowRight') seek((goal ?? v.currentTime) + (k === 'ArrowLeft' ? -5 : 5)); else if ((k === ' ' && ev.target === line) || k === 'k') flip(); else if (k === 'm' && f.sound) snd.click(); else if (k === 'f' && fs.isConnected) max(); else did = false;
    if (did) { ev.preventDefault(); ev.stopPropagation() }
  });
  players.add(v); undo.push(() => { players.delete(v); cancelAnimationFrame(raf); clearTimeout(rest); document.removeEventListener('fullscreenchange', fsc) }); paint();
  return { box, destroy };
}

/* ---------- column edges: how a full picture finds both sides of the screen from any column ---------- */
function edges(host, root) {
  const scroller = (() => { for (let n = host; n && n !== document.body && n !== document.documentElement; n = n.parentElement) if (/(auto|scroll)/.test(getComputedStyle(n).overflowY)) return n; return document.documentElement })();
  let raf = 0; const measure = () => {
    if (!root.isConnected) return; const b = root.getBoundingClientRect(), s = scroller === document.documentElement ? { left: 0 } : scroller.getBoundingClientRect(), vw = scroller.clientWidth, l = b.left - s.left - (scroller.clientLeft || 0), cs = getComputedStyle(root), pl = parseFloat(cs.paddingLeft) || 0, pr = parseFloat(cs.paddingRight) || 0;
    const set = (k, v) => { v = Math.round(v * 100) / 100 + 'px'; if (root.parentElement.style.getPropertyValue(k) !== v) root.parentElement.style.setProperty(k, v) };
    set('--ink-l', l + pl); set('--ink-r', vw - l - b.width + pr); set('--ink-vw', vw); const p = root.querySelector(':scope > p, :scope > h2, :scope > ul'); if (p) set('--ink-cx', p.getBoundingClientRect().left - s.left - (scroller.clientLeft || 0)); api.onmeasure?.(scroller);
  };
  const soon = () => { raf ||= requestAnimationFrame(() => { raf = 0; measure() }) }, ro = new ResizeObserver(soon); ro.observe(scroller); ro.observe(host); addEventListener('resize', soon);
  const api = { measure, scroller, destroy() { ro.disconnect(); cancelAnimationFrame(raf); removeEventListener('resize', soon) } }; measure(); return api;
}

export { PRINTS, store, url, make, factsOf, pend, waiting, loading, whenBack, sizeIn, settle, dress, draw, edges, vector, real, toMarkdown, Refusal, lasting, onStored, stored, elsewhere, know, heard };
