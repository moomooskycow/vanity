/* ink/sync.js against the real Worker with stood-in storage. This "browser" is the sync module; the other computer talks to the API itself. */
const assert = require("node:assert/strict");
const { after, beforeEach, test } = require("node:test");
const { site } = require("./writing-standins.js");

const shelf = () => {
  const kept = new Map();
  return new Proxy({ getItem: k => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, String(v)), removeItem: k => void kept.delete(k), key: i => [...kept.keys()][i] ?? null }, {
    get: (t, k) => k === "length" ? kept.size : t[k], ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
  });
};
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (await f()) return true; return false };
const PNG = Buffer.from("89504e470d0a1a0a", "hex"), FILE = "aaaaaaaaaaaaaaaaaaaaaaaa";

let world, answer, asked, files, heard, Sync, n = 0;
const hears = kind => heard.filter(h => h[0] === kind);
const stored = async id => (await world.get(`/write/api/pieces/${id}`)).json();
const elsewhere = async (id, words) => (await world.send("PUT", `pieces/${id}`, { ...words, base: (await stored(id)).rev || 0 })).json();

const events = new Map();
globalThis.addEventListener = (kind, f, o) => { (events.get(kind) || events.set(kind, []).get(kind)).push(f); o?.signal?.addEventListener("abort", () => events.set(kind, events.get(kind).filter(g => g !== f))) };
globalThis.document = { addEventListener() {}, hidden: false };
const happens = kind => events.get(kind)?.forEach(f => f({}));

beforeEach(async () => {
  world = await site(); asked = []; answer = null; files = new Map(); heard = []; events.clear();
  globalThis.localStorage = shelf(); globalThis.sessionStorage = shelf();
  globalThis.fetch = async (path, init = {}) => {
    asked.push(`${init.method} ${path.replace("/write/api/", "")}`);
    const given = await answer?.(path, init); if (given instanceof Error) throw given; if (given) return given;
    const body = init.body instanceof Blob ? Buffer.from(await init.body.arrayBuffer()) : init.body;
    return world.get(path, { method: init.method, body, headers: { Origin: "http://localhost", ...init.headers, ...(Buffer.isBuffer(body) && { "Content-Length": String(body.length) }) } });
  };
  Sync = await import(`../ink/sync.js?${++n}`);
  const mine = heard;                                                          // an earlier test's module may still be trying again
  await Sync.start({ tell: (kind, d) => mine.push([kind, d]), stored: async h => files.get(h) || null, know() {} });
});
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50));         // retries may still be waiting

const png = (hash = FILE) => { const f = { hash, facts: { w: 4, h: 2, type: "image/png", tone: "photo", poster: true }, parts: { file: new Blob([PNG], { type: "image/png" }), poster: new Blob([PNG], { type: "image/png" }) } }; files.set(hash, f); return f };

test("ids are 22 characters the site accepts", () => {
  const ids = new Set(Array.from({ length: 500 }, Sync.newId));
  assert.equal(ids.size, 500);
  for (const id of ids) assert.ok(Sync.isId(id));
});

test("words are in the browser at once and on the site after a pause", async () => {
  const p = Sync.piece(Sync.newId());
  p.set({ title: "One", body: "a" }); p.set({ title: "One", body: "ab" });
  assert.match(localStorage.getItem(`writing:piece:${p.id}`), /"ab"/);
  assert.equal(asked.filter(a => a.startsWith("PUT")).length, 0);
  assert.ok(await until(async () => (await stored(p.id)).body === "ab"));
  assert.equal(asked.filter(a => a.startsWith("PUT")).length, 1);
  assert.ok(await until(() => !p.get().dirty)); assert.equal(p.get().rev, 1);
});

test("words another tab wrote are shown here even when this tab is the one that sends them", async () => {
  const p = Sync.piece(Sync.newId()), shown = []; p.onRemoteChange(d => shown.push(d.body));
  p.set({ title: "One", body: "a" }); await Sync.round();
  const key = `writing:piece:${p.id}`; localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), body: "a.", dirty: true }));
  await Sync.round();                                                          // no storage event has arrived yet
  assert.equal((await stored(p.id)).body, "a."); assert.deepEqual(shown, ["a."]);
});

test("an untouched page is never sent", async () => {
  const p = Sync.piece(Sync.newId()); p.set({ title: " ", body: "" }); await Sync.round();
  assert.deepEqual(asked.filter(a => a.startsWith("PUT")), []); assert.equal(Sync.listNow(), null);
});

