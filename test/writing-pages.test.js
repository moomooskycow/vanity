const assert = require("node:assert/strict");
const test = require("node:test");
const { site, HASH, OTHER, idOf } = require("./writing-standins.js");

const load = () => Promise.all([import("../writing/render.js"), import("../writing/pages.js"), import("../writing/title.js")]);
const photo = { w: 1600, h: 900, type: "image/jpeg", tone: "photo" };
const at = Date.UTC(2026, 11, 31, 12);
const piece = (title, body, more) => ({ id: "x", slug: "a-slug", title, body, firstLiveAt: at, liveAt: at + 1000, ...more });
const place = { assets: "/ink", origin: "https://example.com" };

test("every kind of block becomes the reader's own markup", async () => {
  const [{ html }] = await load(), same = (md, want) => assert.equal(html(md, {}), want);
  same("One **two *three*** `four` ==five==", "<p>One <strong>two <em>three</em></strong> <code>four</code> <mark>five</mark></p>");
  same("==Loud==", '<p class="loud"><mark>Loud</mark></p>');
  same("One\\\nTwo", "<p>One<br>Two</p>");
  same("## A\n\n### B\n\n---", "<h2>A</h2><h3>B</h3><hr>");
  same("> Said\n>\n> twice", "<blockquote><p>Said</p><p>twice</p></blockquote>");
  same("- a\n- b\n  - c", "<ul><li><p>a</p></li><li><p>b</p><ul><li><p>c</p></li></ul></li></ul>");
  same("3. c\n4. d", '<ol start="3"><li><p>c</p></li><li><p>d</p></li></ol>');
  same("```js\n<b>\n```", '<pre tabindex="0"><code>&lt;b&gt;</code></pre>');
  same("[a *b*](https://example.com/?a=1&b=\"2\")", '<p><a href="https://example.com/?a=1&amp;b=&quot;2&quot;" rel="noopener">a <em>b</em></a></p>');
  same("", "");
});

test("words cannot become markup, and links go only where links may go", async () => {
  const [{ html }] = await load();
  for (const md of ["<script>alert(1)</script>", "<img src=x onerror=alert(1)>", "```\"><script>\n</code></pre><script>\n```", "</article></main><style>", "- <b>", "> <b>", "## <b>", "`<b>`"])
    assert.doesNotMatch(html(md, {}), /<(script|img|style|b)\b|<\/(article|main)/, md);
  for (const to of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "data:text/html,x", "vbscript:x", "//evil.example", "file:///etc/passwd"])
    assert.doesNotMatch(html(`[a](${to}) [b](<${to}>)`, {}), /<a /, to);
  assert.doesNotMatch(html('[a](https://ok.example/"onmouseover="x)', {}), /" ?onmouseover/);
});

test("a picture has its size, its words and an address on this site, and an unknown one is left out", async () => {
  const [{ html }] = await load();
  const out = html(`![A *cap* "tion"](media/${HASH}){.text alt="A \\"view\\" <b>"}`, { [HASH]: photo });
  assert.match(out, /^<figure class="media" data-size="text" data-tone="photo" data-kind="image" style="--w:1600;--h:900;--r:1\.7778" data-ink="/);
  assert.match(out, new RegExp(`<img loading="lazy" decoding="async" src="/writing/media/${HASH}/file" width="1600" height="900" alt="A &quot;view&quot; &lt;b&gt;" draggable="false">`));
  assert.match(out, /<figcaption>A <em>cap<\/em> &quot;tion&quot;<\/figcaption><\/figure>$/);
  const attrs = JSON.parse(/data-ink="([^"]*)"/.exec(out)[1].replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
  assert.equal(attrs.src, `media/${HASH}`);
  assert.equal(attrs.alt, 'A "view" <b>');
  for (const src of [`media/${OTHER}`, "media/constructor", "media/__proto__", "https://example.com/x.png", "javascript:alert(1)", "../secret"]) assert.equal(html(`![x](${src})`, { [HASH]: photo }), "", src);
  assert.equal(html(`![x](media/${HASH})`, { [HASH]: { ...photo, w: 0 } }), "");
});

test("facts came from a request, so they are escaped like words", async () => {
  const [{ html }] = await load(), evil = '"><script>x</script>;background:url(//evil)';
  const out = html(`![](media/${HASH})`, { [HASH]: { ...photo, type: evil, tone: "plate", ground: evil, how: evil, note: evil } });
  assert.doesNotMatch(out, /<script/);
  assert.match(out, / style="--w:1600;--h:900;--r:1\.7778;--own:[\w#.%()-]*" data-ink/);
});

