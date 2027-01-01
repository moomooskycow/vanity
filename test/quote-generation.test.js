const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");

test("only numbered regular files with a single credited quote feed the deck", (t) => {
  const root = mkdtempSync(join(tmpdir(), "vanity-quotes-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "Quotes");
  mkdirSync(dir);
  mkdirSync(join(root, "scripts"));
  const script = join(root, "scripts/generate-quotes.mjs");
  copyFileSync(require.resolve("../scripts/generate-quotes.mjs"), script);
  const put = (file, fields, body) => writeFileSync(join(dir, file), `---\n${fields}\n---\n${body}\n`);
  put("0001.md", "author: 'A. O''Neil, #2' # private comment", "First\nSecond");
  put("0002.md", 'author: "B. Writer"\nnotes: private', "One line. *[[source]]*");
  put("0003.md", "author: Duplicate", "first  SECOND");
  put("0004.md", "author: Long", "x".repeat(251));
  put("0005.md", "author:\nnotes: private", "Missing credit");
  put("0006.md", "author: # private", "No author");
  put("0007.md", "author: '  '", "Whitespace");
  put("0008.md", "author: null", "Null credit");
  put("0009.md", "author: Someone\nauthor: Other", "Ambiguous credit");
  put("0010.md", "author: Plain # private", "Plain line");
  put("0011.md", "notes: private", "Unattributed");
  put("0013.md", "author: C. Reader", "Kept line.\n\nSource: [[private/path]]");
  put("0014.md", "author: D. Reader", "A line with a [[private/path]] inside");
  put("clipping.md", "author: Uncurated", "Raw clipping");
  symlinkSync("clipping.md", join(dir, "0012.md"));
  execFileSync(process.execPath, [script, dir], { stdio: "pipe" });
  const output = readFileSync(join(root, "quotes.js"), "utf8");
  const pairs = JSON.parse(output.split("window.QUOTES = ")[1].trim().slice(0, -1));
  assert.deepEqual(pairs, [
    ["First\nSecond", "A. O'Neil, #2"],
    ["One line.", "B. Writer"],
    ["Kept line.", "C. Reader"],
    ["Plain line", "Plain"],
  ]);
});

test("no published quote carries a link into private notes", () => {
  const pairs = JSON.parse(readFileSync(require.resolve("../quotes.js"), "utf8").split("window.QUOTES = ")[1].trim().slice(0, -1));
  assert.ok(pairs.length > 400);
  assert.deepEqual(pairs.filter((pair) => /\[\[|\]\]/.test(pair.join("\n"))), []);
});
