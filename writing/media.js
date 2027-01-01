/* Pictures and video, in R2 as <hash>/<part>. A part never changes once it is there. */
import { PARTS, addPart, hasPart } from "./store.js";

export const MOST = 95e6;
const TYPE = /^(image\/(png|jpeg|gif|webp|avif|svg\+xml)|video\/(mp4|webm|quicktime))$/;
const no = (status, error) => Response.json({ error }, { status });

export async function takeIn(request, env, hash, part) {
  const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (!TYPE.test(type) || (part !== "file" && !type.startsWith("image/"))) return no(415, "type");
  const size = Number(request.headers.get("Content-Length"));
  if (!size || !request.body) return no(411, "length");
  if (size > MOST) return no(413, "size");
  let facts = null;
  if (part === "file") {
    try { facts = JSON.parse(request.headers.get("x-facts")) } catch {}
    if (!(facts?.w > 0 && facts.h > 0) || JSON.stringify(facts).length > 4000) return no(400, "facts");
    facts = { ...facts, type };
  }
  if (await hasPart(env, hash, part)) await request.body.pipeTo(new WritableStream());      // hearing it out keeps the connection
  else {
    await env.MEDIA.put(`${hash}/${part}`, request.body, { httpMetadata: { contentType: type } });
    await addPart(env, hash, part, facts ? { type, size, facts } : {});        // only once the file is safe
  }
  return Response.json({ ok: true });
}

/* "bytes=2-5", "bytes=2-", "bytes=-5". null: send it all. false: there is nothing there. */
export function rangeOf(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header || "").trim());
  if (!m || !(m[1] || m[2])) return null;
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (m[1] && m[2] && Number(m[2]) < from) return null;
  return from < size && from <= to ? { offset: from, length: to - from + 1 } : false;
}

/* If-None-Match compares weakly: Cloudflare marks an ETag weak when it compresses a page. */
export const matches = (request, etag) => (request.headers.get("If-None-Match") || "").split(",")
  .some(t => t.trim() === "*" || t.trim().replace(/^W\//, "") === etag);

export async function sendOut(request, env, hash, part, cache) {
  const key = `${hash}/${part}`, asked = request.headers.get("Range"), body = request.method === "GET";
  const whole = body && !asked && !request.headers.has("If-None-Match");
  const found = PARTS[part] && await (whole ? env.MEDIA.get(key) : env.MEDIA.head(key));
  if (!found) return null;
  const type = found.httpMetadata?.contentType || "", headers = new Headers({
    "Content-Type": TYPE.test(type) ? type : "application/octet-stream",
    "Cache-Control": cache, ETag: found.httpEtag, "Accept-Ranges": "bytes",
    /* A drawing opened by itself is a document. Nothing in it may run. */
    ...(type.startsWith("image/svg") && { "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" }),
  });
  if (matches(request, found.httpEtag)) return new Response(null, { status: 304, headers });
  const since = request.headers.get("If-Range"), range = body && (!since || since === found.httpEtag) ? rangeOf(asked, found.size) : null;
  if (range === false) {
    headers.set("Content-Range", `bytes */${found.size}`);
    headers.set("Cache-Control", "no-store");
    return new Response(null, { status: 416, headers });
  }
  headers.set("Content-Length", range ? range.length : found.size);
  if (!body) return new Response(null, { headers });
  if (range) headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${found.size}`);
  const sent = whole ? found : await env.MEDIA.get(key, range ? { range } : undefined);
  return sent && new Response(sent.body, { status: range ? 206 : 200, headers });
}
