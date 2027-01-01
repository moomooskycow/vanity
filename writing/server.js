/* /writing, which anyone may read, and /write, which only the author may open. */
import { mayWrite } from "./auth.js";
import { artOf } from "../ink/look.js";
import { matches, sendOut, takeIn } from "./media.js";
import * as pages from "./pages.js";
import * as store from "./store.js";
import { writePage } from "./write-page.js";

const FRESH = "public, max-age=0, must-revalidate";
const FOREVER = "public, max-age=31536000, immutable";
const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");
const MOST_WORDS = 900e3;                                                      // bytes. A D1 row holds 2 MB, and has the words twice once they are live
const COPY = `([0-9a-f]{24})/(${Object.keys(store.PARTS).join("|")})`, PUBLIC = new RegExp(`^/writing/media/${COPY}$`), PRIVATE = new RegExp(`^media/${COPY}$`);
const no = (status, error, more) => Response.json({ error, ...more }, { status });

/* Pages ask for their scripts and styles from this exact release. */
const assetsOf = env => /^[0-9a-f]{40}$/.test(env.RELEASE || "") ? `/assets/${env.RELEASE}/ink` : "/ink";

async function document(request, body, type = "text/html") {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  const etag = `"${[...new Uint8Array(hash)].slice(0, 16).map(b => b.toString(16).padStart(2, "0")).join("")}"`;
  const headers = { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": FRESH, "Content-Security-Policy": PAGE_CSP, ETag: etag };
  return matches(request, etag) ? new Response(null, { status: 304, headers }) : new Response(body, { headers });
}
const missing = env => new Response(pages.missing({ assets: assetsOf(env) }), {
  status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": PAGE_CSP },
});
const moved = to => new Response(null, { status: 301, headers: { Location: to, "Cache-Control": FRESH } });      // a retitle can turn a move around, so nobody may keep one

/* ---------- /writing ---------- */
const xml = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
function sitemap(origin, pieces) {
  const day = at => new Date(at).toISOString(), all = [["/writing", Math.max(0, ...pieces.map(p => p.liveAt))], ...pieces.map(p => [store.addressOf(p.slug), p.liveAt])];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${all.map(([path, at]) => `  <url><loc>${xml(origin + path)}</loc>${at ? `<lastmod>${day(at)}</lastmod>` : ""}</url>`).join("\n")}
</urlset>
`;
}

async function read(request, env, url) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" } });
  const path = url.pathname, file = PUBLIC.exec(path);
  if (file) return await store.isLive(env, file[1], file[2]) && await sendOut(request, env, file[1], file[2], FOREVER) || missing(env);
  if (path.length > 1 && path.endsWith("/")) return moved(path.replace(/\/+$/, "") + url.search);
  const assets = assetsOf(env), { origin } = url;
  if (path === "/writing") return document(request, pages.index({ ...await store.live(env), assets, origin }));
  if (path === "/writing/sitemap.xml") return document(request, sitemap(origin, (await store.live(env)).pieces), "application/xml");
  let slug;
  try { slug = decodeURIComponent(path.slice("/writing/".length)) } catch { return missing(env) }
  const found = await store.liveAt(env, slug.toLowerCase().normalize("NFKD"));
  if (!found) return missing(env);
  if (found.piece.slug !== slug) return moved(store.addressOf(found.piece.slug) + url.search);
  return document(request, pages.piece({ ...found, assets, origin }));
}

/* ---------- /write ---------- */
async function words(request) {
  if (Number(request.headers.get("Content-Length")) > MOST_WORDS * 6) return { long: true };       // JSON can spell one byte as six
  let doc;
  try { doc = await request.json() } catch { return {} }
  const { title, body, look, art, base, sent } = doc || {};
  if (typeof title !== "string" || typeof body !== "string" || !Number.isSafeInteger(base) || base < 0) return {};
  const clean = s => s.toWellFormed().replaceAll("\0", ""), said = { title: clean(title), body: clean(body), look: Number.isSafeInteger(look) && look >= 0 && look < 1e4 ? look : null, art: art === "" || artOf(art) ? art : null, base, sent: Array.isArray(sent) ? sent.slice(-24) : [] };      // kept exactly as sent, so the same words are the same
  return new TextEncoder().encode(said.title + said.body).length > MOST_WORDS ? { long: true } : { said };
}
const verdict = r => r.piece ? null : r.conflict ? Response.json({ piece: r.conflict }, { status: 409 }) : r.title ? no(422, "title") : r.missing ? no(422, "media", { missing: r.missing }) : no(404, "gone");

async function api(request, env, path) {
  const how = request.method === "HEAD" ? "GET" : request.method;
  if (path === "pieces") return how === "GET" ? Response.json({ pieces: await store.list(env) }) : no(405, "method");

  const file = PRIVATE.exec(path);
  if (file) {
    if (how === "PUT") return takeIn(request, env, file[1], file[2]);
    return how === "GET" ? await sendOut(request, env, file[1], file[2], "no-store") || no(404, "gone") : no(405, "method");
  }

  const [, id, act] = /^pieces\/([\w-]{22})(?:\/(publish|takedown|restore))?$/.exec(path) || [];
  if (!id) return no(404, "gone");
  if (!act && how === "GET") { const piece = await store.get(env, id); return piece ? Response.json(piece) : no(404, "gone") }
  if (!act && how === "PUT") {
    const { said, long } = await words(request);
    if (!said) return long ? no(413, "size") : no(400, "words");
    const r = await store.put(env, id, said);
    return verdict(r) || Response.json({ rev: r.piece.rev, state: r.piece.state, slug: r.piece.slug });
  }
  if (!act && how === "DELETE") {
    const r = await store.remove(env, id);
    return r === "gone" ? Response.json({ ok: true }) : r === "live" ? no(409, "live") : no(404, "gone");
  }
  if (!act || how !== "POST") return no(405, "method");
  if (act === "publish") {
    const { rev } = await request.json().catch(() => null) || {};
    if (!Number.isSafeInteger(rev)) return no(400, "rev");
    const r = await store.publish(env, id, rev);
    return verdict(r) || Response.json(r.piece);
  }
  const piece = await store[act](env, id);
  return piece ? Response.json({ rev: piece.rev, state: piece.state, slug: piece.slug }) : no(404, "gone");
}

async function write(request, env, url) {
  if (!await mayWrite(request, env)) return no(403, "forbidden");
  const reading = request.method === "GET" || request.method === "HEAD";
  /* Being signed in is not enough to change something: the request must come from the editor's own page. */
  if (!reading && (request.headers.get("Origin") !== url.origin || request.headers.get("x-write") !== "1")) return no(403, "forbidden");
  if (url.pathname.startsWith("/write/api/")) return api(request, env, url.pathname.slice("/write/api/".length));
  if (url.pathname === "/write/") return moved("/write");
  if (url.pathname !== "/write") return missing(env);
  if (!reading) return no(405, "method");
  return new Response(writePage({ assets: assetsOf(env) }), { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": PAGE_CSP } });
}

/* null when the address is not one of ours. */
export async function writing(request, env, url) {
  const [, first] = url.pathname.split("/");
  if (first !== "write" && first !== "writing") return null;
  const answer = await (first === "write" ? write : read)(request, env, url);
  if (first === "write") {
    answer.headers.set("Cache-Control", "no-store");
    answer.headers.set("X-Robots-Tag", "noindex");
  }
  return request.method === "HEAD" && answer.body ? new Response(null, answer) : answer;
}
