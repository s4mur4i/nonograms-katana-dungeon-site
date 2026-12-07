// Binary decoder & ucdevs.com protocol helpers for Nonograms Katana guild.dat
// Pure client-side JavaScript port of tools/dungeon_map.py (read-only).

import { BOSS_IDS, ITEM_NAMES, RW_INFO } from "./tables.js";

export const LOGIN_SALT = "unrXCLIgzba8BkfxKaSsPMypR6vpYcuO";
export const LOGIN_MAGIC = 445454786; // 0x1A8CE252

const GUILD_XOR_SEED = 523260599;
const GUILD_XOR_ADD = 286331153;
const GUILD_XOR_MUL = 13;
const GUILD_HDR_XOR = 1934758184; // ((523260599 + 286331153) * 13) >>> 0

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: false });
const UTF8_ENCODER = new TextEncoder();

// ---------------------------------------------------------------------------
// SHA-256 + Base64 for client-side login password hashing
// ---------------------------------------------------------------------------

function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

// Pure-JS SHA-256 fallback in case Web Crypto API is unavailable (e.g. plain HTTP LAN)
function sha256Fallback(data) {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLen = data.length * 8;
  const padLen = ((data.length + 9 + 63) & ~63);
  const buf = new Uint8Array(padLen);
  buf.set(data);
  buf[data.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(padLen - 4, bitLen >>> 0, false);

  const W = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, H[i], false);
  return out;
}

export async function hashPassword(password) {
  const bytes = UTF8_ENCODER.encode(LOGIN_SALT + password.trim());
  if (globalThis.crypto && globalThis.crypto.subtle) {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return bytesToBase64(new Uint8Array(digest));
  }
  return bytesToBase64(sha256Fallback(bytes));
}

