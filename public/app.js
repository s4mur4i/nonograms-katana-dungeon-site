import {
  generateUid,
  hashPassword,
  parseGuildDat,
  parseLoginResponse,
  parseSyncGetResponse,
} from "./parser.js";

// ---------------------------------------------------------------------------
// LocalStorage keys & persisted preferences
// ---------------------------------------------------------------------------
const SESSION_KEY = "nk_dungeon_session_v1";
const PREFS_KEY = "nk_dungeon_prefs_v1";
const APPPASS_KEY = "nk_dungeon_apppass_v1";

const PREF_IDS = [
  "optFullMap",
  "optLoot",
  "optTraps",
  "optEnemies",
  "optSecrets",
  "optGrid",
  "optMarkSkip",
  "optRoute",
  "optWantCrates",
  "optWantEnemies",
  "optWantTorches",
];

const TILE_NAMES = {
  0: "Void / Solid Rock",
  1: "Floor",
  2: "Wall",
  3: "Door",
  4: "Pit / Water / Lava",
  5: "Secret Wall",
  6: "Iron Bars / Grate",
  7: "Cave / Forest Wall",
  8: "Locked Gate / Thicket",
  9: "Special Gate / Bridge",
  10: "Special Floor",
};

// ---------------------------------------------------------------------------
// DOM references
// ---------------------------------------------------------------------------
const canvas = document.getElementById("mapCanvas");
const ctx = canvas.getContext("2d");

const elLvlBadge = document.getElementById("lvlBadge");
const elLvlBadgeMobile = document.getElementById("lvlBadgeMobile");
const elMetaBox = document.getElementById("metaBox");
const elStatsGrid = document.getElementById("statsGrid");
const elInspector = document.getElementById("inspector");
const elMobileInspector = document.getElementById("mobileInspector");

const elStatusDot = document.getElementById("statusDot");
const elUserLabel = document.getElementById("userLabel");
const elSyncMsg = document.getElementById("syncMsg");
const elBtnAuthAction = document.getElementById("btnAuthAction");
const elBtnSync = document.getElementById("btnSync");
const elBtnMobileSync = document.getElementById("btnMobileSync");
const elAutoRefresh = document.getElementById("autoRefreshSelect");

const elAuthOverlay = document.getElementById("authOverlay");
const elBtnCloseAuth = document.getElementById("btnCloseAuth");
const elLoginForm = document.getElementById("loginForm");
const elInputEmail = document.getElementById("inputEmail");
const elInputPassword = document.getElementById("inputPassword");
const elPasscodeField = document.getElementById("passcodeField");
const elInputAppPass = document.getElementById("inputAppPass");
const elOptRemember = document.getElementById("optRememberSession");
const elAuthError = document.getElementById("authError");
const elBtnLoginSubmit = document.getElementById("btnLoginSubmit");

const elStatusOverlay = document.getElementById("statusOverlay");
const elStatusTitle = document.getElementById("statusTitle");
const elStatusDesc = document.getElementById("statusDesc");
const elDropOverlay = document.getElementById("dropOverlay");

const elLootFilterSummary = document.getElementById("lootFilterSummary");
const elLootPresets = document.getElementById("lootPresets");
const elLootSearchInput = document.getElementById("lootSearchInput");
const elLootFilterList = document.getElementById("lootFilterList");
const elLegendGrid = document.getElementById("legendGrid");
const elBtnClearHighlight = document.getElementById("btnClearHighlight");
const elHighlightBanner = document.getElementById("highlightBanner");
const elHighlightBannerText = document.getElementById("highlightBannerText");
const elBtnBannerNext = document.getElementById("btnBannerNext");
const elBtnBannerClear = document.getElementById("btnBannerClear");

const LEGEND_META = {
  hero: { label: "Hero", color: "#22c55e" },
  boss: { label: "Boss", color: "#ef4444" },
  enemy: { label: "Enemy", color: "#f87171" },
  npc: { label: "NPC / Familiar", color: "#38bdf8" },
  chest: { label: "Chest / Loot", color: "#fbbf24" },
  crate: { label: "Crate", color: "#d6b384" },
  trap: { label: "Trap", color: "#facc15" },
  secret: { label: "Secret Wall", color: "#e879f9" },
  stairs: { label: "Stairs / Portal", color: "#22d3ee" },
  door: { label: "Door", color: "#c47f2e" },
  gate: { label: "Locked Gate", color: "#f97316" },
  shrine: { label: "Shrine / Lever", color: "#a78bfa" },
  crystals: { label: "Crystals", color: "#22d3ee" },
  skip: { label: "Skip Room", color: "#ef4444" },
  pass: { label: "Pass-Through", color: "#38bdf8" },
};

const RE_CRYSTAL = /\b(crystal|quartz|diamond)\b/i;
const RE_RARE = /\b(crystal|quartz|diamond|ancient page|ultraviolet cherry|meteoric|drum taiko|treasure|grimoire|blueprint|emerald|cinnabar|arsenopyrite|mercury|titanium|key|pearl|scroll|ruby|book of dead|golden|mask|crown|crook|ankh|impactite|catacombs map|smuggler map|pot of gold|salamander|dragon teeth|ring|sword|armor|shield|katana|familiar|pet)\b/i;

// ---------------------------------------------------------------------------
// Application state
// ---------------------------------------------------------------------------
let session = loadSession();
let appPass = loadAppPass();
let passRequired = false;
let autoRefreshTimer = null;
let syncing = false;

let parsedData = null;
let D = null;
let W = 0;
let H = 0;
let lastDungeonKey = "";

let objAt = new Map();
let actAt = new Map();
let roomOfTile = new Int32Array(0);
let rooms = [];
let connRooms = new Map();
let routeEdges = [];
let targetRoomList = [];
let nextLootIdx = 0;

// Level Loot Filter & Interactive Legend Spotlight state
let levelLootItems = []; // [{ label, count, chestCount, crateCount, isCrystal, isRare, tiles }]
let excludedLootLabels = new Set();
let lootSearchQuery = "";
let activeLegendHighlights = new Set();
let activeLootHighlights = new Set();
let highlightedRooms = new Map(); // roomId -> hex color
let highlightedPoints = []; // [{ x, y, color, label }]
let nextHighlightIdx = 0;

let activeChests = 0;
let activeTraps = 0;
let livingEnemies = 0;
let livingBosses = 0;

let scale = 20;
let ox = 20;
let oy = 20;
let hoverX = -1;
let hoverY = -1;
let dragging = false;
let dragSX = 0;
let dragSY = 0;
let dragOX = 0;
let dragOY = 0;

// Pre-build diagonal red hatch pattern for SKIP rooms
const skipPattern = (function () {
  const p = document.createElement("canvas");
  p.width = 10;
  p.height = 10;
  const g = p.getContext("2d");
  g.fillStyle = "rgba(185, 28, 28, 0.28)";
  g.fillRect(0, 0, 10, 10);
  g.strokeStyle = "rgba(248, 113, 113, 0.32)";
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(0, 10); g.lineTo(10, 0);
  g.moveTo(-2, 2); g.lineTo(2, -2);
  g.moveTo(8, 12); g.lineTo(12, 8);
  g.stroke();
  return ctx.createPattern(p, "repeat");
})();

// ---------------------------------------------------------------------------
// Storage helpers (localStorage when remembered, sessionStorage otherwise)
// ---------------------------------------------------------------------------
function loadSession() {
  for (const store of [sessionStorage, localStorage]) {
    try {
      const raw = store.getItem(SESSION_KEY);
      if (!raw) continue;
      const obj = JSON.parse(raw);
      if (obj && obj.idn1 && obj.idn2 && obj.uid) return obj;
    } catch {
      // ignore corrupt storage
    }
  }
  return null;
}

function saveSession(next, remember = true) {
  session = next;
  localStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(SESSION_KEY);
  if (next) {
    const store = remember ? localStorage : sessionStorage;
    store.setItem(SESSION_KEY, JSON.stringify(next));
  }
  updateAuthUi();
}

function loadAppPass() {
  return sessionStorage.getItem(APPPASS_KEY) || localStorage.getItem(APPPASS_KEY) || "";
}

function saveAppPass(next, remember = true) {
  appPass = next || "";
  localStorage.removeItem(APPPASS_KEY);
  sessionStorage.removeItem(APPPASS_KEY);
  if (appPass) {
    const store = remember ? localStorage : sessionStorage;
    store.setItem(APPPASS_KEY, appPass);
  }
}

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return;
    const prefs = JSON.parse(raw);
    for (const id of PREF_IDS) {
      if (typeof prefs[id] === "boolean") {
        const el = document.getElementById(id);
        if (el) el.checked = prefs[id];
      }
    }
    if (prefs.autoRefresh && elAutoRefresh.querySelector(`option[value="${prefs.autoRefresh}"]`)) {
      elAutoRefresh.value = String(prefs.autoRefresh);
    }
  } catch {
    // ignore
  }
}

function savePrefs() {
  const prefs = { autoRefresh: elAutoRefresh.value };
  for (const id of PREF_IDS) {
    const el = document.getElementById(id);
    if (el) prefs[id] = el.checked;
  }
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}

