/* Markdown to HTML: the same elements, classes and attributes as ink/reader.js, whose wake() brings them to life. */
import { dressing, esc, isLoud, okHref, oneLine, parse, plainText, settle } from "../ink/markdown.js";

const tag = (name, attrs, inner) => `<${name}${Object.entries(attrs).map(([k, v]) => v === true ? ` ${k}` : ` ${k}="${esc(v)}"`).join("")}>${inner ?? ""}`;
const whole = (name, attrs, inner) => `${tag(name, attrs, inner)}</${name}>`;

/* ---------- words ---------- */
function words(content = []) {
  let out = "", open = [];                                                     // the marks now open, outermost first; neighbours share them
  const close = to => { while (open.length > to) out += `</${open.pop().name}>` };
  for (const t of content) {
    if (t.type === "br") { out += "<br>"; continue }
    const marks = (t.marks || []).filter(m => m.type !== "link" || okHref(m.attrs.href));
    let k = 0;
    while (k < marks.length && open[k]?.key === JSON.stringify(marks[k])) k++;
    close(k);
    for (const m of marks.slice(k)) {
      const name = m.type === "link" ? "a" : m.type;                            // mark, strong, em and code are called that in HTML too
      out += name === "a" ? tag("a", { href: m.attrs.href, rel: "noopener" }) : `<${name}>`;
      open.push({ name, key: JSON.stringify(m) });
    }
    out += esc(t.text);
  }
  close(0);
  return out;
}

/* ---------- pictures ---------- */
export const at = (hash, part) => `/writing/media/${hash}/${part}`;
const hashOf = n => /^media\/([0-9a-f]{24})$/.exec(n.attrs.src)?.[1];
const factsOf = (n, media) => { const hash = hashOf(n), f = hash && Object.hasOwn(media, hash) && media[hash]; return f && f.w > 0 && f.h > 0 ? f : null };

/* A figure's box. still: no film, only the picture that stands for it, or null when there is none. */
function box(n, f, s, still) {
  const hash = hashOf(n), small = still && !s.print && f.small && "small", size = { width: Math.round(f.w), height: Math.round(f.h) }, alt = n.attrs.alt || "", own = still && s.kind !== "image";
  if (own && !f.poster) return null;
  let pic, bare = false;
  if (s.video && !still) {
    const poster = f.poster && at(hash, "poster");
    pic = (poster ? tag("img", { class: "still", src: poster, alt: "" }) : "") + whole("noscript", {}, whole("video", {
      src: at(hash, "file"), ...size, controls: true, playsinline: true, preload: "none",
      ...(poster && { poster }), ...(s.kind === "loop" && { muted: true, loop: true }), ...(alt && { "aria-label": alt }),
    }));
  } else {
    pic = tag("img", { loading: "lazy", decoding: "async", src: at(hash, s.print || small || (own ? "poster" : "file")), ...size, alt, draggable: "false" });
    if (s.tone === "ink") {
      const mask = s.print || small ? s.print || small : own ? "poster" : f.mask ? "mask" : f.how === "alpha" ? "file" : null, url = mask && `url(${at(hash, mask)})`;
      if (url) pic += whole("span", { class: "paint", "aria-hidden": "true", style: `-webkit-mask-image:${url};mask-image:${url};visibility:visible` }); else bare = true;
    }
  }
  return `<div class="box"><div class="pic${bare ? " bare" : ""}">${pic}</div></div>`;
}
const dressed = (n, f, s) => {
  const { data, vars } = dressing(s);
  return {
    ...Object.fromEntries(Object.entries(data).map(([k, v]) => [`data-${k}`, v])),
    style: Object.entries(vars).map(([k, v]) => `${k}:${String(v).replace(/[^\w#.%()-]/g, "")}`).join(";"),
    "data-ink": JSON.stringify(n.attrs), "data-facts": JSON.stringify(f),
  };
};
function figure(n, media) {
  const f = factsOf(n, media);
  if (!f) return "";
  const s = settle(n.attrs, f);
  return whole("figure", { class: "media", ...dressed(n, f, s) }, `<div class="frame">${box(n, f, s)}</div>${n.content ? `<figcaption>${words(n.content)}</figcaption>` : ""}`);
}
/* The first thing in a piece that can stand in a list, as Media.still draws it, or nothing. */
export function thumbnail(body, media) {
  for (const n of parse(body)) {
    const f = n.type === "media" && factsOf(n, media);
    if (!f) continue;
    const plain = { ...n, attrs: { src: n.attrs.src, alt: n.attrs.alt, size: "text", mode: null, tone: null } }, s = settle(plain.attrs, f), b = box(plain, f, s, true);
    if (b) return whole("div", { class: "media ink-still", ...dressed(plain, f, s) }, b);
  }
  return "";
}
/* The first photo or drawing that other sites can show as a preview, or null. They do not take SVG or AVIF, or a stencil, and where there is one the original stays private. */
export function preview(body, media) {
  for (const n of parse(body)) {
    const f = n.type === "media" && factsOf(n, media);
    if (f && /^image\/(png|jpeg|gif|webp)$/.test(f.type) && !settle(n.attrs, f).print) return { src: at(hashOf(n), "file"), w: Math.round(f.w), h: Math.round(f.h), alt: n.attrs.alt || oneLine(plainText(n)) };
  }
  return null;
}

/* ---------- blocks ---------- */
const NAME = { quote: "blockquote", ul: "ul", ol: "ol", li: "li" };
function block(n, media) {
  if (n.type === "p") return whole("p", isLoud(n) ? { class: "loud" } : {}, words(n.content));
  if (n.type === "h") return whole(n.attrs.level === 2 ? "h2" : "h3", {}, words(n.content));
  if (n.type === "hr") return "<hr>";
  if (n.type === "pre") return `<pre tabindex="0"><code>${esc(plainText(n))}</code></pre>`;
  if (n.type === "media") return figure(n, media);
  return NAME[n.type] ? whole(NAME[n.type], n.type === "ol" && n.attrs?.order > 1 ? { start: n.attrs.order } : {}, blocks(n.content, media)) : "";
}
const blocks = (all = [], media) => all.map(n => block(n, media)).join("");      // nothing between them: .ink keeps every space it is given

/* The body as HTML. media: {hash: facts}. A file without facts is left out. */
export const html = (body, media) => blocks(parse(body), media);

/* The first words, for a list or a description, cut between words. body may be cut off anywhere. */
export function opening(body) {
  let said = "";
  for (const n of parse(body.slice(0, 4000))) { if (n.type !== "media") said += ` ${plainTexts(n)}`; if (said.length > 400) break }
  said = said.replace(/\s+/g, " ").trim();
  if (said.length <= 140) return said;
  const cut = said.slice(0, 139).replace(/[\ud800-\udbff]$/, "");
  return `${/\s/.test(cut.slice(90)) && !/\s/.test(said[cut.length]) ? cut.slice(0, cut.search(/\s\S*$/)) : cut}`.replace(/[\s,;:]+$/, "") + "…";
}
const plainTexts = n => /^(quote|ul|ol|li)$/.test(n.type) ? (n.content || []).map(plainTexts).join(" ") : plainText(n);
