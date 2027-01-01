/* What a photo or film says about where it was taken must not leave the browser. Small files made by hand; real ones need a browser. */
const assert = require("node:assert/strict");
const { deflateSync, crc32 } = require("node:zlib");
const test = require("node:test");

const SECRET = "51.5007N", b = (...all) => Buffer.concat(all.map(x => typeof x === "number" ? Buffer.from([x]) : Buffer.from(x))), be = (n, w = 4) => { const x = Buffer.alloc(w); x.writeUIntBE(n, 0, w); return x }, le = n => { const x = Buffer.alloc(4); x.writeUInt32LE(n); return x };
const clean = async (bytes, type) => { const { bare } = await import("../ink/bare.js"), out = await bare(new Blob([bytes]), type); return out && Buffer.from(await out.arrayBuffer()) };
const exif = turn => b("MM", be(42, 2), be(8), be(2, 2), be(0x112, 2), be(3, 2), be(1), be(turn, 2), be(0, 2), be(0x10f, 2), be(2, 2), be(9), be(38), be(0), SECRET, 0);
const none = out => assert.equal(out.includes(SECRET), false);

test("a JPEG keeps its picture, its colours and which way up it is", async () => {
  const seg = (m, d) => b(255, m, be(d.length + 2, 2), d), jfif = seg(0xe0, b("JFIF\0", Buffer.alloc(9))), icc = seg(0xe2, "ICC_PROFILE\0\1\1colours"), table = seg(0xdb, "table"), scan = b(seg(0xda, "head"), 1, 2, 255, 0, 3, 255, 0xd0, 4);
  const made = turn => b(255, 0xd8, jfif, seg(0xe1, b("Exif\0\0", exif(turn))), seg(0xe1, `http://ns.adobe.com/xap/1.0/\0${SECRET}`), icc, seg(0xe2, `MPF\0${SECRET}`), seg(0xed, SECRET), seg(0xfe, SECRET), table, scan, table, scan, 255, 0xd9, SECRET);
  assert.deepEqual(await clean(made(1), "image/jpeg"), b(255, 0xd8, jfif, icc, table, scan, table, scan, 255, 0xd9));
  const turned = await clean(made(6), "image/jpeg"); none(turned); assert.equal(turned.readUInt16BE(turned.indexOf("Exif") + 24), 6); assert.deepEqual(await clean(turned, "image/jpeg"), turned);
  assert.equal(await clean(b(255, 0xd8, 1, 2, 3), "image/jpeg"), null, "what cannot be read is not passed on");
});

test("PNG, WebP and GIF keep only what draws them", async () => {
  const chunk = (k, d = "") => { const x = b(k, d); return b(be(x.length - 4), x, be(crc32(x))) }, sig = Buffer.from("89504e470d0a1a0a", "hex"), ihdr = chunk("IHDR", b(be(1), be(1), 8, 0, 0, 0, 0)), idat = chunk("IDAT", deflateSync(Buffer.alloc(2))), end = chunk("IEND");
  assert.deepEqual(await clean(b(sig, ihdr, chunk("tEXt", `Place\0${SECRET}`), chunk("eXIf", exif(1)), idat, chunk("iTXt", SECRET), end, SECRET), "image/png"), b(sig, ihdr, idat, end));
  assert.equal(await clean(b(sig, ihdr, chunk("eXIf", exif(6)), idat, end), "image/png"), null, "a turned one is redrawn");
  const part = (k, d) => b(k, le(d.length), d, d.length % 2 ? 0 : ""), riff = (...all) => { const x = b("WEBP", ...all); return b("RIFF", le(x.length), x) }, x = f => part("VP8X", b(f, Buffer.alloc(9)));
  assert.deepEqual(await clean(riff(x(0x3c), part("ICCP", "abc"), part("VP8 ", "picture"), part("EXIF", exif(1)), part("XMP ", SECRET)), "image/webp"), riff(x(0x30), part("ICCP", "abc"), part("VP8 ", "picture")));
  const sub = d => b(d.length, d, 0), head = b("GIF89a", Buffer.alloc(4), 0x80, 0, 0, Buffer.alloc(6)), loop = b(0x21, 0xff, 11, "NETSCAPE2.0", 3, 1, 0, 0, 0), frame = b(0x21, 0xf9, 4, Buffer.alloc(4), 0, 0x2c, Buffer.alloc(9), 2, sub("ab"));
  assert.deepEqual(await clean(b(head, loop, 0x21, 0xfe, sub(SECRET), 0x21, 0xff, 11, "XMP DataXMP", sub(SECRET), frame, frame, 0x3b, SECRET), "image/gif"), b(head, loop, frame, frame, 0x3b));
});

