const assert = require("node:assert/strict");
const test = require("node:test");
const { site, idOf, origin, HASH, OTHER } = require("./writing-standins.js");

const release = "0123456789abcdef0123456789abcdef01234567";
const piece = n => `pieces/${idOf(n)}`;
const said = async (answer, status = 200) => { assert.equal(answer.status, status); return answer.json() };

test("a page is kept, changed, and never overwritten from an old copy", async () => {
  const { send } = await site();
  assert.deepEqual(await said(await send("PUT", piece(1), { title: "One", body: "a", base: 0 })), { rev: 1, state: "draft", slug: null });
  assert.equal((await said(await send("PUT", piece(1), { title: "One", body: "a", base: 0 }))).rev, 1, "a repeated first save makes no new revision");
  assert.equal((await said(await send("PUT", piece(1), { title: "One", body: "ab", base: 1 }))).rev, 2);
  assert.equal((await said(await send("PUT", piece(1), { title: "One", body: "ab", base: 1 }))).rev, 2, "nor does a repeated later one");
  assert.equal((await said(await send("PUT", piece(1), { title: "One", body: "ab", base: 2 }))).rev, 2, "nor do unchanged words");
  for (const base of [0, 1, 3]) {
    const { piece: stored } = await said(await send("PUT", piece(1), { title: "One", body: "other", base }), 409);
    assert.deepEqual(stored, { id: idOf(1), title: "One", body: "ab", look: 0, art: "", rev: 2, state: "draft", slug: null, media: {} });
  }
  assert.equal((await said(await send("GET", piece(1)))).body, "ab");
  assert.deepEqual(await said(await send("PUT", piece(9), { title: "", body: "x", base: 4 }), 404), { error: "gone" });
});

test("words follow an earlier save of the same browser that it never heard about", async () => {
  const { send } = await site(), { mark } = await import("../ink/markdown.js"), one = mark({ title: "T", body: "one" });
  await send("PUT", piece(1), { title: "T", body: "one", base: 0 });
  assert.equal((await said(await send("PUT", piece(1), { title: "T", body: "one two", base: 0, sent: [one] }))).rev, 2);
  await said(await send("PUT", piece(1), { title: "T", body: "mine", base: 1, sent: [one] }), 409);
  for (const sent of [null, "x", {}, [null, 4]]) await said(await send("PUT", piece(1), { title: "T", body: "mine", base: 1, sent }), 409);
});

test("two saves at once: one wins, the other is told", async () => {
  const { send } = await site();
  await send("PUT", piece(1), { title: "", body: "", base: 0 });
  const both = await Promise.all(["left", "right"].map(body => send("PUT", piece(1), { title: "", body, base: 1 })));
  assert.deepEqual(both.map(a => a.status).sort(), [200, 409]);
});

test("words come back exactly, whatever they are", async () => {
  const { send } = await site(), title = "  “Quotes” & <b> \\ 'x' ", body = "  tail \n\n\n日本語 🙂 e\u0301 \t'; DROP TABLE pieces; --\r\n";
  await send("PUT", piece(1), { title, body, base: 0 });
  const back = await said(await send("GET", piece(1)));
  assert.equal(back.title, title);
  assert.equal(back.body, body);
  /* Half a character cannot be stored. It must still settle, and not look new each time. */
  assert.equal((await said(await send("PUT", piece(2), { title: "", body: "a\ud83d", base: 0 }))).rev, 1);
  assert.equal((await said(await send("PUT", piece(2), { title: "", body: "a\ud83d", base: 1 }))).rev, 1);
});

