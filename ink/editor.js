/* The editor. */
import * as PM from './prosemirror.js';
import { parse, oneLine, isLoud, okHref, countText } from './markdown.js';
import { el, reduced } from './ink.js';
import * as Media from './media.js';

const { Schema, Fragment, Slice, EditorState, Plugin, PluginKey, Selection, TextSelection, NodeSelection, EditorView, Decoration, DecorationSet } = PM;
const { chainCommands } = PM;

/* ---------- the document ---------- */
const styleIs = (k, re) => ({ style: k, getAttrs: v => re.test(v) && null });
const schema = new Schema({
  nodes: {
    doc: { content: 'title block+' },
    title: { content: 'text*', marks: '', defining: true, isolating: false, toDOM: () => ['h1', 0], parseDOM: [{ tag: 'h1[data-pm-title]' }] },
    p: { content: '(text | br)*', group: 'block', toDOM: () => ['p', 0], parseDOM: [{ tag: 'p' }] },
    h: { content: 'text*', group: 'block', defining: true, attrs: { level: { default: 2 } }, toDOM: n => ['h' + n.attrs.level, 0], parseDOM: [1, 2, 3, 4, 5, 6].map(l => ({ tag: 'h' + l, attrs: { level: l < 3 ? 2 : 3 } })) },
    quote: { content: '(p | ul | ol | pre)+', group: 'block', defining: true, toDOM: () => ['blockquote', 0], parseDOM: [{ tag: 'blockquote' }] },
    ul: { content: 'li+', group: 'block', toDOM: () => ['ul', 0], parseDOM: [{ tag: 'ul' }] },
    ol: { content: 'li+', group: 'block', attrs: { order: { default: 1 } }, toDOM: n => n.attrs.order === 1 ? ['ol', 0] : ['ol', { start: n.attrs.order }, 0], parseDOM: [{ tag: 'ol', getAttrs: d => ({ order: d.hasAttribute('start') ? Math.max(0, +d.getAttribute('start') || 1) : 1 }) }] },
    li: { content: 'p (p | ul | ol | pre)*', defining: true, toDOM: () => ['li', 0], parseDOM: [{ tag: 'li' }] },
    pre: { content: 'text*', marks: '', group: 'block', code: true, defining: true, attrs: { lang: { default: '' } }, toDOM: () => ['pre', { spellcheck: 'false' }, ['code', 0]], parseDOM: [{ tag: 'pre', preserveWhitespace: 'full' }] },
    hr: { group: 'block', toDOM: () => ['hr'], parseDOM: [{ tag: 'hr' }] },
    media: {
      content: 'text*', group: 'block', isolating: true, draggable: true, selectable: true, attrs: { src: { default: '' }, size: { default: null }, mode: { default: null }, tone: { default: null }, alt: { default: '' } },
      toDOM: n => ['figure', { 'data-ink': JSON.stringify(n.attrs) }, ['figcaption', 0]],
      parseDOM: [{ tag: 'figure[data-ink]', contentElement: 'figcaption', getAttrs: d => { try { const a = JSON.parse(d.dataset.ink); return { src: String(a.src || ''), size: a.size || null, mode: a.mode || null, tone: a.tone || null, alt: String(a.alt || '') } } catch { return false } } }],
    },
    text: { group: 'inline' },
    br: { inline: true, group: 'inline', selectable: false, linebreakReplacement: true, leafText: () => '\n', toDOM: () => ['br'], parseDOM: [{ tag: 'br' }] },
  },
  marks: {
    link: { attrs: { href: {} }, inclusive: false, toDOM: m => ['a', { href: m.attrs.href, rel: 'noopener' }, 0], parseDOM: [{ tag: 'a[href]', getAttrs: d => okHref(d.getAttribute('href')) && { href: d.getAttribute('href') } }] },
    mark: { toDOM: () => ['mark', 0], parseDOM: [{ tag: 'mark' }] },
    strong: { toDOM: () => ['strong', 0], parseDOM: [{ tag: 'strong' }, { tag: 'b', getAttrs: d => !/^(normal|400)$/.test(d.style.fontWeight) && null }, styleIs('font-weight', /^(bold(er)?|[6-9]\d\d)$/)] },
    em: { toDOM: () => ['em', 0], parseDOM: [{ tag: 'em' }, { tag: 'i', getAttrs: d => d.style.fontStyle !== 'normal' && null }, styleIs('font-style', /^(italic|oblique)/)] },
    code: { inclusive: false, excludes: 'code', toDOM: () => ['code', 0], parseDOM: [{ tag: 'code' }, { tag: 'tt' }, { tag: 'kbd' }, { tag: 'samp' }] },
  },
});
const N = schema.nodes, M = schema.marks;
const isMedia = n => n?.type === N.media;
const chosen = s => s.selection instanceof NodeSelection && isMedia(s.selection.node) ? s.selection.from : null;
const toDoc = ({ title = '', body = '' } = {}) => {
  const t = oneLine(title), blocks = parse(body), last = blocks.at(-1)?.type; if (!last || last === 'media' || last === 'hr' || last === 'pre') blocks.push({ type: 'p' });
  return schema.nodeFromJSON({ type: 'doc', content: [{ type: 'title', content: t ? [{ type: 'text', text: t }] : [] }, ...blocks] });
};
/* Is the caret at the very start or end of a top-level block? */
const atEdge = ($p, end) => { if (end ? $p.parentOffset < $p.parent.content.size : $p.parentOffset) return false; for (let d = $p.depth; d > 1; d--) if (end ? $p.indexAfter(d - 1) < $p.node(d - 1).childCount : $p.index(d - 1)) return false; return true };
/* The nearest place to go on writing from a gap between blocks: never a caption, and the title only if there is nothing else. */
const rest = (doc, pos, dir) => {
  const at = []; let i = 0; doc.forEach((n, p, j) => { at.push(p); if (p < pos) i = j + 1 });
  for (let k = 0; k <= doc.childCount; k++) for (const j of dir > 0 ? [i + k, i - 1 - k] : [i - 1 - k, i + k]) { const n = j > 0 && doc.maybeChild(j); if (n && !isMedia(n) && n.type !== N.hr) return j < i ? near(doc, at[j] + n.nodeSize, -1) : near(doc, at[j], 1) }
  return near(doc, 0, 1);
};
const near = (doc, pos, dir) => Selection.near(doc.resolve(Math.max(0, Math.min(doc.content.size, pos))), dir);

