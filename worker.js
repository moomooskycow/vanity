import manifest from "./package.json" with { type: "json" };

const CANONICAL_HOST = "phaedrus.io";
const REDIRECT_HOSTS = new Set(["www.phaedrus.io"]);

const HOME_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const CHANGELOG_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net",
  "img-src 'self' data:",
  "font-src 'self' data: https://fonts.gstatic.com",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const SECURITY_HEADERS = {
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), interest-cohort=()",
};

function cacheControlFor(pathname, status) {
  if (status >= 400) return "no-store";
  if (pathname === "/" || pathname === "/index.html" || pathname === "/changelog" || pathname === "/changelog.html") {
    return "public, max-age=300, stale-while-revalidate=86400";
  }
  if (pathname === "/llms.txt" || pathname === "/sitemap.xml" || pathname === "/robots.txt") {
    return "public, max-age=3600, stale-while-revalidate=86400";
  }
  return "public, max-age=86400, stale-while-revalidate=604800";
}

function contentTypeFor(pathname) {
  if (pathname === "/" || pathname === "/index.html" || pathname === "/changelog" || pathname === "/changelog.html") {
    return "text/html; charset=utf-8";
  }
  if (pathname === "/llms.txt" || pathname === "/robots.txt") {
    return "text/plain; charset=utf-8";
  }
  if (pathname === "/sitemap.xml") {
    return "application/xml; charset=utf-8";
  }
  if (pathname.endsWith(".js")) {
    return "application/javascript; charset=utf-8";
  }
  if (pathname === "/favicon.ico") {
    return "image/x-icon";
  }
  return null;
}

function applySecurityHeaders(headers, pathname, status) {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(key, value);
  }
  if (status < 400) {
    const isChangelog = pathname === "/changelog" || pathname === "/changelog.html";
    headers.set("Content-Security-Policy", isChangelog ? CHANGELOG_CSP : HOME_CSP);
  }
  headers.set("Cache-Control", cacheControlFor(pathname, status));
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (REDIRECT_HOSTS.has(url.hostname.toLowerCase())) {
        url.protocol = "https:";
        url.hostname = CANONICAL_HOST;
        url.port = "";
        const status = request.method === "GET" || request.method === "HEAD" ? 301 : 308;
        const headers = new Headers({
          Location: url.toString(),
          "Cache-Control": "public, max-age=3600",
        });
        for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
          headers.set(key, value);
        }
        return new Response(null, { status, headers });
      }

      if (request.method === "GET" && url.pathname === "/api/health") {
        return Response.json({
          ok: true,
          service: "vanity",
          status: "ok",
          release: env.RELEASE || "dev",
          version: manifest.version,
        }, { headers: { ...SECURITY_HEADERS, "Cache-Control": "no-store" } });
      }

      // Only the two scripts from this exact release have immutable URLs.
      // A stale HTML document can still load the original, mutable routes.
      const script = /^\/assets\/([0-9a-f]{40})\/(quotes|quote-chyron)\.js$/.exec(url.pathname);
      const versioned = script && (request.method === "GET" || request.method === "HEAD");
      if (versioned) {
        url.pathname = `/${script[2]}.js`;
        if (script[1] !== env.RELEASE) {
          const stalePage = request.headers.get("Sec-Fetch-Dest") === "script";
          return new Response(null, {
            status: stalePage ? 302 : 404,
            headers: {
              ...SECURITY_HEADERS,
              "Cache-Control": "no-store",
              ...(stalePage && { Location: url.toString() }),
            },
          });
        }
        request = new Request(url, request);
      } else if ((request.method === "GET" || request.method === "HEAD") &&
                 (request.headers.has("If-None-Match") || request.headers.has("If-Modified-Since"))) {
        // Assets also recognizes validators from older, unversioned responses.
        request = new Request(request);
        request.headers.delete("If-None-Match");
        request.headers.delete("If-Modified-Since");
      }

      const assetResponse = await env.ASSETS.fetch(request);
      const headers = new Headers(assetResponse.headers);
      if (assetResponse.status >= 200 && assetResponse.status < 300) {
        const contentType = contentTypeFor(url.pathname);
        if (contentType) headers.set("Content-Type", contentType);
      }
      applySecurityHeaders(headers, url.pathname, assetResponse.status);
      if (versioned && (assetResponse.ok || assetResponse.status === 304)) {
        headers.set("Cache-Control", "public, max-age=31536000, immutable");
      } else {
        headers.delete("ETag");
        headers.delete("Last-Modified");
      }

      return new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    } catch {
      // Preserve the existing public error boundary without disclosing details.
      return new Response(JSON.stringify({ error: "internal_error" }), {
        status: 500,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          ...SECURITY_HEADERS,
        },
      });
    }
  },
};