test("bad requests are named, and change nothing", async () => {
  const { send, get } = await site();
  for (const doc of [null, [], {}, { title: "", body: "" }, { title: 1, body: "", base: 0 }, { title: "", body: "", base: -1 }, { title: "", body: "", base: "0" }]) {
    assert.deepEqual(await said(await send("PUT", piece(1), doc), 400), { error: "words" });
  }
  assert.deepEqual(await said(await send("PUT", piece(1), { title: "", body: "é".repeat(450_001), base: 0 }), 413), { error: "size" });
  assert.equal((await send("PUT", piece(1), { title: "", body: "é".repeat(450_000), base: 0 })).status, 200);
  for (const path of ["pieces/short", `pieces/${"a".repeat(23)}`, "nothing", `${piece(1)}/explode`, "media/xyz/file"]) assert.equal((await send("POST", path)).status, 404, path);
  for (const [method, path] of [["POST", "pieces"], ["PATCH", piece(1)], ["PUT", `${piece(1)}/publish`], ["GET", `${piece(1)}/publish`], ["DELETE", `media/${HASH}/file`]]) assert.equal((await send(method, path)).status, 405, path);
  assert.equal((await send("POST", `${piece(1)}/publish`, {})).status, 400);
  assert.equal((await get("/write/elsewhere")).status, 404);
  assert.equal((await send("GET", piece(7))).status, 404);
});

test("the list has every page, newest edit first, with one state each", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { send, live } = await site();
  await send("PUT", piece(1), { title: "Draft", body: "## Hello\n\n![cap](media/" + HASH + ")\n\nsome *bright* [words](https://example.com)", base: 0 });
  t.mock.timers.setTime(2000); await live(2, "Live", "x");
  t.mock.timers.setTime(3000); await live(3, "Edited", "x");
  t.mock.timers.setTime(4000); await send("PUT", piece(3), { title: "Edited", body: "y", base: 1 });
  const { pieces } = await said(await send("GET", "pieces"));
  assert.deepEqual(pieces, [
    { id: idOf(3), title: "Edited", look: 0, art: "", opening: "y", rev: 2, updatedAt: 4000, state: "edited", slug: "edited" },
    { id: idOf(2), title: "Live", look: 0, art: "", opening: "x", rev: 1, updatedAt: 2000, state: "live", slug: "live" },
    { id: idOf(1), title: "Draft", look: 0, art: "", opening: "Hello some bright words", rev: 1, updatedAt: 1000, state: "draft", slug: null },
  ]);
  assert.equal((await said(await send("PUT", piece(3), { title: "Edited", body: "x", base: 2 }))).state, "live", "the live words again");
});

test("visitors see an edit only once it is published", async () => {
  const { send, get, live } = await site();
  assert.deepEqual(await live(1, "First words", "old text"), { slug: "first-words", url: "/writing/first-words", state: "live" });
  await send("PUT", piece(1), { title: "New name", body: "new text", base: 1 });
  let html = await (await get("/writing/first-words")).text();
  assert.match(html, /old text/);
  assert.doesNotMatch(html, /new text|New name/);
  assert.doesNotMatch(await (await get("/writing")).text(), /New name/);
  const { piece: stored } = await said(await send("POST", `${piece(1)}/publish`, { rev: 1 }), 409);
  assert.equal(stored.rev, 2);
  assert.equal((await said(await send("POST", `${piece(1)}/publish`, { rev: 2 }))).slug, "new-name");
  assert.match(await (await get("/writing/new-name")).text(), /new text/);
});

test("words that change while they are being published are not published", async () => {
  const { env, send, get, live } = await site();
  await live(1, "Steady", "first");
  await send("PUT", piece(1), { title: "Steady", body: "second", base: 1 });
  let once = false;
  env.WORDS.before = async () => { if (once) return; once = true; await send("PUT", piece(1), { title: "Steady", body: "third", base: 2 }) };
  assert.equal((await send("POST", `${piece(1)}/publish`, { rev: 2 })).status, 409);
  env.WORDS.before = null;
  assert.match(await (await get("/writing/steady")).text(), /first/);
});

test("an address taken at the last moment is given to one piece only", async () => {
  const { env, send, live } = await site();
  await send("PUT", piece(1), { title: "Same", body: "", base: 0 });
  let once = false;
  env.WORDS.before = async () => { if (once) return; once = true; await live(2, "Same") };
  assert.equal((await said(await send("POST", `${piece(1)}/publish`, { rev: 1 }))).slug, "same-2");
});