export function generateUid() {
  const arr = new Uint8Array(16);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < 16; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------------------------------------------------------------------------
// Binary reader matching Java DataInputStream (big-endian) + fg2 helpers
// ---------------------------------------------------------------------------

export class BinReader {
  constructor(data) {
    this.buf = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.dv = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
    this.pos = 0;
    this.n = this.buf.length;
  }

  remaining() {
    return this.n - this.pos;
  }

  readBytes(count) {
    if (this.pos + count > this.n) {
      throw new Error(`Unexpected EOF at ${this.pos}/${this.n} (need ${count} bytes)`);
    }
    const out = this.buf.subarray(this.pos, this.pos + count);
    this.pos += count;
    return out;
  }

  skip(count) {
    if (this.pos + count > this.n) {
      throw new Error(`Unexpected EOF skipping ${count} bytes at ${this.pos}/${this.n}`);
    }
    this.pos += count;
  }

  u8() {
    if (this.pos + 1 > this.n) throw new Error(`Unexpected EOF at ${this.pos}/${this.n}`);
    return this.buf[this.pos++];
  }

  i8() {
    if (this.pos + 1 > this.n) throw new Error(`Unexpected EOF at ${this.pos}/${this.n}`);
    const v = this.dv.getInt8(this.pos);
    this.pos += 1;
    return v;
  }

  u16() {
    if (this.pos + 2 > this.n) throw new Error(`Unexpected EOF at ${this.pos}/${this.n}`);
    const v = this.dv.getUint16(this.pos, false);
    this.pos += 2;
    return v;
  }

  i16() {
    if (this.pos + 2 > this.n) throw new Error(`Unexpected EOF at ${this.pos}/${this.n}`);
    const v = this.dv.getInt16(this.pos, false);
    this.pos += 2;
    return v;
  }

  u32() {
    if (this.pos + 4 > this.n) throw new Error(`Unexpected EOF at ${this.pos}/${this.n}`);
    const v = this.dv.getUint32(this.pos, false);
    this.pos += 4;
    return v;
  }

  i32() {
    if (this.pos + 4 > this.n) throw new Error(`Unexpected EOF at ${this.pos}/${this.n}`);
    const v = this.dv.getInt32(this.pos, false);
    this.pos += 4;
    return v;
  }

  readUtf() {
    const length = this.u16();
    return UTF8_DECODER.decode(this.readBytes(length));
  }

  fg2E0() {
    const b = this.u8();
    if (b < 128) return b;
    return ((b & 0x7f) << 8) | this.u8();
  }

  fg2F0() {
    const s = this.u16();
    if (s < 32768) return s;
    return (((s & 0x7fff) << 16) | this.u16()) >>> 0;
  }

  fg2G0() {
    const length = this.u8();
    if (length === 0) return "";
    return UTF8_DECODER.decode(this.readBytes(length));
  }
}

// ---------------------------------------------------------------------------
// Login & SyncGet4 binary payload parsers
// ---------------------------------------------------------------------------

export function parseLoginResponse(rawBytes, uid) {
  const r = new BinReader(rawBytes);
  const magic = r.i32();
  if (magic !== LOGIN_MAGIC) {
    throw new Error(`Unexpected login magic: ${magic} (expected ${LOGIN_MAGIC})`);
  }
  const status = r.i32();
  if ((status & 0xffff) !== 0) {
    throw new Error(`Login rejected by server (status=${status & 0xffff})`);
  }
  const sessionId = String(r.i32());
  const sessionToken = r.readUtf();
  const userName = r.readUtf();
  const userAvatar = r.i32();
  return {
    idn1: sessionId,
    idn2: sessionToken,
    user_name: userName,
    user_avatar: userAvatar,
    uid,
    logged_in_at: new Date().toISOString(),
  };
}

export function parseSyncGetResponse(rawBytes) {
  const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
  if (bytes.length < 8) {
    throw new Error(`Invalid syncget4 response length: ${bytes.length} bytes`);
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len1 = dv.getUint32(0, false);
  const len2 = dv.getUint32(4, false);
  if (len2 === 0) {
    throw new Error("Cloud save contains no Guild/Dungeon data (len2 == 0).");
  }
  if (bytes.length < 16) {
    throw new Error("Truncated syncget4 header.");
  }
  const meta1 = dv.getUint32(8, false);
  const meta2 = dv.getUint32(12, false);
  const expectedTotal = 16 + len1 + len2;
  if (bytes.length !== expectedTotal) {
    throw new Error(
      `Sync payload size mismatch: got ${bytes.length}, expected ${expectedTotal} (len1=${len1}, len2=${len2})`
    );
  }
  const guildBytes = bytes.slice(16 + len1, 16 + len1 + len2);
  return {
    guildBytes,
    meta: { puzzles_bytes: len1, guild_bytes: len2, meta1, meta2 },
  };
}

// ---------------------------------------------------------------------------
// guild.dat XOR decoder (ea1.g / ea1.h) + gzip + vj0 + hw parser
// ---------------------------------------------------------------------------

export function ea1PeekHeader(raw) {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const w = (dv.getUint32(0, true) ^ GUILD_HDR_XOR) >>> 0;
  // Byte-swap LE -> BE
  return (
    (((w & 0x000000ff) << 24) |
      ((w & 0x0000ff00) << 8) |
      ((w >>> 8) & 0x0000ff00) |
      ((w >>> 24) & 0x000000ff)) >>> 0
  );
}

export function ea1Decode(rawInput) {
  const raw = rawInput instanceof Uint8Array ? rawInput : new Uint8Array(rawInput);
  if (raw.length < 52) {
    throw new Error(`guild.dat too short (${raw.length} bytes)`);
  }
  const hdr = ea1PeekHeader(raw);
  const version = hdr >>> 16;

  let payloadLen;
  let expectedCsum = null;
  if (version >= 17) {
    payloadLen = raw.length - 4;
    const rawDv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    expectedCsum = rawDv.getUint32(payloadLen, true);
  } else {
    payloadLen = raw.length;
  }

  const out = new Uint8Array(payloadLen);
  out.set(raw.subarray(0, payloadLen));
  const outDv = new DataView(out.buffer);
  const aligned = payloadLen - (payloadLen & 3);

  let key = GUILD_XOR_SEED >>> 0;
  let csum = 0;

  for (let off = 0; off < aligned; off += 4) {
    key = Math.imul((key + GUILD_XOR_ADD) >>> 0, GUILD_XOR_MUL) >>> 0;
    const word = (outDv.getUint32(off, true) ^ key) >>> 0;
    csum = (csum ^ word) >>> 0;
    outDv.setUint32(off, word, true);
  }

  let shift = 0;
  for (let off = aligned; off < payloadLen; off++) {
    const b = (out[off] ^ (key & 0xff)) & 0xff;
    out[off] = b;
    csum = (csum ^ ((b << (shift * 8)) >>> 0)) >>> 0;
    key = key >>> 8;
    shift += 1;
  }

  const checksumOk = expectedCsum === null || (csum >>> 0) === expectedCsum;
  return { decoded: out, version, checksumOk };
}

export async function gunzipBytes(gzBytes) {
  if (typeof DecompressionStream === "function") {
    const stream = new Blob([gzBytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }
  throw new Error("This browser does not support native DecompressionStream('gzip').");
}

export function dungeonLevelName(levelId) {
  if (levelId === 100) return "CL";
  if (levelId >= 23) return "E" + String.fromCharCode(levelId + 42); // EA..ED
  if (levelId >= 19) return "6" + String.fromCharCode((levelId - 19) + 65); // 6A..6D
  if (levelId >= 15) return `F${levelId - 14}`; // F1..F4
  return `${Math.floor(levelId / 3) + 1}${String.fromCharCode((((levelId % 3) + 3) % 3) + 65)}`; // 1A..5C
}

function readCq(r) {
  const flags = r.i32();
  const z2 = (flags & 1) !== 0;
  const z3 = (flags & 2) !== 0;
  const res = {};
  while (true) {
    let itemId;
    if (z3) itemId = r.fg2E0();
    else itemId = z2 ? r.u16() : r.i32();
    if (itemId === 0) return res;
    const qty = z2 ? r.fg2F0() : r.i32();
    res[itemId] = qty;
  }
}

function readUw(r, hasXp) {
  const b = r.u8();
  const aId = r.fg2E0();
  r.i32(); // seed
  const tier = r.u8();
  const bId = (b & 4) ? r.fg2E0() : aId;
  const stats = [r.u8(), r.u8(), r.u8(), r.u8()];
  const skills = r.i32();
  r.i32(); // reserved 0
  const hBits = (b & 1) ? r.u8() : 0;
  const name = (b & 2) ? r.fg2G0() : "";
  if (hasXp) {
    r.i32();
    r.i32();
    const k = r.i8();
    if (k > 0) r.u16();
  }
  return { id: aId, form_id: bId, tier, name, stats, skills, h: hBits };
}

function readQw(r, z2) {
  const b = r.u8();
  const x = z2 ? r.u8() : r.i16();
  const y = z2 ? r.u8() : r.i16();
  let g = 0;
  if (b & 16) {
    g = r.u16();
    if (g === 65535) g = -1;
  }
  const h = (b & 32) ? r.fg2E0() : 0;
  return {
    x,
    y,
    flipped: Boolean(b & 1),
    seen: Boolean(b & 2),
    opened: Boolean(b & 4),
    broken: Boolean(b & 8),
    loot_item: g,
    param: h,
  };
}

function readAw(r, version, z2) {
  const obj = readQw(r, z2);
  const flags = version >= 27 ? r.u16() : r.u8();
  const hp = r.i16();
  const k = r.u8();
  let status = 0;
  if (flags & 1) {
    status = version >= 18 ? r.u16() : 1024;
  }
  for (const bit of [2, 4, 8, 16, 32, 64, 128, 256, 512]) {
    if (flags & bit) r.u8();
  }
  obj.hp = hp;
  obj.k = k;
  obj.status = status;
  return obj;
}

function readMw(r, version, z2) {
  const actor = readAw(r, version, z2);
  const s = r.i16();
  const energy = r.i16();
  const mp = r.u16();
  if (version < 18) {
    actor.status = r.u16();
  }
  const xp = r.i32();
  const cVal = r.u8();
  r.u8();
  r.i16();
  r.i32();
  const inv = readCq(r);
  if (s & 1) {
    const cnt = r.u8();
    for (let i = 0; i < cnt; i++) readUw(r, false);
  }
  if (s & 2) r.u8();
  r.i32();
  actor.energy = energy;
  actor.mp = mp;
  actor.xp = xp;
  actor.c_val = cVal;
  actor.inv_count = Object.keys(inv).length;
  return actor;
}

function titleCaseWord(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : "";
}

function parseHw(r, version) {
  const s = r.i16();
  const seed = r.i32();
  const levelId = r.i8();
  const yVal = r.i8();
  r.i32();
  r.i32();
  const w = r.u16();
  const h = r.u16();
  const nTiles = w * h;
  r.i32(); // rng_w
  r.i32(); // rng_x
  const extraA = (s & 16) ? r.u8() : 0;

  const z2 = version >= 12 && w < 256 && h < 256;
  const z3 = version >= 18;

  const tilesA = new Uint8Array(nTiles);
  const tilesB = new Uint8Array(nTiles);
  const explored = new Uint8Array(nTiles);

  let idx = 0;
  while (idx < nTiles) {
    let b = r.u8();
    let a = b & 15;
    let run = 0;
    if (a === 15) {
      run = ((b >> 4) & 15) + 2;
      b = r.u8();
      a = b & 15;
    }
    const subBits = b & 112;
    const sub = subBits === 112 ? r.u8() : (subBits >> 4);
    const exp = (b & 128) ? 1 : 0;

    const count = 1 + run;
    if (idx + count > nTiles) {
      throw new Error(`Tile RLE overflow at ${idx}+${count} > ${nTiles}`);
    }
    for (let k = 0; k < count; k++) {
      tilesA[idx + k] = a;
      tilesB[idx + k] = sub;
      explored[idx + k] = exp;
    }
    idx += count;
  }

  // Static objects list (this.n)
  const objCount = r.i32();
  const objects = [];
  for (let i = 0; i < objCount; i++) {
    const typeId = z3 ? r.fg2E0() : r.u16();
    const obj = readQw(r, z2);
    obj.type_id = typeId;
    const [cat, defaultLabel] = RW_INFO[typeId] || ["decor", ""];
    const lootId = obj.loot_item;
    const lootName = lootId > 0 ? (ITEM_NAMES[lootId] || `Item #${lootId}`) : defaultLabel;
    obj.category = cat;
    obj.label = lootName || `${titleCaseWord(cat)} #${typeId}`;
    objects.push(obj);
  }

  let hero = null;
  if (s & 2) {
    r.i16();
    hero = readMw(r, version, z2);
    hero.type_id = 180;
  }

  if (s & 4) {
    r.i8(); // companion hero index
  }

  if (s & 32) {
    const famCnt = r.u8();
    for (let i = 0; i < famCnt; i++) {
      const b4 = r.u8();
      if (b4 & 1) r.skip(8);
    }
  }

  if (s & 64) {
    const pCnt = r.u8();
    for (let i = 0; i < pCnt; i++) readUw(r, false);
  }

  // Actors list (this.o)
  const actorCount = r.i32();
  const actors = [];
  let hasQ = false;
  for (let i = 0; i < actorCount; i++) {
    const typeId = z3 ? r.fg2E0() : r.u16();
    let actor;
    if (typeId === 180) {
      actor = readMw(r, version, z2);
      actor.type_id = 180;
      actor.role = "hero";
      hero = actor;
    } else {
      actor = readAw(r, version, z2);
      actor.type_id = typeId;
      if (typeId === 199) {
        hasQ = true;
        actor.role = "npc";
      } else if (typeId === 198) {
        actor.role = "boss";
      } else if (typeId >= 195 && typeId < 198) {
        actor.role = "familiar";
      } else if (BOSS_IDS.has(typeId)) {
        actor.role = "boss";
      } else {
        actor.role = "enemy";
      }
    }
    actors.push(actor);
  }

  if (!hasQ) {
    r.i16();
  }

  if (s & 1) {
    const cnt = r.u16();
    r.skip(cnt * 4);
  }

  const specialPoints = [];
  if (s & 1792) {
    for (let slot = 0; slot < 3; slot++) {
      if (s & (256 << slot)) {
        const px = z2 ? r.u8() : r.i16();
        const py = z2 ? r.u8() : r.i16();
        specialPoints.push({ slot, x: px, y: py });
      }
    }
  }

  return {
    level_id: levelId,
    level_name: dungeonLevelName(levelId),
    seed,
    width: w,
    height: h,
    flags: s,
    y_val: yVal,
    extra_a: extraA,
    tiles_a: tilesA,
    tiles_b: tilesB,
    explored,
    objects,
    actors,
    hero,
    special_points: specialPoints,
  };
}

function formatTimestamp(ts) {
  if (!ts || ts <= 0) return "unknown";
  const d = new Date(ts * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

export async function parseGuildDat(rawInput, gunzipFn = gunzipBytes) {
  const { decoded, version: peekVersion, checksumOk } = ea1Decode(rawInput);
  if (!checksumOk) {
    throw new Error("guild.dat XOR checksum mismatch (corrupted or unsupported format)");
  }

  const hdr = new BinReader(decoded.subarray(0, 48));
  const i6 = hdr.u32();
  const saveTs = hdr.u32();
  const hdrVersion = i6 >>> 16;
  const version = hdrVersion !== peekVersion ? hdrVersion : peekVersion;

  const body = await gunzipFn(decoded.subarray(48));
  const r = new BinReader(body);

  // --- vj0.m2() body layout ---
  r.u8(); // F
  r.skip(16); // h[16]
  r.skip(5); // i[5]
  r.u8(); // 0
  const r112 = r.u16();
  const jLen = r.u8();
  r.u8(); // T0
  r.u16(); // U0
  r.u32(); // V0
  r.u32(); // 0
  r.skip(jLen);

  const wi0A = r.u8();
  if (wi0A !== 0) {
    r.skip(20);
  }

  r.skip(8 * 4 + 8 + 4);
  readCq(r); // K
  readCq(r); // L
  readCq(r); // M

  const cp1 = r.i32();
  if (cp1 !== 653459456) {
    throw new Error(
      `guild.dat v${version}: Checkpoint 1 mismatch at pos ${r.pos - 4}: got 0x${(cp1 >>> 0).toString(16)}, expected 0x26f30000`
    );
  }

  // Buildings (ni0[])
  while (true) {
    const bId = r.u8();
    if (bId === 0) break;
    r.u8(); // B0
    const i14 = r.i32();
    if (i14 & 4) {
      if (i14 & 128) r.i32();
      else r.i16();
    }
    if (i14 & 32) r.i32();
    const len4 = r.u8();
    if (len4 > 0) {
      if (i14 & 8) r.u8();
      r.skip(len4 * 4);
    }
    if (i14 & 16) r.skip(14);
    if (i14 & 1) r.skip(6);
    if (i14 & 2) r.skip(4);
    if (i14 & 64) r.skip(14);
  }

  const cp2 = r.i32();
  if (cp2 !== 657588224) {
    throw new Error(
      `guild.dat v${version}: Checkpoint 2 mismatch at pos ${r.pos - 4}: got 0x${(cp2 >>> 0).toString(16)}, expected 0x27320000`
    );
  }

  // Quests (kj0[])
  while (true) {
    const qId = r.u16();
    if (qId === 0) break;
    r.skip(8);
  }

  // Stats (pj0)
  const i23 = r.i32();
  readCq(r); // a
  readCq(r); // b
  if (i23 & 2) readCq(r); // c
  if (i23 & 2048) readCq(r); // d
  r.skip(8 * 4);
  if (i23 & 256) r.i32();
  if (i23 & 1) r.skip(9 * 4);
  if (i23 & 32) r.skip(10 * 4);
  if (i23 & 128) r.skip(8 * 4);
  if (i23 & 1024) r.skip(35 * 4);
  if (i23 & 4) r.i32();
  if (i23 & 8) r.skip(10);
  if (i23 & 64) r.i32();
  if (i23 & 8192) r.skip(5 * 4);
  if (i23 & 16384) r.skip(18 * 4);
  if (i23 & 32768) {
    r.i32();
    readCq(r); // e
  }

  const cp3 = r.u16();
  if (cp3 !== 10240) {
    throw new Error(
      `guild.dat v${version}: Checkpoint 3 mismatch at pos ${r.pos - 2}: got 0x${cp3.toString(16)}, expected 0x2800`
    );
  }

  // Crafts/trades (A1)
  while (true) {
    const kId = r.u16();
    if (kId === 0) break;
    r.u16();
  }

  r.skip(4);
  r.skip(5 * 4);
  r.skip(4);
  r.skip(4);

  if (i6 & 2048) r.skip(26);

  r.skip(6);
  if (r112 & 16) r.skip(18);
  if (i6 & 1024) r.skip(4);

  // Heroes (this.l[20])
  for (let hIdx = 0; hIdx < 20; hIdx++) {
    const s = r.u16();
    if (s & 1) {
      r.i32(); // xp
      r.skip(version <= 27 ? 18 : 19); // nw.h skills (18 in v27, 19 in v28)
      r.u8(); // 0
      for (let eIdx = 0; eIdx < 4; eIdx++) {
        const eb = r.u8();
        if (eb !== 0) r.u16();
      }
      r.skip(8);
    }
    if (s & 2) {
      const cnt = r.u16();
      r.skip(cnt * 2);
    }
    r.i32();
    if (s & 8) r.fg2G0();
    if (s & 4) {
      const cnt = r.u8();
      for (let uIdx = 0; uIdx < cnt; uIdx++) readUw(r, true);
    }
  }

  // L0 + M0
  const l0Cnt = r.u8();
  r.skip(l0Cnt);
  const m0Cnt = r.u8();
  for (let i = 0; i < m0Cnt; i++) readUw(r, false);

  r.skip(14);

  const dungeonMode = r.u8();
  const result = {
    guild_version: version,
    save_timestamp: saveTs,
    save_time_str: formatTimestamp(saveTs),
    dungeon_mode: dungeonMode,
    dungeon: null,
  };
  if (dungeonMode === 1) {
    result.dungeon = parseHw(r, version);
  }
  return result;
}