// ---------------------------------------------------------------------------
// UI status helpers
// ---------------------------------------------------------------------------
function setSyncStatus(state, message) {
  elStatusDot.className = "status-dot" + (state ? ` ${state}` : "");
  elSyncMsg.textContent = message;
  elSyncMsg.className = "sync-msg" + (state === "error" ? " error" : "");
}

function updateAuthUi() {
  const signedIn = Boolean(session);
  elUserLabel.textContent = signedIn ? (session.user_name || `User #${session.idn1}`) : "Not signed in";
  elBtnAuthAction.textContent = signedIn ? "Sign Out" : "Sign In";
  elBtnSync.disabled = !signedIn || syncing;
  elBtnMobileSync.disabled = !signedIn || syncing;
  if (signedIn && !syncing && !parsedData) {
    setSyncStatus("online", "Session restored from browser storage.");
  }
  if (!signedIn && !parsedData) {
    setSyncStatus("", "Sign in or drop a local guild.dat file.");
  }
}

function showAuthOverlay(closable = false, errorMsg = "") {
  elBtnCloseAuth.classList.toggle("hidden", !closable);
  if (passRequired) {
    elPasscodeField.classList.remove("hidden");
    elInputAppPass.value = appPass;
  }
  if (errorMsg) {
    elAuthError.textContent = errorMsg;
    elAuthError.classList.remove("hidden");
  } else {
    elAuthError.classList.add("hidden");
  }
  elAuthOverlay.classList.remove("hidden");
}

function hideAuthOverlay() {
  elAuthOverlay.classList.add("hidden");
  elAuthError.classList.add("hidden");
}

function showStatusOverlay(title, desc) {
  elStatusTitle.textContent = title;
  elStatusDesc.textContent = desc;
  elStatusOverlay.classList.remove("hidden");
}

function hideStatusOverlay() {
  elStatusOverlay.classList.add("hidden");
}

function closeMobileDrawer() {
  document.body.classList.remove("drawer-open");
}

// ---------------------------------------------------------------------------
// API calls (same-origin Cloudflare Worker, strictly read-only)
// ---------------------------------------------------------------------------
function apiHeaders() {
  const h = { "Content-Type": "application/json" };
  if (appPass) h["X-App-Pass"] = appPass;
  return h;
}

async function checkApiHealth() {
  try {
    const resp = await fetch("/api/health", { cache: "no-store" });
    if (!resp.ok) return;
    const info = await resp.json();
    passRequired = Boolean(info.passRequired);
    if (passRequired) {
      elPasscodeField.classList.remove("hidden");
      elInputAppPass.value = appPass;
    }
  } catch {
    // Offline or opened as static file without Worker — local .dat still works
  }
}

async function doLogin(email, password, enteredPasscode, remember) {
  if (passRequired) {
    saveAppPass(enteredPasscode.trim(), remember);
  }
  const uid = session?.uid && session.uid.length === 32 ? session.uid : generateUid();
  const passwordHash = await hashPassword(password);

  const resp = await fetch("/api/login", {
    method: "POST",
    headers: apiHeaders(),
    body: JSON.stringify({
      email: email.trim().toLowerCase(),
      passwordHash,
      uid,
    }),
  });

  const ctype = (resp.headers.get("Content-Type") || "").toLowerCase();
  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    if (ctype.includes("json")) {
      const j = await resp.json().catch(() => null);
      if (j?.error) msg = j.error;
    } else {
      const txt = (await resp.text().catch(() => "")).trim();
      if (txt) msg = txt;
    }
    throw new Error(msg);
  }

  const bytes = new Uint8Array(await resp.arrayBuffer());
  if (!ctype.includes("octet-stream")) {
    const txt = new TextDecoder().decode(bytes).trim();
    throw new Error(`Login failed: ${txt || ctype || "unexpected response"}`);
  }

  const newSession = parseLoginResponse(bytes, uid);
  saveSession(newSession, remember);
  return newSession;
}

async function doCloudSync() {
  if (!session || syncing) return;
  syncing = true;
  elBtnSync.disabled = true;
  elBtnMobileSync.disabled = true;
  setSyncStatus("syncing", "Syncing cloud save (read-only)...");

  try {
    const resp = await fetch("/api/syncget", {
      method: "POST",
      headers: apiHeaders(),
      body: JSON.stringify({
        idn1: session.idn1,
        idn2: session.idn2,
        uid: session.uid,
      }),
    });

    const ctype = (resp.headers.get("Content-Type") || "").toLowerCase();
    if (!resp.ok) {
      let msg = `HTTP ${resp.status}`;
      if (ctype.includes("json")) {
        const j = await resp.json().catch(() => null);
        if (j?.error) msg = j.error;
      } else {
        const txt = (await resp.text().catch(() => "")).trim();
        if (txt) msg = txt;
      }
      if (resp.status === 401) {
        showAuthOverlay(Boolean(parsedData), msg);
      }
      throw new Error(msg);
    }

    const bytes = new Uint8Array(await resp.arrayBuffer());
    if (!ctype.includes("octet-stream")) {
      const txt = new TextDecoder().decode(bytes).trim();
      if (txt.toLowerCase().includes("login required")) {
        saveSession(null);
        stopAutoRefresh();
        showAuthOverlay(false, "Session expired — please sign in again.");
      }
      throw new Error(`Sync failed: ${txt || ctype}`);
    }

    const { guildBytes, meta } = parseSyncGetResponse(bytes);
    const parsed = await parseGuildDat(guildBytes);
    applyParsedData(parsed, `Cloud sync (${(meta.guild_bytes / 1024).toFixed(1)} KB)`);
    hideAuthOverlay();
  } catch (err) {
    setSyncStatus("error", err?.message || String(err));
  } finally {
    syncing = false;
    updateAuthUi();
  }
}

async function loadLocalGuildFile(file) {
  if (!file) return;
  setSyncStatus("syncing", `Reading ${file.name}...`);
  try {
    const ab = await file.arrayBuffer();
    const parsed = await parseGuildDat(new Uint8Array(ab));
    applyParsedData(parsed, `Local file: ${file.name}`);
    hideAuthOverlay();
    closeMobileDrawer();
  } catch (err) {
    const msg = err?.message || String(err);
    setSyncStatus("error", msg);
    if (!parsedData) showAuthOverlay(false, msg);
  }
}

// ---------------------------------------------------------------------------
// Auto-refresh scheduler
// ---------------------------------------------------------------------------
function stopAutoRefresh() {
  if (autoRefreshTimer !== null) {
    clearInterval(autoRefreshTimer);
    autoRefreshTimer = null;
  }
}

function configureAutoRefresh() {
  stopAutoRefresh();
  const sec = Number(elAutoRefresh.value) || 0;
  if (sec > 0 && session) {
    autoRefreshTimer = setInterval(() => {
      if (session && !document.hidden) doCloudSync();
    }, sec * 1000);
  }
}

// ---------------------------------------------------------------------------
// Map data ingestion & room graph solver (matching tools/dungeon_map.py)
// ---------------------------------------------------------------------------
function isStairsFloor(a, b) {
  return a === 1 && ((b & 31) === 18 || (b & 31) === 19);
}