test("drawings are painted through their mask; films wait in noscript behind their poster", async () => {
  const [{ html, thumbnail }] = await load(), show = (f, a = "") => html(`![](media/${HASH})${a}`, { [HASH]: f });
  const ink = { w: 800, h: 600, type: "image/png", tone: "ink", how: "dark" };
  assert.match(show({ ...ink, mask: true }), new RegExp(`class="pic"><img[^>]+/file"[^>]*><span class="paint" aria-hidden="true" style="-webkit-mask-image:url\\(/writing/media/${HASH}/mask\\)`));
  assert.match(show({ ...ink, how: "alpha" }), new RegExp(`mask-image:url\\(/writing/media/${HASH}/file\\)`));
  assert.match(show(ink), /class="pic bare"/);
  const film = { w: 640, h: 360, type: "video/mp4", dur: 4, poster: true };
  assert.match(show(film), /data-kind="loop"/);
  assert.match(show(film), new RegExp(`<img class="still" src="/writing/media/${HASH}/poster" alt=""><noscript><video src="/writing/media/${HASH}/file" width="640" height="360" controls playsinline preload="none" poster="[^"]+" muted loop></video></noscript>`));
  assert.doesNotMatch(show({ ...film, sound: true, dur: 90 }), / muted| loop/);
  assert.match(thumbnail(`Words\n\n![](media/${HASH})`, { [HASH]: film }), new RegExp(`^<div class="media ink-still".*/poster".*</div>$`));
  assert.equal(thumbnail(`![](media/${HASH})`, { [HASH]: { ...film, poster: undefined } }), "", "no still to show");
  assert.equal(thumbnail("Words", {}), "");
  const small = thumbnail(`![](media/${HASH})`, { [HASH]: { ...ink, mask: true, small: true } });
  assert.match(small, /src="[^"]+\/small"/); assert.match(small, /mask-image:url\([^)]+\/small\)/); assert.doesNotMatch(small, /\/(file|mask)["\)]/);
  assert.match(show({ ...ink, mask: true, small: true }), /src="[^"]+\/file"/, "a piece shows the whole picture");
});

test("the first words are cut between words, and never inside a letter", async () => {
  const [{ opening }] = await load();
  assert.equal(opening(`![cap](media/${HASH})\n\n## One\n\n- *two*\n- three`), "One two three");
  const long = opening("word ".repeat(80));
  assert.ok(long.length <= 140 && long.endsWith("word…"), long);
  assert.equal(opening("🔥".repeat(200)).isWellFormed(), true);
  assert.equal(opening("[half a li"), "[half a li");
  assert.equal(opening(""), "");
});

