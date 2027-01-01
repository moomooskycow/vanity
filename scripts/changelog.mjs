import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const escape = (value) => value.replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

const day = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

// Each "## Name (date)" is an entry. Under it, plain paragraphs, and whatever
// release-please adds: bullets, smaller headings and GitHub links.
// Escape first; raw HTML and non-GitHub URLs remain inert text.
export function notesHtml(markdown) {
  const line = (text) => escape(text).replace(
    /\[([^\]]+)\]\((https:\/\/github\.com\/moomooskycow\/vanity\/[A-Za-z0-9_./%#?=&;-]+)\)/g,
    '<a href="$2">$1</a>',
  ).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  return markdown.split(/^(?=## )/m).slice(1).map((entry) => {
    const [heading, ...rest] = entry.trim().split("\n");
    const [, name, date] = /^## (.*?)(?: \((\d{4}-\d\d-\d\d)\))?$/.exec(heading);
    const body = rest.filter(Boolean).map((text) => text.startsWith("### ") ? `<h3>${line(text.slice(4))}</h3>` : `<p>${line(text.replace(/^\* /, ""))}</p>`).join("");
    return `<li>${date ? `<time datetime="${date}">${day(date)}</time>` : "<span></span>"}<div><h2>${line(name)}</h2>${body}</div></li>`;
  }).join("\n");
}

export function changelog(revision) {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error("A full Git revision is required");
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const read = (path) => git("show", `${revision}:${path}`);
  const version = JSON.parse(read("package.json")).version;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("A generated SemVer is required");
  return Buffer.from(read("changelog.html").replaceAll('"/ink/', `"/assets/${revision}/ink/`)
    .replace("<!-- release -->", `Version ${version}, built from <a href="https://github.com/moomooskycow/vanity/commit/${revision}"><code>${revision.slice(0, 7)}</code></a>.`)
    .replace("<!-- notes -->", () => notesHtml(read("CHANGELOG.md"))));
}

// The page's frame comes from writing/pages.js. After changing it there: node scripts/changelog.mjs
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { changelog: frame } = await import("../writing/pages.js");
  writeFileSync(new URL("../changelog.html", import.meta.url), frame({ assets: "/ink", origin: "https://phaedrus.io" }));
}