test("a save whose answer was lost is not mistaken for somebody else's", async () => {
  const p = Sync.piece(Sync.newId()); let lose = true;
  answer = async (path, init) => { if (init.method === "PUT" && lose) { lose = false; await world.get(path, { method: "PUT", body: init.body, headers: { Origin: "http://localhost", ...init.headers } }); return new TypeError("lost") } };
  p.set({ title: "T", body: "one" }); await Sync.round(); assert.equal(p.get().rev, undefined);
  p.set({ title: "T", body: "one two" }); await Sync.round();
  assert.equal((await stored(p.id)).body, "one two"); assert.equal(hears("split").length, 0); assert.equal(p.get().dirty, false);
});

test("away is told once, on the second failure, and back when everything is saved", async () => {
  const p = Sync.piece(Sync.newId()); answer = () => new Response("{}", { status: 500 });
  p.set({ title: "T", body: "x" }); await Sync.round(); assert.equal(hears("away").length, 0);
  await Sync.round(); await Sync.round(); await Sync.round(); assert.equal(hears("away").length, 1); assert.equal(p.get().body, "x");
  answer = null; happens("online"); assert.ok(await until(() => hears("back").length === 1));
  assert.equal((await stored(p.id)).body, "x");
});

for (const [name, reply] of [["403", () => new Response('{"error":"forbidden"}', { status: 403 })], ["a redirect", () => ({ type: "opaqueredirect", status: 0 })]])
  test(`${name} means signed out, and the words stay`, async () => {
    const p = Sync.piece(Sync.newId()); answer = reply; p.set({ title: "T", body: "kept" }); await Sync.round(); await Sync.round();
    assert.deepEqual(heard.map(h => h[0]), ["out"]); assert.equal(p.get().body, "kept"); assert.equal(p.get().dirty, true);
    await assert.rejects(Sync.publish(p.id), { kind: "out" });
  });

test("a newer version from elsewhere replaces words that are all saved", async () => {
  const p = Sync.piece(Sync.newId()), shown = []; p.onRemoteChange(d => shown.push(d)); p.set({ title: "T", body: "mine" }); await Sync.round();
  await elsewhere(p.id, { title: "T", body: "theirs" }); await Sync.round(true);
  assert.equal(p.get().body, "theirs"); assert.deepEqual(shown, [{ title: "T", body: "theirs" }]); assert.equal(hears("split").length, 0);
});

test("two versions: neither is lost, and the page goes on with the words from here", async () => {
  const p = Sync.piece(Sync.newId()), id = p.id; p.set({ title: "T", body: "start" }); await Sync.round();
  await elsewhere(id, { title: "T", body: "theirs" }); p.set({ title: "T", body: "mine" }); await Sync.round(); await Sync.round();
  assert.notEqual(p.id, id); assert.equal(p.get().body, "mine"); assert.equal((await stored(id)).body, "theirs"); assert.equal((await stored(p.id)).body, "mine");
  const [[, d]] = hears("split"); assert.deepEqual([d.id, d.to, d.open], [id, p.id, true]); assert.match(localStorage.getItem(`writing:piece:${id}`), /theirs/);
});

test("letters still held by the editor go with the split", async () => {
  const p = Sync.piece(Sync.newId()), id = p.id; p.set({ title: "T", body: "start" }); await Sync.round();
  await elsewhere(id, { title: "T", body: "theirs" }); p.set({ title: "T", body: "mine" });
  p.flush = () => { p.flush = () => {}; p.set({ title: "T", body: "mine, all of it" }) }; await Sync.round(); await Sync.round();
  assert.equal((await stored(p.id)).body, "mine, all of it"); assert.equal((await stored(id)).body, "theirs");
});

test("a tab typing over words the site has replaced starts a draft of its own", async () => {
  const p = Sync.piece(Sync.newId()), id = p.id; p.set({ title: "T", body: "start" }); await Sync.round();
  const key = `writing:piece:${id}`, d = JSON.parse(localStorage.getItem(key)); localStorage.setItem(key, JSON.stringify({ ...d, body: "theirs", rev: 2, over: 1 }));      // another tab took the site's words
  p.set({ title: "T", body: "still typing" }); assert.notEqual(p.id, id); assert.equal(JSON.parse(localStorage.getItem(key)).body, "theirs"); assert.equal(p.get().body, "still typing");
});

