const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const release = "0123456789abcdef0123456789abcdef01234567";

test("GET /api/health returns only public release metadata without caching or asset access", async () => {
  const { default: worker } = await import("../worker.js");
  const response = await worker.fetch(new Request("https://phaedrus.io/api/health"), {
    RELEASE: release,
    PRIVATE_VALUE: "must stay private",
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /^application\/json\b/);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    ok: true, service: "vanity", status: "ok", release, version: require("../package.json").version,
  });
});

test("GET /api/health defaults to dev without a release binding", async () => {
  const { default: worker } = await import("../worker.js");
  const response = await worker.fetch(new Request("https://phaedrus.io/api/health"), {});
  assert.equal((await response.json()).release, "dev");
});

test("www always redirects to HTTPS apex with method-appropriate status and unchanged query", async () => {
  const { default: worker } = await import("../worker.js");
  const path = "/changelog.html?x=one%20two&x=%2F";
  for (const method of ["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"]) {
    const request = new Request("http://www.phaedrus.io:8080" + path, { method });
    const response = await worker.fetch(request, {});
    assert.equal(response.status, ["GET", "HEAD"].includes(method) ? 301 : 308);
    assert.equal(response.headers.get("location"), "https://phaedrus.io" + path);
  }
});

test("worker enforces www -> apex 301 canonical redirect, security headers, and non-zero Cache-Control", async () => {
  const { default: worker } = await import("../worker.js");
  const fakeAssets = {
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/missing") return new Response("Not Found", { status: 404 });
      if (pathname === "/boom") throw new Error("storage exploded");
      return new Response("ok", { status: 200, headers: { "Content-Type": "application/octet-stream" } });
    },
  };

  // Canonical redirect preserves path and query parameters (including deploy smoke params).
  const redirect = await worker.fetch(new Request("https://www.phaedrus.io/changelog?vanity_revision=abc123"), { ASSETS: fakeAssets });
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get("location"), "https://phaedrus.io/changelog?vanity_revision=abc123");
  assert.match(redirect.headers.get("strict-transport-security"), /max-age=63072000/);
  assert.equal(redirect.headers.get("x-content-type-options"), "nosniff");

  // Homepage gets strict security headers, strict script-src 'self' CSP, and non-zero caching.
  const env = { ASSETS: fakeAssets, RELEASE: release };
  const home = await worker.fetch(new Request("https://phaedrus.io/"), env);
  assert.equal(home.status, 200);
  assert.equal(await home.text(), "ok");
  assert.equal(home.headers.get("content-type"), "text/html; charset=utf-8");
  assert.match(home.headers.get("cache-control"), /max-age=300/);
  assert.doesNotMatch(home.headers.get("cache-control"), /max-age=0/);
  assert.equal(home.headers.get("x-frame-options"), "DENY");
  assert.equal(home.headers.get("x-content-type-options"), "nosniff");
  assert.equal(home.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.match(home.headers.get("permissions-policy"), /camera=\(\)/);
  assert.match(home.headers.get("strict-transport-security"), /includeSubDomains/);
  assert.match(home.headers.get("content-security-policy"), /script-src 'self';/);

  // The changelog loads nothing from anywhere else.
  const changelog = await worker.fetch(new Request("https://phaedrus.io/changelog"), env);
  assert.equal(changelog.status, 200);
  assert.equal(await changelog.text(), "ok");
  assert.equal(changelog.headers.get("content-type"), "text/html; charset=utf-8");
  assert.match(changelog.headers.get("cache-control"), /max-age=300/);
  assert.equal(changelog.headers.get("content-security-policy"), home.headers.get("content-security-policy"));

  // Discovery endpoints get proper content types and 1h caching.
  for (const [pathname, expectedType] of [
    ["/llms.txt", "text/plain; charset=utf-8"],
    ["/robots.txt", "text/plain; charset=utf-8"],
    ["/sitemap.xml", "application/xml; charset=utf-8"],
  ]) {
    const res = await worker.fetch(new Request(`https://phaedrus.io${pathname}`), { ASSETS: fakeAssets });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), expectedType);
    assert.match(res.headers.get("cache-control"), /max-age=3600/);
  }

  // Static JS and favicon get longer caching.
  const ico = await worker.fetch(new Request("https://phaedrus.io/favicon.ico"), { ASSETS: fakeAssets });
  assert.equal(ico.headers.get("content-type"), "image/x-icon");
  assert.match(ico.headers.get("cache-control"), /max-age=86400/);

  // 404 and 500 responses are not cached and never leak internal errors.
  const missing = await worker.fetch(new Request("https://phaedrus.io/missing"), { ASSETS: fakeAssets });
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("cache-control"), "no-store");

  const boom = await worker.fetch(new Request("https://phaedrus.io/boom"), { ASSETS: fakeAssets });
  assert.equal(boom.status, 500);
  assert.equal(boom.headers.get("cache-control"), "no-store");
  assert.deepEqual(await boom.json(), { error: "internal_error" });
});

test("wrangler.jsonc routes all requests through worker.js first", () => {
  const wrangler = JSON.parse(readFileSync(path.join(root, "wrangler.jsonc"), "utf8"));
  assert.equal(wrangler.assets.run_worker_first, true);
});