test("a film keeps its place in the file, and loses its places on the map", async () => {
  const box = (k, ...d) => { const x = b(...d); return b(be(x.length + 8), k, x) }, full = (k, ...d) => box(k, be(0), ...d);
  const track = (kind, at, size) => box("trak", full("tkhd", be(777), be(777), be(1)), box("udta", SECRET), box("mdia", full("hdlr", be(0), kind), box("minf", box("stbl", full("stsz", be(0), be(2), be(size - 4), be(4)), full("stsc", be(1), be(1), be(2), be(1)), full("stco", be(1), be(at))))));
  const ftyp = box("ftyp", "isom"), mdat = box("mdat", "PICTURES", SECRET), film = b(ftyp, mdat, box("moov", full("mvhd", be(777), be(777), be(1)), track("vide", 20, 8), track("meta", 28, 8), box("udta", SECRET), box("meta", SECRET)), box("uuid", SECRET), "SEFT", SECRET);
  const out = await clean(film, "video/mp4"); none(out); assert.equal(out.length, film.length - 12); assert.equal(out.indexOf("PICTURES"), 20); assert.equal(out.includes("vide"), true); assert.equal(out.includes(be(777)), false, "nor does it say when");
  assert.equal(out.indexOf("moov"), film.indexOf("moov")); assert.equal(await clean(b(ftyp, "nonsense and more"), "video/mp4"), null);
  const el = (id, d) => b(Buffer.from(id, "hex"), 0x80 | d.length, d), web = b(el("1a45dfa3", "webm"), Buffer.from("18538067", "hex"), 0x01, Buffer.alloc(7, 255), el("1549a966", "info"), el("1254c367", b("tag", SECRET)), Buffer.from("1f43b675", "hex"), 255, el("e7", "t"), el("a3", "block"), el("1941a469", SECRET));
  const w = await clean(web, "video/webm"); none(w); assert.equal(w.length, web.length); assert.equal(w.indexOf("block"), web.indexOf("block")); assert.equal(await clean(b("not a film"), "video/webm"), null);
});

test("pictures placed in an SVG are cleaned too, redrawn if they can't be, or the SVG is refused", async () => {
  const { bareSvg } = await import("../ink/bare.js"), uri = (type, bytes) => `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
  const node = (localName, attributes, textContent = "") => ({ localName, namespaceURI: "http://www.w3.org/2000/svg", attributes: Object.entries(attributes).map(([k, value]) => ({ localName: k, namespaceURI: null, value })), textContent });
  const run = async (n, redraw) => { await bareSvg({ createTreeWalker: () => ({ nextNode: () => false }), getElementsByTagName: () => [n] }, redraw); return n };
  const gif = b("GIF89a", be(0x01000100), 0, 0, 0, 0x21, 0xfe, SECRET.length, SECRET, 0, 0x2c, Buffer.alloc(9), 2, 1, 0, 0, 0x3b), seen = [];
  const redraw = async was => { seen.push(was.type); return new Blob(["new"], { type: "image/png" }) }, never = async () => { throw new Error("not needed") };
  const held = n => Buffer.from(/base64,([^)"]*)/.exec(n.attributes[0]?.value || n.textContent)[1], "base64");
  none(held(await run(node("image", { href: uri("image/gif", gif) }), never)));
  for (const type of ["image/png", "image/bmp", "image/svg+xml"]) assert.equal(held(await run(node("image", { href: uri(type, `broken ${SECRET}`) }), redraw)).toString(), "new");
  assert.equal(held(await run(node("style", {}, `a{fill:url("${uri("image/tiff", SECRET)}")}`), redraw)).toString(), "new");
  assert.deepEqual(seen, ["image/png", "image/bmp", "image/svg+xml", "image/tiff"]);
  await assert.rejects(run(node("image", { href: uri("image/png", SECRET) }), async () => { throw new Error("can't") }));
  await assert.rejects(run(node("image", { href: `data:image/svg+xml,%3Csvg%3E${SECRET}` }), redraw));
});