test("a piece deleted elsewhere: unsaved words become a new draft, saved ones go", async () => {
  const p = Sync.piece(Sync.newId()), id = p.id; p.set({ title: "T", body: "x" }); await Sync.round(); await world.send("DELETE", `pieces/${id}`);
  p.set({ title: "T", body: "x y" }); await Sync.round(); await Sync.round(); assert.notEqual(p.id, id); assert.equal((await stored(p.id)).body, "x y"); assert.equal(hears("split")[0][1].gone, true);
  await world.send("DELETE", `pieces/${p.id}`); await Sync.round(true); assert.equal(hears("gone").length, 1); assert.equal(Sync.has(p.id), false);
});

test("leaving the page sends what is unsent, for as long as a page may", async () => {
  const p = Sync.piece(Sync.newId()); let kept; answer = (path, init) => { kept = init.keepalive }; p.set({ title: "T", body: "last words" }); happens("pagehide");
  assert.ok(await until(async () => (await stored(p.id)).body === "last words", 500)); assert.equal(kept, true);
  /* the next visit does not know that it arrived */
  Sync = await import(`../ink/sync.js?${++n}`); const q = Sync.piece(p.id); q.set({ title: "T", body: "last words, and more" }); await Sync.round(); assert.equal((await stored(p.id)).body, "last words, and more"); assert.equal(q.id, p.id);
});

test("unsent words from an earlier visit go out though another piece is open", async () => {
  const old = Sync.newId(); localStorage.setItem(`writing:piece:${old}`, JSON.stringify({ title: "Old", body: "written offline", rev: 0, dirty: true, at: 1 }));
  Sync.piece(Sync.newId()); await Sync.round(); assert.equal((await stored(old)).body, "written offline");
});

test("publishing sends the words and every part of every file first", async () => {
  const p = Sync.piece(Sync.newId()); p.set({ title: "My piece", body: `Hello.\n\n![](media/${FILE}){.wide}` }); Sync.takeFile(png());
  const r = await Sync.publish(p.id); assert.deepEqual([r.url, r.again, p.get().state], ["/writing/my-piece", false, "live"]);
  assert.ok(asked.indexOf(`PUT media/${FILE}/poster`) < asked.findIndex(a => a.endsWith("/publish"))); assert.equal((await world.get(r.url)).status, 200);
  p.set({ title: "My piece", body: "Hello again." }); assert.equal((await Sync.publish(p.id)).again, true); assert.match(await (await world.get(r.url)).text(), /Hello again/);
});

test("a file this browser forgot to send is sent when the site asks for it", async () => {
  const p = Sync.piece(Sync.newId()); png(); p.set({ title: "T", body: `![](media/${FILE})` }); assert.equal((await Sync.publish(p.id)).status, 200);
});

test("a failed publish says why and changes nothing", async () => {
  const p = Sync.piece(Sync.newId()); p.set({ title: "T", body: `![](media/${FILE})` });
  await assert.rejects(Sync.publish(p.id), { kind: "missing" }); assert.equal(Sync.stateOf(p.id).state, "draft");
  p.set({ title: "T", body: "x" }); answer = path => path.endsWith("/publish") && new TypeError("offline"); await assert.rejects(Sync.publish(p.id), { kind: "away" }); assert.equal((await stored(p.id)).state, "draft");
  answer = null; await elsewhere(p.id, { title: "T", body: "theirs" }); await assert.rejects(Sync.publish(p.id), { kind: "changed" }); assert.equal(p.get().body, "theirs"); assert.equal((await stored(p.id)).state, "draft");
});

test("files left half sent go on after a reload", async () => {
  answer = path => path.includes("/media/") && new TypeError("offline"); Sync.takeFile(png()); await wait(30); answer = null;
  assert.equal(JSON.parse(localStorage.getItem("writing:files")).length, 2);
  Sync = await import(`../ink/sync.js?${++n}`); Sync.start({ stored: async h => files.get(h) || null }); assert.ok(await until(() => localStorage.getItem("writing:files") === "[]"));
  assert.equal((await world.get(`/write/api/media/${FILE}/poster`)).status, 200);
});

test("take down, delete, undo", async () => {
  const p = Sync.piece(Sync.newId()); p.set({ title: "T", body: "x" }); await Sync.publish(p.id); await assert.rejects(Sync.remove(p.id), { kind: "live" });
  await Sync.takeDown(p.id); assert.equal(Sync.stateOf(p.id).state, "draft"); assert.equal((await world.get("/writing/t")).status, 404);
  p.set({ title: "T", body: "x and unsent" }); const undo = await Sync.remove(p.id); assert.equal(Sync.has(p.id), false); assert.equal((await stored(p.id)).error, "gone"); assert.deepEqual(await Sync.list(), []);
  await undo(); assert.equal((await stored(p.id)).body, "x and unsent"); assert.equal(Sync.has(p.id), true);
});

