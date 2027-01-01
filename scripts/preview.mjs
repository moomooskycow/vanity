/* The site on this machine: this commit's public files, the Worker as it is on disk, and an empty local D1 and R2.
   node scripts/preview.mjs [port] prints its address once it answers. No Cloudflare account is needed or used. */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { publicArtifact } from "./deploy.mjs";

const root = fileURLToPath(new URL("../", import.meta.url)), port = process.argv[2] || "8787", origin = `http://localhost:${port}`;
const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const home = mkdtempSync(join(tmpdir(), "vanity-preview-")), wrangler = join(root, "node_modules/wrangler/bin/wrangler.js");
process.on("exit", () => rmSync(home, { recursive: true, force: true }));

for (const [path, bytes] of publicArtifact(revision)) {
  mkdirSync(dirname(join(home, "public", path)), { recursive: true });
  writeFileSync(join(home, "public", path), bytes);
}

/* Without routes, or wrangler tells the Worker that it is phaedrus.io and WRITE_DEV rightly does nothing. */
const { routes, account_id, $schema, ...config } = JSON.parse(readFileSync(join(root, "wrangler.jsonc"), "utf8"));
config.main = join(root, "worker.js");
config.assets.directory = join(home, "public");
config.d1_databases[0].migrations_dir = join(root, "writing/migrations");
config.vars = { RELEASE: revision, WRITE_DEV: "1" };
writeFileSync(join(home, "wrangler.json"), JSON.stringify(config));

const { CLOUDFLARE_API_TOKEN, ...env } = process.env, options = { cwd: root, env: { ...env, CI: "1" } };
const args = ["--config", join(home, "wrangler.json"), "--local", "--persist-to", join(home, "state")];
execFileSync(process.execPath, [wrangler, "d1", "migrations", "apply", "WORDS", ...args], { ...options, stdio: ["ignore", "ignore", "inherit"] });
const server = spawn(process.execPath, [wrangler, "dev", ...args, "--port", port], { ...options, stdio: ["ignore", "inherit", "inherit"] });
server.on("exit", code => process.exit(code ?? 1));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill("SIGTERM"));

while (!await fetch(`${origin}/api/health`).then(r => r.ok, () => false)) await delay(200);
console.log(`Ready: ${origin}/ and ${origin}/write`);
