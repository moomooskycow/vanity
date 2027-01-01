/* A photo or a film also says where and when it was taken, and with what. Everything published is public, so only what a browser needs to draw it is kept.
   bare(blob, type) gives a clean Blob, or null when a file is built in a way this does not know: then the caller redraws the picture instead. */
const text = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n)), view = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
const bytesOf = async (blob, a = 0, z = blob.size) => new Uint8Array(await blob.slice(a, z).arrayBuffer());
const odd = () => { throw new Error('not a file this knows') };

/* Which way up the picture is (1 to 8), from its EXIF. */
function turnIn(exif) {
  try {
    const v = view(exif), le = v.getUint16(0) === 0x4949, at = v.getUint32(4, le);
    for (let i = 0, n = v.getUint16(at, le); i < n; i++) if (v.getUint16(at + 2 + i * 12, le) === 0x112) { const t = v.getUint16(at + 10 + i * 12, le); return t > 0 && t < 9 ? t : 1 }
  } catch {} return 1;
}
function jpeg(b) {
  const v = view(b), out = []; let i = 2, turn = 1; if (v.getUint16(0) !== 0xffd8) odd();
  while (i < b.length) {
    if (b[i] !== 255) odd(); while (b[i + 1] === 255) i++; const m = b[i + 1];
    if (m === 0xd9) break; if (m === 1 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue }
    const n = v.getUint16(i + 2), end = i + 2 + n, app = m >= 0xe0 && m <= 0xef; if (n < 2 || end > b.length) odd();
    if (m === 0xe1 && text(b, i + 4, 6) === 'Exif\0\0') turn = turnIn(b.subarray(i + 10, end));
    /* APP0 without its small copy of the picture, APP2 with a colour profile, and APP14, which says how the colours are written. */
    if (app ? (m === 0xe0 && n === 16) || (m === 0xe2 && text(b, i + 4, 11) === 'ICC_PROFILE') || m === 0xee : m !== 0xfe) out.push(b.subarray(i, end));
    i = end; if (m !== 0xda) continue;
    for (; (i = b.indexOf(255, i)) >= 0 && (b[i + 1] === 0 || (b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7)); i += 2); if (i < 0) i = b.length; out.push(b.subarray(end, i));      // the picture itself
  }
  const up = turn > 1 ? [new Uint8Array([255, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0])] : [];
  if (up.length && out[0]?.[1] === 0xe0) up.unshift(out.shift()); return [new Uint8Array([255, 0xd8]), ...up, ...out, new Uint8Array([255, 0xd9])];
}
function png(b) {
  const v = view(b), out = [b.subarray(0, 8)]; let i = 8;
  while (i < b.length) {
    const end = i + 12 + v.getUint32(i), kind = text(b, i + 4, 4); if (end > b.length) odd(); if (kind === 'eXIf' && turnIn(b.subarray(i + 8, end - 4)) > 1) odd();
    if (/^(IHDR|PLTE|IDAT|IEND|tRNS|cHRM|gAMA|iCCP|sRGB|sBIT|cICP|mDCV|cLLI|bKGD|pHYs|acTL|fcTL|fdAT)$/.test(kind)) out.push(b.subarray(i, end)); i = end; if (kind === 'IEND') return out;
  }
  odd();
}
function webp(b) {
  const v = view(b), out = [], stop = Math.min(b.length, 8 + v.getUint32(4, true)); let i = 12;
  while (i + 8 <= stop) {
    const kind = text(b, i, 4), n = v.getUint32(i + 4, true), end = i + 8 + n + (n & 1), c = b.slice(i, end); if (i + 8 + n > b.length) odd();
    if (kind === 'EXIF' && turnIn(c.subarray(text(c, 8, 4) === 'Exif' ? 14 : 8)) > 1) odd(); if (kind === 'VP8X') c[8] &= ~12;
    if (/^(VP8[ LX]|ALPH|ANIM|ANMF|ICCP)$/.test(kind)) out.push(c); i = end;
  }
  if (!out.length) odd(); const head = b.slice(0, 12); view(head).setUint32(4, 4 + out.reduce((n, c) => n + c.length, 0), true); return [head, ...out];
}
function gif(b) {
  const table = f => f & 128 ? 3 * 2 ** ((f & 7) + 1) : 0, past = i => { while (b[i]) i += b[i] + 1; return i + 1 }; let i = 13 + table(b[10]); const out = [b.subarray(0, i)];
  while (i < b.length && b[i] !== 0x3b) {
    const at = i; let keep = true;
    if (b[i] === 0x2c) i = past(i + 11 + table(b[i + 9])); else if (b[i] === 0x21) { keep = b[i + 1] === 0xf9 || b[i + 1] === 1 || (b[i + 1] === 255 && /^(NETSCAPE|ANIMEXTS)/.test(text(b, i + 3, 8))); i = past(i + 2) } else if (out.length > 1) break; else odd();
    if (keep) out.push(b.subarray(at, Math.min(i, b.length)));
  }
  return [...out, new Uint8Array([0x3b])];
}

