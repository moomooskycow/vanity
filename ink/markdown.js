/* The document as Markdown. Pure: no window, no document, so the server and the browser read a piece the same way.
   A document is plain JSON in ProseMirror's shape, so the reader needs no editor and the editor needs no second parser.
   Blocks: title p h(level 2|3) quote ul ol li hr pre media. Marks: link mark strong em code. */
const S = JSON.stringify;

/* ---------- Markdown to document ---------- */
const PUNCT = /[!-/:-@[-`{-~]/, SPACE = /\s/, WORD = /[\p{L}\p{N}_]/u;
const okHref = h => /^(https?:|mailto:|tel:|#|\/(?!\/))/i.test(h);
const MARKS = ['link', 'mark', 'strong', 'em', 'code'];
const typeOf = { '*': ['em', 'strong'], '_': ['em', 'strong'], '=': [null, 'mark'] };

/* A run of backticks and the matching run that closes it. */
function ticks(s, i) { const n = /^`+/.exec(s.slice(i))[0]; let z = i + n.length; for (;;) { z = s.indexOf(n, z); if (z < 0) return [n.length, -1]; let e = z; while (s[e] === '`') e++; if (e - z === n.length) return [n.length, z]; z = e } }
/* From an opening bracket to its partner, minding escapes, code and nesting. */
function partner(s, i) {
  for (let j = i, d = 0; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') j++;
    else if (c === '`') { const [n, z] = ticks(s, j); j = (z < 0 ? j : z) + n - 1 }
    else if (c === '[') d++;
    else if (c === ']' && !--d) return j;
  }
  return -1;
}
const TARGET = /^\(\s*(<[^<>\n]*>|(?:[^\s()\\]|\\.|\([^\s()]*\))*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/;
const target = s => { const m = TARGET.exec(s); return m && { href: m[1].replace(/^<|>$/g, '').replace(/\\([!-/:-@[-`{-~])/g, '$1'), size: m[0].length } };

function inline(src) {
  const items = [], open = {}; let buf = '', i = 0, link = null;
  const flush = () => { if (buf) items.push({ text: buf }); buf = '' };
  while (i < src.length) {
    const c = src[i];
    if (c === '\\' && src[i + 1] === '\n') { flush(); items.push({ br: 1 }); i += 2; continue }
    if (c === '\\' && PUNCT.test(src[i + 1] || '')) { buf += src[i + 1]; i += 2; continue }
    if (c === '&' && src.startsWith('&#32;', i)) { buf += ' '; i += 5; continue }     // a space that must not be taken for an indent
    if (c === '\n') { flush(); items.push({ br: 1 }); i++; continue }
    if (c === '`') {
      const [n, z] = ticks(src, i);
      if (z > 0) { let q = src.slice(i + n, z).replace(/\n/g, ' '); if (/^ .* $/s.test(q) && q.trim()) q = q.slice(1, -1); flush(); items.push({ text: q, code: 1 }); i = z + n; continue }
      buf += '`'.repeat(n); i += n; continue;
    }
    if (link && i === link.end) { flush(); items.push({ link: null }); i = link.after; link = null; continue }
    if (c === '!' && src[i + 1] === '[') {                                    // a picture inside a sentence: keep its words
      const z = partner(src, i + 1), t = z > 0 && target(src.slice(z + 1));
      if (t) { buf += src.slice(i + 2, z); i = z + 1 + t.size; continue }
    }
    if (c === '[' && !link) {
      const z = partner(src, i), t = z > i + 1 && target(src.slice(z + 1));
      if (t && okHref(t.href)) { flush(); items.push({ link: t.href }); link = { end: z, after: z + 1 + t.size }; i++; continue }      // anything else stays as it was typed
    }
    if (c === '<') { const m = /^<((?:https?:|mailto:)[^\s<>]+)>/i.exec(src.slice(i)); if (m) { flush(); items.push({ link: m[1] }, { text: m[1] }, { link: null }); i += m[0].length; continue } }
    if (typeOf[c]) {
      let n = 1; while (src[i + n] === c) n++;
      const kinds = n > 3 || (c === '=' && n !== 2) ? [] : n === 3 ? ['strong', 'em'] : [typeOf[c][n - 1]];
      if (!kinds[0]) { buf += c.repeat(n); i += n; continue }
      const prev = src[i - 1] || ' ', next = src[i + n] || ' ';
      const can1 = !SPACE.test(next) && (c !== '_' || !WORD.test(prev)), can0 = !SPACE.test(prev) && (c !== '_' || !WORD.test(next));
      flush();
      const put = k => { const p = { k, raw: c.repeat(k === 'em' ? 1 : 2) }, key = k + c; items.push(p); return [p, key] };
      const later = [];
      for (const k of kinds) if (open[k + c] && can0) { const [p, key] = put(k); p.off = open[key].on = 1; open[key] = null } else later.push(k);
      for (const k of later) { const [p, key] = put(k); if (can1) open[key] = p }
      i += n; continue;
    }
    buf += c; i++;
  }
  flush();
  const out = [], on = {}; let href = null;
  const add = (text, code) => {
    const marks = []; if (href) marks.push({ type: 'link', attrs: { href } });
    for (const m of MARKS.slice(1, 4)) if (on[m]) marks.push({ type: m }); if (code) marks.push({ type: 'code' });
    const last = out.at(-1);
    if (last?.text && S(last.marks || []) === S(marks)) last.text += text; else out.push(marks.length ? { type: 'text', text, marks } : { type: 'text', text });
  };
  for (const t of items) {
    if (t.text) add(t.text, t.code);
    else if (t.br) out.push({ type: 'br' });
    else if ('link' in t) href = t.link;
    else if (t.on) on[t.k] = 1; else if (t.off) on[t.k] = 0; else if (t.raw) add(t.raw);
  }
  return out;
}

const RE = {
  h: /^(#{1,6})(?:[ \t](.*))?$/, hr: /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/, ul: /^([-*+])(?: (.*)|$)/, ol: /^(\d{1,9})([.)])(?: (.*)|$)/, quote: /^>/, fence: /^(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/,
};
function media(line) {
  if (!line.startsWith('![')) return null;
  const z = partner(line, 1), t = z > 0 && target(line.slice(z + 1)); if (!t) return null;
  const rest = line.slice(z + 1 + t.size).trim(); if (rest && !/^\{.*\}$/.test(rest)) return null;
  const a = { src: t.href, size: null, mode: null, tone: null, alt: '' };
  for (const m of rest.slice(1, -1).matchAll(/\.([\w-]+)|(\w+)="((?:[^"\\]|\\.)*)"/g)) {
    if (/^(text|wide|full)$/.test(m[1])) a.size = m[1]; else if (/^(loop|player)$/.test(m[1])) a.mode = m[1]; else if (/^(ink|original)$/.test(m[1]) || PRINTS.includes(m[1])) a.tone = m[1];
    else if (m[2] === 'alt') a.alt = m[3].replace(/\\(.)/g, '$1');
  }
  return node('media', plain(inline(line.slice(2, z))), a);
}
const node = (type, content, attrs) => { const n = { type }; if (attrs) n.attrs = attrs; if (content?.length) n.content = content; return n };
const plain = c => c.filter(n => n.type === 'text').length === c.length ? c : c.map(n => n.type === 'text' ? n : { type: 'text', text: ' ' });
const starts = l => RE.h.test(l) || RE.hr.test(l) || RE.ul.test(l) || RE.quote.test(l) || /^(`{3,}[^`]*|~{3,}.*)$/.test(l) || /^1[.)] /.test(l) || !!media(l);

function blocks(lines, loose, inner) {
  const out = []; let i = 0;
  while (i < lines.length) {
    const l = lines[i]; let m;
    if (!l.trim()) { i++; continue }
    if ((m = RE.fence.exec(l))) {
      const body = []; i++;
      while (i < lines.length && !(lines[i].trim().startsWith(m[1]) && !lines[i].trim().replaceAll(m[1][0], ''))) body.push(lines[i++]);
      i++; const t = body.join('\n'); out.push(node('pre', t && [{ type: 'text', text: t }], { lang: m[2] || '' })); continue;
    }
    if (RE.hr.test(l)) { if (!inner) out.push(node('hr')); i++; continue }
    if ((m = RE.h.exec(l))) {
      const c = plain(inline(loose ? (m[2] || '').replace(/\s+#+\s*$/, '').trim() : m[2] || ''));
      out.push(inner ? node('p', c) : node('h', c, { level: m[1].length < 3 ? 2 : 3 })); i++; continue;
    }
    if ((m = media(l))) { if (!inner) out.push(m); else if (m.content) out.push(node('p', m.content)); i++; continue }
    if (RE.quote.test(l)) {
      const body = []; while (i < lines.length && RE.quote.test(lines[i])) body.push(lines[i++].replace(/^> ?/, ''));
      const c = blocks(body, loose, true); if (!c.length) c.push(node('p'));
      if (inner) out.push(...c); else out.push(node('quote', c)); continue;
    }
    const kind = RE.ul.test(l) ? 'ul' : RE.ol.test(l) ? 'ol' : null;
    if (kind) {
      const re = RE[kind], sign = x => { const q = re.exec(x); return q && (kind === 'ul' ? q[1] : q[2]) }, mine = sign(l), items = [];
      const first = kind === 'ol' ? +re.exec(l)[1] : 1;
      while (i < lines.length && sign(lines[i]) === mine && !RE.hr.test(lines[i])) {
        const q = re.exec(lines[i]), pad = kind === 'ul' ? 2 : q[1].length + 2, body = [], head = (kind === 'ul' ? q[2] : q[3]) || ''; i++;
        while (i < lines.length) {
          const x = lines[i];
          if (!x.trim()) { let j = i; while (j < lines.length && !lines[j].trim()) j++; if (j < lines.length && /^ {2}/.test(lines[j]) && (loose || /^ +/.exec(lines[j])[0].length >= pad)) { while (i < j) { body.push(''); i++ } continue } break }
          if (/^ {2}/.test(x) && (loose || /^ +/.exec(x)[0].length >= pad)) { body.push(x); i++ }
          else if (loose && !starts(x) && !RE.ol.test(x) && body.at(-1) !== '') { body.push(' '.repeat(pad) + x); i++ }
          else break;
        }
        const cut = loose ? Math.min(...body.filter(x => x.trim()).map(x => /^ */.exec(x)[0].length)) : pad;
        const c = blocks([head, ...body.map(x => x.slice(cut))], loose, true); if (c[0]?.type !== 'p' || (!head && body[0] === '' && !loose)) c.unshift(node('p'));
        items.push(node('li', c));
        let j = i; while (j < lines.length && !lines[j].trim()) j++; if (j > i && j < lines.length && sign(lines[j]) === mine) i = j;
      }
      out.push(node(kind, items, kind === 'ol' ? { order: first } : undefined)); continue;
    }
    const para = [l]; i++;
    while (i < lines.length && lines[i].trim() && !starts(lines[i])) para.push(lines[i++]);
    if (!loose) { out.push(node('p', inline(para.join('\n')))); continue }
    const soft = para.map(x => x.replace(/ {2,}$/, '\\').trim());
    if (soft.some(x => x.length > 110)) for (const x of soft) out.push(node('p', inline(x)));
    else if (wrapped(soft)) out.push(node('p', inline(soft.join(' '))));
    else out.push(node('p', inline(soft.map(x => x.replace(/\\$/, '')).join('\n'))));
  }
  return out;
}
/* Were these lines broken by a program at a fixed width? Then each one is long, the next word would not have fitted on it, and lines end
   and start anywhere. Verse and one thought to a line keep their breaks: every line starts with a capital, or every line ends a clause. */
function wrapped(l) {
  if (l.length < 2) return false; const wide = Math.max(...l.map(x => x.length)), ends = l.slice(0, -1), rest = l.slice(1);
  if (!ends.every((x, i) => x.length >= 50 && !x.endsWith('\\') && x.length + 1 + rest[i].split(' ')[0].length >= wide)) return false;
  return !rest.every(x => /^["'“‘(\[*_]*[\p{Lu}\p{N}]/u.test(x)) && !ends.every(x => /[.!?:;,—…]["'”’)\]*_]*$/.test(x));
}
/* loose: text from somewhere else, with other people's indentation and hard-wrapped lines. */
function parse(md, loose) {
  let t = String(md || '').replace(/\r\n?/g, '\n').replace(/[\u2028\u2029]/g, '\n').replace(/\u0000/g, '');
  if (loose) t = t.replace(/^(\s*)([-*+•]|\d{1,3}[.)])[ \t]+/gm, (_, a, b) => a.replace(/\t/g, '    ') + (b === '•' ? '-' : b) + ' ').replace(/^ {1,3}(?=#|>|```|!\[)/gm, '');
  let lines = t.split('\n');
  if (loose && /^ {1,3}\S/.test(lines.find(l => l.trim()) || '')) { const n = Math.min(...lines.filter(l => l.trim()).map(l => /^ */.exec(l)[0].length)); lines = lines.map(l => l.slice(n)) }
  return blocks(lines, loose, false);
}

/* ---------- document to Markdown ---------- */
const same = (a, b) => S(a || null) === S(b || null);
const markOf = (n, k) => (n.marks || []).find(m => (m.type.name || m.type) === k);
function units(content) {                                                      // text split so that spaces never sit inside the edge of a mark
  const u = [];
  for (const n of content || []) {
    const on = { strong: !!markOf(n, 'strong'), em: !!markOf(n, 'em'), mark: !!markOf(n, 'mark') }, href = markOf(n, 'link')?.attrs.href || null, code = !!markOf(n, 'code');
    if (n.type === 'br') { u.push({ br: 1, gap: 1, on, href: null }); continue }
    const text = n.text.replace(/[\n\r\u2028\u2029]/g, ' ');
    if (code) { u.push({ text, code, on, href }); continue }
    const [, a, b, c] = /^(\s*)([^]*?)(\s*)$/.exec(text);
    for (const [t, gap] of [[a, 1], [b, 0], [c, 1]]) if (t) u.push({ text: t, gap, on: { ...on }, href });
  }
  for (const k of ['strong', 'em', 'mark']) for (let i = 0; i < u.length; i++) if (u[i].on[k]) {
    let j = i; while (j < u.length && u[j].on[k]) j++;
    let a = i, z = j; while (a < z && u[a].gap) u[a++].on[k] = false; while (z > a && u[z - 1].gap) u[--z].on[k] = false;
    i = j;
  }
  for (let i = 0; i < u.length; i++) if (u[i].href) { let j = i; while (j < u.length && u[j].href === u[i].href) j++; let a = i, z = j; while (a < z && u[a].gap) u[a++].href = null; while (z > a && u[z - 1].gap) u[--z].href = null; i = j }
  while (u.length) { let i = u.length; while (i && u[i - 1].gap && !u[i - 1].br) i--; if (i && !u[i - 1].br) break; u.length = Math.max(0, i - 1) }      // no blank lines at the end
  return u;
}
const link = h => { const s = h.replace(/[\s<>\\]/g, encodeURIComponent); return /^(?:[^()]|\([^()]*\))*$/.test(s) ? s : s.replace(/\(/g, '%28').replace(/\)/g, '%29') };
function text(content, caption) {
  const u = units(content), RAW = { strong: '**', em: '*', mark: '==' }; let out = '', href = null, was = { strong: false, em: false, mark: false };
  const turn = (to, nextHref) => {
    const off = ['em', 'strong', 'mark'].filter(k => was[k] && !to[k]), on = ['mark', 'strong', 'em'].filter(k => !was[k] && to[k]);
    for (const k of off) out += RAW[k];
    if (href !== nextHref) { if (href) out += `](${link(href)})`; if (nextHref) out += '['; href = nextHref }
    for (const k of on) out += RAW[k]; was = to;
  };
  for (let i = 0; i < u.length; i++) {
    const n = u[i];
    if (n.href && n.href !== href && !n.code && n.text === n.href && /^(https?:|mailto:)[^\s<>]+$/i.test(n.href) && u[i + 1]?.href !== n.href) { turn(n.on, null); out += `<${n.text}>`; continue }
    turn(n.on, n.href || null);
    if (n.br) { out += '\\\n'; continue }
    if (n.code) {
      let q = '`'; while (new RegExp('(^|[^`])' + q + '($|[^`])').test(n.text)) q += '`';
      const pad = /^`|`$/.test(n.text) || (/^ .* $/s.test(n.text) && n.text.trim()) ? ' ' : ''; out += q + pad + n.text + pad + q; continue;
    }
    let t = n.text.replace(/[\\*`]/g, '\\$&').replace(/_/g, (c, at, s) => WORD.test(s[at - 1] || ' ') && WORD.test(s[at + 1] || ' ') && s[at - 1] !== '_' && s[at + 1] !== '_' ? c : '\\_')
      .replace(/=/g, (c, at, s) => at === 0 || at === s.length - 1 || s[at - 1] === '=' || s[at + 1] === '=' ? '\\=' : c).replace(/<(?=https?:|mailto:)/gi, '\\<').replace(/&(?=#32;)/g, '\\&');
    t = caption || href ? t.replace(/[[\]]/g, '\\$&') : t.replace(/\]\(/g, ']\\(');
    if (u[i + 1]?.href && u[i + 1].href !== href) t = t.replace(/!$/, '\\!');
    out += t;
  }
  turn({}, null); return out;
}
const guard = s => s.split('\n').map(l => /^(#{1,6}(\s|$)|>|[-+](\s|$)|~~~|-(\s*-){2,}\s*$)/.test(l) ? '\\' + l : l.replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2')).join('\n');
const attrs = a => {
  const p = [a.size, a.mode, a.tone].filter(Boolean).map(x => '.' + x); if (a.alt) p.push(`alt="${a.alt.replace(/\s+/g, ' ').replace(/["\\]/g, '\\$&')}"`);
  return p.length ? `{${p.join(' ')}}` : '';
};
const indent = (s, n) => s.replace(/\n(?!\n|$)/g, '\n' + ' '.repeat(n));
function block(n, sign) {
  const c = n.content || [];
  if (n.type === 'p') return guard(text(c));
  if (n.type === 'h') { const t = text(c); return ('#'.repeat(n.attrs.level) + ' ' + t).trimEnd() }
  if (n.type === 'hr') return '---';
  if (n.type === 'media') return `![${text(c, true)}](${n.attrs.src})${attrs(n.attrs)}`;
  if (n.type === 'pre') { const t = c.map(x => x.text).join(''); let f = '```'; while (t.includes(f)) f += '`'; return `${f}${n.attrs?.lang || ''}\n${t}${t ? '\n' : ''}${f}` }
  if (n.type === 'quote') return write(c).split('\n').map(l => l ? '> ' + l : '>').join('\n');
  if (n.type === 'ul' || n.type === 'ol') return c.map((li, i) => {
    const m = n.type === 'ul' ? sign + ' ' : (n.attrs?.order ?? 1) + i + sign + ' ';
    const inner = indent(write(li.content || [], true), m.length), clash = RE.hr.test((m + inner).split('\n')[0]);      // "- --" would read back as a divider
    return m + (clash ? inner.replace(/\S/, '\\$&') : inner);
  }).join('\n');
  return '';
}
function write(content, tight) {
  let out = '', prev = null, sign = '';
  for (const n of content) {
    if (n.type === 'title' || (n.type === 'p' && !text(n.content || []) && !(tight && n === content[0]))) continue;
    if (n.type === 'ul') sign = prev?.type === 'ul' && sign === '-' ? '*' : '-'; else if (n.type === 'ol') sign = prev?.type === 'ol' && sign === '.' ? ')' : '.';
    const list = n.type === 'ul' || (n.type === 'ol' && (n.attrs?.order ?? 1) === 1);
    let t = block(n, sign); if (n.type === 'p' && (prev?.type === 'ul' || prev?.type === 'ol')) t = t.replace(/^ (?= )/, '&#32;');      // an indent here would pull it into the list
    out += (prev ? (tight && list && prev.type === 'p' ? '\n' : '\n\n') : '') + t; prev = n;
  }
  return out;
}
const oneLine = s => String(s || '').replace(/\s*[\r\n]+\s*/g, ' ');
const plainText = n => n.text || (n.type === 'br' ? ' ' : (n.content || []).map(plainText).join(''));
const isLoud = n => n.type === 'p' && !!n.content?.length && n.content.every(t => t.type === 'br' || markOf(t, 'mark') || !t.text?.trim()) && n.content.some(t => t.text?.trim());
const countText = t => (t.match(/\S*[\p{L}\p{N}]\S*/gu) || []).length;
/* Words a reader reads: no Markdown signs, no file names, no captions. */
const words = md => { let n = 0; const go = x => { if (x.type === 'media') return; if (x.content?.[0]?.text != null || x.content?.[0]?.type === 'br') n += countText(x.content.map(t => t.text || ' ').join('')); else x.content?.forEach(go) }; parse(md).forEach(go); return n };
const minutes = md => Math.max(1, Math.round(words(md) / 230));

/* ---------- what a figure is ---------- */
const HASH = /^media\/([\w-]+)$/;
/* What each picture and video in a piece says about itself. */
const figures = md => parse(md).filter(n => n.type === 'media').map(n => n.attrs);
/* The hashes of the files a piece shows, each once. */
const hashes = md => [...new Set(parse(md).map(n => n.type === 'media' && HASH.exec(n.attrs.src)?.[1]).filter(Boolean))];
const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
/* Ways to print a picture in the page's own ink. Each is a stencil made from it and kept beside it (ink/media.js). */
const PRINTS = ['dots', 'lines', 'grain', 'tint'];
const vector = f => /svg/.test(f?.type || '');
/* A short mark that stands for these exact words. */
function mark({ title, body }) {
  let a = 0xdeadbeef, b = 0x41c6ce57; const s = title + '\0' + body;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677) }
  a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909); b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909);
  return (a >>> 0).toString(36) + (b >>> 0).toString(36) + s.length.toString(36);
}
/* Every choice the writer left open is settled here, once, for the editor, the reader and the server alike.
   a: the attributes in the Markdown. f: the facts kept with the file, or null. hint: {w, h} when only its shape is known. */
function settle(a, f = null, hint) {
  const g = f || hint, r = g ? g.w / g.h : 1.6, video = /^video/.test(f?.type || ''), small = g && g.w < 520;
  const kind = !f ? 'missing' : !video ? f.anim ? 'anim' : 'image' : (a.mode || (f.dur <= 12 && !f.sound ? 'loop' : 'player'));
  const drawing = !video && !f?.fixed && (!f?.anim || f.how === 'alpha') && (f?.tone === 'ink' || f?.tone === 'plate' || a.tone === 'ink');
  const prints = kind === 'image' && !f.fixed, print = prints && PRINTS.includes(a.tone) ? a.tone : null;
  const tone = !f ? 'photo' : print ? 'ink' : video ? 'photo' : a.tone === 'ink' && drawing ? 'ink' : a.tone === 'original' && f.tone === 'ink' ? 'plate' : f.tone || 'photo';
  return { facts: f, kind, tone, print, prints, drawing, size: a.size || (r >= 1.15 && !small ? 'wide' : 'text'), r, video, shape: g };
}
/* The same as attributes: data is the figure's dataset, vars its custom properties. */
function dressing(s) {
  const f = s.facts, own = s.tone === 'plate' && (f.ground || (f.how === 'dark' || f.how === 'light') && f.g && hex(f.g));
  return {
    data: { size: s.size, tone: s.tone, kind: s.kind, ...(f && vector(f) && { vector: '' }), ...(s.r < 1 && { tall: '' }), ...(s.tone === 'plate' && f.dark && { plate: 'dark' }), ...(!f && s.shape && { held: '' }) },
    vars: { '--w': s.shape?.w || 960, '--h': s.shape?.h || 600, '--r': s.r.toFixed(4), ...(own && { '--own': own }) },
  };
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export { parse, write, inline, okHref, oneLine, plainText, isLoud, words, countText, minutes, figures, hashes, PRINTS, settle, dressing, hex, vector, mark, esc };
