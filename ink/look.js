/* A look: the inks, the part of the portrait, the dot screen and the drifting field that make one piece's cover unlike the next.
   It is one number. Each step changes all four, and 42 go by before the same inks meet the same crop again. Importing this touches nothing. */

/* cover: the ground. on: words on it. art: the portrait. spot: its pupils. acc: links, drawings and headings on white paper. */
const INKS = [
  { cover: '#1d39db', on: '#fffdf0', art: '#fffdf0', spot: '#e0ff42', acc: '#1d39db' },      // the homepage's own
  { cover: '#ff4d1f', on: '#1a1038', art: '#fff3dc', spot: '#1a1038', acc: '#c42f06' },
  { cover: '#0a5a48', on: '#e3ff60', art: '#e3ff60', spot: '#ff976e', acc: '#0a5a48' },
  { cover: '#ffb3c9', on: '#242036', art: '#242036', spot: '#d3123a', acc: '#a5123a' },
  { cover: '#80171c', on: '#ffe0e8', art: '#ffb3c9', spot: '#ffc53d', acc: '#80171c' },
  { cover: '#dcff3d', on: '#1a2ba8', art: '#1d39db', spot: '#ff4d1f', acc: '#1d39db' },
  { cover: '#8fd0ff', on: '#10195c', art: '#10195c', spot: '#ff4d1f', acc: '#1a4fb0' },
];
/* x: the point of the portrait that is steered. c: how far down the portrait the paper cuts it. k: how close. r: from x to the window's right edge.
   All in the portrait's own units, 227 by 256. box: the same crop on its own, for a lid. */
const CROPS = [
  { x: 121, c: 128, k: 1, r: 98, box: '48 6 179 116' },                          // looking over the edge
  { x: 121, c: 119, k: 1.86, r: 57, box: '66 40 112 76' },                       // the iris
  { x: 113, c: 196, k: .8, r: 122, box: '-4 -2 235 200' },                      // the whole head
  { x: 24.5, c: 49, k: 3.3, r: 34, box: '2 12 66 40' },                          // the ring, rising
  { x: 187, c: 196, k: 2.7, r: 31, box: '138 150 89 46' },                       // the small eye
  { x: 24, c: 203, k: 2.15, r: 84, box: '-6 134 112 72' },                       // nose and mouth
];
const SCREENS = 3, FIELDS = 4;
const light = h => [.2126, .7152, .0722].reduce((s, k, i) => s + k * (parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16) / 255) ** 2.2, 0);

export const lookOf = n => {
  n = Number.isSafeInteger(n) && n > 0 ? n % 1e4 : 0;
  const ink = INKS[n % INKS.length];
  return { n, ink, flip: light(ink.art) > light(ink.cover), crop: CROPS[n % CROPS.length], screen: n % SCREENS, field: n % FIELDS };
};
/* A picture in place of the portrait, kept as "<hash> <print> <x> <y>": which copy of the file, and the point of it, in hundredths, that stays in view.
   clear is the picture as it came, only no bigger than a cover needs. The others are in PRINTS (ink/markdown.js). Anything else is no picture. */
const ART = /^([0-9a-f]{24}) (clear|dots|lines|grain|tint) (\d\d?|100) (\d\d?|100)$/;
export const artOf = s => { const m = ART.exec(s || ''); return m && { hash: m[1], print: m[2], x: +m[3], y: +m[4] } };
export const artText = a => a ? `${a.hash} ${a.print} ${a.x} ${a.y}` : '';
/* It as HTML, or '' for no picture. src: its address, or null to set --shot later. A stencil holds the dark parts, so pale ink on a dark cover prints the rest. */
export const shot = (art, look, src) => {
  const a = artOf(art); if (!a) return '';
  return `<div class="shot${a.print === 'clear' ? ' clear' : ''}${lookOf(look).flip ? ' flip' : ''}" style="--x:${a.x}%;--y:${a.y}%${src ? `;--shot:url(${src})` : ''}"${src ? '' : ` data-art="${a.hash} ${a.print}"`}></div>`;
};
/* the inks as CSS custom properties */
export const dye = n => Object.entries(lookOf(n).ink).map(([k, v]) => `--${k}:${v}`).join(';');
/* The next one along from the looks already used, so that neighbours differ. */
export const nextLook = used => used.length ? Math.max(...used.map(n => lookOf(n).n)) + 1 : 0;
export const BLACK = '--cover:#14151b;--on:#fffdf0;--art:#fffdf0;--spot:#e0ff42;--acc:#14151b';      // the foot of every page
