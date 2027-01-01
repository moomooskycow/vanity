/* Who may write. Cloudflare Access signs a token for each request it lets through; without a good one, nobody is let in. */
const HOUR = 3600e3;
const cached = new Map();                                                      // team -> {keys: Map(kid -> CryptoKey), at}

const bytes = s => {
  if (!/^[\w-]+$/.test(s)) throw new Error("not base64url");
  return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
};
const json = s => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes(s)));

async function fetchKeys(team) {
  const answer = await fetch(`https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`, {
    redirect: "manual", signal: AbortSignal.timeout(5000),
  });
  if (!answer.ok) throw new Error("no certs");
  const keys = new Map();
  for (const { kid, kty, n, e } of (await answer.json()).keys) {
    if (kid && kty === "RSA") {
      keys.set(kid, await crypto.subtle.importKey("jwk", { kty, n, e }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]));
    }
  }
  const got = { keys, at: Date.now() };
  cached.set(team, got);
  return got;
}

async function keyFor(team, kid) {
  let have = cached.get(team), fresh = false;
  if (!have || Date.now() - have.at > HOUR) { have = await fetchKeys(team); fresh = true }
  /* Keys rotate, so an unknown one is worth one more look, but not one for every bad token. */
  if (!have.keys.has(kid) && !fresh && Date.now() - have.at > 10e3) have = await fetchKeys(team);
  return have.keys.get(kid);
}

export async function mayWrite(request, env) {
  if (env.WRITE_DEV === "1" && /^(localhost|127\.0\.0\.1)$/.test(new URL(request.url).hostname)) return true;
  const { ACCESS_TEAM: team, ACCESS_AUD: aud, ACCESS_EMAIL: email } = env;
  if (!team || !aud || !email || !/^[a-z0-9-]+$/i.test(team)) return false;
  try {
    const [head, body, signature, extra] = (request.headers.get("Cf-Access-Jwt-Assertion") || "").split(".");
    if (!head || !body || !signature || extra !== undefined) return false;
    const { alg, kid } = json(head);
    if (alg !== "RS256" || typeof kid !== "string") return false;               // never let a token choose how it is checked
    const key = await keyFor(team, kid);
    if (!key || !await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, bytes(signature), new TextEncoder().encode(`${head}.${body}`))) return false;
    const claims = json(body), now = Date.now() / 1000;
    return claims.iss === `https://${team}.cloudflareaccess.com`
      && [claims.aud].flat().includes(aud)
      && typeof claims.exp === "number" && claims.exp > now
      && typeof claims.nbf === "number" && claims.nbf <= now + 30               // the two clocks may differ a little
      && typeof claims.email === "string" && claims.email.toLowerCase() === email.toLowerCase();
  } catch {
    return false;
  }
}
