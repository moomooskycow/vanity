const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const test = require("node:test");

const origin = "https://phaedrus.io";
const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: __dirname, encoding: "utf8" }).trim();

test("the released poster loads both deferred scripts from its immutable release in deck order", async () => {
  const { publicArtifact } = await import("../scripts/deploy.mjs");
  const { default: worker } = await import("../worker.js");
  const files = publicArtifact(revision);
  const html = files.get("index.html").toString();
  const scripts = [...html.matchAll(/<script defer src="([^"]+)">/g)].map(match => match[1]);
  assert.deepEqual(scripts, [`/assets/${revision}/quotes.js`, `/assets/${revision}/quote-chyron.js`]);
  assert.ok(html.indexOf(scripts[1]) < html.indexOf("</head>"));

  const env = {
    RELEASE: revision,
    ASSETS: {
      fetch(request) {
        const path = new URL(request.url).pathname.slice(1);
        assert.ok(files.has(path));
        const headers = { ETag: `"${path}"` };
        if (request.headers.get("If-None-Match") === headers.ETag) {
          return new Response(null, { status: 304, headers });
        }
        return new Response(request.method === "HEAD" ? null : files.get(path), { headers });
      },
    },
  };
  const get = (path, init) => worker.fetch(new Request(origin + path, init), env);
  await Promise.all(scripts.map(async path => {
    const name = path.split("/").pop();
    const versioned = await get(path);
    assert.equal(versioned.status, 200);
    assert.deepEqual(Buffer.from(await versioned.arrayBuffer()), files.get(name));
    assert.match(versioned.headers.get("content-type"), /^application\/javascript/);
    const policy = "public, max-age=31536000, immutable";
    assert.equal(versioned.headers.get("cache-control"), policy);
    assert.equal((await get(path, { method: "HEAD" })).headers.get("cache-control"), policy);
    const etag = versioned.headers.get("etag");
    assert.ok(etag);
    const conditional = await get(path, { headers: { "If-None-Match": etag } });
    assert.equal(conditional.status, 304);
    assert.equal(conditional.headers.get("cache-control"), policy);
    const original = await get("/" + name);
    assert.doesNotMatch(original.headers.get("cache-control"), /immutable/);
    assert.deepEqual(Buffer.from(await original.arrayBuffer()), files.get(name));
  }));
});

test("old pages recover through mutable script URLs without caching another release under the old ID", async () => {
  const { default: worker } = await import("../worker.js");
  const env = { RELEASE: revision };
  const url = `${origin}/assets/${"0".repeat(40)}/quotes.js`;
  const missing = await worker.fetch(new Request(url), env);
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("cache-control"), "no-store");
  const stale = await worker.fetch(new Request(url, { headers: { "Sec-Fetch-Dest": "script" } }), env);
  assert.equal(stale.status, 302);
  assert.equal(stale.headers.get("location"), origin + "/quotes.js");
  assert.equal(stale.headers.get("cache-control"), "no-store");
});

test("missing and unrelated assets never inherit immutable caching from a release path", async () => {
  const { default: worker } = await import("../worker.js");
  const env = { RELEASE: revision, ASSETS: { fetch: () => new Response(null, { status: 404 }) } };
  for (const name of ["quotes.js", "unknown.js", "index.html"]) {
    const response = await worker.fetch(new Request(`${origin}/assets/${revision}/${name}`), env);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

test("mutable URLs return fresh bytes even with a validator from Assets", async () => {
  const { default: worker } = await import("../worker.js");
  const env = {
    RELEASE: revision,
    ASSETS: {
      fetch(request) {
        const headers = { ETag: '"old"', "Last-Modified": "Fri, 25 Dec 2026 12:00:00 GMT" };
        if (request.headers.has("If-None-Match") || request.headers.has("If-Modified-Since")) {
          return new Response(null, { status: 304, headers });
        }
        return new Response(request.method === "HEAD" ? null : "fresh", { headers });
      },
    },
  };
  for (const path of ["/", "/changelog", "/llms.txt", "/sitemap.xml", "/robots.txt", "/quotes.js", "/quote-chyron.js", "/assets/og-image.png", "/favicon.ico"]) {
    for (const method of ["GET", "HEAD"]) {
      const response = await worker.fetch(new Request(origin + path, {
        method, headers: { "If-None-Match": '"old"', "If-Modified-Since": "Sat, 26 Dec 2026 12:00:00 GMT" },
      }), env);
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get("etag"), null);
      assert.equal(response.headers.get("last-modified"), null);
      assert.doesNotMatch(response.headers.get("cache-control"), /immutable/);
      assert.equal(await response.text(), method === "HEAD" ? "" : "fresh");
    }
  }
});
