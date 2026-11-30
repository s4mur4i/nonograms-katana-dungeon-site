#!/usr/bin/env python3
"""Zero-dependency Cloudflare Worker deployer for Nonograms Katana Dungeon Map.

Bundles ./public/* into an in-memory static_bundle.js ES module alongside
src/worker.js and uploads both via Cloudflare's Workers REST API.

Authentication (checked in .env, ../nonograms-tools/.env, and OS environment):
  - Recommended: CLOUDFLARE_API_TOKEN (scoped token with Workers Scripts: Edit)
  - Alternative: CLOUDFLARE_API_KEY (Global API Key) + CLOUDFLARE_EMAIL

Usage:
  python scripts/deploy.py               # Deploy Worker and enable workers.dev
  python scripts/deploy.py --check       # Verify credentials & account only
  python scripts/deploy.py --name my-map # Override Worker script name
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = REPO_ROOT / "src"
PUBLIC_DIR = REPO_ROOT / "public"
DEFAULT_WORKER_NAME = "nonograms-katana-dungeon-map"
CF_API_BASE = "https://api.cloudflare.com/client/v4"


def load_dotenv(path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    if not path.is_file():
        return out
    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        if v:
            out[k] = v
    return out


def resolve_env() -> dict[str, str]:
    merged: dict[str, str] = {}
    # Lowest precedence: sibling nonograms-tools/.env, then local .env, then process env
    for candidate in (REPO_ROOT.parent / "nonograms-tools" / ".env", REPO_ROOT / ".env"):
        merged.update(load_dotenv(candidate))
    for k in (
        "CLOUDFLARE_API_TOKEN",
        "CLOUDFLARE_API_KEY",
        "CLOUDFLARE_EMAIL",
        "CLOUDFLARE_ACCOUNT_ID",
        "APP_PASS",
        "ALLOWED_ORIGIN",
    ):
        val = os.environ.get(k, "").strip()
        if val:
            merged[k] = val
    return merged


def build_auth_headers(env: dict[str, str]) -> tuple[dict[str, str], str]:
    token = env.get("CLOUDFLARE_API_TOKEN", "").strip()
    if token:
        if token.startswith("cfk_"):
            raise RuntimeError(
                "CLOUDFLARE_API_TOKEN starts with 'cfk_', which is a Cloudflare Global API Key "
                "(not an API Token). Either set CLOUDFLARE_API_KEY + CLOUDFLARE_EMAIL, or create "
                "a scoped API Token (cfut_...) with 'Workers Scripts: Edit' permission."
            )
        return {"Authorization": f"Bearer {token}"}, "API Token"

    api_key = env.get("CLOUDFLARE_API_KEY", "").strip()
    email = env.get("CLOUDFLARE_EMAIL", "").strip()
    if api_key and email:
        return {"X-Auth-Key": api_key, "X-Auth-Email": email}, f"Global API Key ({email})"

    if api_key and not email:
        raise RuntimeError(
            "Found CLOUDFLARE_API_KEY (Global API Key), but CLOUDFLARE_EMAIL is missing.\n"
            "Add CLOUDFLARE_EMAIL=your-cloudflare-email@example.com to .env, OR create a scoped\n"
            "Workers API Token in Cloudflare Dashboard -> My Profile -> API Tokens and set CLOUDFLARE_API_TOKEN."
        )

    raise RuntimeError(
        "No Cloudflare credentials found. Set CLOUDFLARE_API_TOKEN (recommended) or "
        "CLOUDFLARE_API_KEY + CLOUDFLARE_EMAIL in .env or your environment."
    )


def cf_request(
    method: str,
    path: str,
    auth_headers: dict[str, str],
    body: bytes | None = None,
    content_type: str = "application/json",
) -> dict:
    headers = dict(auth_headers)
    if content_type:
        headers["Content-Type"] = content_type
    req = urllib.request.Request(
        f"{CF_API_BASE}{path}",
        data=body,
        headers=headers,
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw) if raw else {"success": True}
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw)
            errs = parsed.get("errors") or []
            msg = "; ".join(f"{e.get('code')}: {e.get('message')}" for e in errs) or raw
        except Exception:
            msg = raw or str(exc.reason)
        raise RuntimeError(f"Cloudflare API {method} {path} failed (HTTP {exc.code}): {msg}") from exc


def build_static_bundle() -> str:
    files: dict[str, str] = {}
    for p in sorted(PUBLIC_DIR.rglob("*")):
        if not p.is_file():
            continue
        rel = "/" + p.relative_to(PUBLIC_DIR).as_posix()
        files[rel] = p.read_text(encoding="utf-8")
    if "/index.html" not in files:
        raise RuntimeError(f"Missing {PUBLIC_DIR / 'index.html'}")
    return "// Auto-generated during deploy.py\nexport const STATIC_FILES = " + json.dumps(files) + ";\n"


def encode_multipart(parts: list[tuple[str, str | None, str, bytes]]) -> tuple[bytes, str]:
    """Encode multipart/form-data. Each part is (field_name, filename, content_type, data)."""
    boundary = f"----NKWorkerBoundary{uuid.uuid4().hex}"
    chunks: list[bytes] = []
    for name, filename, ctype, data in parts:
        chunks.append(f"--{boundary}\r\n".encode("ascii"))
        disp = f'Content-Disposition: form-data; name="{name}"'
        if filename:
            disp += f'; filename="{filename}"'
        chunks.append(f"{disp}\r\n".encode("utf-8"))
        chunks.append(f"Content-Type: {ctype}\r\n\r\n".encode("ascii"))
        chunks.append(data)
        chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("ascii"))
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


def main() -> int:
    ap = argparse.ArgumentParser(description="Deploy Nonograms Katana Dungeon Map Worker to Cloudflare.")
    ap.add_argument("--name", default=DEFAULT_WORKER_NAME, help=f"Worker name (default: {DEFAULT_WORKER_NAME})")
    ap.add_argument("--subdomain", default=None, help="Register this workers.dev subdomain if none exists yet")
    ap.add_argument("--check", action="store_true", help="Only verify credentials and print account info")
    ap.add_argument("--pass", dest="app_pass", default=None, help="Optional APP_PASS secret to gate API endpoints")
    args = ap.parse_args()

    try:
        env = resolve_env()
        auth_headers, auth_mode = build_auth_headers(env)
        print(f"Auth mode: {auth_mode}")

        account_id = env.get("CLOUDFLARE_ACCOUNT_ID", "").strip()
        if not account_id:
            accts = cf_request("GET", "/accounts", auth_headers)
            results = accts.get("result") or []
            if not results:
                raise RuntimeError("No Cloudflare accounts returned for these credentials.")
            account_id = results[0]["id"]
            print(f"Account: {results[0].get('name', account_id)} ({account_id})")
        else:
            print(f"Account ID: {account_id}")

        subdomain = ""
        try:
            sub_resp = cf_request("GET", f"/accounts/{account_id}/workers/subdomain", auth_headers)
            subdomain = (sub_resp.get("result") or {}).get("subdomain", "")
        except RuntimeError as exc:
            if "10007" not in str(exc) and "HTTP 404" not in str(exc):
                raise

        if not subdomain and args.subdomain:
            print(f"Registering workers.dev subdomain '{args.subdomain}'...")
            reg_resp = cf_request(
                "PUT",
                f"/accounts/{account_id}/workers/subdomain",
                auth_headers,
                body=json.dumps({"subdomain": args.subdomain}).encode("utf-8"),
            )
            subdomain = (reg_resp.get("result") or {}).get("subdomain", args.subdomain)

        if subdomain:
            print(f"Workers subdomain: {subdomain}.workers.dev")
        else:
            print("Workers subdomain: (not configured yet — pass --subdomain <name> or open Workers & Pages in Cloudflare Dashboard)")

        if args.check:
            print("Credential check OK.")
            return 0

        worker_src = (SRC_DIR / "worker.js").read_bytes()
        bundle_src = build_static_bundle().encode("utf-8")

        bindings: list[dict[str, str]] = []
        allowed_origin = env.get("ALLOWED_ORIGIN", "").strip()
        if allowed_origin:
            bindings.append({"type": "plain_text", "name": "ALLOWED_ORIGIN", "text": allowed_origin})
        secret_pass = args.app_pass if args.app_pass is not None else env.get("APP_PASS", "").strip()
        if secret_pass:
            bindings.append({"type": "secret_text", "name": "APP_PASS", "text": secret_pass})

        metadata = {
            "main_module": "worker.js",
            "compatibility_date": "2025-01-01",
            "bindings": bindings,
        }

        body, ctype = encode_multipart([
            ("metadata", None, "application/json", json.dumps(metadata).encode("utf-8")),
            ("worker.js", "worker.js", "application/javascript+module", worker_src),
            ("static_bundle.js", "static_bundle.js", "application/javascript+module", bundle_src),
        ])

        print(f"Uploading Worker '{args.name}' ({len(worker_src) + len(bundle_src):,} bytes)...")
        cf_request(
            "PUT",
            f"/accounts/{account_id}/workers/scripts/{args.name}",
            auth_headers,
            body=body,
            content_type=ctype,
        )

        # Enable workers.dev route
        try:
            cf_request(
                "POST",
                f"/accounts/{account_id}/workers/scripts/{args.name}/subdomain",
                auth_headers,
                body=json.dumps({"enabled": True}).encode("utf-8"),
            )
        except RuntimeError as exc:
            print(f"Warning: could not auto-enable workers.dev subdomain route: {exc}")

        if subdomain:
            print(f"\nDeployed successfully: https://{args.name}.{subdomain}.workers.dev/")
        else:
            print(f"\nDeployed Worker '{args.name}' successfully.")
        return 0
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
