const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");

const file = join(__dirname, "../ink/markdown.js");
const load = () => import("../ink/markdown.js");

test("markdown.js runs without a browser", () => {
  assert.doesNotMatch(readFileSync(file, "utf8"), /\b(?:window|document|navigator|localStorage)\.|^import /m);
});

test("Markdown the editor writes reads back as the same document", async () => {
  const { parse, write } = await load();
  const cases = ["Plain text.", "## A heading", "### Smaller **bold** one", "> quote\n>\n> two", "- a\n- b\n  - c\n  - d\n\n    more\n- e", "1. a\n2. b", "3. x\n4. y", "- a\n\n* b", "---", "```js\nlet a = `1`;\n\n  x\n```", "````\n```\n````",
    "**bold** and *it* and `co*de` and ==hot== and [l*in*k](https://a.b/c_(d))", "***both***", "*a***b**", "**a *b*** c", "a\\\nb", "\\# not", "1\\. not", "\\- not", "snake_case and \\_edge\\_", "2 \\* 3",
    '![Cap *x*](media/abc){.wide .loop alt="say \\"hi\\" \\\\ ok"}', "![](media/abc){.full}", "![only]()", "<https://x.y/z>", "> - in quote\n> - two", "wow\\![l](https://a.b)", "a ==**b** c==", "[**x** y](mailto:a@b.co)", "``a`b``", "`` `a ``"];
  for (const c of cases) {
    assert.equal(write(parse(c)), c);
    assert.deepEqual(parse(write(parse(c))), parse(c));
  }
});

test("any document survives the trip, whatever its letters look like", async () => {
  const { parse, write, plainText } = await load();
  let seed = 11;
  const upTo = n => (seed = (seed * 48271) % 2147483647) % n, pick = a => a[upTo(a.length)], many = (n, f) => Array.from({ length: n }, f);
  const bits = ["a", "b ", " c", "*", "**", "_", "__", "==", "=", "`", "``", "[", "](", "](", "(", ")", "!", "\\", "<https://", "#", "- ", "1. ", "> ", "---", "é", "word", ".", " ", "https://q.co", "{", "}", '"', "~~~", "&amp;"];
  const letters = () => many(1 + upTo(5), () => pick(bits)).join("");
  /* As ProseMirror keeps it: neighbours with the same marks are one piece of text. */
  const joined = nodes => nodes.reduce((out, n) => { const last = out.at(-1); if (last?.text && n.text && JSON.stringify(last.marks) === JSON.stringify(n.marks)) last.text += n.text; else out.push(n); return out }, []);
  const inline = plain => joined(many(upTo(5), () => {
    if (!plain && upTo(9) === 0) return { type: "br" };
    const marks = [];
    if (upTo(7) === 0) marks.push({ type: "link", attrs: { href: pick(["https://a.b", "https://a.b/x_(y)", "mailto:q@w.e"]) } });
    for (const [type, n] of [["mark", 6], ["strong", 4], ["em", 4], ["code", 8]]) if (upTo(n) === 0) marks.push({ type });
    return { type: "text", text: letters(), ...(marks.length && { marks }) };
  }));
  const p = () => ({ type: "p", content: inline() });
  const list = depth => ({ type: pick(["ul", "ol"]), content: many(1 + upTo(3), () => ({ type: "li", content: [p(), ...(upTo(3) ? [] : [p()]), ...(depth < 2 && !upTo(3) ? [list(depth + 1)] : [])] })) });
  const block = () => pick([p, p, p, () => ({ type: "h", attrs: { level: 2 + upTo(2) }, content: inline(true) }), () => ({ type: "quote", content: [p(), ...(upTo(2) ? [p()] : [])] }), () => list(0), () => ({ type: "hr" }),
    () => ({ type: "pre", attrs: { lang: "" }, content: [{ type: "text", text: `x\n${letters()}\n\ny` }] }), () => ({ type: "media", attrs: { src: "media/x", size: pick([null, "wide"]), alt: letters() }, content: inline(true) })])();
  const words = nodes => nodes.map(plainText).join("|").replace(/[\s|]+/g, "");
  for (let i = 0; i < 4000; i++) {
    const doc = many(1 + upTo(4), block), once = write(doc), back = parse(once);
    assert.equal(write(back), once);
    assert.equal(words(back), words(doc), once);
  }
});

test("a figure is settled from its attributes and its file's facts", async () => {
  const { parse, hashes, settle, dressing, words, minutes, okHref } = await load();
  const hash = "0123456789abcdef01234567", body = `One two.\n\n![A caption](media/${hash}){.wide}\n\n![](media/${hash})\n\n![](https://example.com/x.png)`;
  assert.deepEqual(hashes(body), [hash]);
  assert.equal(words(body), 2);
  assert.equal(minutes(body), 1);
  const facts = { w: 1000, h: 500, type: "image/png", tone: "ink", how: "dark", g: [255, 255, 255], i: [0, 0, 0], mask: true };
  const s = settle(parse(body)[1].attrs, facts);
  assert.deepEqual([s.kind, s.tone, s.size], ["image", "ink", "wide"]);
  assert.deepEqual(dressing(s), { data: { size: "wide", tone: "ink", kind: "image" }, vars: { "--w": 1000, "--h": 500, "--r": "2.0000" } });
  assert.equal(settle({ src: "", mode: null }, { w: 640, h: 360, type: "video/mp4", dur: 4, sound: false }).kind, "loop");
  assert.equal(settle({ src: "" }, null).kind, "missing");
  assert.equal(okHref("javascript:alert(1)"), false);
  assert.equal(okHref("//evil.example"), false);
});