test("a piece says what it is, to people, search engines and other sites", async () => {
  const [, { piece: page }] = await load(), title = 'A "title" & <more>';
  const out = page({ ...place, piece: piece(title, `Hello "you".\n\n![](media/${HASH}){alt="A view"}`), media: { [HASH]: photo } });
  for (const want of [
    "<title>A &quot;title&quot; &amp; &lt;more&gt;</title>", "<h1>A &quot;title&quot; &amp; &lt;more&gt;</h1>", '<link rel="canonical" href="https://example.com/writing/a-slug">',
    '<meta name="description" content="Hello &quot;you&quot;.">', '<meta property="og:type" content="article">', `<meta property="og:image" content="https://example.com/writing/media/${HASH}/file">`,
    '<meta property="og:image:alt" content="A view">', '<meta name="twitter:card" content="summary_large_image">', '<meta name="theme-color" content="#1d39db">',
    '<meta property="article:published_time" content="2026-12-31T12:00:00.000Z">', '<time datetime="2026-12-31T12:00:00.000Z">December 31, 2026</time></span><span>1 min read</span>', 'href="/writing">Writing</a>', '<a href="/">Home</a>', '<a href="/">Phaedrus</a>', '<a href="/changelog">Changelog</a>',
  ]) assert.ok(out.includes(want), want);
  assert.doesNotMatch(out, /<script(?![^>]* src=)|undefined|\[object/);
  const svg = page({ ...place, piece: piece("T", `![](media/${HASH})`), media: { [HASH]: { ...photo, type: "image/svg+xml" } } });
  assert.match(svg, /og:image" content="https:\/\/example\.com\/assets\/og-image\.png"/, "other sites do not show SVG");
});

test("the list leads with the newest, and says so when there is nothing", async () => {
  const [, { index, missing }] = await load();
  const out = index({ ...place, media: { [HASH]: photo }, pieces: [piece("New", "x", { slug: "ñ" }), piece("Old <b>", `![](media/${HASH})`)] });
  assert.match(out, /<a class="cover-link" href="\/writing\/%C3%B1"><h2 class="name">New<\/h2>/);
  assert.match(out, /<a class="lid" href="\/writing\/a-slug" style="--cover:#[0-9a-f]{6};[^"<>]+">.*<h2>Old &lt;b&gt;<\/h2>/);
  const empty = index({ ...place, media: {}, pieces: [] });
  assert.match(empty, /<h1 class="name">Writing<\/h1>.*Nothing here yet\./);
  assert.doesNotMatch(empty, /class="lid"/);
  for (const page of [out, empty]) assert.equal(page.match(/<h1/g).length, 1);
  const none = missing(place);
  assert.match(none, /<meta name="robots" content="noindex">/);
  assert.match(none, /href="\/writing"/);
});

test("a title's size is known before it is drawn", async () => {
  const [, , { measures, titleCSS }] = await load();
  const { sizes, long } = measures("The form of the flame");
  /* As Chrome drew them, in type sizes: the whole title 7.376, "FLAME" 2.023. */
  assert.ok(Math.abs(sizes[0] / 7.376 - 1) < .01, sizes[0]);
  assert.ok(Math.abs(long / 2.023 - 1) < .01, long);
  for (const title of ["I", "", "x".repeat(200), "Many words ".repeat(18), "日本語", "</style><script>"]) {
    const { sizes } = measures(title), css = titleCSS(title);
    assert.ok(sizes.every((s, i) => !i || s <= sizes[i - 1] + .001) && sizes.length >= 5 && sizes.length < 60, title);
    assert.doesNotMatch(css, /NaN|Infinity|undefined|</);
  }
});

test("one very long word may be a little smaller, so that it stays whole", async () => {
  const [, , { titleCSS }] = await load();
  assert.match(titleCSS("Antidisestablishmentarianism"), /--one:calc\(var\(--tw\)\/[\d.]+\);--size:max\(min\(var\(--least\),max\(var\(--one\),/);
});

test("a published piece can be read whole", async () => {
  const { get, live, upload } = await site();
  assert.equal((await upload(HASH, "file", Buffer.from("x"), "image/jpeg", photo)).status, 200);
  const { url } = await live(1, "One", `Words.\n\n![](media/${HASH})`);
  const out = await (await get(url)).text();
  assert.match(out, new RegExp(`<p>Words\\.</p><figure.*/writing/media/${HASH}/file`));
  assert.equal((await get(`/writing/media/${HASH}/file`)).status, 200);
  assert.match(await (await get("/writing")).text(), /property="og:image" content="http:\/\/localhost\/writing\/media/);
});

test("no two pieces in a row look alike, and any number is a look", async () => {
  const { lookOf, nextLook, dye } = await import("../ink/look.js");
  for (let n = 0; n < 200; n++) {
    const a = lookOf(n), b = lookOf(n + 1);
    assert.notEqual(a.ink, b.ink); assert.notEqual(a.crop, b.crop); assert.notEqual(a.screen, b.screen); assert.notEqual(a.field, b.field);
  }
  assert.equal(new Set(Array.from({ length: 42 }, (_, n) => dye(n) + lookOf(n).crop.box)).size, 42);
  for (const odd of [-1, NaN, null, undefined, "2", 1e9, 1.5]) assert.match(dye(odd), /^--cover:#[0-9a-f]{6};/);
  assert.equal(nextLook([]), 0); assert.equal(nextLook([0, 4, 2]), 5);
});

test("words can be read on every ink, and every ink's accent on white paper", async () => {
  const { lookOf } = await import("../ink/look.js");
  const light = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + .05) / (y + .05) };
  for (let n = 0; n < 7; n++) { const { cover, on, acc } = lookOf(n).ink; assert.ok(contrast(cover, on) >= 4.5, `${n}: ${contrast(cover, on)}`); assert.ok(contrast(acc, "#ffffff") >= 4.5, `${n}: ${contrast(acc, "#ffffff")}`) }
});

test("a new cover is private until Update, and each piece leads to the one before it", async () => {
  const s = await site(), page = async slug => (await s.get(`/writing/${slug}`)).text(), cover = async slug => /<meta name="theme-color" content="([^"]+)">/.exec(await page(slug))[1];
  await s.live(1, "One", "x"); assert.doesNotMatch(await page("one"), /class="lid"/);
  await s.live(2, "Two", "y"); assert.match(await page("two"), /<a class="lid" href="\/writing\/one" aria-label="Next: One"/); assert.match(await page("one"), /href="\/writing\/two" aria-label="Next: Two"/);
  const { idOf } = require("./writing-standins.js"), at = `pieces/${idOf(1)}`, send = (path, how, body) => s.send(how, path, body).then(r => r.json());
  const was = await cover("one"), saved = await send(at, "PUT", { title: "One", body: "x", look: 3, base: 1 });
  assert.equal(saved.state, "edited"); assert.equal(await cover("one"), was);
  assert.equal((await send(`${at}/publish`, "POST", { rev: saved.rev })).state, "live"); assert.notEqual(await cover("one"), was);
  const kept = await send(at, "PUT", { title: "One", body: "z", base: saved.rev }); assert.equal((await (await s.send("GET", at)).json()).look, 3, "words without a look leave it alone"); assert.equal(kept.state, "edited");
});

test("a picture in a style is a stencil in the page's ink, and only pictures have styles", async () => {
  const [{ html, preview }] = await load(), { parse, write, settle } = await import("../ink/markdown.js");
  const photo = { w: 800, h: 600, type: "image/jpeg", tone: "photo", dots: true }, md = `![A hill](media/${HASH}){.dots}`;
  assert.equal(write(parse(md)).trim(), md);
  const page = html(md, { [HASH]: photo });
  assert.match(page, new RegExp(`data-tone="ink".*<img[^>]+src="/writing/media/${HASH}/dots".*class="paint"[^>]+mask-image:url\\(/writing/media/${HASH}/dots\\)`));
  assert.doesNotMatch(page, new RegExp(`${HASH}/(file|small)`), "nothing leads to the original");
  assert.equal(preview(md, { [HASH]: photo }), null);
  assert.equal(settle({ src: "", tone: "dots" }, { w: 640, h: 360, type: "video/mp4", dur: 4 }).print, null);
  assert.equal(settle({ src: "", tone: "lines" }, { ...photo, anim: true }).print, null);
});

test("a cover can have its own picture, printed the right way round for its inks", async () => {
  const { artOf, artText, lookOf, shot } = await import("../ink/look.js"), art = `${HASH} dots 50 20`;
  assert.deepEqual(artOf(art), { hash: HASH, print: "dots", x: 50, y: 20 }); assert.equal(artText(artOf(art)), art);
  for (const bad of ["", null, `${HASH} dots 50`, `${HASH} dots 50 101`, `${HASH} file 50 50`, `${HASH} dots 50 20;color:red`, `x${HASH} dots 1 1`]) assert.equal(artOf(bad), null, String(bad));
  assert.match(shot(art, 0, "/x"), /class="shot flip" style="--x:50%;--y:20%;--shot:url\(\/x\)"/, "pale ink on cobalt prints the light parts");
  assert.match(shot(art, 3, "/x"), /class="shot"/, "dark ink on pink prints the dark parts");
  assert.equal(shot("", 0, "/x"), ""); assert.equal(lookOf(0).flip, true);
});

test("visitors get the copies a piece shows and never the original behind a style", async () => {
  const s = await site(), at = `pieces/${idOf(7)}`, art = `${HASH} lines 50 50`, media = `/writing/media/${HASH}`, seen = async part => (await s.get(`${media}/${part}`)).status;
  const put = more => s.send("PUT", at, { title: "Hill", body: `![](media/${HASH}){.dots}`, ...more });
  const { rev } = await (await put({ base: 0, art })).json(), publish = async rev => s.send("POST", `${at}/publish`, { rev });
  assert.equal((await (await s.send("GET", at)).json()).art, art);
  await s.upload(HASH, "file", new Uint8Array([1]), "image/jpeg", { w: 800, h: 600, tone: "photo", dots: true });
  assert.deepEqual(await (await publish(rev)).json(), { error: "media", missing: [HASH] }, "a browser's word that a copy exists is not enough");
  await s.upload(HASH, "dots", new Uint8Array([2]));
  assert.equal((await publish(rev)).status, 422, "the cover's copy is missing too");
  await s.upload(HASH, "lines", new Uint8Array([3]));
  assert.equal((await publish(rev)).status, 200);
  assert.deepEqual([await seen("dots"), await seen("lines"), await seen("file"), await seen("tint")], [200, 200, 404, 404]);
  const html = await (await s.get("/writing/hill")).text(); assert.match(html, /class="page read pictured"/); assert.match(html, new RegExp(`--shot:url\\(${media}/lines\\)`)); assert.doesNotMatch(html, new RegExp(`${media}/file`));
  assert.match(await (await s.get("/writing")).text(), /class="page index pictured"/);
  /* Taking the picture off is an edit, private until Update. */
  const off = await (await put({ base: rev, art: "" })).json(); assert.equal(off.state, "edited"); assert.equal(await seen("lines"), 200);
  assert.equal((await publish(off.rev)).status, 200); assert.equal(await seen("lines"), 404); assert.equal(await seen("dots"), 200);
  const kept = await (await put({ base: off.rev, art: "nonsense" })).json(); assert.equal(kept.rev, off.rev, "a cover the site cannot read changes nothing");
});
