/* The words, in D1. Every change is one statement or one batch, so a failure leaves nothing half done.
   A change that depends on what is stored says so in its own WHERE; it is never checked first and written after. */
import { figures, hashes, mark, PRINTS, settle } from "../ink/markdown.js";
import { artOf } from "../ink/look.js";
import { opening } from "./render.js";

export const PARTS = { file: 1, poster: 2, mask: 4, small: 8, clear: 16, dots: 32, lines: 64, grain: 128, tint: 256 };
const WHOLE = PARTS.file | PARTS.poster | PARTS.mask | PARTS.small;
/* What a file must have before visitors can see it. */
const needs = f => PARTS.file | (f?.small ? PARTS.small : 0) | (f?.poster ? PARTS.poster : 0) | (f?.mask || (f?.tone === "ink" && f.how !== "alpha") ? PARTS.mask : 0);
/* {hash: facts}. Stencils can arrive long after their file, so the facts say which there are. */
const factsIn = rows => Object.fromEntries(rows.map(m => {
  const f = JSON.parse(m.facts);
  for (const k of ["clear", ...PRINTS]) delete f[k];
  for (const k of ["mask", "clear", ...PRINTS]) if (m.parts & PARTS[k]) f[k] = true;
  return [m.hash, f];
}));
const mediaIn = ({ body, art }) => [...new Set([...hashes(body), ...(artOf(art) ? [artOf(art).hash] : [])])];
/* {hash: {needs, shows}}: the copies a piece cannot do without, and those visitors may fetch. media: {hash: facts}. */
function partsIn({ body, art }, media) {
  const all = Object.fromEntries(mediaIn({ body, art }).map(h => [h, { needs: 0, shows: 0 }])), add = (h, needs, shows) => { all[h].needs |= needs; all[h].shows |= shows };
  for (const attrs of figures(body)) {
    const h = attrs.src.replace("media/", ""), f = media[h];
    if (!all[h]) continue;
    const print = f && PARTS[settle(attrs, f).print];
    print ? add(h, print, print) : add(h, needs(f), WHOLE);
  }
  const a = artOf(art);
  if (a) add(a.hash, PARTS[a.print], PARTS[a.print]);
  return all;
}

const STATE = "CASE WHEN live_rev IS NULL THEN 'draft' WHEN live_title = title AND live_body = body AND live_look = look AND live_art = art THEN 'live' ELSE 'edited' END AS state";
const slugify = t => [...t.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/[\s-]+/g, "-")]
  .slice(0, 60).join("").replace(/^-|-$/g, "") || "untitled";
export const addressOf = slug => `/writing/${encodeURIComponent(slug)}`;

const row = (env, id) => env.WORDS.prepare(`SELECT id, title, body, look, art, rev, slug, live_rev, ${STATE} FROM pieces WHERE id = ? AND deleted_at IS NULL`).bind(id).first();