test("addresses are readable, unique, and old ones lead to the new one", async () => {
  const { send, get, live } = await site();
  assert.equal((await live(1, "Crème brûlée, & other things!")).slug, "creme-brulee-other-things");
  assert.equal((await live(2, "Crème brûlée & other things")).slug, "creme-brulee-other-things-2");
  assert.equal((await live(3, "🙂")).slug, "untitled");
  assert.equal((await live(4, "日本語")).url, "/writing/" + encodeURIComponent("日本語"));
  assert.equal((await get("/writing/" + encodeURIComponent("日本語"))).status, 200);
  assert.equal((await live(5, "word ".repeat(40))).slug.length <= 60, true);
  assert.equal((await live(6, "𠀀".repeat(70))).slug, "𠀀".repeat(60));

  await send("PUT", piece(1), { title: "Pudding", body: "", base: 1 });
  await send("POST", `${piece(1)}/publish`, { rev: 2 });
  let old = await get("/writing/creme-brulee-other-things?a=1");
  assert.equal(old.status, 301);
  assert.equal(old.headers.get("location"), "/writing/pudding?a=1");
  assert.match(old.headers.get("cache-control"), /max-age=0/);
  assert.equal((await live(7, "Crème brûlée other things")).slug, "creme-brulee-other-things-3", "an old address is never given to another piece");
  /* And back again. */
  await send("PUT", piece(1), { title: "Crème brûlée other things", body: "", base: 2 });
  assert.equal((await said(await send("POST", `${piece(1)}/publish`, { rev: 3 }))).slug, "creme-brulee-other-things");
  assert.equal((await get("/writing/pudding")).headers.get("location"), "/writing/creme-brulee-other-things");
  for (const [from, to] of [["/writing/Pudding", "/writing/creme-brulee-other-things"], ["/writing/", "/writing"], ["/writing/pudding/", "/writing/pudding"]]) {
    assert.equal((await get(from)).headers.get("location"), to);
  }
});

test("what cannot be published says why", async () => {
  const { send, upload } = await site();
  await send("PUT", piece(1), { title: "  ", body: "x", base: 0 });
  assert.deepEqual(await said(await send("POST", `${piece(1)}/publish`, { rev: 1 }), 422), { error: "title" });
  await send("PUT", piece(1), { title: "T", body: `![a](media/${HASH})\n\n![b](media/${OTHER})\n\n![a](media/${HASH})`, base: 1 });
  const missing = async () => (await said(await send("POST", `${piece(1)}/publish`, { rev: 2 }), 422)).missing;
  assert.deepEqual(await missing(), [HASH, OTHER]);
  await upload(HASH, "file", "x", "video/mp4", { w: 4, h: 2, poster: true });
  await upload(OTHER, "mask", "x");
  assert.deepEqual(await missing(), [HASH, OTHER], "each still lacks a part");
  await upload(HASH, "poster", "x", "image/jpeg");
  assert.deepEqual(await missing(), [OTHER]);
  await upload(OTHER, "small", "x");
  await upload(OTHER, "file", "x", "image/png", { w: 4, h: 2, tone: "ink", how: "dark", small: true });
  assert.equal((await send("POST", `${piece(1)}/publish`, { rev: 2 })).status, 200);
  assert.deepEqual((await said(await send("GET", piece(1)))).media, {
    [HASH]: { w: 4, h: 2, poster: true, type: "video/mp4" }, [OTHER]: { w: 4, h: 2, tone: "ink", how: "dark", small: true, type: "image/png", mask: true },
  });
  assert.equal((await send("POST", `${piece(5)}/publish`, { rev: 1 })).status, 404);
});

test("a title as long as a book takes no page down", async () => {
  const { send, get } = await site();
  await send("PUT", piece(1), { title: "a ".repeat(130000), body: "x", base: 0 });
  const { url } = await said(await send("POST", `${piece(1)}/publish`, { rev: 1 }));
  for (const path of ["/writing", url]) assert.equal((await get(path)).status, 200, path);
});

