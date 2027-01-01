const assert = require("node:assert/strict");
const test = require("node:test");
const { site, idOf, HASH, OTHER } = require("./writing-standins.js");

const ten = "0123456789", file = `/writing/media/${HASH}/file`, copy = `/write/api/media/${HASH}/file`;
const shows = hash => `![](media/${hash})`;

test("a file is private until a live piece shows it, and again when none does", async () => {
  const { get, send, upload, live } = await site(), piece = n => `pieces/${idOf(n)}`;
  assert.equal((await upload(HASH, "file", ten)).status, 200);
  assert.equal((await get(copy)).status, 200);
  assert.equal((await get(copy)).headers.get("cache-control"), "no-store");
  assert.equal((await get(file)).status, 404);
  await live(1, "One", shows(HASH));
  await live(2, "Two", shows(HASH));
  assert.equal(await (await get(file)).text(), ten);
  await send("PUT", piece(1), { title: "One", body: "no picture", base: 1 });
  await send("POST", `${piece(2)}/takedown`);
  assert.equal((await get(file)).status, 200, "the live words still show it");
  await send("POST", `${piece(1)}/publish`, { rev: 2 });
  assert.equal((await get(file)).status, 404);
  assert.equal((await get(copy)).status, 200, "the author keeps it");
  for (const bad of [`/writing/media/${OTHER}/file`, `/writing/media/${HASH}/facts`, `/writing/media/${HASH.toUpperCase()}/file`, `/writing/media/${HASH}`]) assert.equal((await get(bad)).status, 404, bad);
});

test("parts of a file: whole, ranges, HEAD and not again", async () => {
  const { get, upload, live } = await site();
  await upload(HASH, "file", ten, "video/mp4", { w: 4, h: 2 });
  await live(1, "One", shows(HASH));
  for (const path of [file, copy]) {
    const ask = async (Range, more) => get(path, { headers: { ...(Range && { Range }), ...more } });
    const whole = await ask();
    assert.equal(whole.status, 200);
    assert.equal(whole.headers.get("content-type"), "video/mp4");
    assert.equal(whole.headers.get("accept-ranges"), "bytes");
    assert.equal(whole.headers.get("content-length"), "10");
    if (path === file) assert.equal(whole.headers.get("cache-control"), "public, max-age=31536000, immutable");
    const etag = whole.headers.get("etag");
    for (const [range, from, to] of [["bytes=0-", 0, 9], ["bytes=2-4", 2, 4], ["bytes=9-9", 9, 9], ["bytes=5-99", 5, 9], ["bytes=-3", 7, 9], ["bytes=-99", 0, 9]]) {
      const part = await ask(range);
      assert.equal(part.status, 206, range);
      assert.equal(part.headers.get("content-range"), `bytes ${from}-${to}/10`);
      assert.equal(part.headers.get("content-length"), String(to - from + 1));
      assert.equal(await part.text(), ten.slice(from, to + 1));
    }
    for (const range of ["bytes=10-", "bytes=99-100", "bytes=-0"]) {
      const none = await ask(range);
      assert.equal(none.status, 416, range);
      assert.equal(none.headers.get("content-range"), "bytes */10");
      assert.equal(none.headers.get("cache-control"), "no-store");
    }
    for (const range of ["bytes=4-2", "bytes=-", "bytes=1-2,4-5", "lines=1-2", "bytes=a-b"]) assert.equal(await (await ask(range)).text(), ten, range);
    assert.equal((await ask("bytes=0-1", { "If-Range": etag })).status, 206);
    assert.equal((await ask("bytes=0-1", { "If-Range": '"old"' })).status, 200);
    for (const range of [undefined, "bytes=0-1"]) {
      const again = await ask(range, { "If-None-Match": etag });
      assert.equal(again.status, 304);
      assert.equal(await again.text(), "");
    }
    assert.equal(await (await ask(undefined, { "If-None-Match": '"old"' })).text(), ten);
    const head = await get(path, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-length"), "10");
    assert.equal(await head.text(), "");
  }
});

test("a drawing opened by itself can do nothing", async () => {
  const { get, upload, live } = await site();
  await upload(HASH, "file", "<svg/>", "image/svg+xml; charset=utf-8");
  await upload(OTHER, "file", ten);
  await live(1, "One", `${shows(HASH)}\n\n${shows(OTHER)}`);
  for (const path of [file, copy]) {
    const svg = await get(path);
    assert.equal(svg.headers.get("content-type"), "image/svg+xml");
    assert.equal(svg.headers.get("content-security-policy"), "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    assert.equal(svg.headers.get("x-content-type-options"), "nosniff");
  }
  assert.equal((await get(`/writing/media/${OTHER}/file`)).headers.get("content-security-policy"), null);
});

test("only pictures and video of a size the site can take", async () => {
  const { env, upload } = await site(), status = async (...a) => (await upload(HASH, ...a)).status;
  for (const type of ["text/html", "application/javascript", "image/heic", "image/svg", "image/pngx", ""]) assert.equal(await status("file", ten, type), 415, type);
  assert.equal(await status("poster", ten, "video/mp4"), 415);
  assert.equal(await status("file", ten, "image/png", {}, { "Content-Length": "95000001" }), 413);
  for (const facts of [null, "x", {}, { w: 0, h: 1 }, { w: 4 }, { w: 4, h: 2, note: "x".repeat(4000) }]) assert.equal(await status("file", ten, "image/png", facts), 400, JSON.stringify(facts));
  assert.equal(await status("file", ten, "image/png", undefined, { "x-facts": "{" }), 400);
  assert.equal(env.MEDIA.kept.size, 0);
  assert.equal(env.WORDS.raw.prepare("SELECT count(*) AS n FROM media").get().n, 0);
  for (const type of ["png", "jpeg", "gif", "webp", "avif", "svg+xml"]) assert.equal(await status("mask", ten, `image/${type}`), 200);
});

test("a stored part never changes, and a failed one is not recorded", async () => {
  const { env, get, upload } = await site();
  const put = env.MEDIA.put;
  env.MEDIA.put = async () => { throw new Error("R2 is away") };
  assert.equal((await upload(HASH, "file", ten)).status, 500);
  assert.equal(env.WORDS.raw.prepare("SELECT count(*) AS n FROM media").get().n, 0);
  env.MEDIA.put = put;
  assert.equal((await upload(HASH, "file", ten)).status, 200);
  assert.equal((await upload(HASH, "file", "another", "image/gif", { w: 9, h: 9 })).status, 200);
  const kept = await get(copy);
  assert.equal(await kept.text(), ten);
  assert.equal(kept.headers.get("content-type"), "image/png");
  assert.equal(JSON.parse(env.WORDS.raw.prepare("SELECT facts FROM media").get().facts).w, 4);
});