test("the list has this browser's newer words on top of the site's", async () => {
  const a = Sync.piece(Sync.newId()); a.set({ title: "A", body: "x" }); await Sync.publish(a.id); await elsewhere("other_________________", { title: "B", body: "**bold** words" });
  await Sync.list(); answer = () => new TypeError("offline"); await wait(5); a.set({ title: "A2", body: "x" });
  assert.deepEqual(Sync.listNow().map(p => [p.title, p.state]), [["A2", "edited"], ["B", "draft"]]); assert.equal(Sync.listNow()[1].opening, "bold words");
});

test("with no room in the browser the words still reach the site, and the page knows closing would lose them until then", async () => {
  const p = Sync.piece(Sync.newId()); const set = localStorage.setItem; globalThis.localStorage = new Proxy(localStorage, { get: (t, k) => k === "setItem" ? () => { throw new DOMException("full", "QuotaExceededError") } : t[k] });
  p.set({ title: "T", body: "x" }); assert.equal(Sync.atRisk(), true); await Sync.round(); assert.equal((await stored(p.id)).body, "x"); assert.equal(Sync.atRisk(), false); void set;
  const q = Sync.piece(Sync.newId()); answer = () => new TypeError("offline"); q.set({ title: "Q", body: "offline" }); await Sync.round().catch(() => {}); q.close(); assert.equal(Sync.atRisk(), true, "a closed piece counts too"); answer = null; await Sync.round(true); assert.equal(Sync.atRisk(), false);
});

test("a full or blocked browser still opens pieces, and lists them", async () => {
  const id = "other_________________"; await elsewhere(id, { title: "Theirs", body: "from the phone" });
  globalThis.localStorage = globalThis.sessionStorage = new Proxy({}, { get() { throw new DOMException("no", "SecurityError") }, ownKeys() { throw new DOMException("no", "SecurityError") } });
  assert.equal(await Sync.fetchPiece(id), true); assert.equal(Sync.has(id), true); const p = Sync.piece(id); assert.equal(p.get().body, "from the phone");
  await Sync.list(); assert.deepEqual(Sync.listNow().map(p => p.title), ["Theirs"]);
  p.set({ title: "Theirs", body: "from the phone, and here" }); await Sync.round(); assert.equal((await stored(id)).body, "from the phone, and here");
});

test("when the browser fills up, a copy older than the site's is not left behind", async () => {
  const p = Sync.piece(Sync.newId()), real = localStorage; p.set({ title: "T", body: "one" }); await Sync.round();
  globalThis.localStorage = new Proxy(real, { get: (t, k) => k === "setItem" ? () => { throw new DOMException("full", "QuotaExceededError") } : t[k] });
  p.set({ title: "T", body: "one two" }); assert.match(real.getItem(`writing:piece:${p.id}`), /"one"/); await Sync.round();
  assert.equal(real.getItem(`writing:piece:${p.id}`), null); assert.equal(p.get().body, "one two");
});

test("the newest words are the ones written last, whatever the clock says", async () => {
  const p = Sync.piece(Sync.newId()), now = Date.now; p.set({ title: "T", body: "one" }); const { at } = p.get();
  Date.now = () => at - 36e5; try { p.set({ title: "T", body: "one two" }) } finally { Date.now = now } assert.ok(p.get().at > at);
});

test("a page deleted during its first save stays deleted", async () => {
  const p = Sync.piece(Sync.newId()); answer = async (path, init) => { if (init.method === "PUT") await wait(80) };
  p.set({ title: "Secret", body: "x" }); const save = Sync.round(); await wait(20); await Sync.remove(p.id); await save; await wait(120);
  assert.equal((await stored(p.id)).error, "gone"); assert.equal(Sync.has(p.id), false);
});

test("the closing save follows one that is still on its way", async () => {
  const p = Sync.piece(Sync.newId()); p.set({ title: "T", body: "one" }); await Sync.round();
  answer = async (path, init) => { if (init.method === "PUT") await wait(60) }; p.set({ title: "T", body: "one two" }); Sync.round(); await wait(20);
  p.set({ title: "T", body: "one two three" }); happens("pagehide"); assert.ok(await until(async () => (await stored(p.id)).body === "one two three", 800));
});