/* ---------- sentences ---------- */
const seg = window.Intl?.Segmenter && new Intl.Segmenter(undefined, { granularity: 'sentence' }), cuts = new WeakMap();
function sentences(n) {
  let c = cuts.get(n); if (c) return c; const t = n.textBetween(0, n.content.size, null, '\n');
  c = seg ? Array.from(seg.segment(t), s => s.index) : [0, ...Array.from(t.matchAll(/[.!?…]+["'”’)\]]*\s+/g), m => m.index + m[0].length)];
  c = c.filter((x, i) => !i || !/(?:\b(?:Mr|Mrs|Ms|Dr|St|Prof|Fig|vs|cf|No|vol|pp?|e\.g|i\.e)|\b[A-Z])\.\s*$/.test(t.slice(c[i - 1], x)));      // "Dr. Faraday" is not two sentences
  c.push(t.length + 1); cuts.set(n, c); return c;
}
const sentenceAt = ($p) => { const c = sentences($p.parent), o = $p.parentOffset; let i = c.findLastIndex(x => x <= o); i = Math.max(0, Math.min(i, c.length - 2)); const s = $p.start(); return [s + c[i], s + Math.min(c[i + 1], $p.parent.content.size)] };
const counts = new WeakMap(), wordsIn = n => { let c = counts.get(n); if (c == null) { c = 0; if (n.isTextblock) c = isMedia(n) ? 0 : countText(n.textBetween(0, n.content.size, null, '\n')); else n.forEach(k => { c += wordsIn(k) }); counts.set(n, c) } return c };

/* ---------- typing Markdown ---------- */
const notHere = ($p, block) => $p.parent.type.spec.code || (block && $p.parent.type !== N.p) || $p.parent.type === N.title;
const rule = (re, f, block) => new PM.InputRule(re, (state, m, a, z) => { const $a = state.doc.resolve(a); return notHere($a, block) ? null : f(state, m, a, z, $a) }, { inCodeMark: false });
const markRule = (re, type) => rule(re, (state, m, a, z, $a) => {
  const types = [].concat(type), from = a + m[1].length, text = m[2], q = (m[0].length - m[1].length - text.length) / 2; if (!types.every(t => $a.parent.type.allowsMarkType(t))) return null;
  const tr = state.tr, close = q - 1; if (close) tr.delete(z - close, z); tr.delete(from, from + q); const end = from + z - from - close - q;
  if (end <= from) return null; for (const t of types) tr.addMark(from, end, t.create()); for (const t of types) tr.removeStoredMark(t); return tr;
});
const wrap = (re, f) => rule(re, (state, m, a, z, $a) => { const tr = state.tr.delete(a, z), range = tr.doc.resolve(a).blockRange(), to = range && f(m, range, $a); return to ? tr.wrap(range, to) : null }, true);
const listWrap = (list, attrs) => (m, range, $a) => { if ($a.depth > 1 && $a.node(-1).type === N.li && $a.index(-1) === 0) return null; const p = range.parent; return p.canReplaceWith(range.startIndex, range.endIndex, list) ? [{ type: list, attrs: attrs?.(m) }, { type: N.li }] : null };
/* A divider in place of this line, and a line below it to go on with. */
const divide = (s, $a) => {
  const i = $a.index(0), next = s.doc.maybeChild(i + 1), from = $a.before(), tr = s.tr.replaceWith(from, $a.after(), [N.hr.create(), ...(next?.type === N.p && !next.content.size ? [] : [N.p.create()])]);
  return tr.setSelection(near(tr.doc, from + 1, 1)).setMeta('ink-ruled', true);
};
const rules = () => PM.inputRules({ rules: [
  rule(/^(#{1,3})\s$/, (s, m, a, z, $a) => $a.depth > 1 ? null : s.tr.delete(a, z).setBlockType(a, a, N.h, { level: m[1].length < 3 ? 2 : 3 }), true),
  wrap(/^>\s$/, (m, r, $a) => $a.depth > 1 ? null : [{ type: N.quote }]),
  wrap(/^[-*+]\s$/, listWrap(N.ul)), wrap(/^(\d{1,3})[.)]\s$/, listWrap(N.ol, m => ({ order: +m[1] }))),
  rule(/^```$/, (s, m, a, z, $a) => { if ($a.depth > 1) return null; const tr = s.tr.delete(a, z).setBlockType(a, a, N.pre); if ($a.index(0) === s.doc.childCount - 1) tr.insert(tr.doc.content.size, N.p.create()); return tr }, true),
  rule(/^(?:---|—-)$/, (s, m, a, z, $a) => $a.depth > 1 || $a.parent.content.size !== m[0].length - 1 ? null : divide(s, $a), true),
  rule(/^(?:\*\*\*|___)\s$/, (s, m, a, z, $a) => $a.depth > 1 || $a.parent.content.size !== 3 ? null : divide(s, $a), true),       // three stars may also open ***this***, so wait for the space
  markRule(/(^|[^*])\*\*\*([^\s*](?:[^*]*[^\s*])?)\*\*\*$/, [M.strong, M.em]), markRule(/(^|[^\w_])___([^\s_](?:[^_]*[^\s_])?)___$/, [M.strong, M.em]),
  markRule(/(^|[^*])\*\*([^\s*](?:[^*]*[^\s*])?)\*\*$/, M.strong), markRule(/(^|[^*\w])\*([^\s*](?:[^*]*[^\s*])?)\*$/, M.em),
  markRule(/(^|[^\w_])__([^\s_](?:[^_]*[^\s_])?)__$/, M.strong), markRule(/(^|[^\w_])_([^\s_](?:[^_]*[^\s_])?)_$/, M.em),
  markRule(/(^|[^`])`([^`]+)`$/, M.code), markRule(/(^|[^=])==([^\s=](?:[^=]*[^\s=])?)==$/, M.mark),
  rule(/(^|[^!])\[([^\]\s](?:[^\]]*))\]\(([^\s()]+)\)$/, (s, m, a, z) => { const href = address(m[3]); if (!href) return null; const from = a + m[1].length; return s.tr.replaceWith(from, z, schema.text(m[2], [...s.doc.resolve(from + 1).marks(), M.link.create({ href })])).removeStoredMark(M.link) }),
] });
function address(t) { t = t.trim(); if (!t || /\s/.test(t)) return null; if (/^[^\s@/:]+@[^\s@/]+\.\w+$/.test(t)) return 'mailto:' + t; if (/^[\w-]+(\.[\w-]+)+([/:?#].*)?$/.test(t)) t = 'https://' + t; return okHref(t) ? t : null }
const isUrl = t => /^(https?:\/\/|mailto:)[^\s<>]+$/i.test(t);

/* ---------- pasting ---------- */
const slice = nodes => { const f = Fragment.fromJSON(schema, nodes), a = f.firstChild, z = f.lastChild; return new Slice(f, a?.type === N.p ? 1 : 0, z?.type === N.p ? 1 : 0) };
const plainNodes = t => { const b = t.replace(/\r\n?|[\u2028\u2029]/g, '\n').split(/\n{2,}/).map(x => x.replace(/^\n+|\n+$/g, '')).filter(x => x.trim()); return b.map(x => ({ type: 'p', content: x.split('\n').flatMap((l, i) => [...(i ? [{ type: 'br' }] : []), ...(l ? [{ type: 'text', text: l }] : [])]) })) };
const fromEditorApp = (html, data) => !!data.getData('vscode-editor-data') || /^\s*(<html>\s*<body>|<!--StartFragment-->|<meta[^>]*>)*\s*<(div|pre|span)[^>]*style="[^"]*(monospace|white-space:\s*pre)/i.test(html.slice(0, 900));
const dataFile = src => { try { const m = /^data:([\w+./-]+)?(?:;[\w=-]+)*?(;base64)?,(.*)$/s.exec(src), raw = m[2] ? atob(m[3]) : decodeURIComponent(m[3]), b = m[2] ? Uint8Array.from(raw, c => c.charCodeAt(0)) : new TextEncoder().encode(raw), f = new File([b], 'image', { type: m[1] || '' }); f.dims = Media.sizeIn(b); return f } catch { return null } };
const BLOCK = /^(P|DIV|UL|OL|LI|H\d|TABLE|TBODY|THEAD|TR|TD|TH|BLOCKQUOTE|FIGURE|PRE|HR|ARTICLE|SECTION|HEADER|FOOTER|NAV|MAIN|BODY|DL|DT|DD|DETAILS|SUMMARY)$/;
/* Word writes lists as paragraphs with a typed bullet. */
function wordLists(d) {
  let stack = [], last = null;
  for (const p of [...d.querySelectorAll('p[style*="mso-list"],li[style*="mso-list"],p[class*="MsoList"]')]) {
    const level = +/level(\d)/.exec(p.getAttribute('style') || '')?.[1] || 1, sign = p.querySelector('[style*="mso-list:Ignore"],[style*="mso-list: Ignore"]'); if (p.tagName === 'LI' || (!sign && !/mso-list:\s*l\d/.test(p.getAttribute('style') || ''))) { sign?.remove(); continue }
    const mark = (sign?.textContent || '').replace(/[\s\u00a0]/g, ''), num = /^\(?([a-z]{1,4}|\d+)[.)]$/i.exec(mark); sign?.remove();
    let prev = p.previousSibling; while (prev && !(prev.nodeType === 1) && !(prev.nodeType === 3 && prev.data.trim())) prev = prev.previousSibling; if (!last || prev !== last) stack = [];
    while (stack.length > level) stack.pop();
    const li = d.createElement('li'), q = d.createElement('p'); q.append(...[...p.childNodes].filter(c => c.nodeType !== 8)); if (q.firstChild?.nodeType === 3) q.firstChild.data = q.firstChild.data.replace(/^[\s\u00a0]+/, ''); li.append(q);
    if (!stack.length) { const l = d.createElement(num ? 'ol' : 'ul'); if (num && +num[1] > 1) l.setAttribute('start', num[1]); p.before(l); stack.push(l); last = l }
    else if (stack.length < level && stack.at(-1).lastElementChild) { const l = d.createElement(num ? 'ol' : 'ul'); stack.at(-1).lastElementChild.append(l); stack.push(l) }
    stack.at(-1).append(li); p.remove();
  }
}
/* Strangers' HTML, made ours: pictures that can come do, ones that cannot leave their description on an empty slot. */
function clean(html) {
  if (/data-pm-slice/.test(html)) return html;
  const d = new window.DOMParser().parseFromString(html, 'text/html'); d.querySelectorAll('style,script,meta,link,title,noscript,template,button,select,textarea,iframe,object,.Apple-interchange-newline,[hidden],[aria-hidden=true]').forEach(n => n.remove());
  const outer = d.body.querySelector(':scope > b[id^=docs-internal]'); outer?.replaceWith(...outer.childNodes); wordLists(d);
  const walk = d.createTreeWalker(d.body, 4), texts = []; while (walk.nextNode()) texts.push(walk.currentNode);
  for (const t of texts) for (let i; (i = t.data.search(/[\u2028\u2029]/)) >= 0;) { const rest = t.splitText(i + 1); t.data = t.data.slice(0, i); rest.before(d.createElement('br')); texts.push(rest); break }      // what some programs put for a line break
                           // line breaks in the source are only spaces
  for (const t of texts) if (/[\r\n\t]/.test(t.data) && !t.parentElement.closest('pre,textarea,[style*="white-space:pre"],[style*="white-space: pre"]')) {
    t.data = t.data.replace(/[ \t\r\n\f]+/g, ' '); const in1 = BLOCK.test(t.parentNode.nodeName), a = t.previousSibling, z = t.nextSibling;
    if (a ? BLOCK.test(a.nodeName) : in1) t.data = t.data.replace(/^ /, ''); if (z ? BLOCK.test(z.nodeName) : in1) t.data = t.data.replace(/ $/, ''); if (!t.data) t.remove();
  }
  d.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach(h => h.querySelectorAll('b,strong,[style*=font-weight]').forEach(b => { b.style.fontWeight = ''; if (/^(B|STRONG)$/.test(b.tagName)) b.replaceWith(...b.childNodes) }));
  d.querySelectorAll('img,svg').forEach(i => {
    const src = i.getAttribute?.('src') || '', alt = (i.getAttribute('alt') || '').replace(/\s+/g, ' ').trim(), w = +i.getAttribute('width') || 999, h = +i.getAttribute('height') || 999, cap = i.closest('figure')?.querySelector('figcaption')?.textContent.trim(); let ref = null;
    if (/^data:image\//.test(src)) { const f = dataFile(src); if (f) ref = Media.pend(f, f.dims || (w < 999 && h < 999 ? { w, h } : null)) }
    if (ref == null && (i.tagName !== 'IMG' || !(alt || cap) || (w < 64 && h < 64))) return i.remove();
    const fig = d.createElement('figure'), c = d.createElement('figcaption'); fig.dataset.ink = JSON.stringify({ src: ref || '', alt }); c.textContent = cap || (ref ? '' : alt); fig.append(c);
    const old = i.closest('figure'); let at = old || i; if (old) return old.replaceWith(fig);
    while (at.parentElement && at.parentElement !== d.body && /^(P|A|SPAN|B|I|EM|STRONG|PICTURE|H\d|LI|UL|OL|FONT)$/.test(at.parentElement.tagName)) at = at.parentElement;
    at.after(fig); i.remove(); if (!at.textContent.trim() && !at.querySelector?.('figure,img')) at.remove();
  });
  d.querySelectorAll('br').forEach(b => { const edge = n => BLOCK.test((n || b.parentNode).nodeName); if (edge(b.previousSibling) && edge(b.nextSibling)) b.remove() });      // blank lines: the page has its own spacing
  d.querySelectorAll('p,div').forEach(p => { if (p.tagName === 'P' && !p.textContent.trim() && !p.querySelector('br,figure,img')) p.remove() });
  d.querySelectorAll('td,th').forEach(c => { if (!c.textContent.trim() && !c.querySelector('figure')) return c.remove(); if (c.querySelector('p,div,ul,ol,h1,h2,h3,h4,h5,h6,pre,blockquote,figure,table')) return c.replaceWith(...c.childNodes); const p = d.createElement('p'); p.append(...c.childNodes); c.replaceWith(p) });
  return d.body.innerHTML;
}

/* ---------- one figure in the editor ---------- */
export const STYLES = [['dots', 'Dots'], ['lines', 'Lines'], ['grain', 'Grain'], ['tint', 'Tint']];
/* Arrow keys go along a row of buttons; the other ways out of it lead back(). */
export const roving = (row, back) => row.addEventListener('keydown', e => {
  const bs = [...row.querySelectorAll('button:not([hidden])')], i = bs.indexOf(document.activeElement); if (i < 0) return; let j = null;
  if (e.key === 'ArrowRight') j = i + 1; else if (e.key === 'ArrowLeft') j = i - 1; else if (e.key === 'Home') j = 0; else if (e.key === 'End') j = bs.length - 1;
  else if (e.key === 'Escape' || e.key === 'Tab' || e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); return back() } else return;
  e.preventDefault(); const b = bs[(j + bs.length) % bs.length]; bs.forEach(x => { x.tabIndex = -1 }); b.tabIndex = 0; b.focus();
});
class Figure {
  constructor(node, view, getPos, ed) {
    Object.assign(this, { node, view, getPos, ed }); this.dom = el('figure'); this.frame = el('div', 'frame', { contentEditable: 'false' }); this.contentDOM = el('figcaption', '', { 'data-hint': 'Caption' });
    this.dom.append(this.frame, this.contentDOM); this.paint(); this.caption();
    this.frame.addEventListener('click', e => { if (!e.target.closest('button,input,.ink-tools')) this.choose() });
    this.frame.draggable = true; this.frame.addEventListener('pointerdown', e => { this.frame.draggable = !e.target.closest('.ink-bar,input') });
    this.frame.addEventListener('mousedown', e => { if (e.target.closest('button') && !e.target.closest('.ink-bar')) e.preventDefault() });
  }
  get at() { return this.getPos() }
  get ours() { return /^media\//.test(Media.real(this.node.attrs.src)) }
  choose() { const p = this.at; if (p == null) return; this.view.dispatch(this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, p))); this.view.focus() }
  set(attrs) { const p = this.at; if (p == null) return; const s = this.view.state, tr = PM.closeHistory(s.tr).setNodeMarkup(p, null, { ...s.doc.nodeAt(p).attrs, ...attrs }); if (chosen(s) === p) tr.setSelection(NodeSelection.create(tr.doc, p)); this.view.dispatch(tr) }
  caption() { this.contentDOM.classList.toggle('none', !this.node.content.size) }
  paint() {
    const a = { ...this.node.attrs, src: this.node.attrs.src }, s = this.s = Media.settle(a), wait = Media.waiting.get(a.src); Media.dress(this.dom, s); if (this.sel) this.dom.classList.add('sel');
    const key = JSON.stringify([Media.real(a.src), s.kind, s.tone, s.print, a.alt, !!s.facts]); 
    if (key !== this.key) {
      this.key = key; this.draw?.destroy(); this.draw = Media.draw(a, s, { gone: u => { if (u) { this.key = ''; this.paint() } else this.lost() } });
      this.frame.querySelector('.box')?.remove(); this.frame.append(this.draw.box);
      if (s.kind === 'missing') { if (wait && !Media.real(a.src)) { this.slot(''); wait.then(() => { this.key = ''; if (this.draw) { this.paint(); this.ed._told() } }, e => this.draw && this.slot(e.message)) } else if (!this.ours) this.slot('This picture didn’t copy over with the text.'); else this.slot('') }
    }
    if (this.tools) this.press();
  }
  lost() {
    if (!this.draw) return; this.dom.dataset.kind = 'missing'; this.back?.(); this.back = Media.whenBack(Media.real(this.node.attrs.src), () => { if (this.draw) { this.key = ''; this.paint() } }); this.draw.box.replaceChildren(); this.slot(this.ours ? 'This file couldn’t be loaded.' : 'This picture didn’t copy over with the text.') }
  slot(text) {
    const b = this.draw.box, p = el('p'), row = el('div'); p.textContent = text; b.replaceChildren(p, row); if (!text) return;
    const pick = el('button', '', { type: 'button', textContent: 'Choose a file' }), rm = el('button', '', { type: 'button', textContent: 'Remove' }); pick.onclick = () => this.ed.pick(f => this.fill(f)); rm.onclick = () => this.remove(); row.append(pick, rm);
  }
  async fill(files) { try { const r = await Media.store(files[0]); if (r.ref === Media.real(this.node.attrs.src)) return; const s = Media.settle({ src: r.ref }); this.set({ src: r.ref, size: s.size, mode: s.video ? s.kind : null }) } catch (e) { this.ed._note(this.at, e.message) } }
  remove() { const p = this.at; if (p == null) return; const s = this.view.state, tr = PM.closeHistory(s.tr).delete(p, p + this.node.nodeSize); this.view.dispatch(tr.setSelection(rest(tr.doc, p, 1)).scrollIntoView()); this.view.focus() }
  /* the one small set of controls */
  bar() {
    if (this.tools) return; const t = this.tools = el('div', 'ink-tools'), row = this.row = el('div', '', { role: 'toolbar', 'aria-label': 'Picture' }); t.append(row); this.frame.prepend(t);
    const add = (name, label, f, key) => { const b = el('button', key || '', { type: 'button', textContent: name, tabIndex: -1 }); if (label !== name) b.setAttribute('aria-label', label); b.onclick = f; row.append(b); return b }, gap = () => row.append(el('i'));
    this.b = {};
    for (const [k, n, l] of [['text', 'Text', 'Text width'], ['wide', 'Wide', 'Wide'], ['full', 'Full', 'Full width of the screen']]) this.b[k] = add(n, l, () => this.set({ size: k }), 'size');
    gap(); this.b.alt = add('Describe', 'Describe for people who can’t see it', () => this.describe());
    this.b.style = add('Style', 'Style', () => this.styles()); this.b.mode = add('Player', 'Player', () => this.set({ mode: this.s.kind === 'loop' ? 'player' : 'loop' }));
    add('Remove', 'Remove', () => this.remove()); row.firstChild.tabIndex = 0; roving(row, () => this.choose());
    this.press();
  }
  press() {
    const s = this.s, on = (b, v) => b.setAttribute('aria-pressed', !!v); for (const k of ['text', 'wide', 'full']) on(this.b[k], s.size === k);
    this.b.style.hidden = !s.prints; if (this.inks) { const now = s.print || (s.tone === 'ink' ? 'ink' : 'original'); for (const k in this.inks) on(this.inks[k], k === now) }
    this.b.mode.hidden = !s.video; this.b.mode.textContent = s.kind === 'loop' ? 'Player' : 'Loop'; this.b.mode.setAttribute('aria-label', s.kind === 'loop' ? 'Show as a player' : 'Play as a silent loop');
    this.b.alt.hidden = false; for (const b of this.row.querySelectorAll('button.size, i')) b.hidden = !s.facts;
  }
  /* How it is printed. Each press shows at once, so they can be tried one after another. */
  styles() {
    const row = el('div', '', { role: 'toolbar', 'aria-label': 'Style' }), f = this.s.facts, own = f.tone === 'ink' ? 'ink' : 'original'; this.inks = {};
    for (const [k, name] of [['original', 'Original'], ...(this.s.drawing ? [['ink', 'Ink']] : []), ...STYLES]) { const b = this.inks[k] = el('button', '', { type: 'button', textContent: name, tabIndex: -1 }); b.onclick = () => this.print(k, k === own ? null : k); row.append(b) }
    const done = el('button', '', { type: 'button', textContent: 'Done', tabIndex: -1 }), back = focus => { if (!this.inks) return; this.inks = this.shut = null; row.replaceWith(this.row); if (focus) this.b.style.focus() };
    done.onclick = () => { back(); this.choose() }; row.append(el('i'), done); this.shut = back; this.row.replaceWith(row); roving(row, () => back(true)); this.press(); const b = row.querySelector('[aria-pressed=true]') || row.firstChild; b.tabIndex = 0; b.focus({ preventScroll: true });
  }
  async print(k, tone) {
    const src = this.node.attrs.src, turn = this.turn = (this.turn || 0) + 1, slow = setTimeout(() => this.inks?.[k].setAttribute('aria-busy', 'true'), 120);
    const ok = !Media.PRINTS.includes(k) || await Media.make(src, k); clearTimeout(slow); this.inks?.[k].removeAttribute('aria-busy'); if (turn !== this.turn || !this.draw || this.node.attrs.src !== src) return;
    if (ok) this.set({ tone }); else this.ed._note(this.at + this.node.nodeSize, 'This browser couldn’t apply that style.');
  }
  describe() {
    const old = this.row, form = el('div'), i = el('input', '', { type: 'text', value: this.node.attrs.alt || '', placeholder: 'What does it show?', 'aria-label': 'Description for people who can’t see it', enterKeyHint: 'done', autocomplete: 'off', maxLength: 1000 }), ok = el('button', '', { type: 'button', textContent: 'Done' }); let done = false;
    const end = (keep, back) => { if (done) return; done = true; const v = i.value.trim(); form.replaceWith(old); if (keep && v !== this.node.attrs.alt) this.set({ alt: v }); if (back) this.choose() };
    form.append(i, ok); old.replaceWith(form); i.focus(); i.select(); ok.onclick = () => end(true, true); i.onblur = e => { if (e.relatedTarget !== ok) end(true) };
    i.onkeydown = e => { e.stopPropagation(); if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); end(true, true) } else if (e.key === 'Escape') { e.preventDefault(); end(true, true) } };
  }
  update(node) { if (node.type !== N.media) return false; this.node = node; this.caption(); this.paint(); return true }
  selectNode() {
    this.sel = true; this.bar(); const box = this.draw.box, low = box.offsetHeight < 190; this.dom.toggleAttribute('data-low', low); this.dom.classList.add('sel');
    if (low) { const b = this.dom.previousElementSibling?.getBoundingClientRect(); this.dom.style.setProperty('--room', Math.max(0, Math.min(54, b ? box.getBoundingClientRect().top - b.bottom - 2 : 54)) + 'px') }      // above a small picture, but never over the words there
  }
  deselectNode() { this.sel = false; this.dom.classList.remove('sel'); this.shut?.() }
  stopEvent(e) { if (e.target === this.contentDOM || this.contentDOM.contains(e.target)) return false; if (/^(drag|drop)/.test(e.type)) return false; return !!e.target.closest?.('.ink-tools,.ink-bar,button,input') || /^(mouse|pointer|touch|click|dbl)/.test(e.type) }
  ignoreMutation(m) { return m.type === 'selection' ? this.frame.contains(m.target) : !(this.contentDOM.contains(m.target) && (m.type !== 'attributes' || m.target !== this.contentDOM)) }
  destroy() { this.back?.(); this.draw?.destroy(); this.draw = null }
}

/* ---------- things that are on the page but not in the document ---------- */
const extras = new PluginKey('ink');
const noteBox = ({ id, text, label }, view) => { const p = el('div', 'ink-note', { contentEditable: 'false', role: 'status' }), s = el('span'), b = el('button', '', { type: 'button', textContent: label || 'Dismiss' }); s.textContent = text; b.onclick = () => { view.dispatch(view.state.tr.setMeta(extras, { drop: id })); view.focus() }; p.append(s, b); return p };
const placed = opts => new Plugin({
  key: extras,
  state: {
    init: () => ({ notes: [], waits: [], link: null }),
    apply(tr, s) {
      const m = tr.getMeta(extras); if (!m && !tr.docChanged) return s;
      const map = (l, side) => l.map(n => ({ ...n, pos: tr.mapping.map(n.pos, side) })); s = { notes: map(s.notes, 1), waits: map(s.waits, 1), link: s.link && [tr.mapping.map(s.link[0], 1), tr.mapping.map(s.link[1], -1)] };
      if (m?.note) s.notes = [...s.notes, m.note]; if (m?.drop) s.notes = s.notes.filter(n => n.id !== m.drop); if (m?.wait) s.waits = [...s.waits, m.wait]; if (m?.done) s.waits = s.waits.filter(n => n.id !== m.done); if (m && 'link' in m) s.link = m.link;
      return s;
    },
  },
  props: {
    decorations(state) {
      const x = extras.getState(state), { doc, selection: sel } = state, out = [], $h = sel.$head, title = doc.firstChild;
      if (!title.content.size) out.push(Decoration.node(0, title.nodeSize, { class: 'blank', 'data-placeholder': opts.placeholder?.title ?? 'Title' }));
      const first = doc.child(1); if (doc.childCount === 2 && first.type === N.p && !first.content.size) out.push(Decoration.node(title.nodeSize, doc.content.size, { class: 'blank', 'data-placeholder': opts.placeholder?.body ?? 'Write here' }));
      doc.forEach((n, pos) => { if (loud(n)) out.push(Decoration.node(pos, pos + n.nodeSize, { class: 'loud' })) });
      if (sel instanceof TextSelection && isMedia($h.parent)) out.push(Decoration.node($h.before(), $h.after(), { class: 'incap' }));
      for (const n of x.notes) out.push(Decoration.widget(n.pos, v => noteBox(n, v), { key: n.id, side: 1, stopEvent: () => true, ignoreSelection: true }));
      if (x.link && x.link[1] > x.link[0]) out.push(Decoration.inline(x.link[0], x.link[1], { class: 'linking' }));
      return DecorationSet.create(doc, out);
    },
  },
});
const louds = new WeakMap(), loud = n => { if (n.type !== N.p) return false; let v = louds.get(n); if (v == null) louds.set(n, v = !!n.content.size && isLoud(n.toJSON())); return v };
/* The words being written now. It holds still while a picture is chosen or an input method is composing. */
const lit = new PluginKey('ink-now');
const nowOf = (state, mode) => {
  const { doc, selection: s } = state; if (!(s instanceof TextSelection)) return DecorationSet.empty; const out = [], $f = s.$from, $t = s.$to;
  if (mode === 'paragraph' || $f.parent.type === N.title || isMedia($f.parent)) doc.nodesBetween(s.from, Math.max(s.to, s.from), (n, pos) => { if (n.isTextblock) { out.push(Decoration.node(pos, pos + n.nodeSize, { class: 'now' })); return false } });
  else { const a = sentenceAt($f)[0], z = sentenceAt($t)[1]; if (z > a) out.push(Decoration.inline(a, z, { class: 'now' }, { inclusiveEnd: true })); out.push(Decoration.node($f.before(), $f.after(), { class: 'now-block' })) }
  return DecorationSet.create(doc, out);
};
const focusing = (mode, busy) => new Plugin({ key: lit, state: { init: (_, s) => nowOf(s, mode), apply: (tr, old, _, s) => busy() || !(s.selection instanceof TextSelection) ? old.map(tr.mapping, tr.doc) : tr.docChanged || tr.selectionSet || tr.getMeta(lit) ? nowOf(s, mode) : old }, props: { decorations(s) { return lit.getState(s) } } });
/* There is always somewhere to write after a picture, a break or code. */
const landing = new Plugin({ appendTransaction(trs, was, s) {
  if (!trs.some(t => t.docChanged)) return null; const l = s.doc.lastChild, tr = s.tr; if (isMedia(l) || l.type === N.hr || l.type === N.pre) tr.insert(s.doc.content.size, N.p.create());
  const $h = s.selection.$head; if (isMedia($h.parent) && !isMedia(was.selection.$head.parent) && trs.some(t => t.getMeta('paste') || t.getMeta('uiEvent') === 'paste')) { const p = $h.after(), n = tr.doc.nodeAt(p); if (!n?.isTextblock || isMedia(n)) tr.insert(p, N.p.create()); tr.setSelection(near(tr.doc, p, 1)) }      // pasted words that end in a picture
  const t = s.doc.firstChild.textContent; for (let i = t.indexOf('\n'); i >= 0; i = t.indexOf('\n', i + 1)) tr.insertText(' ', i + 1, i + 2);      // a title is one line
  return tr.docChanged || tr.selectionSet ? tr : null;
} });

/* ================================================= the editor */
/* opts.draft is the store the words are kept in (see ink.js): the first words come from it unless opts.doc is given, and it says which came from another tab. */
export function editor(host, opts = {}) {
  const root = el('div', 'ink'), ears = { change: new Set(), destroy: new Set() }, now = { words: 0, empty: true, inTitle: false, inEmptyParagraph: false, caret: null, media: null, typing: false };
  const ed = {}; let view, dead = false, frame = 0, still = 0, chunk = 0, kind = '', sealed = false, warned = false, ids = 0, landed = null, acts = 0, ruled = null;
  host.classList.add('ink-host'); host.append(root);
  const over = n => { host.append(n); return n }, rectIn = () => { const b = host.getBoundingClientRect(); return { x: b.left + host.clientLeft - host.scrollLeft, y: b.top + host.clientTop - host.scrollTop } };

  /* ----- where things land ----- */
  const boxOf = pos => view.nodeDOM(pos)?.getBoundingClientRect?.();
  function gapAt(y, x) {                                                         // the nearest space between two blocks, never above the title
    const { doc } = view.state, gaps = []; let best = null, pos = doc.firstChild.nodeSize, prev = boxOf(0);
    for (let i = 1; i <= doc.childCount; i++) { const b = i < doc.childCount ? boxOf(pos) : null, line = b ? (prev.bottom + b.top) / 2 : prev.bottom + 14, d = Math.abs(line - y), g = { d, pos, y: line, i }; gaps.push(g); if (!best || d < best.d) best = g; if (b) { prev = b; pos += doc.child(i).nodeSize } }
    const top = px(view.props.scrollMargin?.top) - 24, H = innerHeight; if (best.y > top && best.y < H) return best;
    /* Inside a paragraph taller than the screen: between two sentences near the pointer. */
    const kids = [...root.children].find(k => { const b = k.getBoundingClientRect(); return b.top <= y && b.bottom >= y }), b = kids?.getBoundingClientRect(), out = Math.max(top - best.y, best.y - H);
    if (out < 48 || !b || b.height < H - top) { const seen = out < 48 ? null : gaps.filter(g => g.y > top && g.y < H).sort((p, q) => p.d - q.d)[0]; return seen || { ...best, y: Math.max(top + 6, Math.min(H - 6, best.y)) } }      // just past the edge, or a paragraph that fits: never cut it
    const c = view.posAtCoords({ left: Math.max(b.left + 3, Math.min(b.right - 3, x ?? b.left + 3)), top: y }), $p = c && doc.resolve(c.pos);
    if ($p?.depth === 1 && $p.parent.type === N.p) {
      const t = $p.parent.textBetween(0, $p.parent.content.size, null, '\n'), o = $p.parentOffset, near1 = a => a.filter(q => q > 0 && q < t.length - 1).sort((p, q) => Math.abs(p - o) - Math.abs(q - o)).slice(0, 4), yOf = q => { let e = q; while (e && /\s/.test(t[e - 1])) e--; return view.coordsAtPos($p.start() + e, -1).bottom + 1 };
      for (const q of [...near1(sentences($p.parent)), ...near1(Array.from(t.slice(Math.max(0, o - 200), o + 200).matchAll(/\s+/g), m => Math.max(0, o - 200) + m.index + m[0].length))]) { const l = yOf(q); if (l > top && l < H) return { pos: $p.start() + q, y: l, split: true } }
    }
    return { ...best, y: Math.max(top + 6, Math.min(H - 6, best.y)) };
  }
  const px = v => parseFloat(v) || 0, emptyP = n => n?.type === N.p && !n.content.size;
  /* Opens a paragraph at pos and gives back the gap between its halves. */
  function cut(tr, pos) {
    const $p = tr.doc.resolve(pos); if (!$p.depth) return pos; if ($p.depth > 1 || $p.parent.type !== N.p) return $p.after(1);
    const t = $p.parent.textBetween(0, $p.parent.content.size, null, '\n'), s = $p.start(); let a = $p.parentOffset, z = a; while (a && /\s/.test(t[a - 1])) a--; while (z < t.length && /\s/.test(t[z])) z++;
    if (!a) return $p.before(1); if (z >= t.length) return $p.after(1); if (z > a) tr.delete(s + a, s + z); tr.split(s + a); return s + a + 1;
  }
  /* pos is a gap between top-level blocks. onward: the writer is writing here, so give them an empty line to go on with.
     stay: the writer has moved on since, so leave their caret and their screen alone. */
  function land(nodes, pos, { onward, stay, split } = {}) {
    const s = view.state, tr = PM.closeHistory(s.tr); if (split) pos = cut(tr, pos); const $p = tr.doc.resolve(pos); let end = pos, at = pos;
    if (!stay && emptyP($p.nodeBefore) && $p.index(0) > 1) { at -= 2; tr.delete(at, pos); end = at }
    tr.insert(at, nodes); end = at + nodes.reduce((n, x) => n + x.nodeSize, 0); const next = tr.doc.resolve(end).nodeAfter;
    if (!next || (!stay && (isMedia(next) || next.type === N.hr || (onward && !emptyP(next))))) tr.insert(end, N.p.create());
    tr.setMeta('ink-landed', { at, end, stay }); sealed = true; if (!stay) tr.setSelection(near(tr.doc, end + 1, 1)).scrollIntoView(); view.dispatch(tr); return at;
  }
  const here = () => {                                                           // where a pasted or picked file belongs
    const s = view.state, $h = s.selection.$head, m = chosen(s); if (m != null) return { pos: m + s.selection.node.nodeSize, onward: false };
    if (!$h.depth) return { pos: s.doc.content.size, onward: true };
    if ($h.parent.type === N.title) return { pos: s.doc.firstChild.nodeSize, onward: false };
    if (isMedia($h.parent)) return { pos: $h.after(1), onward: false };
    if ($h.depth === 1 && !$h.parentOffset && $h.parent.content.size) return { pos: $h.before(1), onward: false };
    if ($h.depth === 1 && emptyP($h.parent) && $h.index(0) > 0) return { pos: $h.before(1), onward: true, line: true };                    // on this empty line
    return { pos: $h.before(1), below: true, onward: atEdge($h, true) };          // under this block, however much is still typed in it
  };
  /* The page parts and the picture opens from the line it landed on. */
  function part({ at, end, stay }) {
    if (reduced() || document.hidden) return; const H = innerHeight, kids = [...root.children], first = view.nodeDOM(at), i = kids.indexOf(first); if (i < 0) return; const n = [], ease = 'cubic-bezier(.22,.8,.2,1)';
    view.state.doc.nodesBetween(at, end, (x, p) => { if (p >= at && isMedia(x)) n.push(view.nodeDOM(p)); return false });
    const last = kids.indexOf(n.at(-1)), b0 = first.getBoundingClientRect(), b1 = n.at(-1).getBoundingClientRect(), tall = Math.min(b1.bottom - b0.top, H) * .5; if (b0.top > H || b1.bottom < 0) return;
    for (const f of n) f.querySelector('.box')?.animate([{ clipPath: 'inset(46% 0 46% 0)', opacity: .2 }, { clipPath: 'inset(0 0 0 0)', opacity: 1 }], { duration: 340, easing: ease });
    if (!stay) kids.slice(last + 1).forEach(k => { const b = k.getBoundingClientRect(); if (b.top < H + tall && b.bottom > 0) k.animate([{ transform: `translateY(${-tall}px)` }, { transform: 'none' }], { duration: 340, easing: ease }) });
  }
  const note = (pos, text, label) => { if (dead) return; const $h = view.state.selection.$head; pos ??= $h.depth ? $h.after(1) : view.state.doc.content.size; const id = 'n' + ++ids, $p = view.state.doc.resolve(Math.max(1, Math.min(pos, view.state.doc.content.size))); pos = $p.depth ? $p.before(1) : $p.pos; view.dispatch(view.state.tr.setMeta(extras, { note: { id, text, label, pos: Math.max(pos, view.state.doc.firstChild.nodeSize) } })) };
  const waitAt = w => { const { doc } = view.state; if (!w) return doc.content.size; const n = w.below && w.pos < doc.content.size && doc.nodeAt(w.pos); return n ? w.pos + n.nodeSize : w.pos };
  async function add(files, at) {
    files = [...files]; if (!files.length || dead) return []; const spot = at == null ? here() : typeof at === 'object' ? at : { pos: at, onward: false }, id = 'w' + ++ids;
    view.dispatch(view.state.tr.setMeta(extras, { wait: { id, pos: spot.pos, line: spot.line, below: spot.below } })); const then = acts, slow = setTimeout(() => dead || drawWaits(), 140), got = []; let next = 0;
    const lane = async () => { while (next < files.length) { const i = next++; got[i] = await Media.store(files[i]).then(r => ({ ok: r }), e => ({ no: e instanceof Media.Refusal ? e.message : 'That file couldn’t be read, so it wasn’t added.' })) } }; await Promise.all([lane(), lane()]); clearTimeout(slow);      // two at a time, so that typing goes on if (dead) return [];
    if (view.composing) await new Promise(r => { const t = setTimeout(r, 4000); root.addEventListener('compositionend', () => { clearTimeout(t); setTimeout(r, 30) }, { once: true }) });
    let pos = waitAt(extras.getState(view.state).waits.find(w => w.id === id)); const stay = acts !== then; if (spot.line && !stay && emptyP(view.state.doc.nodeAt(pos))) pos += 2; view.dispatch(view.state.tr.setMeta(extras, { done: id })); drawWaits();
    const ok = got.filter(g => g.ok).map(g => { const a = { src: g.ok.ref }, s = Media.settle(a); return N.media.create({ ...a, size: s.size, mode: s.video ? s.kind : null }) }), $p = view.state.doc.resolve(pos), split = spot.split && $p.depth > 0, place = $p.depth && !split ? $p.after(1) : pos;
    if (ok.length) { if (!stay) view.focus(); land(ok, Math.max(place, view.state.doc.firstChild.nodeSize), { onward: spot.onward, stay, split }) }
    const end = landed?.end ?? place; for (const g of got) if (g.no) note(Math.min(ok.length ? end : place, view.state.doc.content.size), g.no); landed = null;
    if (ok.length && !Media.lasting && !Media.heard.size && !warned) { warned = true; note(end ?? place, 'This browser won’t keep files, so pictures and videos last until this tab closes.', 'OK') }
    return ok.map(n => n.attrs.src);
  }
  /* the line that shows where something will land */
  let mark = null; const waits = new Map();
  function rule(node, y) { const w = rectIn(), p = [...root.children].find(k => /^(P|H1)$/.test(k.tagName)).getBoundingClientRect(); node.className = 'ink-line'; node.style.width = p.width + 'px'; node.style.transform = `translate(${p.left - w.x}px,${y - w.y}px)` }
  const showLine = y => { if (!mark) { mark = over(el('div', 'ink-line')) } rule(mark, y) }, hideLine = () => { mark?.remove(); mark = null };
  function drawWaits() {
    const l = extras.getState(view.state).waits; for (const [id, n] of waits) if (!l.some(w => w.id === id)) { n.remove(); waits.delete(id) }
    for (const w of l) { let n = waits.get(w.id); if (!n) waits.set(w.id, n = over(el('div', 'ink-line'))); const at = waitAt(w), $p = view.state.doc.resolve(at), a = $p.nodeBefore && boxOf(at - $p.nodeBefore.nodeSize), b = $p.nodeAfter && boxOf(at); if ($p.depth || !(a || b)) continue; rule(n, w.line && emptyP($p.nodeAfter) ? (b.top + b.bottom) / 2 : emptyP($p.nodeBefore) ? (a.top + a.bottom) / 2 : a && b ? (a.bottom + b.top) / 2 : a ? a.bottom + 14 : b.top - 14); n.classList.add('wait') }
  }

  /* ----- dropping, anywhere on the page ----- */
  let carried = null; const holds = e => [...(e.dataTransfer?.types || [])].includes('Files'), inside = e => root.contains(e.target);
  const away = () => !root.offsetParent && getComputedStyle(root).position !== 'fixed';
  const overPage = e => {
    if (away()) { if (holds(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'none' } return }
    if (carried == null && holds(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; showLine(gapAt(e.clientY, e.clientX).y) }
    else if (carried != null) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; showLine(gapAt(e.clientY, e.clientX).y) }
    else if (!view.dragging && !inside(e) && [...(e.dataTransfer?.types || [])].includes('text/uri-list') && !e.target.closest?.('input,textarea')) { e.preventDefault(); e.dataTransfer.dropEffect = 'none' }      // a link let go beside the page must not open
    else if (view.dragging) { const p = view.posAtCoords({ left: e.clientX, top: e.clientY }); if (p) { const c = view.coordsAtPos(p.pos), w = rectIn(); if (!mark) mark = over(el('div', '')); mark.className = 'ink-line caret'; mark.style.cssText = `height:${c.bottom - c.top}px;transform:translate(${c.left - w.x}px,${c.top - w.y}px)` } }
  };
  const dropPage = e => {
    hideLine(); if (carried == null && !holds(e)) return; e.preventDefault(); if (away()) return; e.stopPropagation(); const g = gapAt(e.clientY, e.clientX), slot = e.target.closest?.('figure[data-kind=missing]');
    if (carried != null) { const from = carried; carried = null; view.dragging = null; return move(from, g) }
    const files = [...e.dataTransfer.files]; if (!files.length) return; if (slot && root.contains(slot) && files.length === 1) { const v = slot.pmViewDesc?.spec; if (v?.fill) return v.fill(files) }
    add(files, { pos: g.pos, split: g.split, onward: g.pos === view.state.doc.content.size });
  };
  const leave = e => { if (!e.relatedTarget) hideLine() }, end = () => { carried = null; hideLine() };
  addEventListener('dragover', overPage, true); addEventListener('drop', dropPage, true); addEventListener('dragleave', leave, true); addEventListener('dragend', end, true);
  function move(from, { pos: to, split }) {
    const s = view.state, n = s.doc.nodeAt(from); if (!isMedia(n) || (to >= from && to <= from + n.nodeSize)) return view.focus(); const tr = PM.closeHistory(s.tr).delete(from, from + n.nodeSize), p = split ? cut(tr, tr.mapping.map(to)) : tr.mapping.map(to); tr.insert(p, n).setSelection(NodeSelection.create(tr.doc, p)); sealed = true; view.dispatch(tr.scrollIntoView()); view.focus();
  }

  /* ----- keys ----- */
  const go = sel => { view.dispatch(view.state.tr.setSelection(sel).scrollIntoView()); return true }, select = pos => go(NodeSelection.create(view.state.doc, pos));
  function arrow(dir) {
    const { doc, selection: s } = view.state, on = dir === 'down' || dir === 'right', m = chosen(view.state);
    if (m != null) { if (on) return go(TextSelection.create(doc, m + 1 + (dir === 'down' ? s.node.content.size : 0))); const b = doc.resolve(m).nodeBefore; if (isMedia(b)) return b.content.size ? go(TextSelection.create(doc, m - 1)) : select(m - b.nodeSize); return go(near(doc, m, -1)) }
    if (!(s instanceof TextSelection) || !s.empty || !view.endOfTextblock(dir)) return false; const $h = s.$head;
    if (isMedia($h.parent)) { if (!on) return select($h.before()); const p = $h.after(); return isMedia(doc.nodeAt(p)) ? select(p) : p < doc.content.size ? go(near(doc, p, 1)) : true }
    const i = $h.index(0) + (on ? 1 : -1), sib = i > 0 && i < doc.childCount && doc.child(i); if (!isMedia(sib)) return false;
    for (let d = $h.depth; d > 1; d--) if (on ? $h.indexAfter(d - 1) < $h.node(d - 1).childCount : $h.index(d - 1)) return false;
    if (on) return select($h.after(1)); const p = $h.before(1); return sib.content.size ? go(TextSelection.create(doc, p - 1)) : select(p - sib.nodeSize);
  }
  const below = (tr, pos, text) => { const $p = tr.doc.resolve(pos); if (!(emptyP($p.nodeAfter) && !text)) tr.insert(pos, N.p.create(null, text ? schema.text(text) : null)); return tr.setSelection(TextSelection.create(tr.doc, pos + 1 + (text?.length || 0))).scrollIntoView() };
  /* Typing or Enter over a selection that covers several blocks: take it out exactly as Backspace does, then go on from there. */
  const across = s => !s.empty && !(s instanceof NodeSelection) && !s.$from.sameParent(s.$to) || s instanceof PM.AllSelection;
  const gone = state => { const at = state.selection.from, tr = state.tr.deleteSelection(); return tr.setSelection(near(tr.doc, tr.mapping.map(at, -1), 1)) };
  const LANG = /^(jsx?|tsx?|javascript|typescript|py|python|html|css|scss|sass|jsonc?|sh|bash|zsh|shell|console|sql|c|cpp|c\+\+|cs|csharp|java|go|golang|rs|rust|rb|ruby|php|swift|kt|kotlin|ya?ml|toml|xml|svg|md|markdown|te?xt|plaintext|diff|lua|r|perl|scala|haskell|hs|elixir|erlang|clojure|clj|dart|vue|svelte|graphql|dockerfile|makefile|ini|csv|tex|latex|mermaid|powershell|ps1|zig|nix|vim|wasm|julia|ocaml|glsl|wgsl)$/i;
  const enter = (state, dispatch) => {
    const { selection: s } = state, $f = s.$from, m = chosen(state);
    if (s instanceof PM.AllSelection) { dispatch?.(gone(state).scrollIntoView()); return true }
    if (ruled && s.empty && !$f.parent.content.size) { if (dispatch) ruled = null; return true }      // Enter after ---: the new line is already there
    if (s.empty && $f.depth === 1 && $f.parent.type === N.p && $f.parentOffset === $f.parent.content.size && /^([*_])\1{2,}$/.test($f.parent.textContent)) { dispatch?.(PM.closeHistory(divide(state, $f)).scrollIntoView()); return true }
    if (s.empty && $f.parent.type === N.pre && !$f.parent.attrs.lang && $f.parentOffset === $f.parent.content.size && LANG.test($f.parent.textContent)) { dispatch?.(PM.closeHistory(state.tr).setNodeMarkup($f.before(), null, { lang: $f.parent.textContent.toLowerCase() }).delete($f.start(), $f.end())); return true }
    if (m != null) { dispatch?.(PM.closeHistory(below(state.tr, m + s.node.nodeSize))); return true }
    if (isMedia($f.parent)) { dispatch?.(below(state.tr, $f.after())); return true }
    if ($f.parent.type === N.title && s.$to.parent.type === N.title) {
      if (!dispatch) return true; const tr = state.tr, rest = $f.parent.textContent.slice(s.$to.parentOffset), end = $f.end(); if (end > s.from) tr.delete(s.from, end); const at = tr.doc.firstChild.nodeSize, first = tr.doc.child(1);
      if (rest || !emptyP(first)) tr.insert(at, N.p.create(null, rest ? schema.text(rest) : null)); dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView()); return true;
    }
    return false;
  };
  const back = (state, dispatch) => {
    const { selection: s, doc } = state, $f = s.$from; if (chosen(state) != null) { const p = s.from, tr = PM.closeHistory(state.tr).delete(p, s.to); dispatch?.(tr.setSelection(rest(tr.doc, p, -1)).scrollIntoView()); return true }
    if (!s.empty || $f.parentOffset) return false; if ($f.parent.type === N.title) return true; if (isMedia($f.parent)) { dispatch?.(state.tr.setSelection(NodeSelection.create(doc, $f.before()))); return true }
    if ($f.parent.type === N.h || $f.parent.type === N.pre) { if ($f.parent.type === N.pre && $f.depth > 1) return false; dispatch?.(state.tr.setBlockType(s.from, s.from, N.p)); return true }
    if ($f.depth !== 1) return false; const i = $f.index(0), before = doc.child(i - 1), at = $f.before();
    if (isMedia(before) || before.type === N.hr) { const tr = state.tr; if (emptyP($f.parent) && i < doc.childCount - 1) tr.delete(at, $f.after()); if (before.type === N.hr) tr.delete(at - 1, at); else tr.setSelection(NodeSelection.create(tr.doc, at - before.nodeSize)); dispatch?.(tr.scrollIntoView()); return true }
    if (before.type === N.title) { if (!dispatch) return true; const t = $f.parent.textBetween(0, $f.parent.content.size, null, ' '), tr = state.tr, p = at - 1; if (doc.childCount === 2) tr.replaceWith(at, $f.after(), N.p.create()); else tr.delete(at, $f.after()); if (t) tr.insertText(t, p); dispatch(tr.setSelection(TextSelection.create(tr.doc, p)).scrollIntoView()); return true }
    return false;
  };
  const fwd = (state, dispatch) => {
    const { selection: s, doc } = state, $f = s.$from; if (chosen(state) != null) return back(state, dispatch); if (!s.empty || $f.parentOffset < $f.parent.content.size) return false; if (isMedia($f.parent)) return true;
    const i = $f.index(0) + 1; if (i < doc.childCount && atEdge($f, true) && isMedia(doc.child(i))) { const tr = state.tr; let p = $f.after(1); if (emptyP($f.parent) && $f.depth === 1) { tr.delete($f.before(), $f.after()); p -= 2 } dispatch?.(tr.setSelection(NodeSelection.create(tr.doc, p))); return true }
    const title = $f.parent.type === N.title; if ($f.parent.type.spec.code || (emptyP($f.parent) && $f.depth === 1)) return false;
    /* Bring the next line of words up here, out of whatever list or quote holds it. */
    const after = $f.after(); let at = null, n = null; doc.nodesBetween(after, doc.content.size, (x, p) => { if (at != null) return false; if (p >= after && (x.isTextblock || x.isLeaf)) { at = p; n = x; return false } });
    if (at == null) return true; if (n.type === N.hr && title) { dispatch?.(state.tr.delete(at, at + 1)); return true } if (n.type !== N.p && n.type !== N.h) return title;
    if (!dispatch) return true; const tr = state.tr, $t = doc.resolve(at), kids = []; let from = at, to = at + n.nodeSize, d = $t.depth;
    if ($t.parent.type === N.li && !$t.index()) for (let i = 1; i < $t.parent.childCount && $t.parent.child(i).type !== N.p; i++) { kids.push($t.parent.child(i)); to += $t.parent.child(i).nodeSize }      // a list inside the item stays, one level up
    while (d > 0 && from === $t.start(d) && to === $t.end(d)) { from = $t.before(d); to = $t.after(d); d-- }
    if (doc.childCount === 2 && !d) tr.replaceWith(from, to, kids.length ? kids : N.p.create()); else { tr.delete(from, to); if (kids.length) tr.insert(after, kids) }
    const flat = title || $f.parent.type === N.h; if (title) { const t = n.textBetween(0, n.content.size, null, ' '); if (t) tr.insertText(t, $f.pos) } else if (n.content.size) { const c = []; n.forEach(x => c.push(flat && x.type === N.br ? schema.text(' ') : x)); tr.insert($f.pos, c) }
    dispatch(tr.setSelection(TextSelection.create(tr.doc, $f.pos)).scrollIntoView()); return true;
  };
  const shift = d => (state, dispatch) => { const m = chosen(state); if (m == null) return false; const $p = state.doc.resolve(m), n = state.selection.node, sib = d < 0 ? $p.nodeBefore : state.doc.nodeAt(m + n.nodeSize); if (!sib || sib.type === N.title || (d > 0 && emptyP(sib) && m + n.nodeSize + 2 === state.doc.content.size)) return true; if (dispatch) { const to = d < 0 ? m - sib.nodeSize : m + sib.nodeSize, tr = PM.closeHistory(state.tr).delete(m, m + n.nodeSize).insert(to, n); dispatch(tr.setSelection(NodeSelection.create(tr.doc, to)).scrollIntoView()) } return true };
  const toggle = type => (state, dispatch) => { PM.toggleMark(type, null, { includeWhitespace: false })(state, dispatch); return true };
  const undo = () => chainCommands(PM.undoInputRule, PM.undo)(view.state, tr => view.dispatch(tr.scrollIntoView())), redo = () => PM.redo(view.state, tr => view.dispatch(tr.scrollIntoView()));
  const brk = (state, dispatch) => { const $f = state.selection.$from; if ($f.parent.type.spec.code) return PM.newlineInCode(state, dispatch); if (!$f.parent.type.contentMatch.matchType(N.br)) return enter(state, dispatch) || PM.splitBlock(state, dispatch); dispatch?.(state.tr.replaceSelectionWith(N.br.create()).scrollIntoView()); return true };
  const plainEnter = (s, d) => enter(s, d) || (s.selection.$from.parent.type === N.pre && s.selection.empty && /\n\n$/.test(s.selection.$from.parent.textBetween(0, s.selection.$from.parentOffset)) && !(s.selection.$from.parentOffset < s.selection.$from.parent.content.size) ? (d && (() => { const p = s.selection.from, tr = s.tr.delete(p - 2, p); d(below(tr, tr.doc.resolve(p - 2).after())) })(), true) : false) || PM.splitListItem(N.li)(s, d);
  const tab = (s, d) => { if (chosen(s) != null) { const b = view.dom.querySelector('.sel .ink-tools button[tabindex="0"]'); b?.focus(); return !!b } const $f = s.selection.$from; if ($f.parent.type === N.title) { d?.(s.tr.setSelection(near(s.doc, s.doc.firstChild.nodeSize, 1)).scrollIntoView()); return true } if ($f.parent.type === N.pre) { d?.(s.tr.insertText('  ')); return true } return PM.sinkListItem(N.li)(s, d) || ($f.depth > 1 && $f.node(-1).type === N.li) };
  const untab = (s, d) => PM.liftListItem(N.li)(s, d);
  const base = { ...PM.baseKeymap }; delete base['Mod-Enter'];
  const keys = {
    'Mod-z': undo, 'Shift-Mod-z': redo, 'Mod-y': redo, 'Mod-b': toggle(M.strong), 'Mod-i': toggle(M.em), 'Mod-e': (s, d) => opts.codeKey ? toggle(M.code)(s, d) : false, 'Shift-Mod-h': toggle(M.mark), 'Mod-k': () => (askLink(), true),
    'Mod-Delete': fwd, Enter: plainEnter, 'Shift-Enter': brk, Backspace: chainCommands(PM.undoInputRule, back), 'Mod-Backspace': chainCommands(back), 'Shift-Backspace': chainCommands(PM.undoInputRule, back), Delete: fwd, Tab: tab, 'Shift-Tab': untab, 'Alt-ArrowUp': shift(-1), 'Alt-ArrowDown': shift(1),
    ArrowDown: () => arrow('down'), ArrowUp: () => arrow('up'), ArrowLeft: () => arrow('left'), ArrowRight: () => arrow('right'),
    Escape: (s, d) => { const m = chosen(s); if (m == null) return false; d(s.tr.setSelection(rest(s.doc, m + s.selection.node.nodeSize, 1))); return true },
  };

  /* ----- a link, asked for in place ----- */
  let field = null;
  function askLink() {
    field?.close(false); const s = view.state, { $from, $to } = s.selection; let { from, to } = s.selection; if ($from.parent.type === N.title || $from.parent.type.spec.code || !(s.selection instanceof TextSelection)) return;
    let had = null; s.doc.nodesBetween(Math.max(0, from - (from === to)), to + (from === to), n => { had ||= M.link.isInSet(n.marks) || null });
    if (from === to) { const p = $from.parent, st = $from.start(), o = $from.parentOffset, t = p.textBetween(0, p.content.size, null, '\n'); if (had) { let a = null, z = null; p.forEach((n, q) => { if (had.isInSet(n.marks)) { if (a == null || q > z) a = z != null && z >= o ? a : q; z = q + n.nodeSize } }); if (a != null) [from, to] = [st + a, st + z] } else { let a = o, z = o; while (a && !/\s/.test(t[a - 1])) a--; while (z < t.length && !/\s/.test(t[z])) z++; [from, to] = [st + a, st + z] } }
    const f = el('form', 'ink-link'), i = el('input', '', { type: 'text', inputMode: 'url', value: had?.attrs.href || '', placeholder: 'Paste or type a link', 'aria-label': 'Link address', autocomplete: 'off', spellcheck: false, autocapitalize: 'off', enterKeyHint: 'done' }), ok = el('button', '', { type: 'submit', textContent: 'Link' }); f.append(i, ok);
    if (had) { const un = el('button', '', { type: 'button', textContent: 'Unlink' }); un.onclick = () => close(true, ''); f.append(un) }
    view.dispatch(s.tr.setMeta(extras, { link: [from, to] })); over(f); const a = view.coordsAtPos(from), w = rectIn(), room = f.offsetWidth, x = Math.max(8, Math.min(a.left, document.documentElement.clientWidth - room - 8)), up = a.bottom + f.offsetHeight + 16 > (window.visualViewport?.height || innerHeight); f.style.left = x - w.x + 'px'; f.style.top = (up ? a.top - f.offsetHeight - 8 : a.bottom + 8) - w.y + 'px'; let gone = false;
    const close = (apply, value) => {
      if (gone) return; const href = value === '' ? '' : apply ? address(i.value) ?? (i.value.trim() ? null : '') : null; if (apply && href == null) { f.classList.add('shake'); i.classList.add('bad'); i.setAttribute('aria-invalid', 'true'); i.focus(); return }
      gone = true; field = null; const [p, q] = extras.getState(view.state).link || [from, to], tr = view.state.tr.setMeta(extras, { link: null });
      if (apply) { tr.removeMark(p, q, M.link); if (href) { if (p === q) tr.insert(p, schema.text(i.value.trim(), [M.link.create({ href })])); else tr.addMark(p, q, M.link.create({ href })) } tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(q))).removeStoredMark(M.link) } f.remove(); view.dispatch(tr); if (apply !== null) view.focus();
    };
    f.onsubmit = e => { e.preventDefault(); close(true) }; f.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); close(false) } }); f.addEventListener('focusout', e => { if (!f.contains(e.relatedTarget) && document.hasFocus()) setTimeout(() => !f.contains(document.activeElement) && close(address(i.value) && i.value.trim() !== had?.attrs.href ? true : null)) });
    field = { close }; i.focus(); i.select();
  }

  /* ----- what goes in and out of the clipboard ----- */
  function paste(v, e, sl) {
    const data = e.clipboardData; if (!data) return false; const html = data.getData('text/html'), text = data.getData('text/plain'), files = [...data.files], s = v.state, { $from, $to, empty } = s.selection;
    if (files.length && !(html && new window.DOMParser().parseFromString(html, 'text/html').body.textContent.trim())) { add(files); return true }
    if (/^\s*(<\?xml[^>]*>\s*)?<svg[\s>][^]*<\/svg>\s*$/i.test(text) && $from.parent.type !== N.pre) { add([new File([text], 'drawing.svg', { type: 'image/svg+xml' })]); return true }
    const url = text.trim(); if (isUrl(url) && $from.sameParent($to) && $from.parent.type.allowsMarkType(M.link)) { const mark = M.link.create({ href: url }), tr = PM.closeHistory(s.tr); if (empty) tr.replaceSelectionWith(schema.text(url, [mark]), false); else tr.addMark(s.selection.from, s.selection.to, mark).setSelection(TextSelection.create(tr.doc, s.selection.to)); sealed = true; v.dispatch(tr.removeStoredMark(M.link).scrollIntoView()); return true }
    if (chosen(s) != null) { const p = s.selection.to, f = sl.openStart || sl.openEnd ? sl.content.firstChild?.isBlock ? sl.content : Fragment.from(N.p.create(null, sl.content)) : sl.content; if (!f.size) return true; const tr = PM.closeHistory(s.tr); try { tr.insert(p, f) } catch { return true } v.dispatch(tr.setSelection(near(tr.doc, p + f.size, -1)).scrollIntoView()); return true }
    if ($from.parent.type === N.title || isMedia($from.parent)) {
      const cap = isMedia($from.parent), blocks = []; sl.content.forEach(n => blocks.push(n)); if (!blocks.length) return true; const line = n => n.textBetween(0, n.content.size, ' ', ' ').replace(/\s+/g, ' ').trim();
      if (!blocks[0].isBlock || blocks.length < 2 || cap) { v.dispatch(PM.closeHistory(s.tr).insertText((blocks[0].isBlock ? blocks.map(line).join(' ') : sl.content.textBetween(0, sl.content.size, ' ', ' ')).replace(/\s+/g, ' ')).scrollIntoView()); return true }
      const head = blocks[0].isTextblock ? line(blocks.shift()) : '', tr = PM.closeHistory(s.tr); tr.deleteSelection(); if (head) tr.insertText(head); const at = tr.doc.firstChild.nodeSize, f = Fragment.from(blocks); tr.insert(at, f); v.dispatch(tr.setSelection(near(tr.doc, at + f.size, -1)).scrollIntoView()); return true;
    }
    sealed = true; return false;
  }

  /* ----- state, once a frame ----- */
  function report() {
    frame = 0; if (dead) return; const { doc, selection: s } = view.state, $h = s.$head; let words = 0; for (let i = 1; i < doc.childCount; i++) words += wordsIn(doc.child(i));
    const text = doc.firstChild.content.size || words || doc.childCount > 2 || doc.child(1).content.size || doc.child(1).type !== N.p; Object.assign(now, { words, empty: !text, inTitle: $h.parent.type === N.title, inEmptyParagraph: emptyP($h.parent), media: chosen(view.state) });
    try { const c = now.media != null ? boxOf(now.media) : view.coordsAtPos(s.head); now.caret = c && { left: c.left, top: c.top, height: c.bottom - c.top } } catch { now.caret = null }
    host.classList.toggle('focusing', !!text && view.hasFocus()); if (extras.getState(view.state).waits.length && waits.size) drawWaits(); opts.onState?.({ ...now });
  }
  const soon = () => { frame ||= requestAnimationFrame(report) }, typed = () => { now.typing = true; clearTimeout(still); still = setTimeout(() => { now.typing = false; soon() }, 900) };

  const make = doc => EditorState.create({ schema, doc: toDoc(doc), plugins: [rules(), PM.keymap(keys), PM.keymap(base), PM.history({ depth: 400, newGroupDelay: 1100 }), landing, placed(opts), ...(opts.focus ? [focusing(opts.focus, () => view?.composing)] : [])] });
  const lineBox = () => ({ top: 24, bottom: 48, left: 0, right: 0 });
  view = new EditorView({ mount: root }, {
    state: make(opts.doc || opts.draft?.get()), attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': opts.label || 'Your piece', spellcheck: 'true', autocapitalize: 'sentences', autocorrect: 'on', class: 'ink' },
    nodeViews: { media: (n, v, g) => new Figure(n, v, g, ed), title: n => { const h = el('h1'); return { dom: h, contentDOM: h, ignoreMutation: m => m.type === 'attributes' } } },
    scrollMargin: lineBox(), scrollThreshold: lineBox(),
    clipboardTextParser: (t, $c, plain) => { if ($c.parent.type.spec.code) return new Slice(Fragment.from(schema.text(t.replace(/\r\n?/g, '\n'))), 0, 0); const n = plain ? plainNodes(t) : parse(t, true); return n.length ? slice(n) : Slice.empty },
    clipboardTextSerializer: sl => { const one = sl.content.childCount === 1 && (sl.content.firstChild.isTextblock || sl.content.firstChild.isText) && !isMedia(sl.content.firstChild); return one || !sl.content.firstChild?.isBlock ? sl.content.textBetween(0, sl.content.size, '\n\n', '\n') : Media.toMarkdown(sl.content.toJSON().map(n => n.type === 'title' ? { ...n, type: 'p' } : n.type === 'li' ? { type: 'ul', content: [n] } : n)) },
    transformPastedHTML: clean,
    handlePaste: paste,
    handleTextInput(v, a, z, text) {
      const m = chosen(v.state), s = v.state.selection;
      if (ruled && s.empty && /^[- ]$/.test(text)) {                               // more dashes after --- are still that divider; one dash and a space is a list
        if (text === '-') { ruled.n++; return true } if (ruled.n === 1) { const r = s.$from.blockRange(); v.dispatch(v.state.tr.wrap(r, [{ type: N.ul }, { type: N.li }])); return true }
      }
      if (across(s) && !v.composing) { v.dispatch(gone(v.state).insertText(text).scrollIntoView()); return true }
      if (m == null) return false; v.dispatch(PM.closeHistory(below(v.state.tr, v.state.selection.to, text))); typed(); return true },
    handleDOMEvents: {
      paste(v, e) { const d = e.clipboardData, h = d?.getData('text/html'); if (h && !/data-pm-slice/.test(h) && fromEditorApp(h, d) && d.getData('text/plain')) { e.preventDefault(); if (!paste(v, e, slice(parse(d.getData('text/plain'), true)))) v.pasteText(d.getData('text/plain')); return true } return false },
      dragstart(v, e) { const f = e.target.closest?.('figure'); if (f && root.contains(f) && !e.target.closest('figcaption')) { const p = f.pmViewDesc?.posBefore; if (p != null) { v.dispatch(v.state.tr.setSelection(NodeSelection.create(v.state.doc, p))); carried = p; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); ghost(e, f); e.stopPropagation(); return true } } carried = null; return false },
      beforeinput(v, e) { if (e.inputType === 'historyUndo') { e.preventDefault(); undo(); return true } if (e.inputType === 'historyRedo') { e.preventDefault(); redo(); return true } return false },
      compositionstart(v) { const m = chosen(v.state); if (across(v.state.selection)) v.dispatch(gone(v.state)); else if (m != null) v.dispatch(below(v.state.tr, v.state.selection.to)); return false },
      keydown(v, e) { if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyP') { e.preventDefault(); ed.pick(); return true } return false },
      focus() { soon(); return false }, blur() { setTimeout(() => !dead && soon()); return false },
      click(v, e) { if (e.target.closest?.('a')) e.preventDefault(); return false },
    },
    dispatchTransaction(tr) {
      const was = view.state; if (tr.docChanged && !tr.getMeta('history$') && !tr.getMeta('appendedTransaction')) chunkUp(tr, was);       const mine = tr.getMeta('ink-landed') || tr.getMeta(extras); if (!mine && (tr.docChanged || (tr.selectionSet && !tr.selection.eq(was.selection)))) acts++;
      ruled = tr.getMeta('ink-ruled') ? { n: 0 } : tr.docChanged || (tr.selectionSet && !tr.selection.eq(was.selection)) ? null : ruled; view.updateState(was.apply(tr));
      const l = tr.getMeta('ink-landed'); if (l) { landed = l; part(l) } if (tr.docChanged) { typed(); opts.onChange?.(ed); ears.change.forEach(f => f(ed)) } soon();
    },
  });
  /* Undo takes back a sentence, or whatever came since the last pause. Never a letter, never a page. */
  function chunkUp(tr, was) {
    const s = was.selection, cut = () => { PM.closeHistory(tr); chunk = 0 }; if (sealed) { sealed = false; return cut() }
    const st = tr.steps[0]; if (tr.steps.length !== 1 || !st.slice || !s.empty || view.composing) { if (!view.composing) cut(); kind = ''; return }
    const n = st.slice.content.size, k = !n ? 'cut' : st.slice.openStart ? 'new' : 'type'; if ((kind && k !== kind && !(kind === 'new' && k === 'type')) || (k === 'new' && kind !== 'new')) { kind = k; return cut() } kind = k; if (k !== 'type') return;
    const $h = s.$head, prev = $h.parent.textBetween(Math.max(0, $h.parentOffset - 4), $h.parentOffset, null, '\n'), w = st.slice.content.textBetween(0, n, '\n', '\n'); chunk += n; if (/^\s/.test(w)) return;
    if (/[.!?…]["'”’)]*\s+$/.test(prev) || (chunk > 220 && /\s$/.test(prev))) { cut(); chunk = n }
  }
  function ghost(e, f) { const src = f.querySelector('.pic'); if (!src || !e.dataTransfer.setDragImage) return; const r = src.getBoundingClientRect(), k = Math.min(1, 220 / r.width), g = el('div', 'ink-ghost'), c = src.cloneNode(true); c.querySelectorAll('video').forEach(v => { const i = el('img'); i.src = v.poster; v.replaceWith(i) }); c.style.cssText = `width:100%;height:100%`; g.className = 'media'; g.dataset.tone = f.dataset.tone; g.style.cssText = `position:fixed;left:-9999px;top:0;width:${r.width * k}px;height:${r.height * k}px;color:${getComputedStyle(f).color};--w:${f.style.getPropertyValue('--w')};--h:${f.style.getPropertyValue('--h')}`; g.append(c); document.body.append(g); e.dataTransfer.setDragImage(g, r.width * k / 2, r.height * k / 2); setTimeout(() => g.remove()) }

  const edge = Media.edges(host, root);
  const margins = () => { const cs = getComputedStyle(edge.scroller), h = innerHeight, res = v => /%$/.test(v) ? px(v) / 100 * h : px(v), t = res(cs.scrollPaddingTop), b = res(cs.scrollPaddingBottom), m = { top: t + 24, bottom: b + 48, left: 0, right: 0 }; view.setProps({ scrollMargin: m, scrollThreshold: m }); if (host.style.getPropertyValue('--ink-top') !== t + 'px') host.style.setProperty('--ink-top', t + 'px') };
  margins(); addEventListener('resize', margins); const outside = e => { if (now.media != null && !root.contains(e.target)) soon() }; addEventListener('pointerdown', outside); addEventListener('scroll', soon, { capture: true, passive: true });      // state.caret is in screen pixels
  let picker = null;
  Object.assign(ed, {
    get: () => { const j = view.state.doc.toJSON(); return { title: view.state.doc.firstChild.textContent, body: Media.toMarkdown(j.content) } },
    set(doc) { const cur = ed.get(); if (cur.title === oneLine(doc?.title) && cur.body === (doc?.body || '')) return; field?.close(null); const had = view.hasFocus() && view.state.selection.head; view.updateState(make(doc)); chunk = 0; kind = ''; ruled = null; if (had) view.dispatch(view.state.tr.setSelection(near(view.state.doc, had, 1))); ears.change.forEach(f => f(ed, doc || {})); opts.onChange?.(ed); soon() },
    focus(at) { view.focus(); if (at == null) return; const { doc, tr } = view.state, s = at === 'end' ? Selection.atEnd(doc) : at === 'title' ? TextSelection.create(doc, 1 + doc.firstChild.content.size) : near(doc, +at, 1); view.dispatch(tr.setSelection(s).scrollIntoView()) },
    undo: () => { undo(); view.focus() }, redo: () => { redo(); view.focus() },
    pick(then) { if (!picker) { picker = document.body.appendChild(el('input', '', { type: 'file', multiple: true, tabIndex: -1, 'aria-hidden': 'true' })); picker.accept = 'image/*,video/*,.svg,.mov,.avif'; picker.style.cssText = 'position:fixed;left:-9999px;opacity:0;width:1px;height:1px' } const take = typeof then === 'function' ? then : f => add(f, spot), spot = here(); picker.multiple = typeof then !== 'function'; picker.onchange = () => { const f = [...picker.files]; picker.value = ''; if (f.length) take(f); view.focus() }; picker.oncancel = () => view.focus(); picker.click() },
    add, view, state: now, link: askLink, measure: () => { edge.measure(); margins(); soon() },
    on(k, f) { ears[k].add(f); return () => ears[k].delete(f) },
    /* true while a picture or a video is still being taken in, and is not in get() yet */
    busy: () => { let b = extras.getState(view.state).waits.length > 0; view.state.doc.forEach(n => { b ||= isMedia(n) && Media.loading.has(n.attrs.src) }); return b },
    note: (text, label) => note(null, text, label), _note: note,
    _told: () => { opts.onChange?.(ed); ears.change.forEach(f => f(ed)) },      // a pasted picture has its name now, so what get() gives has changed
    destroy() { if (dead) return; ears.destroy.forEach(f => f()); dead = true; cancelAnimationFrame(frame); clearTimeout(still); hideLine(); waits.forEach(n => n.remove()); picker?.remove(); edge.destroy(); removeEventListener('dragover', overPage, true); removeEventListener('drop', dropPage, true); removeEventListener('dragleave', leave, true); removeEventListener('dragend', end, true); removeEventListener('resize', margins); removeEventListener('pointerdown', outside); removeEventListener('scroll', soon, true); view.destroy(); root.remove(); host.classList.remove('ink-host', 'focusing') },
  });
  soon(); return ed;
}
export { schema };
