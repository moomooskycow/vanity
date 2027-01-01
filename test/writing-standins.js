/* What the Worker is given by Cloudflare, small enough to run in a test. */
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function d1() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(path.join(__dirname, "../writing/migrations/0001_writing.sql"), "utf8"));
  const run = ({ sql, args }) => ({ success: true, results: db.prepare(sql).all(...args).map(row => ({ ...row })) });
  const statement = (sql, args = []) => {
    const s = {
      sql, args,
      bind: (...values) => statement(sql, values),
      all: async () => run(s),
      run: async () => run(s),
      first: async () => run(s).results[0] ?? null,
    };
    return s;
  };
  const words = {
    raw: db,
    prepare: sql => statement(sql),
    async batch(list) {
      await words.before?.();
      db.exec("BEGIN");
      try { const all = list.map(run); db.exec("COMMIT"); return all } catch (error) { db.exec("ROLLBACK"); throw error }
    },
  };
  return words;
}

function r2() {
  const kept = new Map(), about = (key, o) => ({ key, size: o.bytes.length, httpEtag: `"${key}"`, httpMetadata: o.httpMetadata });
  return {
    kept,
    async put(key, stream, { httpMetadata }) { kept.set(key, { bytes: Buffer.from(await new Response(stream).arrayBuffer()), httpMetadata }) },
    async head(key) { const o = kept.get(key); return o ? about(key, o) : null },
    async get(key, { range } = {}) {
      const o = kept.get(key); if (!o) return null;
      return { ...about(key, o), body: new Response(range ? o.bytes.subarray(range.offset, range.offset + range.length) : o.bytes).body };
    },
  };
}

const origin = "http://localhost";
const HASH = "0123456789abcdef01234567", OTHER = "fedcba987654321001234567";
const idOf = n => `piece-${n}`.padEnd(22, "_");

/* A site with nothing in it, open to the author. */
async function site(more) {
  const { default: worker } = await import("../worker.js");
  const env = { WRITE_DEV: "1", WORDS: d1(), MEDIA: r2(), ASSETS: { fetch: async () => new Response("asset") }, ...more };
  const get = (path, init) => worker.fetch(new Request(origin + path, init), env);
  const send = (method, path, body, headers) => get(`/write/api/${path}`, {
    method, headers: { Origin: origin, "x-write": "1", ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const upload = (hash, part, bytes, type = "image/png", facts = { w: 4, h: 2 }, headers) => get(`/write/api/media/${hash}/${part}`, {
    method: "PUT", body: bytes,
    headers: { Origin: origin, "x-write": "1", "Content-Type": type, "Content-Length": String(bytes.length), ...(part === "file" && { "x-facts": JSON.stringify(facts) }), ...headers },
  });
  /* A published piece, by its words. */
  const live = async (n, title, body = "") => {
    const { rev } = await (await send("PUT", `pieces/${idOf(n)}`, { title, body, base: 0 })).json();
    return (await send("POST", `pieces/${idOf(n)}/publish`, { rev })).json();
  };
  return { env, get, send, upload, live };
}

module.exports = { site, idOf, origin, HASH, OTHER };