async function factsFor(env, hashes) {
  if (!hashes.length) return {};
  const { results } = await env.WORDS.prepare("SELECT hash, facts, parts FROM media WHERE facts IS NOT NULL AND hash IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(hashes)).all();
  return factsIn(results);
}

/* ---------- the author's side ---------- */
export async function list(env) {
  const { results } = await env.WORDS.prepare(`SELECT id, title, substr(body, 1, 2000) AS body, look, art, rev, updated_at, slug, ${STATE}
    FROM pieces WHERE deleted_at IS NULL ORDER BY updated_at DESC, id`).all();
  return results.map(({ body, updated_at, ...p }) => ({ ...p, opening: opening(body), updatedAt: updated_at }));
}

export async function get(env, id) {
  const p = await row(env, id);
  return p && { id: p.id, title: p.title, body: p.body, look: p.look, art: p.art, rev: p.rev, state: p.state, slug: p.slug, media: await factsFor(env, mediaIn(p)) };
}

/* {piece} saved, {conflict} somebody else's words are there, or {} no such piece.
   look: a number (ink/look.js), and art: the picture on the cover. null leaves either as it is. Neither is ever a reason for a conflict: the last one chosen wins.
   sent: marks of words this browser sent before and heard nothing about. If those are what is stored, the new words follow them. */
export async function put(env, id, { title, body, look = null, art = null, base, sent = [] }) {
  const now = Date.now();
  const save = base => base === 0
    ? env.WORDS.prepare("INSERT INTO pieces (id, title, body, look, art, rev, created_at, updated_at) VALUES (?, ?, ?, coalesce(?, 0), coalesce(?, ''), 1, ?, ?) ON CONFLICT (id) DO NOTHING RETURNING rev")
      .bind(id, title, body, look, art, now, now).first()
    : env.WORDS.prepare("UPDATE pieces SET title = ?, body = ?, look = coalesce(?, look), art = coalesce(?, art), rev = rev + 1, updated_at = ? WHERE id = ? AND rev = ? AND deleted_at IS NULL AND (title <> ? OR body <> ? OR look <> coalesce(?, look) OR art <> coalesce(?, art)) RETURNING rev")
      .bind(title, body, look, art, now, id, base, title, body, look, art).first();
  let wrote = await save(base), piece = await get(env, id);
  const same = () => piece.title === title && piece.body === body;
  if (piece && !wrote && !same() && sent.includes(mark(piece))) { wrote = await save(piece.rev); piece = await get(env, id) }
  if (!piece) return {};
  return wrote || same() ? { piece: { ...piece, rev: wrote?.rev ?? piece.rev } } : { conflict: piece };
}

/* {piece}, {conflict}, {title: true} no title, {missing: [hash]}, or {}. */
export async function publish(env, id, rev) {
  for (let turn = 0; turn < 5; turn++) {
    const p = await row(env, id);
    if (!p) return {};
    if (p.rev !== rev) return { conflict: await get(env, id) };
    if (!p.title.trim()) return { title: true };

    const used = mediaIn(p);
    const { results: stored } = await env.WORDS.prepare("SELECT hash, facts, parts FROM media WHERE hash IN (SELECT value FROM json_each(?))").bind(JSON.stringify(used)).all();
    const parts = partsIn(p, factsIn(stored.filter(m => m.facts))), there = Object.fromEntries(stored.map(m => [m.hash, m.facts && m.parts]));
    const missing = used.filter(h => !there[h] || (there[h] & parts[h].needs) !== parts[h].needs), shown = JSON.stringify(used.map(h => [h, parts[h].shows]));
    if (missing.length) return { missing };

    const stem = slugify(p.title), { results: near } = await env.WORDS.prepare("SELECT slug FROM slugs WHERE piece_id <> ? AND substr(slug, 1, ?) = ?")
      .bind(id, stem.length, stem).all();
    const taken = new Set(near.map(s => s.slug));
    let slug = stem;
    for (let n = 2; taken.has(slug); n++) slug = `${stem}-${n}`;

    /* Each statement checks for itself that these are still the words, and that the address is this piece's. */
    const now = Date.now(), db = env.WORDS;
    const is = "EXISTS (SELECT 1 FROM pieces WHERE id = ? AND rev = ? AND live_rev = rev AND slug = ? AND deleted_at IS NULL)";
    const [, wrote] = await db.batch([
      db.prepare("INSERT INTO slugs (slug, piece_id) SELECT ?, id FROM pieces WHERE id = ? AND rev = ? AND deleted_at IS NULL ON CONFLICT (slug) DO NOTHING").bind(slug, id, rev),
      db.prepare(`UPDATE pieces SET live_at = CASE WHEN live_title = title AND live_body = body THEN live_at ELSE ? END,
        live_title = title, live_body = body, live_look = look, live_art = art, live_rev = rev, slug = ?, first_live_at = coalesce(first_live_at, ?)
        WHERE id = ? AND rev = ? AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM slugs WHERE slug = ? AND piece_id = ?) RETURNING slug`).bind(now, slug, now, id, rev, slug, id),
      db.prepare(`DELETE FROM live_media WHERE piece_id = ? AND ${is}`).bind(id, id, rev, slug),
      db.prepare(`INSERT INTO live_media (hash, piece_id, parts) SELECT value ->> 0, ?, value ->> 1 FROM json_each(?) WHERE ${is}`).bind(id, shown, id, rev, slug),
    ]);
    if (wrote.results.length) return { piece: { slug, url: addressOf(slug), state: "live" } };
  }
  throw new Error("could not publish");
}

export async function takedown(env, id) {
  const db = env.WORDS;
  await db.batch([
    db.prepare("UPDATE pieces SET live_title = NULL, live_body = NULL, live_look = NULL, live_art = NULL, live_rev = NULL, live_at = NULL WHERE id = ?").bind(id),
    db.prepare("DELETE FROM live_media WHERE piece_id = ?").bind(id),
  ]);
  return get(env, id);
}

/* "gone", "live" when it must be taken down first, or "none". */
export async function remove(env, id) {
  const gone = await env.WORDS.prepare("UPDATE pieces SET deleted_at = coalesce(deleted_at, ?) WHERE id = ? AND live_rev IS NULL RETURNING id").bind(Date.now(), id).first();
  return gone ? "gone" : await row(env, id) ? "live" : "none";
}

export async function restore(env, id) {
  await env.WORDS.prepare("UPDATE pieces SET deleted_at = NULL WHERE id = ?").bind(id).run();
  return get(env, id);
}

/* ---------- what visitors see ---------- */
const LIVE = "id, slug, live_title AS title, live_body AS body, live_look AS look, live_art AS art, first_live_at AS firstLiveAt, live_at AS liveAt";
export async function live(env) {
  const [{ results: pieces }, { results: media }] = await env.WORDS.batch([
    env.WORDS.prepare(`SELECT ${LIVE} FROM pieces WHERE live_rev IS NOT NULL ORDER BY first_live_at DESC, id`),
    env.WORDS.prepare("SELECT hash, facts, parts FROM media WHERE hash IN (SELECT hash FROM live_media)"),
  ]);
  return { pieces, media: factsIn(media) };
}

/* The live piece that has, or once had, this address. */
export async function liveAt(env, slug) {
  const piece = await env.WORDS.prepare(`SELECT ${LIVE} FROM pieces WHERE live_rev IS NOT NULL AND id = (SELECT piece_id FROM slugs WHERE slug = ?)`).bind(slug).first();
  if (!piece) return piece;
  /* what to read next: the one before it, or the newest when there is none */
  const next = env.WORDS.prepare(`SELECT ${LIVE} FROM pieces WHERE live_rev IS NOT NULL AND id <> ?
    ORDER BY first_live_at > ? OR (first_live_at = ? AND id < ?), first_live_at DESC, id LIMIT 1`).bind(piece.id, piece.firstLiveAt, piece.firstLiveAt, piece.id).first();
  const [media, after] = await Promise.all([factsFor(env, mediaIn(piece)), next]);
  return { piece, next: after, media };
}
/* Is there anything to read yet? The homepage says nothing about writing until there is. */
export const anyLive = async env => !!await env.WORDS.prepare("SELECT 1 AS yes FROM pieces WHERE live_rev IS NOT NULL LIMIT 1").first();

/* ---------- facts about files ---------- */
export const hasPart = async (env, hash, part) =>
  !!await env.WORDS.prepare("SELECT 1 AS yes FROM media WHERE hash = ? AND parts & ?").bind(hash, PARTS[part]).first();
export const isLive = async (env, hash, part) =>
  !!await env.WORDS.prepare("SELECT 1 AS yes FROM live_media WHERE hash = ? AND parts & ? LIMIT 1").bind(hash, PARTS[part]).first();
export const addPart = (env, hash, part, { type = null, size = null, facts = null } = {}) =>
  env.WORDS.prepare(`INSERT INTO media (hash, type, size, facts, parts, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (hash) DO UPDATE SET type = coalesce(type, excluded.type), size = coalesce(size, excluded.size), facts = coalesce(facts, excluded.facts), parts = parts | excluded.parts`)
    .bind(hash, type, size, facts && JSON.stringify(facts), PARTS[part], Date.now()).run();