function buildRoomGraph() {
  roomOfTile = new Int32Array(W * H).fill(-1);
  rooms = [];
  connRooms = new Map();

  const ta = D.tiles_a;
  const tb = D.tiles_b;
  const exp = D.explored;
  const stack = [];

  // 1. Flood-fill floor components (a === 1 or a === 10)
  for (let i = 0; i < W * H; i++) {
    if (roomOfTile[i] !== -1) continue;
    if (ta[i] !== 1 && ta[i] !== 10) continue;
    const rid = rooms.length;
    const tiles = [];
    roomOfTile[i] = rid;
    stack.push(i);
    let sx = 0, sy = 0, expCnt = 0;
    while (stack.length) {
      const u = stack.pop();
      tiles.push(u);
      const ux = u % W, uy = (u - ux) / W;
      sx += ux; sy += uy;
      if (exp[u]) expCnt++;
      if (ux > 0) { const n = u - 1; if (roomOfTile[n] === -1 && (ta[n] === 1 || ta[n] === 10)) { roomOfTile[n] = rid; stack.push(n); } }
      if (ux + 1 < W) { const n = u + 1; if (roomOfTile[n] === -1 && (ta[n] === 1 || ta[n] === 10)) { roomOfTile[n] = rid; stack.push(n); } }
      if (uy > 0) { const n = u - W; if (roomOfTile[n] === -1 && (ta[n] === 1 || ta[n] === 10)) { roomOfTile[n] = rid; stack.push(n); } }
      if (uy + 1 < H) { const n = u + W; if (roomOfTile[n] === -1 && (ta[n] === 1 || ta[n] === 10)) { roomOfTile[n] = rid; stack.push(n); } }
    }
    const mx = sx / tiles.length, my = sy / tiles.length;
    let bestT = tiles[0], bestD = 1e9;
    for (const t of tiles) {
      const tx = t % W, ty = (t - tx) / W;
      const dd = (tx - mx) * (tx - mx) + (ty - my) * (ty - my);
      if (dd < bestD) { bestD = dd; bestT = t; }
    }
    rooms.push({
      id: rid,
      tiles,
      cx: bestT % W,
      cy: (bestT - (bestT % W)) / W,
      exploredCount: expCnt,
      adj: new Map(),
      status: "target",
      reasons: [],
    });
  }

  // 2. Connect adjacent rooms across doors (3), secret walls (5), gates (8, 9)
  const cVis = new Uint8Array(W * H);
  const isConn = (a) => a === 3 || a === 5 || a === 8 || a === 9;
  for (let i = 0; i < W * H; i++) {
    if (cVis[i] || !isConn(ta[i])) continue;
    const cTiles = [];
    const touched = new Set();
    let minCost = 99;
    cVis[i] = 1;
    stack.push(i);
    while (stack.length) {
      const u = stack.pop();
      cTiles.push(u);
      const a = ta[u], b = tb[u];
      let c = 2.0;
      if (a === 5) c = 4.0;
      else if ((b & 32) !== 0) c = 1.0;
      else if (a === 8) c = 3.0;
      else if (exp[u]) c = 1.3;
      if (c < minCost) minCost = c;

      const ux = u % W, uy = (u - ux) / W;
      const nbrs = [];
      if (ux > 0) nbrs.push(u - 1);
      if (ux + 1 < W) nbrs.push(u + 1);
      if (uy > 0) nbrs.push(u - W);
      if (uy + 1 < H) nbrs.push(u + W);
      for (const n of nbrs) {
        if (roomOfTile[n] !== -1) touched.add(roomOfTile[n]);
        else if (!cVis[n] && isConn(ta[n])) { cVis[n] = 1; stack.push(n); }
      }
    }
    const via = cTiles[Math.floor(cTiles.length / 2)];
    const vx = via % W, vy = (via - vx) / W;
    for (const ct of cTiles) connRooms.set(ct, touched);
    const arr = Array.from(touched);
    for (let p = 0; p < arr.length; p++) {
      for (let q = p + 1; q < arr.length; q++) {
        const u = arr[p], v = arr[q];
        const prev = rooms[u].adj.get(v);
        if (!prev || minCost < prev.cost) {
          rooms[u].adj.set(v, { cost: minCost, viaX: vx, viaY: vy });
          rooms[v].adj.set(u, { cost: minCost, viaX: vx, viaY: vy });
        }
      }
    }
  }
}

function dijkstraRooms(startId) {
  const n = rooms.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  dist[startId] = 0;
  for (let step = 0; step < n; step++) {
    let u = -1, best = Infinity;
    for (let i = 0; i < n; i++) {
      if (!done[i] && dist[i] < best) { best = dist[i]; u = i; }
    }
    if (u === -1) break;
    done[u] = 1;
    for (const [v, edge] of rooms[u].adj.entries()) {
      const roomPenalty = rooms[v].exploredCount > 0 ? 0.1 : 0.4;
      const nd = dist[u] + edge.cost + roomPenalty;
      if (nd < dist[v]) { dist[v] = nd; prev[v] = u; }
    }
  }
  return { dist, prev };
}

function classifyRooms() {
  if (!D) return;
  const wantCrates = document.getElementById("optWantCrates").checked;
  const wantEnemies = document.getElementById("optWantEnemies").checked;
  const wantTorches = document.getElementById("optWantTorches").checked;

  for (const r of rooms) {
    r.reasons = [];
    r.status = "skip";
  }

  const terminals = new Set();
  const addReason = (rid, label) => {
    if (rid < 0) return;
    terminals.add(rid);
    if (!rooms[rid].reasons.includes(label)) rooms[rid].reasons.push(label);
  };

  let heroRoom = -1;
  if (D.hero) {
    heroRoom = roomOfTile[D.hero.y * W + D.hero.x];
    if (heroRoom >= 0) addReason(heroRoom, "Hero");
  }

  for (const o of D.objects) {
    if (o.hidden || o.opened || o.broken) continue;
    const rid = roomOfTile[o.y * W + o.x];
    if (rid < 0) continue;
    if (o.category === "chest" || o.category === "loot") {
      if (!excludedLootLabels.has(o.label)) addReason(rid, o.label);
    } else if (o.category === "portal") {
      addReason(rid, "Portal");
    } else if (o.category === "shrine" || o.category === "interact") {
      addReason(rid, o.label);
    } else if (o.category === "crate" && wantCrates && o.loot_item > 0) {
      if (!excludedLootLabels.has(o.label)) addReason(rid, `Crate (${o.label})`);
    } else if (o.category === "torch" && wantTorches) {
      addReason(rid, o.label);
    }
  }

  for (const a of D.actors) {
    if (a.hidden || a.role === "hero") continue;
    const rid = roomOfTile[a.y * W + a.x];
    if (rid < 0) continue;
    if (a.role === "boss" && a.hp > 0) addReason(rid, `Boss (HP ${a.hp})`);
    else if (a.role === "npc") addReason(rid, "NPC");
    else if (a.role === "enemy" && a.hp > 0 && wantEnemies) addReason(rid, `Enemy (HP ${a.hp})`);
  }

  for (let i = 0; i < W * H; i++) {
    const a = D.tiles_a[i], b = D.tiles_b[i];
    if (isStairsFloor(a, b) && roomOfTile[i] >= 0) {
      addReason(roomOfTile[i], (b & 31) === 18 ? "Stairs Up" : "Stairs / Exit");
    } else if (a === 5) {
      const touched = connRooms.get(i);
      if (touched) {
        for (const rid of touched) addReason(rid, "Secret Wall");
      }
    }
  }

  const termArr = Array.from(terminals);
  const spMap = new Map();
  for (const t of termArr) spMap.set(t, dijkstraRooms(t));

  const needed = new Set(terminals);
  routeEdges = [];
  if (termArr.length > 0) {
    const root = heroRoom >= 0 ? heroRoom : termArr[0];
    const inTree = new Set([root]);
    const rem = new Set(termArr);
    rem.delete(root);
    const usedEdgeKeys = new Set();

    while (rem.size > 0) {
      let bestD = Infinity, bestU = -1, bestV = -1;
      for (const u of inTree) {
        const distU = spMap.get(u).dist;
        for (const v of rem) {
          if (distU[v] < bestD) { bestD = distU[v]; bestU = u; bestV = v; }
        }
      }
      if (bestU === -1) break;
      inTree.add(bestV);
      rem.delete(bestV);
      const prev = spMap.get(bestU).prev;
      let cur = bestV;
      while (cur !== -1 && cur !== bestU) {
        needed.add(cur);
        const p = prev[cur];
        if (p !== -1) {
          needed.add(p);
          const ek = cur < p ? `${cur}-${p}` : `${p}-${cur}`;
          if (!usedEdgeKeys.has(ek)) {
            usedEdgeKeys.add(ek);
            const e = rooms[cur].adj.get(p);
            routeEdges.push({
              u: cur,
              v: p,
              viaX: e ? e.viaX : rooms[p].cx,
              viaY: e ? e.viaY : rooms[p].cy,
            });
          }
        }
        cur = p;
      }
    }
  }

  let targetCnt = 0, passCnt = 0, skipCnt = 0;
  for (const r of rooms) {
    if (terminals.has(r.id)) { r.status = "target"; targetCnt++; }
    else if (needed.has(r.id)) { r.status = "pass"; passCnt++; }
    else { r.status = "skip"; skipCnt++; }
  }

  const heroDist = heroRoom >= 0 && spMap.has(heroRoom) ? spMap.get(heroRoom).dist : null;
  targetRoomList = termArr
    .filter((rid) => rid !== heroRoom)
    .sort((a, b) => (heroDist ? heroDist[a] - heroDist[b] : a - b));
  nextLootIdx = 0;

  updateStats(targetCnt, passCnt, skipCnt);
  computeHighlights();
}

// ---------------------------------------------------------------------------
// Level Loot Filter & Interactive Legend Spotlight
// ---------------------------------------------------------------------------
function isCrystalLabel(label) {
  return RE_CRYSTAL.test(label || "");
}

function isRareLabel(label) {
  return RE_RARE.test(label || "");
}