/* Films can be big, and point at places inside themselves. So nothing moves: what goes is overwritten with zeros where it is. */
const patched = (blob, all) => { const out = []; let at = 0; for (let [i, b] of all.sort((a, b) => a[0] - b[0])) { if (i < at) { b = b.subarray(at - i); i = at } out.push(blob.slice(at, i), b); at = i + b.length } return [...out, blob.slice(at)] };
const zeros = (at, n) => [at, new Uint8Array(n)];
/* The boxes in b between i and end: {kind, at, head, end} */
function* boxes(b, i, end) {
  const v = view(b); while (i + 8 <= end) { let n = v.getUint32(i), head = 8; if (n === 1) { n = Number(v.getBigUint64(i + 8)); head = 16 } if (!n) n = end - i; if (n < head || i + n > end) odd(); yield { kind: text(b, i + 4, 4), at: i, head, end: i + n }; i += n }
}
const inside = (b, box, ...path) => { let at = box; for (const k of path) at = at && [...boxes(b, at.at + at.head, at.end)].find(x => x.kind === k); return at };
const MOOV = /^(mvhd|trak|mvex|iods)$/, TRAK = /^(tkhd|mdia|edts|tref|tapt)$/;
/* Where a track's samples are in the file: [start, length] for each chunk. */
function chunks(b, stbl) {
  const v = view(b), of = k => inside(b, stbl, k), start = x => x.at + x.head + 4, sz = of('stsz'), sc = of('stsc'), co = of('stco'), far = of('co64'), out = []; if (!sz || !sc || !(co || far)) return out;
  const all = v.getUint32(start(sz)), one = i => all || v.getUint32(start(sz) + 8 + i * 4), runs = v.getUint32(start(sc)), o = start(co || far), n = v.getUint32(o); let s = 0;
  for (let c = 0, r = 0; c < n; c++) { while (r + 1 < runs && v.getUint32(start(sc) + 4 + (r + 1) * 12) <= c + 1) r++; let size = 0; for (let k = v.getUint32(start(sc) + 8 + r * 12); k--;) size += one(s++); out.push([far ? Number(v.getBigUint64(o + 4 + c * 8)) : v.getUint32(o + 4 + c * 4), size]) }
  return out;
}
async function mp4(blob, still) {
  const fix = []; let at = 0, seen = 0, cut = blob.size;
  while (at < blob.size) {
    const h = await bytesOf(blob, at, at + 16), v = view(h); let n = h.length < 8 ? 0 : v.getUint32(0), head = 8; if (n === 1 && h.length === 16) { n = Number(v.getBigUint64(8)); head = 16 } else if (!n && h.length >= 8) n = blob.size - at;
    const kind = text(h, 4, 4); if (n < head || at + n > blob.size) { if (seen < 2) odd(); cut = at; break }      // something stuck on the end
    const gone = (from, box) => fix.push([from + box.at + 4, new Uint8Array([102, 114, 101, 101])], zeros(from + box.at + box.head, box.end - box.at - box.head));      // "free"
    if (kind === 'moov') {
      seen++; const b = await bytesOf(blob, at, at + n), w = view(b), undated = x => x && fix.push(zeros(at + x.at + x.head + 4, b[x.at + x.head] ? 16 : 8));
      for (const box of boxes(b, head, n)) {
        if (box.kind === 'mvhd') undated(box); if (box.kind !== 'trak') { if (!MOOV.test(box.kind)) gone(at, box); continue }
        const what = inside(b, box, 'mdia', 'hdlr');
        /* A phone keeps the places it was at as a track of its own, beside the picture and the sound. */
        if (!what || !/^(vide|soun|pict|auxv)$/.test(text(b, what.at + what.head + 8, 4))) { const stbl = inside(b, box, 'mdia', 'minf', 'stbl'); if (stbl) for (const [a, size] of chunks(b, stbl)) if (a + size <= blob.size) fix.push(zeros(a, size)); gone(at, box); continue }
        undated(inside(b, box, 'tkhd')); undated(inside(b, box, 'mdia', 'mdhd')); for (const x of boxes(b, box.at + box.head, box.end)) if (!TRAK.test(x.kind)) gone(at, x);
      }
    } else if (kind === 'meta' && still) { seen += 2; items(await bytesOf(blob, at, at + n), head, n, at).forEach(([a, size]) => fix.push(zeros(a, size))) }
    else if (kind === 'mdat') seen++; else if (!/^(ftyp|styp|sidx|moof|mfra|wide)$/.test(kind)) gone(0, { at, head, end: at + n });
    at += n;
  }
  return patched(blob.slice(0, cut), fix);
}
/* An AVIF's EXIF and XMP are items beside the picture: [start, length] of each. */
function items(b, head, end, base) {
  const v = view(b), all = [...boxes(b, head + 4, end)], of = k => all.find(x => x.kind === k), info = of('iinf'), loc = of('iloc'), idat = of('idat'), hide = new Set(), out = []; if (!info || !loc) return out;
  let i = info.at + info.head; i += b[i] ? 8 : 6; for (const x of boxes(b, i, info.end)) { const p = x.at + x.head, big = b[p] > 2; if (/^(Exif|mime|uri )$/.test(text(b, p + (big ? 10 : 8), 4))) hide.add(big ? v.getUint32(p + 4) : v.getUint16(p + 4)) }
  i = loc.at + loc.head; const ver = b[i], [o, l] = [b[i + 4] >> 4, b[i + 4] & 15], [a, x] = [b[i + 5] >> 4, ver ? b[i + 5] & 15 : 0], num = n => { let r = 0; while (n--) r = r * 256 + b[i++]; return r }; i += 6;
  for (let n = num(ver < 2 ? 2 : 4); n--;) { const id = num(ver < 2 ? 2 : 4), how = ver ? num(2) & 15 : 0; num(2); const from = num(a); for (let e = num(2); e--;) { num(x); const at = from + num(o), size = num(l); if (hide.has(id)) out.push([how === 1 && idat ? base + idat.at + idat.head + at : at, size]) } }
  return out;
}
/* WebM: tags and attached files become empty space. */
async function webm(blob) {
  const fix = []; let near = new Uint8Array(0), from = 0;
  for (let at = 0; at < blob.size;) {
    if (at < from || at + 16 > from + near.length) { from = at; near = await bytesOf(blob, at, Math.min(blob.size, at + 65536)) } const i = at - from;
    const wide = Math.clz32(near[i]) - 23, s = i + wide, long = Math.clz32(near[s]) - 23; if (wide > 4 || long > 8 || !(long > 0)) { if (at) break; odd() }
    let id = 0; for (let k = i; k < s; k++) id = id * 256 + near[k]; if (!at && id !== 0x1a45dfa3) odd(); let n = near[s] & (1 << 8 - long) - 1, open = n === (1 << 8 - long) - 1; for (let k = 1; k < long; k++) { n = n * 256 + near[s + k]; open &&= near[s + k] === 255 }
    const head = wide + long, all = head + n;
    if (!open && (id === 0x1254c367 || id === 0x1941a469)) { const b = new Uint8Array(Math.min(all, blob.size - at)); b[0] = 0xec; if (all < 9) b[1] = 128 | all - 2; else { b[1] = 1; let r = all - 9; for (let k = 8; k > 1; k--) { b[k] = r % 256; r = Math.floor(r / 256) } } fix.push([at, b]) }
    at += id === 0x18538067 || open ? head : all;                               // the segment holds the rest
  }
  return patched(blob, fix);
}

