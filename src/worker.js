import { STATIC_FILES } from "./static_bundle.js";

// Hardcoded read-only upstream endpoints — syncput4.php is intentionally NEVER exposed.
const LOGIN_URL = "https://ucdevs.com/ujc/login.php";
const SYNCGET_URL = "https://ucdevs.com/ujc/syncget4.php";
const UPSTREAM_UA = "Dalvik/2.1.0";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
};

function corsHeaders(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-App-Pass",
    "Access-Control-Max-Age": "86400",
  };
}

function securityHeaders() {
  return {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
}

function jsonResponse(data, status, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(env),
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

async function proxyForm(url, params, env) {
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
      env
    );
  }

  const ctype = upstream.headers.get("Content-Type") || "application/octet-stream";
  const raw = await upstream.arrayBuffer();

  return new Response(raw, {
    status: upstream.status,
    headers: {
      "Content-Type": ctype,
      "Cache-Control": "no-store",
      ...corsHeaders(env),
      ...securityHeaders(),
    },
  });
}

async function handleApi(request, url, env) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(env) });
  }

  if (url.pathname === "/api/health" && request.method === "GET") {
    return jsonResponse(
      {
        ok: true,
        readonly: true,
        passRequired: Boolean(env.APP_PASS),
      },
      200,
      env
    );
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, env);
  }

  if (!checkAppPass(request, env)) {
    return jsonResponse({ error: "Invalid or missing access passcode" }, 401, env);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400, env);
  }

  if (url.pathname === "/api/login") {
    const email = typeof payload?.email === "string" ? payload.email.trim().toLowerCase() : "";
    const passwordHash = typeof payload?.passwordHash === "string" ? payload.passwordHash.trim() : "";
    const uid = typeof payload?.uid === "string" ? payload.uid.trim() : "";

    if (!email || !passwordHash || !uid) {
      return jsonResponse({ error: "email, passwordHash, and uid are required" }, 400, env);
    }
    if (uid.length > 64 || email.length > 256 || passwordHash.length > 128) {
      return jsonResponse({ error: "Invalid parameter length" }, 400, env);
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
      env
    );
  }

  if (url.pathname === "/api/syncget") {
    const idn1 = payload?.idn1 != null ? String(payload.idn1).trim() : "";
    const idn2 = typeof payload?.idn2 === "string" ? payload.idn2.trim() : "";
    const uid = typeof payload?.uid === "string" ? payload.uid.trim() : "";

    if (!idn1 || !idn2 || !uid) {
      return jsonResponse({ error: "idn1, idn2, and uid are required" }, 400, env);
    }
    if (idn1.length > 64 || idn2.length > 256 || uid.length > 64) {
      return jsonResponse({ error: "Invalid session parameter length" }, 400, env);
    }

    return proxyForm(SYNCGET_URL, { idn1, idn2, uid }, env);
  }

  return jsonResponse({ error: "Not found" }, 404, env);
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return handleApi(request, url, env);
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return serveBundledStatic(url);
  },
};