test("take down, delete and restore", async () => {
  const { send, get, live } = await site();
  await live(1, "Here", "text");
  assert.deepEqual(await said(await send("DELETE", piece(1)), 409), { error: "live" });
  assert.deepEqual(await said(await send("POST", `${piece(1)}/takedown`)), { rev: 1, state: "draft", slug: "here" });
  assert.equal((await get("/writing/here")).status, 404);
  assert.match(await (await get("/writing")).text(), /Nothing here yet\./);
  assert.equal((await send("DELETE", piece(1))).status, 200);
  assert.equal((await send("DELETE", piece(1))).status, 200, "twice is the same as once");
  for (const [method, path, body] of [["GET", piece(1)], ["PUT", piece(1), { title: "Here", body: "more", base: 1 }], ["POST", `${piece(1)}/publish`, { rev: 1 }], ["POST", `${piece(1)}/takedown`]]) {
    assert.equal((await send(method, path, body)).status, 404, `${method} ${path}`);
  }
  assert.deepEqual((await said(await send("GET", "pieces"))).pieces, []);
  assert.equal((await said(await send("POST", `${piece(1)}/restore`))).state, "draft");
  assert.equal((await said(await send("GET", piece(1)))).body, "text");
  assert.equal((await said(await send("POST", `${piece(1)}/publish`, { rev: 1 }))).slug, "here", "the same address as before");
  assert.equal((await send("DELETE", piece(8))).status, 404);
  assert.equal((await send("POST", `${piece(8)}/restore`)).status, 404);
});

test("updating keeps a piece's place and its first date", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { env, send, live } = await site(), rows = () => env.WORDS.raw.prepare("SELECT first_live_at AS a, live_at AS b FROM pieces WHERE id = ?").get(idOf(1));
  await live(1, "Older");
  t.mock.timers.setTime(2000);
  assert.equal((await send("POST", `${piece(1)}/publish`, { rev: 1 })).status, 200);
  assert.deepEqual({ ...rows() }, { a: 1000, b: 1000 }, "publishing the same words again is not an update");
  await send("PUT", piece(1), { title: "Older", body: "x", base: 1 });
  await send("POST", `${piece(1)}/publish`, { rev: 2 });
  assert.deepEqual({ ...rows() }, { a: 1000, b: 2000 });
});

test("public pages: nothing yet, HEAD, 304, 404, 405, and what they say about themselves", async () => {
  const { get, live } = await site();
  const empty = await get("/writing");
  assert.equal(empty.status, 200);
  assert.match(await empty.text(), /Nothing here yet\./);
  await live(1, "A & <B>", "Some <script>alert(1)</script> text");
  for (const path of ["/writing", "/writing/a-b", "/writing/sitemap.xml"]) {
    const page = await get(path), etag = page.headers.get("etag");
    assert.equal(page.status, 200);
    assert.notEqual(etag, empty.headers.get("etag"));
    assert.match(etag, /^"[0-9a-f]{32}"$/);
    assert.equal(page.headers.get("cache-control"), "public, max-age=0, must-revalidate");
    assert.match(page.headers.get("content-security-policy"), /script-src 'self';/);
    assert.equal(page.headers.get("x-content-type-options"), "nosniff");
    assert.doesNotMatch(await page.text(), /<script>|<B>/);
    for (const sent of [etag, `W/${etag}`, `"x", ${etag}`, "*"]) {
      const again = await get(path, { headers: { "If-None-Match": sent } });
      assert.equal(again.status, 304, sent);
      assert.equal(again.headers.get("etag"), etag);
      assert.equal(await again.text(), "");
    }
    assert.equal((await get(path, { headers: { "If-None-Match": '"x"' } })).status, 200);
    const head = await get(path, { method: "HEAD" });
    assert.equal(head.headers.get("etag"), etag);
    assert.equal(await head.text(), "");
    const post = await get(path, { method: "POST" });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get("allow"), "GET, HEAD");
  }
  assert.match(await (await get("/writing/sitemap.xml")).text(), new RegExp(`<loc>${origin}/writing/a-b</loc><lastmod>\\d{4}-`));
  for (const path of ["/writing/nothing", "/writing/%E0%A4%A", "/writing/a/b", "/writing/media/x/file"]) {
    const none = await get(path);
    assert.equal(none.status, 404, path);
    assert.equal(none.headers.get("cache-control"), "no-store");
    assert.match(await none.text(), /href="\/writing"/);
  }
  assert.equal(await (await get("/writings")).text(), "asset", "a longer word is somebody else's address");
  assert.equal(await (await get("/writer")).text(), "asset");
});

