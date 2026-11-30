import { STATIC_FILES } from "./static_bundle.js";

// Hardcoded read-only upstream endpoints — syncput4.php is intentionally NEVER exposed.
const LOGIN_URL = "https://ucdevs.com/ujc/login.php";
const SYNCGET_URL = "https://ucdevs.com/ujc/syncget4.php";
const UPSTREAM_UA = "Dalvik/2.1.0";

const RE_SHA256_B64 = /^[A-Za-z0-9+/]{43}=$/;
const RE_UID_HEX = /^[0-9a-fA-F]{16,64}$/;
const RE_DIGITS = /^\d{1,16}$/;
const RE_TOKEN = /^[^\s\x00-\x1f]{1,256}$/;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
};

const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

function securityHeaders() {
  return {
    "Content-Security-Policy": CSP_HEADER,
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  };
}

function getAllowedOrigin(request, url, env) {
  const reqOrigin = request.headers.get("Origin");
  if (!reqOrigin) return null;
  if (reqOrigin === url.origin) return reqOrigin;
  const configured = typeof env.ALLOWED_ORIGIN === "string" ? env.ALLOWED_ORIGIN.trim() : "";
  if (configured && configured !== "*" && reqOrigin === configured) {
    return configured;
  }
  return false; // Cross-origin request from disallowed origin
}

function corsHeaders(allowedOrigin) {
  if (!allowedOrigin) return {};
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-App-Pass",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function jsonResponse(data, status, allowedOrigin = null) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(allowedOrigin),
      ...securityHeaders(),
    },
  });
}

function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) {
    diff |= ba[i] ^ bb[i];
  }
  return diff === 0;
}

function checkAppPass(request, env) {
  if (!env.APP_PASS) return true;
  const provided = request.headers.get("X-App-Pass") || "";
  return timingSafeEqual(provided, String(env.APP_PASS));
}

function sanitizeUpstreamContentType(rawCtype) {
  const lower = (rawCtype || "").toLowerCase();
  if (lower.includes("application/octet-stream")) {
    return "application/octet-stream";
  }
  // Never pass through text/html or arbitrary MIME types on our origin
  return "text/plain; charset=utf-8";
}

async function proxyForm(url, params, allowedOrigin) {
  const body = new URLSearchParams(params).toString();
  let upstream;
  try {
    upstream = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Accept-Encoding": "identity",
        "User-Agent": UPSTREAM_UA,
      },
      body,
    });
  } catch (err) {
    return jsonResponse(
      { error: `Failed to reach upstream server: ${err?.message || String(err)}` },
      502,
      allowedOrigin
    );
  }

  const safeCtype = sanitizeUpstreamContentType(upstream.headers.get("Content-Type"));
  const raw = await upstream.arrayBuffer();

  return new Response(raw, {
    status: upstream.status,
    headers: {
      "Content-Type": safeCtype,
      "Cache-Control": "no-store",
      ...corsHeaders(allowedOrigin),
      ...securityHeaders(),
    },
  });
}

async function handleApi(request, url, env) {
  const originCheck = getAllowedOrigin(request, url, env);
  if (originCheck === false) {
    return jsonResponse({ error: "Cross-origin requests are not allowed" }, 403);
  }

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: { ...corsHeaders(originCheck), ...securityHeaders() },
    });
  }

  if (url.pathname === "/api/health" && request.method === "GET") {
    return jsonResponse(
      {
        ok: true,
        readonly: true,
        passRequired: Boolean(env.APP_PASS),
      },
      200,
      originCheck
    );
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, originCheck);
  }

  if (!checkAppPass(request, env)) {
    return jsonResponse({ error: "Invalid or missing access passcode" }, 401, originCheck);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400, originCheck);
  }

  if (url.pathname === "/api/login") {
    const email = typeof payload?.email === "string" ? payload.email.trim().toLowerCase() : "";
    const passwordHash = typeof payload?.passwordHash === "string" ? payload.passwordHash.trim() : "";
    const uid = typeof payload?.uid === "string" ? payload.uid.trim() : "";

    if (!email || email.length > 256 || !email.includes("@") || /\s/.test(email)) {
      return jsonResponse({ error: "Valid email is required" }, 400, originCheck);
    }
    if (!RE_SHA256_B64.test(passwordHash)) {
      return jsonResponse({ error: "Invalid password hash format" }, 400, originCheck);
    }
    if (!RE_UID_HEX.test(uid)) {
      return jsonResponse({ error: "Invalid uid format" }, 400, originCheck);
    }

    return proxyForm(
      LOGIN_URL,
      {
        op: "login",
        idn1: email,
        idn2: passwordHash,
        uid,
        lang: "en",
      },
      originCheck
    );
  }

  if (url.pathname === "/api/syncget") {
    const idn1Raw = payload?.idn1;
    const idn1 =
      typeof idn1Raw === "string" || typeof idn1Raw === "number" ? String(idn1Raw).trim() : "";
    const idn2 = typeof payload?.idn2 === "string" ? payload.idn2.trim() : "";
    const uid = typeof payload?.uid === "string" ? payload.uid.trim() : "";

    if (!RE_DIGITS.test(idn1)) {
      return jsonResponse({ error: "Invalid session id" }, 400, originCheck);
    }
    if (!RE_TOKEN.test(idn2)) {
      return jsonResponse({ error: "Invalid session token" }, 400, originCheck);
    }
    if (!RE_UID_HEX.test(uid)) {
      return jsonResponse({ error: "Invalid uid format" }, 400, originCheck);
    }

    return proxyForm(SYNCGET_URL, { idn1, idn2, uid }, originCheck);
  }

  return jsonResponse({ error: "Not found" }, 404, originCheck);
}

function serveBundledStatic(url) {
  let path = url.pathname;
  if (path === "/" || path === "") path = "/index.html";
  const content = STATIC_FILES[path];
  if (content === undefined) {
    return new Response("Not found", { status: 404, headers: securityHeaders() });
  }
  const dot = path.lastIndexOf(".");
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : "";
  const mime = MIME_TYPES[ext] || "application/octet-stream";
  return new Response(content, {
    status: 200,
    headers: {
      "Content-Type": mime,
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=300",
      ...securityHeaders(),
    },
  });
}

async function serveWithSecurityHeaders(request, env) {
  const resp = await env.ASSETS.fetch(request);
  const headers = new Headers(resp.headers);
  for (const [k, v] of Object.entries(securityHeaders())) {
    headers.set(k, v);
  }
  return new Response(resp.body, {
    status: resp.status,
    statusText: resp.statusText,
    headers,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return handleApi(request, url, env);
    }
    if (env.ASSETS) {
      return serveWithSecurityHeaders(request, env);
    }
    return serveBundledStatic(url);
  },
};
