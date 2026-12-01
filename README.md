# Nonograms Katana — Web Dungeon Map

A lightweight, **read-only**, browser-based live dungeon minimap viewer for **Nonograms Katana**, powered by a stateless Cloudflare Worker and client-side `guild.dat` binary decoding.

## Features

- **Browser Sign-In & Local Session:** Sign in once with your Nonograms Katana account; the session token (`idn1`, `idn2`, `uid`) is stored only in your browser's `localStorage` (your password is hashed locally with SHA-256 and never saved or logged).
- **Strictly Read-Only Cloud Sync:** Only proxies `login.php` and `syncget4.php` — `syncput4.php` is never called or exposed, so your cloud save can never be modified.
- **Full Dungeon Visibility:**
  - Unexplored rooms, corridors, doors, locked gates, stairs/exits, and **secret walls**.
  - **Pre-rolled chest & crate loot names**, hidden traps, shrines/levers, portals, enemies, bosses, NPCs, and Hero stats (HP / EN / MP).
  - **Smart Room Filtering & Routing:** Flood-fills rooms and computes a weighted Steiner-tree backbone to highlight **Target** rooms, **Pass-Through** rooms, and **Empty / Skip (`✕`)** rooms you don't need to visit.
  - **Live Auto-Refresh:** Optional 15s / 30s / 60s refresh timer that preserves your current camera pan/zoom while you play.
  - **Mobile & Desktop Ready:** Touch drag pan, 2-finger pinch zoom, tap-to-inspect tile toast, and collapsible sidebar drawer on phone screens.
  - **Offline Mode:** Drag and drop or select a local `guild.dat` file directly in the browser without signing in.

## Architecture

```text
Browser (public/)                     Cloudflare Worker (src/worker.js)         ucdevs.com
─────────────────                     ─────────────────────────────────         ──────────
1. SHA-256(salt + password)  ──POST /api/login──▶  Adds User-Agent: Dalvik  ──▶ login.php
2. Saves session token in                          Stateless proxy (0 storage)
   browser localStorage
3. Requests cloud save       ──POST /api/syncget▶  Adds User-Agent: Dalvik  ──▶ syncget4.php
4. XOR-decodes + gunzips +                         (syncput4.php NEVER exposed)
   parses guild.dat locally
   and renders HTML5 Canvas
```

### Why a Cloudflare Worker?

Browsers cannot directly call `https://ucdevs.com/ujc/syncget4.php` from a static GitHub Pages site because `ucdevs.com` requires `User-Agent: Dalvik/2.1.0` (a browser-forbidden header) and does not emit CORS headers. A free-tier Cloudflare Worker (100,000 requests/day) serves both the static UI and the two read-only proxy endpoints on the same origin.

## Local Generation (Python CLI)

Prefer not to use the hosted site? [`local/dungeon_map.py`](local/dungeon_map.py) does the same read-only sync and decode on your own machine and writes a self-contained HTML map you open in any browser. It talks to `ucdevs.com` directly, so no Worker is involved.

### Requirements

- **Python 3.9+**
- **No third-party packages.** The script uses only the standard library, so there is nothing to `pip install`.
- A modern browser to view the generated HTML map.
- A Nonograms Katana account with cloud sync enabled (not needed for `--file` mode).

### Usage

Run from the repository root:

```bash
python local/dungeon_map.py --login        # sign in once; caches session token in local/private/
python local/dungeon_map.py                # read-only sync, write map, open it in the browser
python local/dungeon_map.py --watch 15     # re-sync and regenerate the map every 15s
python local/dungeon_map.py --file guild.dat   # render an offline guild.dat (no sign-in)
```

Other flags:

- `--out PATH` — output HTML path (default `local/private/dungeon_map.html`)
- `--no-open` — don't open the browser automatically
- `--dump-json PATH` — also write the parsed dungeon as JSON
- `--debug` — save the gunzipped guild body to `local/private/last_guild_gunzip.bin`

To skip the login prompt, copy `local/.env.example` to `local/.env` and fill in `NK_EMAIL` / `NK_PASSWORD`. This file is separate from the repo-root `.env` that holds Cloudflare credentials.

All local state (session token, last downloaded `guild.dat`, generated map) is written to `local/private/`, which is gitignored. Like the Worker, the script only calls `login.php` and `syncget4.php` and never `syncput4.php`.

## Deployment

### Automatic Deploy (GitHub Actions)

Every push to `main` touching `public/`, `src/`, `scripts/deploy.py`, or `wrangler.toml` automatically deploys the Worker via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) (also triggerable manually via **Actions → Deploy Cloudflare Worker → Run workflow**).

Required repository secret:
- `CLOUDFLARE_API_TOKEN` — Scoped Cloudflare API token (`Workers Scripts: Edit`)

Optional repository secrets:
- `CLOUDFLARE_ACCOUNT_ID` — Cloudflare Account ID (auto-detected if omitted)
- `APP_PASS` — Optional shared passcode to gate `/api/login` and `/api/syncget`

### Option 1: Zero-Dependency Python Deploy (no Node.js required)

1. Copy `.env.example` to `.env` (never commit `.env`) and add your Cloudflare credentials:
   - **Recommended:** Create a scoped API Token in Cloudflare Dashboard → *My Profile* → *API Tokens* → *Create Token* using the **Edit Cloudflare Workers** template, and set `CLOUDFLARE_API_TOKEN=cfut_...`.
   - **Alternative:** Use your Global API Key (`cfk_...`) together with your Cloudflare account email (`CLOUDFLARE_API_KEY` + `CLOUDFLARE_EMAIL`).
2. Deploy:
   ```bash
   python scripts/deploy.py
   ```
   Optional: pass `--pass YOUR_SECRET` (or set `APP_PASS` in `.env`) to require an access passcode before using `/api/login` and `/api/syncget`.

### Option 2: Wrangler CLI (Node.js)

```bash
npx wrangler deploy
```

To optionally require a site passcode on a Wrangler deployment:

```bash
npx wrangler secret put APP_PASS
```

## Privacy & Security

- No credentials, session tokens, or save files are ever stored server-side.
- No puzzle solutions, clue packs, or proprietary game assets are included in this repository.
- `.env`, `*.dat`, and `nk_session.json` are gitignored.
