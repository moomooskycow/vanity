const assert = require("node:assert/strict");
const { createHmac, createSign, generateKeyPairSync } = require("node:crypto");
const test = require("node:test");
const { site } = require("./writing-standins.js");

const good = generateKeyPairSync("rsa", { modulusLength: 2048 }), other = generateKeyPairSync("rsa", { modulusLength: 2048 });
const b64 = x => Buffer.from(typeof x === "string" ? x : JSON.stringify(x)).toString("base64url");
const jwk = (pair, kid) => ({ ...pair.publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" });
const now = () => Math.floor(Date.now() / 1000);

/* Each test has its own team, because keys are remembered for each team. */
let teams = 0;
const settings = () => ({ ACCESS_TEAM: `example-${++teams}`, ACCESS_AUD: "example-audience", ACCESS_EMAIL: "author@example.com" });
const claims = (env, more) => ({ aud: [env.ACCESS_AUD], email: env.ACCESS_EMAIL, iss: `https://${env.ACCESS_TEAM}.cloudflareaccess.com`, iat: now(), nbf: now(), exp: now() + 600, sub: "example", ...more });
function sign(payload, { header = {}, pair = good } = {}) {
  const said = `${b64({ alg: "RS256", kid: "one", typ: "JWT", ...header })}.${b64(payload)}`;
  return `${said}.${createSign("RSA-SHA256").update(said).sign(pair.privateKey).toString("base64url")}`;
}

/* The worker outside localhost, with stood-in certs. ask(token) gives the status of /write. */
async function door(t, env, certs = () => Response.json({ keys: [jwk(good, "one")] })) {
  const { default: worker } = await import("../worker.js"), { env: rest } = await site({ WRITE_DEV: undefined }), asked = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { asked.push(String(url)); return certs(asked.length, init) });
  const ask = async (token, path = "/write", init = {}) => {
    const headers = { ...init.headers, ...(token !== undefined && { "Cf-Access-Jwt-Assertion": token }) };
    const answer = await worker.fetch(new Request(`https://phaedrus.io${path}`, { ...init, headers }), { ...rest, ...env });
    assert.equal(answer.headers.get("cache-control"), "no-store");
    assert.equal(answer.headers.get("x-robots-tag"), "noindex");
    if (answer.status === 403) assert.deepEqual(await answer.json(), { error: "forbidden" });
    return answer.status;
  };
  return { ask, asked };
}

test("a good token opens the editor, and the keys are fetched once", async t => {
  const env = settings(), { ask, asked } = await door(t, env);
  assert.equal(await ask(sign(claims(env))), 200);
  assert.equal(await ask(sign(claims(env, { aud: env.ACCESS_AUD, email: "Author@Example.com" })), "/write/api/pieces"), 200);
  assert.deepEqual(asked, [`https://${env.ACCESS_TEAM}.cloudflareaccess.com/cdn-cgi/access/certs`]);
});

test("every wrong token is refused", async t => {
  const env = settings(), { ask } = await door(t, env), right = claims(env), token = sign(right), [head, body, signature] = token.split(".");
  assert.equal(await ask(token), 200);
  const pem = good.publicKey.export({ type: "spki", format: "pem" });
  const hmac = header => { const said = `${b64(header)}.${body}`; return `${said}.${createHmac("sha256", pem).update(said).digest("base64url")}` };
  const { exp, ...noExp } = right, { nbf, ...noNbf } = right, { email, ...noEmail } = right, { aud, ...noAud } = right;
  const wrong = {
    missing: undefined, empty: "", words: "hello", "two parts": `${head}.${body}`, "four parts": `${token}.x`, "not base64": `${head}.${body}.***`, "not JSON": `${b64("{")}.${body}.${signature}`,
    "no signature": `${head}.${body}.`, "somebody else's key": sign(right, { pair: other }),
    "changed claims": `${head}.${b64({ ...right, sub: "another" })}.${signature}`,
    "alg none, unsigned": `${b64({ alg: "none", kid: "one" })}.${body}.`, "alg none, signed": sign(right, { header: { alg: "none" } }),
    "HS256 with the public key as secret": hmac({ alg: "HS256", kid: "one" }), "HMAC that claims RS256": hmac({ alg: "RS256", kid: "one" }),
    "RS512": sign(right, { header: { alg: "RS512" } }), "no kid": sign(right, { header: { kid: undefined } }),
    "wrong aud": sign({ ...right, aud: ["another"] }), "no aud": sign(noAud), "aud that contains it": sign({ ...right, aud: `${env.ACCESS_AUD}-2` }),
    "wrong iss": sign({ ...right, iss: "https://another.cloudflareaccess.com" }), "iss with a slash": sign({ ...right, iss: `${right.iss}/` }),
    "wrong email": sign({ ...right, email: "visitor@example.com" }), "no email": sign(noEmail), "email list": sign({ ...right, email: [env.ACCESS_EMAIL] }),
    expired: sign({ ...right, exp: now() - 1 }), "no exp": sign(noExp), "exp in words": sign({ ...right, exp: "9999999999" }),
    "not yet valid": sign({ ...right, nbf: now() + 120 }), "no nbf": sign(noNbf),
  };
  for (const [name, bad] of Object.entries(wrong)) {
    assert.equal(await ask(bad), 403, name);
    assert.equal(await ask(bad, "/write/api/pieces"), 403, name);
  }
});

test("identity comes from nothing but the token", async t => {
  const env = settings(), { ask } = await door(t, env);
  assert.equal(await ask(undefined, "/write", { headers: { "Cf-Access-Authenticated-User-Email": env.ACCESS_EMAIL, Cookie: `CF_Authorization=${sign(claims(env))}` } }), 403);
});

test("an unknown key is looked up once more, and not for every bad token", async t => {
  const env = settings(), keys = [jwk(good, "one")], { ask, asked } = await door(t, env, () => Response.json({ keys }));
  const next = () => sign(claims(env), { pair: other, header: { kid: "two" } });
  assert.equal(await ask(next()), 403);
  assert.equal(asked.length, 1, "keys fetched for this very request are not fetched again");
  keys.push(jwk(other, "two"));
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 20e3 });
  assert.equal(await ask(next()), 200, "a new key is found");
  assert.equal(asked.length, 2);
  for (let i = 0; i < 5; i++) assert.equal(await ask(sign(claims(env), { header: { kid: `made-up-${i}` } })), 403);
  assert.equal(asked.length, 2);
  t.mock.timers.setTime(Date.now() + 61 * 60e3);
  keys.shift();
  assert.equal(await ask(sign(claims(env))), 403, "a withdrawn key stops working within the hour");
  assert.equal(asked.length, 3);
});