test("words that arrived as the tab closed and were written on elsewhere are not a second version", async () => {
  const p = Sync.piece(Sync.newId()); p.set({ title: "T", body: "one" }); await Sync.round(); p.set({ title: "T", body: "one two" });
  answer = async (path, init) => { if (init.method === "PUT") { await world.get(path, { method: "PUT", body: init.body, headers: { Origin: "http://localhost", ...init.headers } }); return new TypeError("the tab closed") } };
  await Sync.round(); answer = null; await elsewhere(p.id, { title: "T", body: "one two three" }); await Sync.round();
  assert.equal(p.get().body, "one two three"); assert.equal(hears("split").length, 0);
  p.set({ title: "T", body: "one two three, here" }); await elsewhere(p.id, { title: "T", body: "one two three, there" }); await Sync.round(); assert.equal(hears("split").length, 1);
});

test("the site's words wait while a picture is on its way into the page", async () => {
  const p = Sync.piece(Sync.newId()); p.set({ title: "T", body: "one" }); await Sync.round(); await elsewhere(p.id, { title: "T", body: "theirs" });
  let busy = true; p.busy = () => busy; happens("online"); await wait(60); assert.equal(p.get().body, "one"); busy = false; assert.ok(await until(() => p.get().body === "theirs"));
});

test("files that cannot be sent are told of, and nothing says saved until they are", async () => {
  const p = Sync.piece(Sync.newId()); answer = path => path.includes("/media/") && new Response("{}", { status: 500 });
  Sync.takeFile(png()); p.set({ title: "T", body: `![](media/${FILE})` }); assert.ok(await until(() => hears("files").length === 1)); await Sync.round(); assert.equal(hears("back").length, 0);
  answer = null; happens("online"); assert.ok(await until(() => hears("back").length === 1)); assert.equal(localStorage.getItem("writing:files"), "[]");
});

test("a file the site refuses is named once, and stays in the list for another day", async () => {
  answer = path => path.includes("/media/") && Response.json({ error: "size" }, { status: 413 }); Sync.takeFile(png()); assert.ok(await until(() => hears("refused").length));
  await wait(50); happens("online"); await wait(50); assert.deepEqual(hears("refused"), [["refused", { hash: FILE }]]); assert.equal(asked.filter(a => a.startsWith("PUT media")).length, 1); assert.equal(JSON.parse(localStorage.getItem("writing:files")).length, 2);
});

test("a picture only this browser has is sent though the list of files was lost", async () => {
  const p = Sync.piece(Sync.newId()); p.set({ title: "T", body: `![](media/${FILE})` }); await Sync.round(); png();
  await Sync.fetchPiece(p.id); assert.ok(await until(async () => (await world.get(`/write/api/media/${FILE}/poster`)).status === 200));
});

test("when the answer to Publish is lost, the site is asked before anything is said", async () => {
  const p = Sync.piece(Sync.newId()); p.set({ title: "Lost", body: "x" }); let down = false;
  answer = async (path, init) => { if (path.endsWith("/publish")) { await world.get(path, { method: "POST", body: init.body, headers: { Origin: "http://localhost", ...init.headers } }); return new TypeError("lost") } if (down) return new TypeError("away") };
  const r = await Sync.publish(p.id); assert.deepEqual([r.url, p.get().state], ["/writing/lost", "live"]);
  p.set({ title: "Lost", body: "y" }); await Sync.round(); down = true; await assert.rejects(Sync.publish(p.id), { kind: "away", unsure: true });
});

test("the last words of a tab that closed are kept, though they came after this one wrote", async () => {
  const p = Sync.piece(Sync.newId()), key = `writing:piece:${p.id}`; p.set({ title: "T", body: "one" }); const late = { ...p.get(), body: "one two", typed: p.get().typed + 5 };
  await wait(10); await Sync.round(); assert.equal(p.get().body, "one");
  events.get("storage").forEach(f => f({ key, newValue: JSON.stringify(late) })); assert.equal(p.get().body, "one two"); assert.equal(p.get().rev, 1); assert.equal(p.get().dirty, true);
  events.get("storage").forEach(f => f({ key, newValue: JSON.stringify({ ...late, body: "one", typed: 1 }) })); assert.equal(p.get().body, "one two");
});

test("a save the browser stopped halfway is done by the next one to ask", async () => {
  const { saver } = await import("../ink/ink.js"), kept = []; let changed, stops = true;
  const ed = { on: (kind, f) => { if (kind === "change") changed = f; return () => {} }, get: () => { if (stops) throw new Error("stopped"); return { title: "T", body: "last" } } };
  const s = saver(ed, { get: () => ({}), set: d => void kept.push(d.body) }); changed(ed); assert.throws(s.flush, /stopped/);
  stops = false; s.flush(); s.flush(); assert.deepEqual(kept, ["last"]);
});
