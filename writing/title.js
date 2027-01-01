/* How big a title will be, worked out before any browser has seen it. fitTitle in ink/cover.js measures the drawn letters;
   this adds up their known widths and writes the same sum as CSS, so the page arrives with its title and cover already the right size. */

/* Tall at weight 800, with cover.css's letter spacing, in hundredths of the type size. Measured in Chrome from ink/fonts/tall.woff2. */
const WIDE = {
  11.3: " ", 16: "'", 18.6: "[]|", 19: "IJ", 19.6: "()¡", 20.7: "!:.", 21.3: "{}‘", 22: ";·`,’", 29.3: "/\\", 31: "*-", 33: "\"L", 34.5: "1¿?_", 35.6: "^F", 36.7: "E2T", 37.4: "7ZS35",
  38.6: "PÞ", 39.4: "“«»", 40.3: "96X8Y0”B", 40.8: "+<=>~#4", 41.8: "ARKV", 43.1: "$€C", 43.8: "DOQØU", 44.2: "&GÐ", 44.9: "HN", 48.4: "–", 54.1: "M", 57.5: "Æ—", 59.6: "ŒW", 61.5: "…", 63.5: "@%",
};
const each = Object.fromEntries(Object.entries(WIDE).flatMap(([w, all]) => [...all].map(c => [c, w / 100])));
/* Pairs that sit clearly closer than that. */
const CLOSE = {
  A: { 4: "T", 3: "VW’", 5: "Y" }, D: { 3: "Y" }, F: { 3: "A", 9: "." }, K: { 4: "-" }, L: { 6: "TY", 5: "V", 4: "W-", 7: "’'" }, P: { 4: "A", 10: ".", 9: "," },
  T: { 4: "A-:", 7: ".," }, V: { 3: "A", 8: ".", 7: "," }, W: { 3: "A", 5: ".", 6: "," }, Y: { 5: "A-", 9: ".", 8: ",", 3: ":" }, "’": { 7: "A", 2: "CGOQS" }, "“": { 5: "A" },
};
const pairs = Object.fromEntries(Object.entries(CLOSE).flatMap(([a, o]) => Object.entries(o).flatMap(([by, all]) => [...all].map(b => [a + b, by / 100]))));
/* Letters some other font will draw, so only roughly. */
const WIDEST = /[\p{Extended_Pictographic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u, NARROW = /[\p{Script=Hebrew}\p{Script=Arabic}]/u;
const other = c => WIDEST.test(c) ? 1.005 : NARROW.test(c) ? .5 : .7;
const width = word => {
  const all = [...word.toUpperCase().normalize("NFD").replace(/\u200d\p{Extended_Pictographic}|[\p{M}\u200b-\u200f\ufe0f]/gu, "")];
  return all.reduce((sum, c, i) => sum + (each[c] ?? other(c)) - (pairs[c + all[i + 1]] || 0), 0);
};

const MOST = 5, NARROWEST = 7;                                                 // fitTitle's lines, and the least room it can have, in type sizes
/* No window holds more than the first 2000 letters, and measuring a book would take the page down.
   sizes: for each number of lines, the type sizes of width it takes to hold the title in them. */
export function measures(title) {
  const words = (title.trim().slice(0, 2000) || "Untitled").split(/\s+/).map(width), gap = each[" "], long = Math.max(...words);
  const lines = room => {
    let n = 1, x = 0;
    for (const w of words) {
      if (x && x + gap + w > room) { n++; x = 0 }
      x += (x ? gap : 0) + w;
      if (x > room) { n += Math.ceil(x / room) - 1; x = x % room || room }       // a word too long for any line is broken
    }
    return n;
  };
  const sizes = [];
  for (let n = 1; n < 60; n++) {
    let low = .5, high = words.reduce((a, w) => a + w + gap, 0);
    for (let i = 0; i < 24; i++) { const m = (low + high) / 2; lines(m) <= n ? high = m : low = m }
    sizes.push(high);
    if (n >= MOST && high <= NARROWEST) break;
  }
  return { sizes, long };
}

/* The sum as CSS. cover.css gives --tw, --base, --top, --face, --big, --least and --under for this window, as fitTitle takes them.
   --H is the cover's height and --by where the line under the title goes. */
export function titleCSS(title) {
  const { sizes, long } = measures(title), n3 = n => +n.toFixed(3);
  const whole = sizes.slice(0, MOST).map((s, i) => [Math.max(s, long), i + 1]).filter(([s], i, all) => !i || s < all[i - 1][0]);
  /* One more line is only worth it when it lets the title grow by more than 1.5%, as in fit() in ink/ink.js. */
  const steps = whole.map(([s, n], i) => {
    const c = `min(var(--tw)/${n3(s / .991)},var(--room)/${n3(n * .86)},var(--big))`;
    return `--s${i}:${i ? `max(var(--s${i - 1}),${c} - max(0px,var(--s${i - 1})*1.015 - ${c})*999)` : c};`;
  }).join("");
  /* The fewest lines that hold it at that size: every smaller number is pushed out of the running. */
  const foot = sizes.map((s, i) => `var(--size)*${n3((i + 1) * .86)}${i < sizes.length - 1 ? ` + max(0px,var(--size) - var(--tw)/${n3(s)})*999` : ""}`).join();
  return `:root{--room:calc(var(--base) - var(--top) - var(--face));${steps}--one:calc(var(--tw)/${n3(long / .991)});--size:max(min(var(--least),max(var(--one),(var(--least)*.75 - var(--one))*999)),var(--s${whole.length - 1}));--foot:calc(var(--top) + min(${foot}));--by:calc(var(--foot) + var(--under));--H:max(var(--base),var(--foot) + var(--face))}`;
}