test("GEO files, Person + sameAs JSON-LD, accessible rotator markup, changelog fixes, and orphan removal are present", () => {
  // Orphaned asset removed
  assert.equal(existsSync(path.join(root, "assets/portrait-dots.svg")), false);
  assert.equal(existsSync(path.join(root, "favicon.ico")), true);

  // llms.txt
  const llms = readFileSync(path.join(root, "llms.txt"), "utf8");
  assert.match(llms, /^# Phaedrus/m);
  for (const url of [
    "https://phaedrus.io/",
    "https://phaedrus.io/changelog",
    "https://mistystep.io/",
    "https://research.mistystep.io/",
    "https://mistystep.io/systems/overmind",
    "https://github.com/moomooskycow",
    "https://github.com/misty-step",
  ]) {
    assert.ok(llms.includes(url), `llms.txt missing ${url}`);
  }
  assert.doesNotMatch(llms, /github\.com\/misty-step\/overmind/i);

  // sitemap.xml
  const sitemap = readFileSync(path.join(root, "sitemap.xml"), "utf8");
  assert.match(sitemap, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(sitemap, /<loc>https:\/\/phaedrus\.io\/<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/phaedrus\.io\/changelog<\/loc>/);

  // robots.txt
  const robots = readFileSync(path.join(root, "robots.txt"), "utf8");
  assert.match(robots, /User-agent: \*/);
  assert.match(robots, /Allow: \/llms\.txt/);
  assert.match(robots, /Sitemap: https:\/\/phaedrus\.io\/sitemap\.xml/);

  // index.html JSON-LD & accessibility controls
  const html = readFileSync(path.join(root, "index.html"), "utf8");
  assert.doesNotMatch(html, /portrait-dots\.svg/);
  assert.match(html, /<link rel="alternate" type="text\/plain" href="\/llms\.txt"/);
  const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(ldMatch, "Missing JSON-LD script in index.html");
  const ld = JSON.parse(ldMatch[1]);
  assert.equal(ld["@context"], "https://schema.org");
  const person = ld["@graph"].find((node) => node["@type"] === "Person");
  assert.ok(person, "Missing Person node in JSON-LD");
  assert.equal(person.name, "Phaedrus");
  assert.equal(person.url, "https://phaedrus.io/");
  for (const link of [
    "https://mistystep.io/",
    "https://research.mistystep.io/",
    "https://mistystep.io/systems/overmind",
    "https://github.com/moomooskycow",
    "https://github.com/misty-step",
  ]) {
    assert.ok(person.sameAs.includes(link), `Person.sameAs missing ${link}`);
  }
  assert.match(html, /<blockquote aria-live="off" aria-atomic="true">/);
  assert.match(html, /<button type="button" class="quote-pause">Pause quotations<\/button>/);
  assert.match(html, /\.quote-pause\{[^}]*opacity:0/, "Only the keyboard finds it");
  assert.doesNotMatch(html, /quote-announce|href="\/changelog"/, "No controls or changelog on the poster");
  assert.match(html, /<a data-writing hidden href="\/writing">Writing<\/a>/);

  // changelog.html favicon and mobile tap target styles
  const changelog = readFileSync(path.join(root, "changelog.html"), "utf8");
  assert.match(changelog, /rel="icon"/);
  assert.match(changelog, /<a href="\/">Home<\/a><a data-writing hidden href="\/writing">Writing<\/a>/);
  assert.doesNotMatch(changelog, /https:\/\/(cdn|fonts)|←/);
});

test("the homepage and changelog mention the writing only once something is published", async () => {
  const { default: worker } = await import("../worker.js");
  const page = '<nav><a data-writing hidden href="/writing">Writing</a></nav>', shown = page.replace(" hidden", "");
  const ASSETS = { fetch: async () => new Response(page) }, db = first => ({ prepare: () => ({ first }) });
  const get = async (path, WORDS) => (await worker.fetch(new Request(`https://phaedrus.io${path}`), { ASSETS, WORDS })).text();
  for (const path of ["/", "/changelog"]) {
    assert.equal(await get(path, db(async () => ({ yes: 1 }))), shown);
    assert.equal(await get(path, db(async () => null)), page);
    assert.equal(await get(path, db(async () => { throw new Error("down") })), page, "The page does not need the database");
    assert.equal(await get(path, undefined), page);
  }
  assert.equal(await get("/llms.txt", db(async () => ({ yes: 1 }))), page);
  const { normalizeDeliveredBytes } = await import("../scripts/deploy.mjs"), sent = Buffer.from(page);
  assert.equal(normalizeDeliveredBytes("index.html", Buffer.from(shown), sent), sent);
  assert.notEqual(normalizeDeliveredBytes("index.html", Buffer.from(shown + " "), sent), sent);
  assert.notEqual(normalizeDeliveredBytes("quotes.js", Buffer.from(shown), sent), sent);
});

test("changelog.html is the frame that writing/pages.js draws", async () => {
  const { changelog } = await import("../writing/pages.js");
  assert.equal(readFileSync(path.join(root, "changelog.html"), "utf8"), changelog({ assets: "/ink", origin: "https://phaedrus.io" }), "Run: node scripts/changelog.mjs");
});