test("a fault says nothing about itself", async () => {
  const { get, send } = await site({ WORDS: { prepare() { throw new Error("secret detail") }, batch() { throw new Error("secret detail") } } });
  for (const answer of [await get("/writing"), await send("GET", "pieces")]) assert.deepEqual(await said(answer, 500), { error: "internal_error" });
});

test("pages ask for the files of their own release, which never change", async () => {
  const files = { "/ink/write.js": 'import "./ink.js"', "/ink/ink.css": "@font-face{src:url(fonts/tall.woff2)}", "/ink/fonts/tall.woff2": "font" };
  const ASSETS = { fetch: async request => {
    const file = files[new URL(request.url).pathname], headers = { ETag: '"a"', "Content-Type": "from/assets" };
    if (!file) return new Response(null, { status: 404 });
    return request.headers.get("If-None-Match") === '"a"' ? new Response(null, { status: 304, headers }) : new Response(request.method === "HEAD" ? null : file, { headers });
  } };
  const { get } = await site({ RELEASE: release, ASSETS }), forever = "public, max-age=31536000, immutable";
  assert.match(await (await get("/write")).text(), new RegExp(`src="/assets/${release}/ink/write\\.js"`));
  for (const [path, body] of Object.entries(files)) {
    const url = `/assets/${release}${path}`, answer = await get(url);
    assert.equal(answer.headers.get("cache-control"), forever);
    assert.equal(answer.headers.get("content-type"), path.endsWith(".js") ? "application/javascript; charset=utf-8" : "from/assets");
    assert.equal(await answer.text(), body);
    assert.equal((await get(url, { method: "HEAD" })).headers.get("cache-control"), forever);
    assert.equal((await get(url, { headers: { "If-None-Match": '"a"' } })).status, 304);
    const plain = await get(path);
    assert.equal(plain.headers.get("cache-control"), "public, max-age=0, must-revalidate");
    assert.equal(plain.headers.get("etag"), null);
    /* An open page from a release that is gone. */
    const stale = `/assets/${"0".repeat(40)}${path}`;
    for (const kind of ["script", "style", "font"]) {
      const sent = await get(stale, { headers: { "Sec-Fetch-Dest": kind } });
      assert.equal(sent.status, 302);
      assert.equal(sent.headers.get("location"), origin + path);
      assert.equal(sent.headers.get("cache-control"), "no-store");
    }
    for (const headers of [{}, { "Sec-Fetch-Dest": "document" }, { "Sec-Fetch-Dest": "image" }]) assert.equal((await get(stale, { headers })).status, 404);
  }
  const none = await get(`/assets/${release}/ink/none.js`);
  assert.equal(none.status, 404);
  assert.equal(none.headers.get("cache-control"), "no-store");
  for (const path of [`/assets/${release}/ink/../index.html`, `/assets/${release}/ink/%2e%2e/index.html`, `/assets/${release}/writing/server.js`]) assert.doesNotMatch((await get(path)).headers.get("cache-control"), /immutable/, path);
});

test("www goes to the one address before anything private is considered", async () => {
  const { default: worker } = await import("../worker.js");
  for (const path of ["/writing/a", "/write", "/write/api/pieces"]) {
    const answer = await worker.fetch(new Request("https://www.phaedrus.io" + path), {});
    assert.equal(answer.status, 301);
    assert.equal(answer.headers.get("location"), "https://phaedrus.io" + path);
  }
});