function hexToRgba(hex, alpha) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return `rgba(56, 189, 248, ${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function buildLevelLootIndex() {
  levelLootItems = [];
  if (!D) {
    renderLootFilterList();
    return;
  }
  const byLabel = new Map();
  for (const o of D.objects) {
    if (o.hidden || o.opened || o.broken) continue;
    const isLootObj = o.category === "chest" || o.category === "loot" || (o.category === "crate" && o.loot_item > 0);
    if (!isLootObj) continue;
    let entry = byLabel.get(o.label);
    if (!entry) {
      entry = {
        label: o.label,
        count: 0,
        chestCount: 0,
        crateCount: 0,
        isCrystal: isCrystalLabel(o.label),
        isRare: isRareLabel(o.label),
        tiles: [],
      };
      byLabel.set(o.label, entry);
    }
    entry.count++;
    if (o.category === "crate") entry.crateCount++;
    else entry.chestCount++;
    entry.tiles.push({ x: o.x, y: o.y, rid: roomOfTile[o.y * W + o.x], category: o.category });
  }

  levelLootItems = Array.from(byLabel.values()).sort((a, b) => {
    const rankA = a.isCrystal ? 0 : a.isRare ? 1 : 2;
    const rankB = b.isCrystal ? 0 : b.isRare ? 1 : 2;
    if (rankA !== rankB) return rankA - rankB;
    if (b.count !== a.count) return b.count - a.count;
    return a.label.localeCompare(b.label);
  });

  // Drop stale spotlight labels that no longer exist on this floor
  const validLabels = new Set(levelLootItems.map((it) => it.label));
  for (const lbl of Array.from(activeLootHighlights)) {
    if (!validLabels.has(lbl)) activeLootHighlights.delete(lbl);
  }
  for (const lbl of Array.from(excludedLootLabels)) {
    if (!validLabels.has(lbl)) excludedLootLabels.delete(lbl);
  }

  renderLootFilterList();
}

function renderLootFilterList() {
  if (!D || !levelLootItems.length) {
    elLootFilterSummary.textContent = "";
    const empty = document.createElement("div");
    empty.className = "loot-empty";
    empty.textContent = D ? "No uncollected loot remaining on this floor." : "Load a dungeon to filter level loot.";
    elLootFilterList.replaceChildren(empty);
    updatePresetChips();
    return;
  }

  const wantedCount = levelLootItems.filter((it) => !excludedLootLabels.has(it.label)).length;
  elLootFilterSummary.textContent = `${wantedCount}/${levelLootItems.length} wanted`;

  const q = lootSearchQuery.trim().toLowerCase();
  const visible = q ? levelLootItems.filter((it) => it.label.toLowerCase().includes(q)) : levelLootItems;

  if (!visible.length) {
    const empty = document.createElement("div");
    empty.className = "loot-empty";
    empty.textContent = `No items matching "${lootSearchQuery.trim()}"`;
    elLootFilterList.replaceChildren(empty);
    updatePresetChips();
    return;
  }

  const frag = document.createDocumentFragment();
  for (const item of visible) {
    const isWanted = !excludedLootLabels.has(item.label);
    const isSpot = activeLootHighlights.has(item.label);

    const row = document.createElement("div");
    row.className = "loot-row" + (isSpot ? " spotlight" : "") + (!isWanted ? " unchecked" : "");

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = isWanted;
    cb.title = "Include this item in Route to Loot / Target Rooms";
    cb.addEventListener("change", () => {
      if (cb.checked) excludedLootLabels.delete(item.label);
      else excludedLootLabels.add(item.label);
      classifyRooms();
      renderLootFilterList();
      render();
    });

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "loot-name-btn";
    btn.title = "Click to spotlight and locate rooms with " + item.label;
    btn.addEventListener("click", () => {
      if (activeLootHighlights.has(item.label)) {
        activeLootHighlights.delete(item.label);
      } else {
        activeLootHighlights.add(item.label);
      }
      computeHighlights();
      renderLootFilterList();
      render();
      if (activeLootHighlights.has(item.label) && highlightedPoints.length > 0) {
        jumpToHighlightTarget(false);
        closeMobileDrawer();
      }
    });

    const nameSpan = document.createElement("span");
    nameSpan.className = "loot-name";
    nameSpan.textContent = item.label;
    btn.append(nameSpan);

    if (item.isCrystal) {
      const tag = document.createElement("span");
      tag.className = "loot-tag crystal";
      tag.textContent = "Crystal";
      btn.append(tag);
    } else if (item.isRare) {
      const tag = document.createElement("span");
      tag.className = "loot-tag rare";
      tag.textContent = "Rare";
      btn.append(tag);
    }

    const cnt = document.createElement("span");
    cnt.className = "loot-cnt";
    cnt.textContent = String(item.count);
    btn.append(cnt);

    row.append(cb, btn);
    frag.append(row);
  }
  elLootFilterList.replaceChildren(frag);
  updatePresetChips();
}

function updatePresetChips() {
  const buttons = elLootPresets.querySelectorAll("[data-preset]");
  const hasCrystals = levelLootItems.some((it) => it.isCrystal);
  const hasRare = levelLootItems.some((it) => it.isRare);

  let activePreset = "";
  if (levelLootItems.length > 0) {
    if (excludedLootLabels.size === 0) activePreset = "all";
    else if (excludedLootLabels.size === levelLootItems.length) activePreset = "none";
    else if (hasCrystals && levelLootItems.every((it) => excludedLootLabels.has(it.label) !== it.isCrystal)) activePreset = "crystals";
    else if (hasRare && levelLootItems.every((it) => excludedLootLabels.has(it.label) !== it.isRare)) activePreset = "rare";
  }

  for (const btn of buttons) {
    const p = btn.dataset.preset;
    btn.classList.toggle("active", p === activePreset);
    if (p === "crystals") btn.disabled = !hasCrystals;
    else if (p === "rare") btn.disabled = !hasRare;
    else btn.disabled = levelLootItems.length === 0;
  }
}

function applyLootPreset(preset) {
  if (!D || !levelLootItems.length) return;
  excludedLootLabels.clear();
  if (preset === "crystals") {
    for (const it of levelLootItems) {
      if (!it.isCrystal) excludedLootLabels.add(it.label);
    }
  } else if (preset === "rare") {
    for (const it of levelLootItems) {
      if (!it.isRare) excludedLootLabels.add(it.label);
    }
  } else if (preset === "none") {
    for (const it of levelLootItems) {
      excludedLootLabels.add(it.label);
    }
  }
  classifyRooms();
  renderLootFilterList();
  render();
}

function clearHighlights() {
  activeLegendHighlights.clear();
  activeLootHighlights.clear();
  computeHighlights();
  renderLootFilterList();
  render();
}

function computeHighlights() {
  highlightedRooms = new Map();
  highlightedPoints = [];
  nextHighlightIdx = 0;

  // Count every legend category so users immediately see what is on the floor
  const counts = {
    hero: 0, boss: 0, enemy: 0, npc: 0, chest: 0, crate: 0,
    trap: 0, secret: 0, stairs: 0, door: 0, gate: 0, shrine: 0,
    crystals: 0, skip: 0, pass: 0,
  };

  if (D) {
    const addRoomColor = (rid, color) => {
      if (rid >= 0 && !highlightedRooms.has(rid)) highlightedRooms.set(rid, color);
    };
    const seenPts = new Set();
    const addPoint = (x, y, color, label) => {
      const k = `${x},${y}`;
      if (seenPts.has(k)) return;
      seenPts.add(k);
      highlightedPoints.push({ x, y, color, label });
    };

    if (D.hero) {
      counts.hero = 1;
      if (activeLegendHighlights.has("hero")) {
        addRoomColor(roomOfTile[D.hero.y * W + D.hero.x], LEGEND_META.hero.color);
        addPoint(D.hero.x, D.hero.y, LEGEND_META.hero.color, "Hero");
      }
    }

    for (const a of D.actors) {
      if (a.hidden || a.role === "hero") continue;
      const rid = roomOfTile[a.y * W + a.x];
      if (a.role === "boss" && a.hp > 0) {
        counts.boss++;
        if (activeLegendHighlights.has("boss")) {
          addRoomColor(rid, LEGEND_META.boss.color);
          addPoint(a.x, a.y, LEGEND_META.boss.color, `Boss (HP ${a.hp})`);
        }
      } else if (a.role === "enemy" && a.hp > 0) {
        counts.enemy++;
        if (activeLegendHighlights.has("enemy")) {
          addRoomColor(rid, LEGEND_META.enemy.color);
          addPoint(a.x, a.y, LEGEND_META.enemy.color, `Enemy (HP ${a.hp})`);
        }
      } else if (a.role === "npc" || a.role === "familiar") {
        counts.npc++;
        if (activeLegendHighlights.has("npc")) {
          addRoomColor(rid, LEGEND_META.npc.color);
          addPoint(a.x, a.y, LEGEND_META.npc.color, a.role.toUpperCase());
        }
      }
    }

    for (const o of D.objects) {
      if (o.hidden || o.opened || o.broken) continue;
      const rid = roomOfTile[o.y * W + o.x];
      const isCrystal = isCrystalLabel(o.label);
      if (isCrystal) {
        counts.crystals++;
        if (activeLegendHighlights.has("crystals")) {
          addRoomColor(rid, LEGEND_META.crystals.color);
          addPoint(o.x, o.y, LEGEND_META.crystals.color, o.label);
        }
      }
      if (activeLootHighlights.has(o.label)) {
        const col = isCrystal ? "#22d3ee" : "#fbbf24";
        addRoomColor(rid, col);
        addPoint(o.x, o.y, col, o.label);
      }

      if (o.category === "chest" || o.category === "loot") {
        counts.chest++;
        if (activeLegendHighlights.has("chest")) {
          addRoomColor(rid, LEGEND_META.chest.color);
          addPoint(o.x, o.y, LEGEND_META.chest.color, o.label);
        }
      } else if (o.category === "crate") {
        if (o.loot_item > 0) counts.crate++;
        if (activeLegendHighlights.has("crate") && o.loot_item > 0) {
          addRoomColor(rid, LEGEND_META.crate.color);
          addPoint(o.x, o.y, LEGEND_META.crate.color, o.label);
        }
      } else if (o.category === "trap") {
        counts.trap++;
        if (activeLegendHighlights.has("trap")) {
          addRoomColor(rid, LEGEND_META.trap.color);
          addPoint(o.x, o.y, LEGEND_META.trap.color, o.label);
        }
      } else if (o.category === "shrine" || o.category === "interact") {
        counts.shrine++;
        if (activeLegendHighlights.has("shrine")) {
          addRoomColor(rid, LEGEND_META.shrine.color);
          addPoint(o.x, o.y, LEGEND_META.shrine.color, o.label);
        }
      } else if (o.category === "portal") {
        counts.stairs++;
        if (activeLegendHighlights.has("stairs")) {
          addRoomColor(rid, LEGEND_META.stairs.color);
          addPoint(o.x, o.y, LEGEND_META.stairs.color, "Portal");
        }
      }
    }

    for (let i = 0; i < W * H; i++) {
      const a = D.tiles_a[i], b = D.tiles_b[i];
      const x = i % W, y = (i - x) / W;
      if (a === 5) {
        counts.secret++;
        if (activeLegendHighlights.has("secret")) {
          const touched = connRooms.get(i);
          if (touched) for (const rid of touched) addRoomColor(rid, LEGEND_META.secret.color);
          addPoint(x, y, LEGEND_META.secret.color, "Secret Wall");
        }
      } else if (isStairsFloor(a, b)) {
        counts.stairs++;
        if (activeLegendHighlights.has("stairs")) {
          addRoomColor(roomOfTile[i], LEGEND_META.stairs.color);
          addPoint(x, y, LEGEND_META.stairs.color, (b & 31) === 18 ? "Stairs Up" : "Stairs / Exit");
        }
      } else if (a === 3 && (b & 32) === 0) {
        counts.door++;
        if (activeLegendHighlights.has("door")) {
          const touched = connRooms.get(i);
          if (touched) for (const rid of touched) addRoomColor(rid, LEGEND_META.door.color);
          addPoint(x, y, LEGEND_META.door.color, "Door");
        }
      } else if ((a === 8 || a === 9) && (b & 32) === 0) {
        counts.gate++;
        if (activeLegendHighlights.has("gate")) {
          const touched = connRooms.get(i);
          if (touched) for (const rid of touched) addRoomColor(rid, LEGEND_META.gate.color);
          addPoint(x, y, LEGEND_META.gate.color, "Locked Gate");
        }
      }
    }

    for (const r of rooms) {
      if (r.status === "skip") {
        counts.skip++;
        if (activeLegendHighlights.has("skip")) addRoomColor(r.id, LEGEND_META.skip.color);
      } else if (r.status === "pass") {
        counts.pass++;
        if (activeLegendHighlights.has("pass")) addRoomColor(r.id, LEGEND_META.pass.color);
      }
    }

    // Sort highlighted targets by Euclidean distance from Hero for smooth Next cycling
    if (D.hero && highlightedPoints.length > 1) {
      const hx = D.hero.x, hy = D.hero.y;
      highlightedPoints.sort(
        (p, q) => (p.x - hx) * (p.x - hx) + (p.y - hy) * (p.y - hy) - ((q.x - hx) * (q.x - hx) + (q.y - hy) * (q.y - hy))
      );
    }
  }

  // Update Legend button badges & active state
  const legBtns = elLegendGrid.querySelectorAll(".leg-item[data-hl]");
  for (const btn of legBtns) {
    const key = btn.dataset.hl;
    const cnt = counts[key] || 0;
    btn.classList.toggle("active", activeLegendHighlights.has(key));
    btn.classList.toggle("empty-zero", Boolean(D) && cnt === 0 && !activeLegendHighlights.has(key));
    const cntEl = btn.querySelector(".leg-cnt");
    if (cntEl) cntEl.textContent = D ? String(cnt) : "";
  }

  const hasAny = activeLegendHighlights.size > 0 || activeLootHighlights.size > 0;
  elBtnClearHighlight.classList.toggle("hidden", !hasAny);

  if (D && hasAny) {
    const names = [
      ...Array.from(activeLegendHighlights, (k) => LEGEND_META[k]?.label || k),
      ...Array.from(activeLootHighlights),
    ];
    const summary = names.length > 3 ? `${names.slice(0, 3).join(", ")} +${names.length - 3}` : names.join(", ");
    const ptPart = highlightedPoints.length ? `${highlightedPoints.length} match${highlightedPoints.length === 1 ? "" : "es"}` : "0 matches";
    const rmPart = highlightedRooms.size ? ` in ${highlightedRooms.size} room${highlightedRooms.size === 1 ? "" : "s"}` : "";
    elHighlightBannerText.textContent = `Spotlight: ${summary} — ${ptPart}${rmPart}`;
    elBtnBannerNext.classList.toggle("hidden", highlightedPoints.length === 0);
    elHighlightBanner.classList.remove("hidden");
  } else {
    elHighlightBanner.classList.add("hidden");
  }
}

function jumpToHighlightTarget(advance = true) {
  if (!D || !highlightedPoints.length) return;
  const idx = nextHighlightIdx % highlightedPoints.length;
  if (advance) nextHighlightIdx = (nextHighlightIdx + 1) % highlightedPoints.length;
  else nextHighlightIdx = (idx + 1) % highlightedPoints.length;
  const pt = highlightedPoints[idx];
  centerOn(pt.x, pt.y);
  hoverX = pt.x;
  hoverY = pt.y;
  updateInspector(pt.x, pt.y, true);
  render();
}

function renderMetaRows(rows) {
  const frag = document.createDocumentFragment();
  for (const [k, v] of rows) {
    const span = document.createElement("span");
    span.textContent = String(k);
    const strong = document.createElement("strong");
    strong.textContent = String(v);
    frag.append(span, strong);
  }
  elMetaBox.replaceChildren(frag);
}

function updateStats(targetCnt, passCnt, skipCnt) {
  const statCards = [
    ["Chests / Loot", activeChests, "stat-amber"],
    ["Enemies / Boss", `${livingEnemies} / ${livingBosses}`, "stat-red"],
    ["Rooms: Go / Skip", `${targetCnt} / ${skipCnt}`, "stat-green"],
    ["Pass-Thru / Traps", `${passCnt} / ${activeTraps}`, "stat-cyan"],
  ];
  const frag = document.createDocumentFragment();
  for (const [label, value, colorClass] of statCards) {
    const card = document.createElement("div");
    card.className = "stat-card";
    const vEl = document.createElement("div");
    vEl.className = `v ${colorClass}`;
    vEl.textContent = String(value);
    const kEl = document.createElement("div");
    kEl.className = "k";
    kEl.textContent = label;
    card.append(vEl, kEl);
    frag.append(card);
  }
  elStatsGrid.replaceChildren(frag);
}

function applyParsedData(parsed, sourceLabel) {
  parsedData = parsed;
  const nowStr = new Date().toLocaleTimeString();
  setSyncStatus("online", `${sourceLabel} • ${nowStr}`);

  if (parsed.dungeon_mode !== 1 || !parsed.dungeon) {
    D = null;
    W = 0;
    H = 0;
    lastDungeonKey = "";
    elLvlBadge.textContent = parsed.dungeon_mode === 2 ? "Auto" : "Idle";
    elLvlBadgeMobile.textContent = elLvlBadge.textContent;
    renderMetaRows([
      ["Guild Ver", `v${parsed.guild_version}`],
      ["Save Time", parsed.save_time_str],
    ]);
    elStatsGrid.replaceChildren();
    levelLootItems = [];
    renderLootFilterList();
    computeHighlights();
    render();
    if (parsed.dungeon_mode === 2) {
      showStatusOverlay(
        "Auto-Expedition Active",
        `Guild save v${parsed.guild_version} (${parsed.save_time_str}). Your active run is an Auto-Expedition, which does not have an interactive tile map.`
      );
    } else {
      showStatusOverlay(
        "Not Currently in a Dungeon",
        `Guild save v${parsed.guild_version} (${parsed.save_time_str}). Enter an interactive dungeon in Nonograms Katana, tap Cloud Sync in-game, then click Sync Now.`
      );
    }
    return;
  }

  hideStatusOverlay();
  D = parsed.dungeon;
  W = D.width;
  H = D.height;

  objAt = new Map();
  for (const o of D.objects) {
    const k = o.y * W + o.x;
    if (!objAt.has(k)) objAt.set(k, []);
    objAt.get(k).push(o);
  }
  actAt = new Map();
  for (const a of D.actors) {
    const k = a.y * W + a.x;
    if (!actAt.has(k)) actAt.set(k, []);
    actAt.get(k).push(a);
  }

  let floorTotal = 0, floorExplored = 0;
  for (let i = 0; i < W * H; i++) {
    const a = D.tiles_a[i];
    if (a === 1 || a === 3 || a === 8 || a === 9 || a === 10) {
      floorTotal++;
      if (D.explored[i]) floorExplored++;
    }
  }
  activeChests = D.objects.filter((o) => (o.category === "chest" || o.category === "loot") && !o.opened && !o.hidden).length;
  activeTraps = D.objects.filter((o) => o.category === "trap" && !o.broken && !o.opened && !o.hidden).length;
  livingEnemies = D.actors.filter((a) => a.role === "enemy" && a.hp > 0 && !a.hidden).length;
  livingBosses = D.actors.filter((a) => a.role === "boss" && a.hp > 0 && !a.hidden).length;

  const lvlLabel = `Level ${D.level_name}`;
  elLvlBadge.textContent = lvlLabel;
  elLvlBadgeMobile.textContent = lvlLabel;
  document.title = `Dungeon Map — ${lvlLabel} (${W}x${H})`;

  const metaRows = [
    ["Size", `${W} × ${H}`],
    ["Seed", String(D.seed)],
    ["Save Time", parsed.save_time_str],
    ["Explored", floorTotal ? `${Math.round((100 * floorExplored) / floorTotal)}% (${floorExplored}/${floorTotal})` : "—"],
  ];
  if (D.hero) {
    metaRows.push(["Hero Pos", `(${D.hero.x}, ${D.hero.y})`]);
    metaRows.push(["Hero Stats", `HP ${D.hero.hp} · EN ${D.hero.energy} · MP ${D.hero.mp}`]);
  }
  renderMetaRows(metaRows);

  const dungeonKey = `${D.level_id}:${D.seed}:${W}x${H}`;
  const isNewDungeon = dungeonKey !== lastDungeonKey;
  if (isNewDungeon) {
    excludedLootLabels.clear();
    activeLootHighlights.clear();
  }

  buildRoomGraph();
  buildLevelLootIndex();
  classifyRooms();

  if (isNewDungeon) {
    lastDungeonKey = dungeonKey;
    fitMap();
  } else {
    render();
  }
}

// ---------------------------------------------------------------------------
// Canvas rendering & viewport controls
// ---------------------------------------------------------------------------
function resize() {
  const rect = canvas.parentElement.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.floor(rect.width * dpr));
  canvas.height = Math.max(1, Math.floor(rect.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  render();
}

function fitMap() {
  if (!D) return;
  const rect = canvas.parentElement.getBoundingClientRect();
  const pad = 24;
  scale = Math.max(4, Math.min(40, Math.min((rect.width - pad * 2) / W, (rect.height - pad * 2) / H)));
  ox = (rect.width - W * scale) / 2;
  oy = (rect.height - H * scale) / 2;
  render();
}

function centerOn(tx, ty) {
  const rect = canvas.parentElement.getBoundingClientRect();
  scale = Math.max(scale, 20);
  ox = rect.width / 2 - (tx + 0.5) * scale;
  oy = rect.height / 2 - (ty + 0.5) * scale;
  render();
}

function centerHero() {
  if (!D) return;
  if (!D.hero) { fitMap(); return; }
  centerOn(D.hero.x, D.hero.y);
}

function jumpNextLoot() {
  if (!D) return;
  if (highlightedPoints.length > 0 && (activeLegendHighlights.size > 0 || activeLootHighlights.size > 0)) {
    jumpToHighlightTarget(true);
    return;
  }
  if (!targetRoomList.length) return;
  const rid = targetRoomList[nextLootIdx % targetRoomList.length];
  nextLootIdx = (nextLootIdx + 1) % targetRoomList.length;
  const r = rooms[rid];
  centerOn(r.cx, r.cy);
  hoverX = r.cx;
  hoverY = r.cy;
  updateInspector(r.cx, r.cy, true);
  render();
}

function zoomAt(mx, my, factor) {
  const newScale = Math.max(4, Math.min(64, scale * factor));
  ox = mx - (mx - ox) * (newScale / scale);
  oy = my - (my - oy) * (newScale / scale);
  scale = newScale;
  render();
}

function render() {
  const rect = canvas.parentElement.getBoundingClientRect();
  ctx.fillStyle = "#090b10";
  ctx.fillRect(0, 0, rect.width, rect.height);
  if (!D) return;

  const showFull = document.getElementById("optFullMap").checked;
  const showLoot = document.getElementById("optLoot").checked;
  const showTraps = document.getElementById("optTraps").checked;
  const showEnemies = document.getElementById("optEnemies").checked;
  const showSecrets = document.getElementById("optSecrets").checked;
  const showGrid = document.getElementById("optGrid").checked;
  const markSkip = document.getElementById("optMarkSkip").checked;
  const showRoute = document.getElementById("optRoute").checked;
  const hasSpotlight = activeLegendHighlights.size > 0 || activeLootHighlights.size > 0;

  const s = scale;
  const x0 = Math.max(0, Math.floor(-ox / s));
  const y0 = Math.max(0, Math.floor(-oy / s));
  const x1 = Math.min(W - 1, Math.ceil((rect.width - ox) / s));
  const y1 = Math.min(H - 1, Math.ceil((rect.height - oy) / s));

  // 1. Base tiles + room overlays
  for (let y = y0; y <= y1; y++) {
    const py = oy + y * s;
    for (let x = x0; x <= x1; x++) {
      const i = y * W + x;
      const exp = D.explored[i] !== 0;
      if (!showFull && !exp) continue;

      const a = D.tiles_a[i];
      const b = D.tiles_b[i];
      const px = ox + x * s;
      const rid = roomOfTile[i];
      const rStatus = markSkip && rid >= 0 ? rooms[rid].status : null;

      let fill = "#0c0f16";
      if (a === 1 || a === 10) {
        if (rStatus === "skip") fill = exp ? "#221519" : "#181014";
        else if (rStatus === "pass") fill = exp ? "#1d2736" : "#151d29";
        else if (rStatus === "target") fill = exp ? "#27333d" : "#1c2630";
        else fill = exp ? "#242b3a" : "#171c27";
      } else if (a === 2 || a === 7) {
        fill = exp ? "#475266" : "#2f3645";
      } else if (a === 3) {
        fill = (b & 32) ? "#6b4c2a" : "#c47f2e";
      } else if (a === 4) {
        fill = exp ? "#1a3357" : "#11223b";
      } else if (a === 5) {
        fill = showSecrets ? "#a21caf" : (exp ? "#475266" : "#2f3645");
      } else if (a === 6) {
        fill = "#5b6578";
      } else if (a === 8 || a === 9) {
        fill = (b & 32) ? "#7c4a21" : "#ea580c";
      }

      ctx.fillStyle = fill;
      ctx.fillRect(px, py, Math.ceil(s), Math.ceil(s));

      if (rStatus === "skip") {
        ctx.fillStyle = skipPattern;
        ctx.fillRect(px, py, Math.ceil(s), Math.ceil(s));
      }

      // Spotlight room tinting: make rooms containing highlighted targets pop immediately
      if (hasSpotlight && (a === 1 || a === 10) && rid >= 0) {
        const hlColor = highlightedRooms.get(rid);
        if (hlColor) {
          ctx.fillStyle = hexToRgba(hlColor, 0.28);
          ctx.fillRect(px, py, Math.ceil(s), Math.ceil(s));
        } else {
          ctx.fillStyle = "rgba(9, 11, 16, 0.45)";
          ctx.fillRect(px, py, Math.ceil(s), Math.ceil(s));
        }
      }

      if (markSkip && (a === 3 || a === 8 || a === 9)) {
        const touched = connRooms.get(i);
        if (touched && touched.size > 0) {
          let allSkip = true;
          for (const tr of touched) {
            if (rooms[tr].status !== "skip") { allSkip = false; break; }
          }
          if (allSkip) {
            ctx.fillStyle = "rgba(15, 10, 14, 0.58)";
            ctx.fillRect(px, py, Math.ceil(s), Math.ceil(s));
          }
        }
      }

      if (a === 5 && showSecrets) {
        ctx.strokeStyle = "#f0abfc";
        ctx.lineWidth = Math.max(1, s * 0.12);
        ctx.strokeRect(px + 1, py + 1, s - 2, s - 2);
      }

      if (isStairsFloor(a, b)) {
        ctx.fillStyle = "#22d3ee";
        ctx.fillRect(px + s * 0.15, py + s * 0.15, s * 0.7, s * 0.7);
        if (s >= 12) {
          ctx.fillStyle = "#090b10";
          ctx.font = `bold ${Math.floor(s * 0.55)}px sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText((b & 31) === 18 ? "▲" : "▼", px + s / 2, py + s / 2);
        }
      }

      if (showGrid && s >= 8 && a !== 0) {
        ctx.strokeStyle = "rgba(255,255,255,0.06)";
        ctx.lineWidth = 1;
        ctx.strokeRect(px, py, s, s);
      }
    }
  }

  // 1b. Route backbone
  if (showRoute && routeEdges.length > 0) {
    ctx.save();
    ctx.strokeStyle = "rgba(56, 189, 248, 0.42)";
    ctx.lineWidth = Math.max(1.5, s * 0.14);
    ctx.setLineDash([Math.max(4, s * 0.4), Math.max(3, s * 0.3)]);
    ctx.beginPath();
    for (const e of routeEdges) {
      const ru = rooms[e.u], rv = rooms[e.v];
      ctx.moveTo(ox + (ru.cx + 0.5) * s, oy + (ru.cy + 0.5) * s);
      ctx.lineTo(ox + (e.viaX + 0.5) * s, oy + (e.viaY + 0.5) * s);
      ctx.lineTo(ox + (rv.cx + 0.5) * s, oy + (rv.cy + 0.5) * s);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 1c. Skip room "✕" markers
  if (markSkip && s >= 6) {
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `bold ${Math.max(10, Math.min(22, Math.floor(s * 0.95)))}px sans-serif`;
    ctx.fillStyle = "rgba(248, 113, 113, 0.55)";
    for (const r of rooms) {
      if (r.status !== "skip" || r.tiles.length < 4) continue;
      if (!showFull && r.exploredCount === 0) continue;
      const cx = ox + (r.cx + 0.5) * s;
      const cy = oy + (r.cy + 0.5) * s;
      if (cx < -20 || cx > rect.width + 20 || cy < -20 || cy > rect.height + 20) continue;
      ctx.fillText("✕", cx, cy);
    }
    ctx.restore();
  }

  // 2. Objects
  for (const o of D.objects) {
    if (o.hidden) continue;
    const i = o.y * W + o.x;
    if (!showFull && !D.explored[i]) continue;
    const px = ox + o.x * s, py = oy + o.y * s;
    const cx = px + s / 2, cy = py + s / 2;

    if (o.category === "trap") {
      if (!showTraps || o.broken || o.opened) continue;
      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      ctx.moveTo(cx, py + s * 0.16);
      ctx.lineTo(px + s * 0.84, py + s * 0.82);
      ctx.lineTo(px + s * 0.16, py + s * 0.82);
      ctx.closePath();
      ctx.fill();
    } else if (o.category === "portal") {
      ctx.strokeStyle = "#22d3ee";
      ctx.lineWidth = Math.max(1.5, s * 0.14);
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.34, 0, Math.PI * 2);
      ctx.stroke();
    } else if (o.category === "shrine" || o.category === "interact") {
      if (!showSecrets) continue;
      ctx.fillStyle = o.opened ? "#5b4a7a" : "#a78bfa";
      ctx.beginPath();
      ctx.moveTo(cx, py + s * 0.15);
      ctx.lineTo(px + s * 0.85, cy);
      ctx.lineTo(cx, py + s * 0.85);
      ctx.lineTo(px + s * 0.15, cy);
      ctx.closePath();
      ctx.fill();
    } else if (o.category === "torch") {
      if (!showSecrets) continue;
      ctx.fillStyle = o.opened ? "rgba(251,146,60,0.22)" : "rgba(251,146,60,0.65)";
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(2, s * 0.18), 0, Math.PI * 2);
      ctx.fill();
    } else if (o.category === "chest" || o.category === "loot") {
      if (!showLoot) continue;
      ctx.fillStyle = o.opened ? "rgba(251,191,36,0.22)" : "#fbbf24";
      ctx.fillRect(px + s * 0.2, py + s * 0.2, s * 0.6, s * 0.6);
      if (!o.opened && s >= 10) {
        ctx.strokeStyle = "#78350f";
        ctx.lineWidth = 1;
        ctx.strokeRect(px + s * 0.2, py + s * 0.2, s * 0.6, s * 0.6);
      }
    } else if (o.category === "crate" || o.category === "debris") {
      if (!showLoot || o.broken || o.opened) continue;
      ctx.fillStyle = o.loot_item > 0 ? "#d6b384" : "#7c6b5a";
      ctx.fillRect(px + s * 0.3, py + s * 0.3, s * 0.4, s * 0.4);
    }
  }

  // 3. Actors
  if (showEnemies) {
    for (const a of D.actors) {
      if (a.hidden || a.role === "hero") continue;
      const i = a.y * W + a.x;
      if (!showFull && !D.explored[i]) continue;
      const px = ox + a.x * s, py = oy + a.y * s;
      const cx = px + s / 2, cy = py + s / 2;
      const dead = a.hp <= 0;

      if (a.role === "boss") {
        ctx.fillStyle = dead ? "rgba(239,68,68,0.25)" : "#ef4444";
        ctx.beginPath();
        ctx.moveTo(cx, py + s * 0.08);
        ctx.lineTo(px + s * 0.92, cy);
        ctx.lineTo(cx, py + s * 0.92);
        ctx.lineTo(px + s * 0.08, cy);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "#fecaca";
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else if (a.role === "npc" || a.role === "familiar") {
        ctx.fillStyle = "#38bdf8";
        ctx.beginPath();
        ctx.arc(cx, cy, s * 0.32, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = dead ? "rgba(248,113,113,0.2)" : "#f87171";
        ctx.beginPath();
        ctx.arc(cx, cy, s * 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Hero always on top
  if (D.hero) {
    const px = ox + D.hero.x * s, py = oy + D.hero.y * s;
    const cx = px + s / 2, cy = py + s / 2;
    ctx.fillStyle = "#22c55e";
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(4, s * 0.4), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(1.5, s * 0.1);
    ctx.stroke();
  }

  // 4. Spotlight beacon rings around highlighted targets (always visible even when zoomed out)
  if (hasSpotlight && highlightedPoints.length > 0) {
    ctx.save();
    for (const pt of highlightedPoints) {
      const i = pt.y * W + pt.x;
      if (!showFull && !D.explored[i]) continue;
      const cx = ox + (pt.x + 0.5) * s;
      const cy = oy + (pt.y + 0.5) * s;
      if (cx < -30 || cx > rect.width + 30 || cy < -30 || cy > rect.height + 30) continue;
      const rOuter = Math.max(9, s * 0.85);
      const rInner = Math.max(5.5, s * 0.56);

      ctx.fillStyle = hexToRgba(pt.color, 0.22);
      ctx.beginPath();
      ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = pt.color;
      ctx.lineWidth = Math.max(2, s * 0.14);
      ctx.beginPath();
      ctx.arc(cx, cy, rInner, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, rInner + 1.5, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Hover/selection highlight
  if (hoverX >= 0 && hoverX < W && hoverY >= 0 && hoverY < H) {
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2;
    ctx.strokeRect(ox + hoverX * s, oy + hoverY * s, s, s);
  }
}

function updateInspector(tx, ty, showMobileToast = false) {
  if (!D || tx < 0 || tx >= W || ty < 0 || ty >= H) {
    elInspector.textContent = "Hover or tap any tile to inspect terrain, room status, loot, traps, and enemies.";
    if (showMobileToast) elMobileInspector.classList.add("hidden");
    return;
  }
  const i = ty * W + tx;
  const a = D.tiles_a[i], b = D.tiles_b[i], exp = D.explored[i] !== 0;
  let tname = TILE_NAMES[a] || `Tile ${a}`;
  if (isStairsFloor(a, b)) tname = (b & 31) === 18 ? "Stairs / Entrance" : "Stairs / Exit";
  if ((a === 3 || a === 8 || a === 9) && (b & 32)) tname += " (Open)";
  const lines = [`(${tx}, ${ty}) — ${tname} [${exp ? "Explored" : "Fog"}] (a=${a}, b=${b})`];

  const rid = roomOfTile[i];
  if (rid >= 0) {
    const r = rooms[rid];
    if (r.status === "skip") lines.push(`Room #${rid}: SKIP — no loot, no need to go`);
    else if (r.status === "pass") lines.push(`Room #${rid}: PASS-THROUGH (no loot here)`);
    else lines.push(`Room #${rid}: TARGET (${r.reasons.join(", ")})`);
  }

  const objs = objAt.get(i) || [];
  for (const o of objs) {
    const st = [o.opened ? "opened" : "", o.broken ? "broken" : "", o.hidden ? "hidden" : ""].filter(Boolean).join(",");
    lines.push(`• [${o.category}] ${o.label} (id=${o.type_id}${st ? ", " + st : ""})`);
  }
  const acts = actAt.get(i) || [];
  for (const act of acts) {
    lines.push(`• [${act.role}] id=${act.type_id} HP=${act.hp}${act.hidden ? " (hidden)" : ""}`);
  }
  const text = lines.join("\n");
  elInspector.textContent = text;

  if (showMobileToast && window.innerWidth <= 860) {
    elMobileInspector.textContent = text;
    elMobileInspector.classList.remove("hidden");
  }
}

// ---------------------------------------------------------------------------
// Mouse, wheel, and touch (pan + pinch zoom + tap inspect) events
// ---------------------------------------------------------------------------
canvas.addEventListener("mousedown", (e) => {
  if (!D) return;
  dragging = true;
  dragSX = e.clientX;
  dragSY = e.clientY;
  dragOX = ox;
  dragOY = oy;
});

window.addEventListener("mouseup", () => {
  dragging = false;
});

window.addEventListener("mousemove", (e) => {
  if (!D) return;
  const rect = canvas.getBoundingClientRect();
  if (dragging) {
    ox = dragOX + (e.clientX - dragSX);
    oy = dragOY + (e.clientY - dragSY);
    render();
    return;
  }
  if (e.target !== canvas) return;
  const tx = Math.floor((e.clientX - rect.left - ox) / scale);
  const ty = Math.floor((e.clientY - rect.top - oy) / scale);
  if (tx !== hoverX || ty !== hoverY) {
    hoverX = tx;
    hoverY = ty;
    updateInspector(tx, ty, false);
    render();
  }
});

canvas.addEventListener(
  "wheel",
  (e) => {
    if (!D) return;
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    zoomAt(mx, my, e.deltaY < 0 ? 1.15 : 1 / 1.15);
  },
  { passive: false }
);

// Touch support
let touchMode = null;
let touchStartX = 0;
let touchStartY = 0;
let touchStartOX = 0;
let touchStartOY = 0;
let touchMoved = false;
let pinchStartDist = 0;
let pinchStartScale = 20;

function touchDist(t0, t1) {
  const dx = t1.clientX - t0.clientX;
  const dy = t1.clientY - t0.clientY;
  return Math.hypot(dx, dy);
}

canvas.addEventListener(
  "touchstart",
  (e) => {
    if (!D) return;
    if (e.touches.length === 1) {
      touchMode = "pan";
      touchMoved = false;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      touchStartOX = ox;
      touchStartOY = oy;
    } else if (e.touches.length === 2) {
      touchMode = "pinch";
      touchMoved = true;
      pinchStartDist = Math.max(1, touchDist(e.touches[0], e.touches[1]));
      pinchStartScale = scale;
    }
  },
  { passive: true }
);

canvas.addEventListener(
  "touchmove",
  (e) => {
    if (!D) return;
    e.preventDefault();
    if (touchMode === "pan" && e.touches.length === 1) {
      const dx = e.touches[0].clientX - touchStartX;
      const dy = e.touches[0].clientY - touchStartY;
      if (Math.hypot(dx, dy) > 6) touchMoved = true;
      ox = touchStartOX + dx;
      oy = touchStartOY + dy;
      render();
    } else if (touchMode === "pinch" && e.touches.length === 2) {
      const rect = canvas.getBoundingClientRect();
      const d = Math.max(1, touchDist(e.touches[0], e.touches[1]));
      const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
      const my = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
      const desiredScale = Math.max(4, Math.min(64, pinchStartScale * (d / pinchStartDist)));
      const factor = desiredScale / scale;
      zoomAt(mx, my, factor);
    }
  },
  { passive: false }
);

canvas.addEventListener("touchend", (e) => {
  if (!D) return;
  if (touchMode === "pan" && !touchMoved && e.changedTouches.length === 1) {
    const rect = canvas.getBoundingClientRect();
    const t = e.changedTouches[0];
    const tx = Math.floor((t.clientX - rect.left - ox) / scale);
    const ty = Math.floor((t.clientY - rect.top - oy) / scale);
    hoverX = tx;
    hoverY = ty;
    updateInspector(tx, ty, true);
    render();
  }
  if (e.touches.length === 0) touchMode = null;
});

elMobileInspector.addEventListener("click", () => {
  elMobileInspector.classList.add("hidden");
});

// ---------------------------------------------------------------------------
// Controls, drag-and-drop, auth form, and keyboard shortcuts
// ---------------------------------------------------------------------------
for (const id of ["optFullMap", "optLoot", "optTraps", "optEnemies", "optSecrets", "optGrid", "optMarkSkip", "optRoute"]) {
  document.getElementById(id).addEventListener("change", () => {
    savePrefs();
    render();
  });
}
for (const id of ["optWantCrates", "optWantEnemies", "optWantTorches"]) {
  document.getElementById(id).addEventListener("change", () => {
    savePrefs();
    classifyRooms();
    render();
  });
}

document.getElementById("btnFit").addEventListener("click", () => { fitMap(); closeMobileDrawer(); });
document.getElementById("btnHero").addEventListener("click", () => { centerHero(); closeMobileDrawer(); });
document.getElementById("btnNextLoot").addEventListener("click", () => { jumpNextLoot(); closeMobileDrawer(); });
document.getElementById("btnMobileNext").addEventListener("click", jumpNextLoot);
document.getElementById("btnZoomIn").addEventListener("click", () => {
  const rect = canvas.getBoundingClientRect();
  zoomAt(rect.width / 2, rect.height / 2, 1.25);
});
document.getElementById("btnZoomOut").addEventListener("click", () => {
  const rect = canvas.getBoundingClientRect();
  zoomAt(rect.width / 2, rect.height / 2, 1 / 1.25);
});

elBtnSync.addEventListener("click", () => { doCloudSync(); closeMobileDrawer(); });
elBtnMobileSync.addEventListener("click", doCloudSync);
document.getElementById("btnStatusSync").addEventListener("click", doCloudSync);

elAutoRefresh.addEventListener("change", () => {
  savePrefs();
  configureAutoRefresh();
});

elBtnAuthAction.addEventListener("click", () => {
  if (session) {
    stopAutoRefresh();
    saveSession(null);
    saveAppPass("");
    elInputEmail.value = "";
    elInputPassword.value = "";
    elInputAppPass.value = "";
    parsedData = null;
    D = null;
    lastDungeonKey = "";
    levelLootItems = [];
    excludedLootLabels.clear();
    activeLegendHighlights.clear();
    activeLootHighlights.clear();
    renderLootFilterList();
    computeHighlights();
    hideStatusOverlay();
    render();
    showAuthOverlay(false);
    closeMobileDrawer();
  } else {
    showAuthOverlay(Boolean(parsedData));
    closeMobileDrawer();
  }
});

elBtnCloseAuth.addEventListener("click", hideAuthOverlay);

elLoginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  elAuthError.classList.add("hidden");
  elBtnLoginSubmit.disabled = true;
  elBtnLoginSubmit.textContent = "Signing in...";
  try {
    const remember = elOptRemember ? elOptRemember.checked : true;
    await doLogin(elInputEmail.value, elInputPassword.value, elInputAppPass.value, remember);
    hideAuthOverlay();
    configureAutoRefresh();
    await doCloudSync();
  } catch (err) {
    elAuthError.textContent = err?.message || String(err);
    elAuthError.classList.remove("hidden");
  } finally {
    // Always wipe password field from DOM, even if login failed
    elInputPassword.value = "";
    elBtnLoginSubmit.disabled = false;
    elBtnLoginSubmit.textContent = "Sign In & Sync Map";
  }
});

for (const inputId of ["fileInput", "fileInputModal", "fileInputStatus"]) {
  const input = document.getElementById(inputId);
  input.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (file) loadLocalGuildFile(file);
    e.target.value = "";
  });
}

// Drag-and-drop guild.dat anywhere on the window
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (e.dataTransfer?.types?.includes("Files")) {
    e.preventDefault();
    dragDepth++;
    elDropOverlay.classList.remove("hidden");
  }
});
window.addEventListener("dragover", (e) => {
  if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) elDropOverlay.classList.add("hidden");
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  elDropOverlay.classList.add("hidden");
  const file = e.dataTransfer?.files?.[0];
  if (file) loadLocalGuildFile(file);
});

// Mobile sidebar drawer
document.getElementById("btnMenuToggle").addEventListener("click", () => {
  document.body.classList.toggle("drawer-open");
});
document.getElementById("sidebarBackdrop").addEventListener("click", closeMobileDrawer);

elBtnClearHighlight.addEventListener("click", clearHighlights);
elBtnBannerClear.addEventListener("click", clearHighlights);
elBtnBannerNext.addEventListener("click", () => jumpToHighlightTarget(true));

elLegendGrid.addEventListener("click", (e) => {
  const btn = e.target.closest(".leg-item[data-hl]");
  if (!btn || !D) return;
  const key = btn.dataset.hl;
  if (activeLegendHighlights.has(key)) {
    activeLegendHighlights.delete(key);
  } else {
    activeLegendHighlights.add(key);
  }
  computeHighlights();
  render();
});

elLootPresets.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-preset]");
  if (!btn || btn.disabled) return;
  applyLootPreset(btn.dataset.preset);
});