const WAYS = { 'image/jpeg': jpeg, 'image/png': png, 'image/webp': webp, 'image/gif': gif };
export async function bare(blob, type) {
  try {
    const parts = WAYS[type] ? WAYS[type](await bytesOf(blob)) : type === 'image/avif' ? await mp4(blob, true) : type === 'video/webm' ? await webm(blob) : /^video\/(mp4|quicktime)$/.test(type) ? await mp4(blob) : odd();
    return new Blob(parts, { type });
  } catch { return null }
}
/* What drawing programs write into an SVG about their file and its folder, and pictures placed in it.
   A placed picture that can't be cleaned goes to redraw(blob), which gives back a new one. If that fails too, the SVG is refused. */
const PLACED = /data:(image\/[\w+.-]+)((?:;[\w-]+=[^;,"')\s]*)*);base64,([\w+/=\s%]*)/gi;
async function placed(value, redraw) {
  let out = '', from = 0;
  for (const m of value.matchAll(PLACED)) {
    const type = m[1].toLowerCase().replace('image/jpg', 'image/jpeg'), raw = atob(decodeURIComponent(m[3]).replace(/\s/g, '')), was = new Blob([Uint8Array.from(raw, c => c.charCodeAt(0))], { type });
    const clean = WAYS[type] && await bare(was, type) || await redraw(was), b = await bytesOf(clean); let s = ''; for (let i = 0; i < b.length; i += 8192) s += text(b, i, 8192);
    out += value.slice(from, m.index) + `data:${clean.type};base64,${btoa(s)}`; from = m.index + m[0].length;
  }
  out += value.slice(from); if (/data:image\/(?![\w+.-]+;base64,)/i.test(out)) throw new Error('a picture that can’t be read');
  return out;
}
export async function bareSvg(doc, redraw) {
  const walk = doc.createTreeWalker(doc, 128), notes = []; while (walk.nextNode()) notes.push(walk.currentNode); notes.forEach(n => n.remove());
  const ours = ns => !ns || /^http:\/\/www\.w3\.org\//.test(ns) && !/rdf-syntax/.test(ns);
  for (const n of [...doc.getElementsByTagName('*')]) {
    if (n.localName === 'metadata' || !ours(n.namespaceURI)) { n.remove(); continue } for (const a of [...n.attributes]) if (!ours(a.namespaceURI)) n.removeAttributeNode(a);
    for (const a of [...n.attributes]) if (/data:image/i.test(a.value)) a.value = await placed(a.value, redraw);
    if (n.localName === 'style' && /data:image/i.test(n.textContent)) n.textContent = await placed(n.textContent, redraw);
  }
}