test("no keys, no entry", async t => {
  const down = {
    unreachable: () => { throw new TypeError("network") }, "an error": () => new Response("", { status: 503 }), "a redirect": () => new Response(null, { status: 302, headers: { Location: "https://example.com/" } }),
    "not JSON": () => new Response("<html>"), empty: () => Response.json({ keys: [] }), "another shape": () => Response.json({}),
  };
  for (const [name, certs] of Object.entries(down)) await t.test(name, async t => {
    const env = settings(), { ask } = await door(t, env, certs);
    assert.equal(await ask(sign(claims(env))), 403);
  });
});

test("a fault at the certs address does not last", async t => {
  const env = settings(), { ask } = await door(t, env, n => n === 1 ? new Response("", { status: 503 }) : Response.json({ keys: [jwk(good, "one")] }));
  assert.equal(await ask(sign(claims(env))), 403);
  assert.equal(await ask(sign(claims(env))), 200);
});

test("a missing setting closes the door, even to a token that matches the gap", async t => {
  for (const name of ["ACCESS_TEAM", "ACCESS_AUD", "ACCESS_EMAIL"]) for (const value of [undefined, ""]) {
    const env = { ...settings(), [name]: value }, { ask, asked } = await door(t, env);
    const token = sign(claims(env, { aud: [value ?? "undefined", value], email: value ?? "undefined" }));
    assert.equal(await ask(token), 403, name);
    assert.equal(asked.length, 0);
    t.mock.restoreAll();
  }
  const env = { ...settings(), ACCESS_TEAM: "example.com/#" }, { ask, asked } = await door(t, env);
  assert.equal(await ask(sign(claims(env))), 403);
  assert.equal(asked.length, 0);
});

test("WRITE_DEV works on this machine and nowhere else", async () => {
  const { default: worker } = await import("../worker.js"), { env } = await site();
  const at = async (url, more, headers) => (await worker.fetch(new Request(url, { headers }), { ...env, ...more })).status;
  for (const url of ["http://localhost:8787/write", "http://127.0.0.1/write"]) assert.equal(await at(url), 200, url);
  for (const url of ["https://phaedrus.io/write", "https://localhost.example.com/write", "https://example.com/write", "https://phaedrus.io/write?host=localhost", "http://127.0.0.10/write"]) {
    assert.equal(await at(url, {}, { "X-Forwarded-Host": "localhost" }), 403, url);
  }
  for (const value of [undefined, "", "0", "true"]) assert.equal(await at("http://localhost/write", { WRITE_DEV: value }), 403);
});

test("a signed-in browser cannot be made to write by another site", async t => {
  const env = settings(), { ask } = await door(t, env), token = sign(claims(env)), path = `/write/api/pieces/${"a".repeat(22)}`;
  const put = headers => ask(token, path, { method: "PUT", headers, body: JSON.stringify({ title: "", body: "", base: 0 }) });
  for (const headers of [{}, { "x-write": "1" }, { Origin: "https://phaedrus.io" }, { Origin: "https://example.com", "x-write": "1" }, { Origin: "null", "x-write": "1" }, { Origin: "http://phaedrus.io", "x-write": "1" }, { Origin: "https://phaedrus.io", "x-write": "0" }]) {
    assert.equal(await put(headers), 403, JSON.stringify(headers));
  }
  assert.equal(await put({ Origin: "https://phaedrus.io", "x-write": "1" }), 200);
  for (const method of ["POST", "DELETE", "PATCH", "OPTIONS"]) assert.equal(await ask(token, path, { method }), 403, method);
});