elLootSearchInput.addEventListener("input", () => {
  lootSearchQuery = elLootSearchInput.value;
  renderLootFilterList();
});

// Keyboard shortcuts (ignored while typing in an input)
window.addEventListener("keydown", (e) => {
  const tag = e.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (e.key === "Escape") {
    if (activeLegendHighlights.size > 0 || activeLootHighlights.size > 0) clearHighlights();
  } else if (e.key === "r" || e.key === "R") {
    if (session) doCloudSync();
  } else if (e.key === "f" || e.key === "F") {
    fitMap();
  } else if (e.key === "h" || e.key === "H") {
    centerHero();
  } else if (e.key === "n" || e.key === "N") {
    jumpNextLoot();
  } else if (e.key === "+" || e.key === "=") {
    const rect = canvas.getBoundingClientRect();
    zoomAt(rect.width / 2, rect.height / 2, 1.25);
  } else if (e.key === "-") {
    const rect = canvas.getBoundingClientRect();
    zoomAt(rect.width / 2, rect.height / 2, 1 / 1.25);
  }
});

window.addEventListener("resize", resize);

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------
(async function init() {
  loadPrefs();
  updateAuthUi();
  resize();
  await checkApiHealth();

  if (session) {
    configureAutoRefresh();
    await doCloudSync();
  } else {
    showAuthOverlay(false);
  }
})();
