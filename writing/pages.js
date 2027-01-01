/* The pages visitors read. Each returns a whole page as a string; assets is where /ink is served for this release. */
import { esc, minutes, oneLine } from "../ink/markdown.js";
import { foot, lid, shell } from "../ink/cover.js";
import { sprite } from "../ink/face.js";
import { artOf, dye, lookOf, shot } from "../ink/look.js";
import { at, html, opening, preview } from "./render.js";
import { titleCSS } from "./title.js";

const ICON = "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2032%2032'%3E%3Crect%20width='32'%20height='32'%20fill='%232643d0'/%3E%3Ctext%20x='16'%20y='17'%20dominant-baseline='central'%20text-anchor='middle'%20fill='%23fcfcfc'%20style='font:600%2021px%20Arial,sans-serif'%3EP%3C/text%3E%3C/svg%3E";

/* The same on every page: home, then the writing. The author's own link shows only in a browser that has been used to write (ink/read.js). */
const nav = here => `<a href="/">Home</a><a ${here === "log" ? "data-writing hidden " : ""}${here === "index" ? 'aria-current="page" ' : ""}href="/writing">Writing</a><span class="gap"></span><a data-author hidden href="/write#pieces">Write</a>`;

/* A piece's own picture for its cover, or ''. */
const picture = (art, look) => { const a = artOf(art); return a ? shot(art, look, at(a.hash, a.print)) : "" };

/* A page anyone may read: the cover with its title, then the rest. It is all here before ink/read.js runs. */
const open = ({ assets, name, view, look = 0, art, paper, inner, after = "", title = name, head = "", fonts = ["tall", "geist"] }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="theme-color" content="${lookOf(look).ink.cover}">
<link rel="icon" href="${ICON}">
${fonts.map(f => `<link rel="preload" as="font" type="font/woff2" crossorigin href="${assets}/fonts/${f}.woff2">`).join("\n")}
<link rel="stylesheet" href="${assets}/ink.css">
<link rel="stylesheet" href="${assets}/cover.css">
<style>${titleCSS(name)}:root{${dye(look)}${paper ? `;--paper:${paper}` : ""}}</style>
${["cover", "ink", "look", "grain", "markdown", "face", "reader", "media"].map(f => `<link rel="modulepreload" href="${assets}/${f}.js">`).join("\n")}
<script type="module" src="${assets}/read.js"></script>
${head}
</head>
<body>
${sprite()}
<div id="app" data-view="${view}">${shell(view, nav(view), inner, after + foot(view !== "log"), look, picture(art, look))}</div>
</body>
</html>
`;

const meta = all => all.filter(([, v]) => v != null && v !== "").map(([k, v]) => `<meta ${/^(og|article):/.test(k) ? "property" : "name"}="${k}" content="${esc(v)}">`).join("\n");
/* What search engines and other sites show. */
function card({ origin, path, type, title, description, picture, more = [] }) {
  const p = picture ? { ...picture, src: origin + picture.src }
    : { src: `${origin}/assets/og-image.png`, w: 1200, h: 630, alt: "Phaedrus in white above a profile with a white dotted eye on a blue background." };
  return `<link rel="canonical" href="${esc(origin + path)}">
${meta([
    ["description", description], ["og:type", type], ["og:url", origin + path], ["og:site_name", "Phaedrus"], ["og:title", title], ["og:description", description],
    ["og:image", p.src], ["og:image:width", p.w], ["og:image:height", p.h], ["og:image:alt", p.alt],
    ["twitter:card", "summary_large_image"], ["twitter:title", title], ["twitter:description", description], ["twitter:image", p.src], ["twitter:image:alt", p.alt], ...more,
  ])}`;
}

const href = p => `/writing/${encodeURIComponent(p.slug)}`, nameOf = p => oneLine(p.title).trim() || "Untitled";
/* In UTC here; ink/read.js puts it in the reader's own time zone. */
const day = at => `<time datetime="${new Date(at).toISOString()}">${new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })}</time>`;

/* When it came out, and how long it takes. */
const byline = p => `<span>${day(p.firstLiveAt)}</span><span>${minutes(p.body)} min read</span>`;
const lidOf = (p, label) => lid({ href: esc(href(p)), title: esc(nameOf(p)), line: byline(p), look: p.look, art: picture(p.art, p.look), label: label && esc(`${label}: ${nameOf(p)}`) });

/* What other sites show: the cover's picture if it is shown as it came, else the first one in the piece. */
function previewOf(p, media) {
  const a = artOf(p.art), f = a?.print === "clear" && media[a.hash];
  if (!f) return preview(p.body, media);
  const k = Math.min(1, 2000 / Math.max(f.w, f.h));
  return { src: at(a.hash, "clear"), w: Math.round(f.w * k), h: Math.round(f.h * k), alt: nameOf(p) };
}

/* pieces: newest first, {id, slug, title, body, look, art, firstLiveAt, liveAt}. media: {hash: facts} for all of them. */
export function index({ pieces: [first, ...rest], media, assets, origin }) {
  const cover = first
    ? `<h1 class="vh">Writing</h1><a class="cover-link" href="${esc(href(first))}"><h2 class="name">${esc(nameOf(first))}</h2></a><p class="by">${byline(first)}</p>`
    : `<div class="cover-link"><h1 class="name">Writing</h1></div><p class="by"><span>Nothing here yet.</span></p>`;
  return open({
    assets, view: "index", title: "Writing", name: first ? nameOf(first) : "Writing", look: first?.look, art: first?.art, paper: rest.length ? lookOf(rest[0].look).ink.cover : "#14151b",
    inner: `<main class="host">${cover}</main>`, after: rest.map(p => lidOf(p)).join(""),
    head: card({ origin, path: "/writing", type: "website", title: "Writing", description: "Writing by Phaedrus.", picture: first && previewOf(first, media) }),
  });
}

/* next: the piece to read after this one, if there is another. */
export function piece({ piece: p, next, media, assets, origin }) {
  const name = nameOf(p);
  return open({
    assets, name, view: "read", fonts: ["tall", "geist", "literata"], look: p.look, art: p.art,
    inner: `<p class="by">${byline(p)}</p><main class="host read ink-host"><article class="ink reads"><h1>${esc(name)}</h1>${html(p.body, media)}</article></main>`,
    after: next ? lidOf(next, "Next") : "",
    head: card({
      origin, path: href(p), type: "article", title: name, description: opening(p.body) || "Writing by Phaedrus.", picture: previewOf(p, media),
      more: [["article:published_time", new Date(p.firstLiveAt).toISOString()], ["article:modified_time", new Date(p.liveAt).toISOString()]],
    }),
  });
}

export const missing = ({ assets }) => open({
  assets, name: "Not found", view: "missing", look: 4, paper: "#14151b", head: '<meta name="robots" content="noindex">',
  inner: `<main class="host"><div class="cover-link"><h1 class="name">Not found</h1></div><p class="by"><span>There is nothing at this address.</span></p></main>`,
});

/* The changelog's frame, kept as changelog.html. A release puts its own notes in (scripts/changelog.mjs). */
export const changelog = ({ assets, origin }) => open({
  assets, name: "Changelog", view: "log", look: 6,
  inner: `<main class="host"><div class="cover-link"><h1 class="name">Changelog</h1></div><p class="by"><span>What has changed on this site.</span></p>
<ol class="log-list">
<!-- notes -->
<li><p class="build"><!-- release --></p></li>
</ol></main>`,
  head: card({ origin, path: "/changelog", type: "website", title: "Changelog", description: "What has changed on phaedrus.io." }),
});
