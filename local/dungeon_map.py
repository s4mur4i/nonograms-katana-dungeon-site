#!/usr/bin/env python3
"""Read-only live dungeon full-map viewer for Nonograms Katana.

Fetches your cloud save via ucdevs.com's read-only `syncget4.php` endpoint
(never writes or calls `syncput4.php`), decodes the `guild.dat` chunk, parses
the active interactive dungeon (`hw`), and renders a self-contained interactive
HTML5 Canvas full minimap (walls, corridors, doors, secret walls, traps, chests
with exact pre-rolled loot, shrines, portals, enemies, bosses, and hero).

Usage:
  python local/dungeon_map.py --login        # Sign in once (caches token in local/private/)
  python local/dungeon_map.py                # Sync (read-only) & open full map
  python local/dungeon_map.py --watch 15     # Auto-refresh map every 15s
  python local/dungeon_map.py --file path    # Render an offline guild.dat file
"""

from __future__ import annotations

import argparse
import base64
import datetime
import getpass
import gzip
import hashlib
import json
import os
import struct
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import webbrowser
from pathlib import Path
from typing import Any

# Allow running directly as `python local/dungeon_map.py`.
# All local state (.env, private/) lives next to this script, kept apart from
# the Worker's Cloudflare credentials in the repo-root .env.
SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from dungeon_tables import BOSS_IDS, ITEM_NAMES, RW_INFO

LOGIN_URL = "https://ucdevs.com/ujc/login.php"
SYNCGET_URL = "https://ucdevs.com/ujc/syncget4.php"
LOGIN_SALT = "unrXCLIgzba8BkfxKaSsPMypR6vpYcuO"
LOGIN_MAGIC = 445454786  # 0x1A8CE252

GUILD_XOR_SEED = 523260599
GUILD_XOR_ADD = 286331153
GUILD_XOR_MUL = 13
GUILD_HDR_XOR = 1934758184  # ((523260599 + 286331153) * 13) & 0xFFFFFFFF

PRIVATE_DIR = REPO_ROOT / "private"
SESSION_PATH = PRIVATE_DIR / "nk_session.json"
LAST_GUILD_PATH = PRIVATE_DIR / "last_guild.dat"
DEFAULT_HTML_PATH = PRIVATE_DIR / "dungeon_map.html"


# ---------------------------------------------------------------------------
# Environment / Session helpers (never committed — stored in private/ or .env)
# ---------------------------------------------------------------------------

def load_dotenv(path: Path) -> dict[str, str]:
    env: dict[str, str] = {}
    if not path.is_file():
        return env
    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        env[k] = v
    return env


def load_session(path: Path = SESSION_PATH) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def save_session(data: dict[str, Any], path: Path = SESSION_PATH) -> None:
    # Session token is a credential: keep dir and file owner-only.
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(json.dumps(data, indent=2))
    os.chmod(path, 0o600)  # also tighten a pre-existing file


def get_or_create_uid(session: dict[str, Any]) -> str:
    uid = session.get("uid")
    if isinstance(uid, str) and len(uid) == 32:
        return uid
    return uuid.uuid4().hex[:32]


# ---------------------------------------------------------------------------
# Binary reader matching Java DataInputStream (big-endian) + fg2 helpers
# ---------------------------------------------------------------------------

class BinReader:
    def __init__(self, data: bytes) -> None:
        self.buf = data
        self.pos = 0
        self.n = len(data)

    def remaining(self) -> int:
        return self.n - self.pos

    def read_bytes(self, count: int) -> bytes:
        if self.pos + count > self.n:
            raise EOFError(f"Unexpected EOF at {self.pos}/{self.n} (need {count} bytes)")
        out = self.buf[self.pos : self.pos + count]
        self.pos += count
        return out

    def skip(self, count: int) -> None:
        if self.pos + count > self.n:
            raise EOFError(f"Unexpected EOF skipping {count} bytes at {self.pos}/{self.n}")
        self.pos += count

    def u8(self) -> int:
        b = self.buf[self.pos]
        self.pos += 1
        return b

    def i8(self) -> int:
        v = struct.unpack_from(">b", self.buf, self.pos)[0]
        self.pos += 1
        return v

    def u16(self) -> int:
        v = struct.unpack_from(">H", self.buf, self.pos)[0]
        self.pos += 2
        return v

    def i16(self) -> int:
        v = struct.unpack_from(">h", self.buf, self.pos)[0]
        self.pos += 2
        return v

    def u32(self) -> int:
        v = struct.unpack_from(">I", self.buf, self.pos)[0]
        self.pos += 4
        return v

    def i32(self) -> int:
        v = struct.unpack_from(">i", self.buf, self.pos)[0]
        self.pos += 4
        return v

    def i64(self) -> int:
        v = struct.unpack_from(">q", self.buf, self.pos)[0]
        self.pos += 8
        return v

    def read_utf(self) -> str:
        """Java DataInputStream.readUTF()."""
        length = self.u16()
        return self.read_bytes(length).decode("utf-8", errors="replace")

    def fg2_e0(self) -> int:
        """Compact 1-or-2 byte unsigned int (fg2.e0)."""
        b = self.u8()
        if b < 128:
            return b
        return ((b & 0x7F) << 8) | self.u8()

    def fg2_f0(self) -> int:
        """Compact 2-or-4 byte unsigned int (fg2.f0)."""
        s = self.u16()
        if s < 32768:
            return s
        return ((s & 0x7FFF) << 16) | self.u16()

    def fg2_g0(self) -> str:
        """1-byte length-prefixed string (fg2.g0)."""
        length = self.u8()
        if length == 0:
            return ""
        return self.read_bytes(length).decode("utf-8", errors="replace")


# ---------------------------------------------------------------------------
# Network layer (login.php + read-only syncget4.php)
# ---------------------------------------------------------------------------

def _post_form(url: str, params: dict[str, str], timeout: int = 20) -> tuple[str, bytes]:
    body = urllib.parse.urlencode(params).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "Accept-Encoding": "identity",
            "User-Agent": "Dalvik/2.1.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            ctype = resp.headers.get("Content-Type", "")
            return ctype, resp.read()
    except urllib.error.HTTPError as exc:
        msg = exc.read().decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"HTTP {exc.code} from {url}: {msg or exc.reason}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Network error contacting {url}: {exc.reason}") from exc


def hash_password(password: str) -> str:
    digest = hashlib.sha256((LOGIN_SALT + password).encode("utf-8")).digest()
    return base64.b64encode(digest).decode("ascii")


def login(email: str, password: str, uid: str) -> dict[str, Any]:
    params = {
        "op": "login",
        "idn1": email.strip().lower(),
        "idn2": hash_password(password.strip()),
        "uid": uid,
        "lang": "en",
    }
    ctype, data = _post_form(LOGIN_URL, params)
    if "octet-stream" not in ctype.lower():
        text = data.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"Login failed (server replied): {text or ctype}")

    r = BinReader(data)
    magic = r.i32()
    if magic != LOGIN_MAGIC:
        raise RuntimeError(f"Unexpected login magic: {magic} (expected {LOGIN_MAGIC})")
    status = r.i32()
    if (status & 0xFFFF) != 0:
        raise RuntimeError(f"Login rejected by server (status={status & 0xFFFF})")
    session_id = str(r.i32())
    session_token = r.read_utf()
    user_name = r.read_utf()
    user_avatar = r.i32()
    return {
        "idn1": session_id,
        "idn2": session_token,
        "user_name": user_name,
        "user_avatar": user_avatar,
        "uid": uid,
        "logged_in_at": datetime.datetime.now().isoformat(timespec="seconds"),
    }


def fetch_cloud_guild(session: dict[str, Any]) -> tuple[bytes, dict[str, int]]:
    """Read-only sync download via syncget4.php. Never calls syncput4.php."""
    params = {
        "idn1": str(session["idn1"]),
        "idn2": str(session["idn2"]),
        "uid": str(session["uid"]),
    }
    ctype, data = _post_form(SYNCGET_URL, params)
    if "octet-stream" not in ctype.lower():
        text = data.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"Sync download failed (server replied): {text or ctype}")

    if len(data) < 8:
        raise RuntimeError(f"Invalid syncget4 response length: {len(data)} bytes")

    len1, len2 = struct.unpack_from(">II", data, 0)
    if len2 == 0:
        raise RuntimeError("Cloud save contains no Guild/Dungeon data (len2 == 0).")
    if len(data) < 16:
        raise RuntimeError("Truncated syncget4 header.")
    meta1, meta2 = struct.unpack_from(">II", data, 8)
    expected_total = 16 + len1 + len2
    if len(data) != expected_total:
        raise RuntimeError(
            f"Sync payload size mismatch: got {len(data)}, expected {expected_total} (len1={len1}, len2={len2})"
        )
    guild_bytes = data[16 + len1 : 16 + len1 + len2]
    return guild_bytes, {"puzzles_bytes": len1, "guild_bytes": len2, "meta1": meta1, "meta2": meta2}


# ---------------------------------------------------------------------------
# guild.dat XOR decoder (ea1.g / ea1.h) + vj0 + hw parser
# ---------------------------------------------------------------------------

def ea1_peek_header(raw: bytes) -> int:
    w = struct.unpack_from("<I", raw, 0)[0] ^ GUILD_HDR_XOR
    # Byte-swap LE -> BE
    return struct.unpack(">I", struct.pack("<I", w))[0]


def ea1_decode(raw: bytes) -> tuple[bytes, int, bool]:
    """Decode XOR-obfuscated guild.dat bytes (ea1.g). Returns (decoded, version, checksum_ok)."""
    if len(raw) < 52:
        raise ValueError(f"guild.dat too short ({len(raw)} bytes)")
    hdr = ea1_peek_header(raw)
    version = hdr >> 16
    if version >= 17:
        payload_len = len(raw) - 4
        expected_csum = struct.unpack_from("<I", raw, payload_len)[0]
    else:
        payload_len = len(raw)
        expected_csum = None

    out = bytearray(raw[:payload_len])
    aligned = payload_len - (payload_len & 3)
    key = GUILD_XOR_SEED
    csum = 0

    for off in range(0, aligned, 4):
        key = ((key + GUILD_XOR_ADD) * GUILD_XOR_MUL) & 0xFFFFFFFF
        word = struct.unpack_from("<I", out, off)[0] ^ key
        csum ^= word
        struct.pack_into("<I", out, off, word)

    shift = 0
    for off in range(aligned, payload_len):
        b = (out[off] ^ (key & 0xFF)) & 0xFF
        out[off] = b
        csum ^= b << (shift * 8)
        key >>= 8
        shift += 1

    checksum_ok = (expected_csum is None) or ((csum & 0xFFFFFFFF) == expected_csum)
    return bytes(out), version, checksum_ok


def dungeon_level_name(level_id: int) -> str:
    """Exact match for zw.g(level_id, 0)."""
    if level_id == 100:
        return "CL"
    if level_id >= 23:
        return "E" + chr(level_id + 42)  # EA..ED
    if level_id >= 19:
        return "6" + chr((level_id - 19) + 65)  # 6A..6D
    if level_id >= 15:
        return f"F{level_id - 14}"  # F1..F4
    return f"{(level_id // 3) + 1}{chr((level_id % 3) + 65)}"  # 1A..5C


def _read_cq(r: BinReader) -> dict[int, int]:
    """Read cq inventory/resource map (cq.m)."""
    flags = r.i32()
    z2 = (flags & 1) != 0
    z3 = (flags & 2) != 0
    res: dict[int, int] = {}
    while True:
        if z3:
            item_id = r.fg2_e0()
        else:
            item_id = r.u16() if z2 else r.i32()
        if item_id == 0:
            return res
        qty = r.fg2_f0() if z2 else r.i32()
        res[item_id] = qty


def _read_uw(r: BinReader, has_xp: bool) -> dict[str, Any]:
    """Read uw familiar/pet record (uw constructor)."""
    b = r.u8()
    a_id = r.fg2_e0()
    r.i32()  # seed (unused, must still be consumed)
    tier = r.u8()
    b_id = r.fg2_e0() if (b & 4) else a_id
    stats = (r.u8(), r.u8(), r.u8(), r.u8())
    skills = r.i32()
    r.i32()  # reserved 0
    h_bits = r.u8() if (b & 1) else 0
    name = r.fg2_g0() if (b & 2) else ""
    if has_xp:
        r.i32()
        r.i32()
        k = r.i8()
        if k > 0:
            r.u16()
    return {"id": a_id, "form_id": b_id, "tier": tier, "name": name, "stats": stats, "skills": skills, "h": h_bits}


def _read_qw(r: BinReader, z2: bool) -> dict[str, Any]:
    """Read qw dungeon object (qw.g)."""
    b = r.u8()
    if z2:
        x, y = r.u8(), r.u8()
    else:
        x, y = r.i16(), r.i16()
    g = 0
    if b & 16:
        g = r.u16()
        if g == 65535:
            g = -1
    h = r.fg2_e0() if (b & 32) else 0
    return {
        "x": x,
        "y": y,
        "flipped": bool(b & 1),
        "seen": bool(b & 2),
        "opened": bool(b & 4),
        "broken": bool(b & 8),
        "loot_item": g,
        "param": h,
    }


def _read_aw(r: BinReader, version: int, z2: bool) -> dict[str, Any]:
    """Read aw actor (enemy/boss/NPC/familiar/hero base) (aw.g)."""
    obj = _read_qw(r, z2)
    flags = r.u16() if version >= 27 else r.u8()
    hp = r.i16()
    k = r.u8()
    status = 0
    if flags & 1:
        status = r.u16() if version >= 18 else 1024
    for bit in (2, 4, 8, 16, 32, 64, 128, 256, 512):
        if flags & bit:
            r.u8()
    obj["hp"] = hp
    obj["k"] = k
    obj["status"] = status
    return obj


def _read_mw(r: BinReader, version: int, z2: bool) -> dict[str, Any]:
    """Read mw hero actor (mw.g)."""
    actor = _read_aw(r, version, z2)
    s = r.i16()
    energy = r.i16()
    mp = r.u16()
    if version < 18:
        actor["status"] = r.u16()
    xp = r.i32()
    c_val = r.u8()
    r.u8()
    r.i16()
    r.i32()
    inv = _read_cq(r)
    if s & 1:
        cnt = r.u8()
        for _ in range(cnt):
            _read_uw(r, False)
    if s & 2:
        r.u8()
    r.i32()
    actor["energy"] = energy
    actor["mp"] = mp
    actor["xp"] = xp
    actor["c_val"] = c_val
    actor["inv_count"] = len(inv)
    return actor


def _parse_hw(r: BinReader, version: int) -> dict[str, Any]:
    """Parse active interactive dungeon `hw` from DataInputStream."""
    s = r.i16()
    seed = r.i32()
    level_id = r.i8()
    y_val = r.i8()
    r.i32()
    r.i32()
    w = r.u16()
    h = r.u16()
    n_tiles = w * h
    r.i32()  # rng state w (unused, must still be consumed)
    r.i32()  # rng state x (unused, must still be consumed)
    extra_a = r.u8() if (s & 16) else 0

    z2 = (version >= 12) and (w < 256) and (h < 256)
    z3 = version >= 18

    # Decode RLE tile grid + fog-of-war
    tiles_a = bytearray(n_tiles)
    tiles_b = bytearray(n_tiles)
    explored = bytearray(n_tiles)

    idx = 0
    while idx < n_tiles:
        b = r.u8()
        a = b & 15
        run = 0
        if a == 15:
            run = ((b >> 4) & 15) + 2
            b = r.u8()
            a = b & 15
        sub_bits = b & 112
        if sub_bits == 112:
            sub = r.u8()
        else:
            sub = sub_bits >> 4
        exp = 1 if (b & 128) else 0

        count = 1 + run
        if idx + count > n_tiles:
            raise ValueError(f"Tile RLE overflow at {idx}+{count} > {n_tiles}")
        for k in range(count):
            tiles_a[idx + k] = a
            tiles_b[idx + k] = sub
            explored[idx + k] = exp
        idx += count

    # Static objects list (this.n)
    obj_count = r.i32()
    objects: list[dict[str, Any]] = []
    for _ in range(obj_count):
        type_id = r.fg2_e0() if z3 else r.u16()
        obj = _read_qw(r, z2)
        obj["type_id"] = type_id
        cat, default_label = RW_INFO.get(type_id, ("decor", ""))
        loot_id = obj["loot_item"]
        loot_name = ITEM_NAMES.get(loot_id, f"Item #{loot_id}") if loot_id > 0 else default_label
        obj["category"] = cat
        obj["label"] = loot_name or (f"{cat.title()} #{type_id}")
        objects.append(obj)

    hero: dict[str, Any] | None = None
    if s & 2:
        r.i16()
        hero = _read_mw(r, version, z2)
        hero["type_id"] = 180

    if s & 4:
        r.i8()  # companion hero index

    if s & 32:
        fam_cnt = r.u8()
        for _ in range(fam_cnt):
            b4 = r.u8()
            if b4 & 1:
                r.skip(8)  # short + byte + int + byte

    if s & 64:
        p_cnt = r.u8()
        for _ in range(p_cnt):
            _read_uw(r, False)

    # Actors list (this.o): hero, enemies, bosses, familiars, NPCs
    actor_count = r.i32()
    actors: list[dict[str, Any]] = []
    has_q = False
    for _ in range(actor_count):
        type_id = r.fg2_e0() if z3 else r.u16()
        if type_id == 180:
            actor = _read_mw(r, version, z2)
            actor["type_id"] = 180
            actor["role"] = "hero"
            hero = actor
        else:
            actor = _read_aw(r, version, z2)
            actor["type_id"] = type_id
            if type_id == 199:
                has_q = True
                actor["role"] = "npc"
            elif type_id == 198:
                actor["role"] = "boss"
            elif 195 <= type_id < 198:
                actor["role"] = "familiar"
            elif type_id in BOSS_IDS:
                actor["role"] = "boss"
            else:
                actor["role"] = "enemy"
        actors.append(actor)

    if not has_q:
        r.i16()

    if s & 1:
        cnt = r.u16()
        r.skip(cnt * 4)

    special_points: list[dict[str, int]] = []
    if s & 1792:
        for slot in range(3):
            if s & (256 << slot):
                px, py = (r.u8(), r.u8()) if z2 else (r.i16(), r.i16())
                special_points.append({"slot": slot, "x": px, "y": py})

    return {
        "level_id": level_id,
        "level_name": dungeon_level_name(level_id),
        "seed": seed,
        "width": w,
        "height": h,
        "flags": s,
        "y_val": y_val,
        "extra_a": extra_a,
        "tiles_a": list(tiles_a),
        "tiles_b": list(tiles_b),
        "explored": list(explored),
        "objects": objects,
        "actors": actors,
        "hero": hero,
        "special_points": special_points,
    }


def parse_guild_dat(raw: bytes, save_gunzip_path: Path | None = None) -> dict[str, Any]:
    """Decode `guild.dat` and parse up to the active dungeon (`hw`)."""
    decoded, version, checksum_ok = ea1_decode(raw)
    if not checksum_ok:
        raise ValueError("guild.dat XOR checksum mismatch (corrupted or unsupported format)")

    hdr = BinReader(decoded[:48])
    i6 = hdr.u32()
    save_ts = hdr.u32()
    hdr_version = i6 >> 16
    if hdr_version != version:
        version = hdr_version

    body = gzip.decompress(decoded[48:])
    if save_gunzip_path is not None:
        save_gunzip_path.parent.mkdir(parents=True, exist_ok=True)
        save_gunzip_path.write_bytes(body)

    r = BinReader(body)

    # --- vj0.m2() body layout (exact match to APK) ---
    r.u8()  # F
    r.skip(16)  # h[16]
    r.skip(5)   # i[5]
    r.u8()      # 0
    r112 = r.u16()
    j_len = r.u8()
    r.u8()   # T0
    r.u16()  # U0
    r.u32()  # V0
    r.u32()  # 0
    r.skip(j_len)

    wi0_a = r.u8()
    if wi0_a != 0:
        r.skip(20)  # int + 4 bytes + 3 ints

    r.skip(8 * 4 + 8 + 4)  # G..C0, D0(long), 0(int)
    _read_cq(r)  # K
    _read_cq(r)  # L
    _read_cq(r)  # M

    cp1 = r.i32()
    if cp1 != 653459456:
        raise ValueError(
            f"guild.dat v{version}: Checkpoint 1 mismatch at pos {r.pos - 4}: got {cp1:#x}, expected 0x26f30000"
        )

    # Buildings (ni0[])
    while True:
        b_id = r.u8()
        if b_id == 0:
            break
        r.u8()  # B0
        i14 = r.i32()
        if i14 & 4:
            if i14 & 128:
                r.i32()
            else:
                r.i16()
        if i14 & 32:
            r.i32()
        len4 = r.u8()
        if len4 > 0:
            if i14 & 8:
                r.u8()
            r.skip(len4 * 4)
        if i14 & 16:
            r.skip(14)
        if i14 & 1:
            r.skip(6)
        if i14 & 2:
            r.skip(4)
        if i14 & 64:
            r.skip(14)

    cp2 = r.i32()
    if cp2 != 657588224:
        raise ValueError(
            f"guild.dat v{version}: Checkpoint 2 mismatch at pos {r.pos - 4}: got {cp2:#x}, expected 0x27320000"
        )

    # Quests (kj0[])
    while True:
        q_id = r.u16()
        if q_id == 0:
            break
        r.skip(8)

    # Stats (pj0)
    i23 = r.i32()
    _read_cq(r)  # a
    _read_cq(r)  # b
    if i23 & 2:
        _read_cq(r)  # c
    if i23 & 2048:
        _read_cq(r)  # d
    r.skip(8 * 4)  # f,g,h,i, j[0..3]
    if i23 & 256:
        r.i32()  # j[4]
    if i23 & 1:
        r.skip(9 * 4)  # k + l[8]
    if i23 & 32:
        r.skip(10 * 4)  # m + n[8] + 0
    if i23 & 128:
        r.skip(8 * 4)  # 0 + o[6] + 0
    if i23 & 1024:
        r.skip(35 * 4)  # u..y + 27 dungeon clears + 3*0
    if i23 & 4:
        r.i32()
    if i23 & 8:
        r.skip(10)  # z + A,B,C
    if i23 & 64:
        r.i32()
    if i23 & 8192:
        r.skip(5 * 4)  # q[4] + 0
    if i23 & 16384:
        r.skip(18 * 4)  # p[16] + 0 + 0
    if i23 & 32768:
        r.i32()
        _read_cq(r)  # e

    cp3 = r.u16()
    if cp3 != 10240:
        raise ValueError(
            f"guild.dat v{version}: Checkpoint 3 mismatch at pos {r.pos - 2}: got {cp3:#x}, expected 0x2800"
        )

    # Crafts/trades (A1)
    while True:
        k_id = r.u16()
        if k_id == 0:
            break
        r.u16()

    r.skip(4)       # e0, f0, h0, i32
    r.skip(5 * 4)   # b[5]
    r.skip(4)       # d.p
    r.skip(4)       # i33

    if i6 & 2048:
        r.skip(26)  # i0: 5*short + 4*short + 2*int

    r.skip(6)  # j0, k0, l0
    if r112 & 16:
        r.skip(18)  # m0: 4*short + 3*short + int
    if i6 & 1024:
        r.skip(4)   # w0|z0 + h0()

    # Heroes (this.l[20])
    for _ in range(20):
        s = r.u16()
        if s & 1:
            r.i32()      # xp
            r.skip(18 if version <= 27 else 19)   # nw.h skills (18 in v27, 19 in v28)
            r.u8()       # 0
            for _ in range(4):
                eb = r.u8()
                if eb != 0:
                    r.u16()
            r.skip(8)    # 2*int
        if s & 2:
            cnt = r.u16()
            r.skip(cnt * 2)
        r.i32()  # n | (o << 28)
        if s & 8:
            r.fg2_g0()
        if s & 4:
            cnt = r.u8()
            for _ in range(cnt):
                _read_uw(r, True)

    # L0 (active hero roster) + M0 (familiars storage)
    l0_cnt = r.u8()
    r.skip(l0_cnt)
    m0_cnt = r.u8()
    for _ in range(m0_cnt):
        _read_uw(r, False)

    r.skip(14)  # 0(b), 0(s), O0(s), I0(i), J0(i), H0(b)

    dungeon_mode = r.u8()
    result: dict[str, Any] = {
        "guild_version": version,
        "save_timestamp": save_ts,
        "save_time_str": datetime.datetime.fromtimestamp(save_ts).strftime("%Y-%m-%d %H:%M:%S")
        if save_ts > 0
        else "unknown",
        "dungeon_mode": dungeon_mode,
        "dungeon": None,
    }
    if dungeon_mode == 1:
        result["dungeon"] = _parse_hw(r, version)
    return result


# ---------------------------------------------------------------------------
# Self-contained interactive HTML5 Canvas minimap renderer
# ---------------------------------------------------------------------------

HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Dungeon Map — __TITLE__</title>
<style>
  :root {
    --bg: #0c0e14;
    --panel: #151923;
    --border: #262d3d;
    --text: #e5e7eb;
    --muted: #9ca3af;
    --accent: #38bdf8;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    display: flex;
    height: 100vh;
    overflow: hidden;
  }
  #sidebar {
    width: 300px;
    min-width: 260px;
    background: var(--panel);
    border-right: 1px solid var(--border);
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow-y: auto;
  }
  h1 {
    font-size: 16px;
    margin: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .badge {
    background: #1e293b;
    color: var(--accent);
    border: 1px solid #334155;
    border-radius: 6px;
    padding: 2px 8px;
    font-size: 12px;
    font-weight: 600;
  }
  .meta {
    font-size: 12px;
    color: var(--muted);
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 3px 10px;
  }
  .meta strong { color: var(--text); font-weight: 500; }
  .section {
    border-top: 1px solid var(--border);
    padding-top: 10px;
  }
  .section-title {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
    margin-bottom: 6px;
    font-weight: 600;
  }
  label.toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
    padding: 3px 0;
    user-select: none;
  }
  label.toggle input { accent-color: var(--accent); }
  .stats-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }
  .stat-card {
    background: #0f131c;
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 6px 8px;
  }
  .stat-card .v { font-size: 15px; font-weight: 700; }
  .stat-card .k { font-size: 11px; color: var(--muted); }
  .legend {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 5px 8px;
    font-size: 12px;
  }
  .leg-item { display: flex; align-items: center; gap: 6px; }
  .swatch {
    width: 12px;
    height: 12px;
    border-radius: 2px;
    display: inline-block;
    flex-shrink: 0;
    border: 1px solid rgba(255,255,255,0.2);
  }
  .btn-row { display: flex; gap: 6px; flex-wrap: wrap; }
  button {
    background: #1e293b;
    color: var(--text);
    border: 1px solid #334155;
    border-radius: 6px;
    padding: 6px 10px;
    font-size: 12px;
    cursor: pointer;
  }
  button:hover { background: #293548; }
  #inspector {
    background: #0f131c;
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px 10px;
    font-size: 12px;
    min-height: 82px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  #stage {
    flex: 1;
    position: relative;
    overflow: hidden;
    background: #090b10;
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
    cursor: grab;
  }
  canvas:active { cursor: grabbing; }
  #hint {
    position: absolute;
    right: 12px;
    bottom: 10px;
    background: rgba(15,19,28,0.85);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 4px 10px;
    font-size: 11px;
    color: var(--muted);
    pointer-events: none;
  }
</style>
</head>
<body>
<aside id="sidebar">
  <h1>
    <span>Dungeon Map</span>
    <span class="badge" id="lvlBadge"></span>
  </h1>
  <div class="meta" id="metaBox"></div>

  <div class="section">
    <div class="section-title">Remaining</div>
    <div class="stats-grid" id="statsGrid"></div>
  </div>

  <div class="section">
    <div class="section-title">Room Filtering</div>
    <label class="toggle"><input type="checkbox" id="optMarkSkip" checked /> Mark Empty / Skip Rooms</label>
    <label class="toggle"><input type="checkbox" id="optRoute" checked /> Show Route to Loot</label>
    <label class="toggle"><input type="checkbox" id="optWantCrates" checked /> Count Crates with Loot</label>
    <label class="toggle"><input type="checkbox" id="optWantEnemies" /> Count Enemies as Targets</label>
    <label class="toggle"><input type="checkbox" id="optWantTorches" /> Count Torches / Campfires</label>
  </div>

  <div class="section">
    <div class="section-title">Layers</div>
    <label class="toggle"><input type="checkbox" id="optFullMap" checked /> Reveal Unexplored (Full Map)</label>
    <label class="toggle"><input type="checkbox" id="optLoot" checked /> Chests, Loot &amp; Crates</label>
    <label class="toggle"><input type="checkbox" id="optTraps" checked /> Traps (incl. Hidden)</label>
    <label class="toggle"><input type="checkbox" id="optEnemies" checked /> Enemies, Bosses &amp; NPCs</label>
    <label class="toggle"><input type="checkbox" id="optSecrets" checked /> Secret Walls &amp; Doors</label>
    <label class="toggle"><input type="checkbox" id="optGrid" /> Grid Lines</label>
  </div>

  <div class="section">
    <div class="section-title">View</div>
    <div class="btn-row">
      <button id="btnFit">Fit Map</button>
      <button id="btnHero">Center Hero</button>
      <button id="btnNextLoot">Next Loot</button>
      <button id="btnZoomIn">+</button>
      <button id="btnZoomOut">&minus;</button>
    </div>
  </div>

  <div class="section">
    <div class="section-title">Tile Inspector</div>
    <div id="inspector">Hover over any tile to inspect terrain, room status, loot, traps, and enemies.</div>
  </div>

  <div class="section">
    <div class="section-title">Legend</div>
    <div class="legend">
      <div class="leg-item"><span class="swatch" style="background:#22c55e;border-radius:50%"></span>Hero</div>
      <div class="leg-item"><span class="swatch" style="background:#ef4444"></span>Boss</div>
      <div class="leg-item"><span class="swatch" style="background:#f87171;border-radius:50%"></span>Enemy</div>
      <div class="leg-item"><span class="swatch" style="background:#38bdf8;border-radius:50%"></span>NPC / Familiar</div>
      <div class="leg-item"><span class="swatch" style="background:#fbbf24"></span>Chest / Loot</div>
      <div class="leg-item"><span class="swatch" style="background:#a1887f"></span>Crate / Barrel</div>
      <div class="leg-item"><span class="swatch" style="background:#facc15"></span>Trap</div>
      <div class="leg-item"><span class="swatch" style="background:#e879f9"></span>Secret Wall</div>
      <div class="leg-item"><span class="swatch" style="background:#22d3ee"></span>Stairs / Portal</div>
      <div class="leg-item"><span class="swatch" style="background:#c47f2e"></span>Door</div>
      <div class="leg-item"><span class="swatch" style="background:#f97316"></span>Locked Gate</div>
      <div class="leg-item"><span class="swatch" style="background:#a78bfa"></span>Shrine / Lever</div>
      <div class="leg-item"><span class="swatch" style="background:#3b1a22;border-color:#ef4444"></span>Skip Room (✕)</div>
      <div class="leg-item"><span class="swatch" style="background:#1c2938;border-color:#38bdf8"></span>Pass-Through</div>
    </div>
  </div>
</aside>

<main id="stage">
  <canvas id="mapCanvas"></canvas>
  <div id="hint">Scroll to zoom &bull; Drag to pan &bull; Hover to inspect</div>
</main>

<script>
const DATA = __DATA_JSON__;
const D = DATA.dungeon;
const W = D.width, H = D.height;

// Build spatial lookup maps
const objAt = new Map();
for (const o of D.objects) {
  const k = o.y * W + o.x;
  if (!objAt.has(k)) objAt.set(k, []);
  objAt.get(k).push(o);
}
const actAt = new Map();
for (const a of D.actors) {
  const k = a.y * W + a.x;
  if (!actAt.has(k)) actAt.set(k, []);
  actAt.get(k).push(a);
}

function isStairsFloor(a, b) {
  return a === 1 && ((b & 31) === 18 || (b & 31) === 19);
}

// ---------------------------------------------------------------------------
// Room segmentation & Steiner-tree skip/pass-through classification
// ---------------------------------------------------------------------------
const roomOfTile = new Int32Array(W * H).fill(-1);
const rooms = []; // { id, tiles, cx, cy, exploredCount, adj: Map<roomId, {cost, viaX, viaY}> }
const connRooms = new Map(); // tileIdx (door/gate/secret) -> Set<roomId>

(function buildRoomGraph() {
  const ta = D.tiles_a, tb = D.tiles_b, exp = D.explored;
  // 1. Flood-fill floor components (a === 1 or a === 10)
  const stack = [];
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
    // Snap centroid to closest actual floor tile inside the room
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
      status: "target", // "target" | "pass" | "skip"
      reasons: [],
    });
  }

  // 2. Connect adjacent floor rooms across doors (3), secret walls (5), gates (8, 9)
  const cVis = new Uint8Array(W * H);
  const isConn = a => a === 3 || a === 5 || a === 8 || a === 9;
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
      else if ((b & 32) !== 0) c = 1.0; // already open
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
})();

let routeEdges = []; // [{u, v, viaX, viaY}]
let targetRoomList = [];
let nextLootIdx = 0;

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
      // Slight preference for already-explored rooms along pass-through paths
      const roomPenalty = rooms[v].exploredCount > 0 ? 0.1 : 0.4;
      const nd = dist[u] + edge.cost + roomPenalty;
      if (nd < dist[v]) { dist[v] = nd; prev[v] = u; }
    }
  }
  return { dist, prev };
}

function classifyRooms() {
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

  // Objects
  for (const o of D.objects) {
    if (o.opened || o.broken) continue;
    const rid = roomOfTile[o.y * W + o.x];
    if (rid < 0) continue;
    if (o.category === "chest" || o.category === "loot") addReason(rid, o.label);
    else if (o.category === "portal") addReason(rid, "Portal");
    else if (o.category === "shrine" || o.category === "interact") addReason(rid, o.label);
    else if (o.category === "crate" && wantCrates && o.loot_item > 0) addReason(rid, `Crate (${o.label})`);
    else if (o.category === "torch" && wantTorches) addReason(rid, o.label);
  }

  // Actors
  for (const a of D.actors) {
    if (a.role === "hero") continue;
    const rid = roomOfTile[a.y * W + a.x];
    if (rid < 0) continue;
    if (a.role === "boss" && a.hp > 0) addReason(rid, `Boss (HP ${a.hp})`);
    else if (a.role === "npc") addReason(rid, "NPC");
    else if (a.role === "enemy" && a.hp > 0 && wantEnemies) addReason(rid, `Enemy (HP ${a.hp})`);
  }

  // Stairs & secret walls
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

  // Build weighted Steiner-tree backbone over terminals (Prim MST on Dijkstra distances)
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
            routeEdges.push({ u: cur, v: p, viaX: e ? e.viaX : rooms[p].cx, viaY: e ? e.viaY : rooms[p].cy });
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

  // Order remaining loot rooms by distance from Hero for "Next Loot" button
  const heroDist = heroRoom >= 0 && spMap.has(heroRoom) ? spMap.get(heroRoom).dist : null;
  targetRoomList = termArr
    .filter(rid => rid !== heroRoom)
    .sort((a, b) => (heroDist ? heroDist[a] - heroDist[b] : a - b));
  nextLootIdx = 0;

  updateStats(targetCnt, passCnt, skipCnt);
}

// Compute static summary counts
let floorTotal = 0, floorExplored = 0, secretCount = 0;
for (let i = 0; i < W * H; i++) {
  const a = D.tiles_a[i];
  if (a === 1 || a === 3 || a === 8 || a === 9 || a === 10) {
    floorTotal++;
    if (D.explored[i]) floorExplored++;
  }
  if (a === 5) secretCount++;
}
const activeChests = D.objects.filter(o => (o.category === "chest" || o.category === "loot") && !o.opened && !o.broken).length;
const activeTraps = D.objects.filter(o => o.category === "trap" && !o.broken && !o.opened).length;
const livingEnemies = D.actors.filter(a => a.role === "enemy" && a.hp > 0).length;
const livingBosses = D.actors.filter(a => a.role === "boss" && a.hp > 0).length;

document.getElementById("lvlBadge").textContent = "Level " + D.level_name;
const metaRows = [
  ["Size", `${W} × ${H}`],
  ["Seed", String(D.seed)],
  ["Synced", DATA.save_time_str],
  ["Explored", floorTotal ? `${Math.round(100 * floorExplored / floorTotal)}% (${floorExplored}/${floorTotal})` : "—"],
];
if (D.hero) {
  metaRows.push(["Hero Pos", `(${D.hero.x}, ${D.hero.y})`]);
  metaRows.push(["Hero HP/MP", `HP ${D.hero.hp} · EN ${D.hero.energy} · MP ${D.hero.mp}`]);
}
document.getElementById("metaBox").innerHTML = metaRows.map(([k, v]) => `<span>${k}</span><strong>${v}</strong>`).join("");

function updateStats(targetCnt, passCnt, skipCnt) {
  const statCards = [
    ["Chests / Loot", activeChests, "#fbbf24"],
    ["Enemies / Boss", `${livingEnemies} / ${livingBosses}`, "#f87171"],
    ["Rooms: Go / Skip", `${targetCnt} / ${skipCnt}`, "#4ade80"],
    ["Pass-Thru / Traps", `${passCnt} / ${activeTraps}`, "#38bdf8"],
  ];
  document.getElementById("statsGrid").innerHTML = statCards.map(
    ([k, v, c]) => `<div class="stat-card"><div class="v" style="color:${c}">${v}</div><div class="k">${k}</div></div>`
  ).join("");
}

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

const canvas = document.getElementById("mapCanvas");
const ctx = canvas.getContext("2d");

// Pre-build diagonal red hatch pattern for SKIP rooms
const skipPattern = (function () {
  const p = document.createElement("canvas");
  p.width = 10; p.height = 10;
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

let scale = 20, ox = 20, oy = 20;
let hoverX = -1, hoverY = -1;
let dragging = false, dragSX = 0, dragSY = 0, dragOX = 0, dragOY = 0;

function resize() {
  const rect = canvas.parentElement.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.floor(rect.width * dpr));
  canvas.height = Math.max(1, Math.floor(rect.height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  render();
}

function fitMap() {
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
  if (!D.hero) { fitMap(); return; }
  centerOn(D.hero.x, D.hero.y);
}

function jumpNextLoot() {
  if (!targetRoomList.length) return;
  const rid = targetRoomList[nextLootIdx % targetRoomList.length];
  nextLootIdx = (nextLootIdx + 1) % targetRoomList.length;
  const r = rooms[rid];
  centerOn(r.cx, r.cy);
  hoverX = r.cx; hoverY = r.cy;
  updateInspector(r.cx, r.cy);
  render();
}

function render() {
  const rect = canvas.parentElement.getBoundingClientRect();
  ctx.fillStyle = "#090b10";
  ctx.fillRect(0, 0, rect.width, rect.height);

  const showFull = document.getElementById("optFullMap").checked;
  const showLoot = document.getElementById("optLoot").checked;
  const showTraps = document.getElementById("optTraps").checked;
  const showEnemies = document.getElementById("optEnemies").checked;
  const showSecrets = document.getElementById("optSecrets").checked;
  const showGrid = document.getElementById("optGrid").checked;
  const markSkip = document.getElementById("optMarkSkip").checked;
  const showRoute = document.getElementById("optRoute").checked;

  const s = scale;
  const x0 = Math.max(0, Math.floor(-ox / s));
  const y0 = Math.max(0, Math.floor(-oy / s));
  const x1 = Math.min(W - 1, Math.ceil((rect.width - ox) / s));
  const y1 = Math.min(H - 1, Math.ceil((rect.height - oy) / s));

  // 1. Base tiles + room status overlays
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
      const rStatus = (markSkip && rid >= 0) ? rooms[rid].status : null;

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

      // Diagonal hatch on SKIP rooms
      if (rStatus === "skip") {
        ctx.fillStyle = skipPattern;
        ctx.fillRect(px, py, Math.ceil(s), Math.ceil(s));
      }

      // Dim doors/gates that only border SKIP rooms
      if (markSkip && (a === 3 || a === 8 || a === 9)) {
        const touched = connRooms.get(i);
        if (touched && touched.size > 0) {
          let allSkip = true;
          for (const tr of touched) { if (rooms[tr].status !== "skip") { allSkip = false; break; } }
          if (allSkip) {
            ctx.fillStyle = "rgba(15, 10, 14, 0.58)";
            ctx.fillRect(px, py, Math.ceil(s), Math.ceil(s));
          }
        }
      }

      // Secret wall highlight border
      if (a === 5 && showSecrets) {
        ctx.strokeStyle = "#f0abfc";
        ctx.lineWidth = Math.max(1, s * 0.12);
        ctx.strokeRect(px + 1, py + 1, s - 2, s - 2);
      }

      // Stairs / Exit marker on floor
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

  // 1b. Route backbone connecting Hero -> Pass-Through -> Loot rooms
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

  // 1c. Subtle "✕" badge centered in each SKIP room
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

  // 3. Actors (enemies, bosses, familiars, NPCs, hero)
  if (showEnemies) {
    for (const a of D.actors) {
      if (a.role === "hero") continue;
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

  // Hover highlight
  if (hoverX >= 0 && hoverX < W && hoverY >= 0 && hoverY < H) {
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2;
    ctx.strokeRect(ox + hoverX * s, oy + hoverY * s, s, s);
  }
}

function updateInspector(tx, ty) {
  const box = document.getElementById("inspector");
  if (tx < 0 || tx >= W || ty < 0 || ty >= H) {
    box.textContent = "Hover over any tile to inspect terrain, room status, loot, traps, and enemies.";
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
    const st = [o.opened ? "opened" : "", o.broken ? "broken" : ""].filter(Boolean).join(",");
    lines.push(`• [${o.category}] ${o.label} (id=${o.type_id}${st ? ", " + st : ""})`);
  }
  const acts = actAt.get(i) || [];
  for (const act of acts) {
    lines.push(`• [${act.role}] id=${act.type_id} HP=${act.hp}`);
  }
  box.textContent = lines.join("\n");
}

canvas.addEventListener("mousedown", e => {
  dragging = true;
  dragSX = e.clientX; dragSY = e.clientY;
  dragOX = ox; dragOY = oy;
});
window.addEventListener("mouseup", () => { dragging = false; });
window.addEventListener("mousemove", e => {
  const rect = canvas.getBoundingClientRect();
  if (dragging) {
    ox = dragOX + (e.clientX - dragSX);
    oy = dragOY + (e.clientY - dragSY);
    render();
    return;
  }
  const tx = Math.floor((e.clientX - rect.left - ox) / scale);
  const ty = Math.floor((e.clientY - rect.top - oy) / scale);
  if (tx !== hoverX || ty !== hoverY) {
    hoverX = tx; hoverY = ty;
    updateInspector(tx, ty);
    render();
  }
});
canvas.addEventListener("wheel", e => {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const mx = e.clientX - rect.left, my = e.clientY - rect.top;
  const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
  const newScale = Math.max(4, Math.min(64, scale * factor));
  ox = mx - (mx - ox) * (newScale / scale);
  oy = my - (my - oy) * (newScale / scale);
  scale = newScale;
  render();
}, { passive: false });

for (const id of ["optFullMap", "optLoot", "optTraps", "optEnemies", "optSecrets", "optGrid", "optMarkSkip", "optRoute"]) {
  document.getElementById(id).addEventListener("change", render);
}
for (const id of ["optWantCrates", "optWantEnemies", "optWantTorches"]) {
  document.getElementById(id).addEventListener("change", () => { classifyRooms(); render(); });
}
document.getElementById("btnFit").addEventListener("click", fitMap);
document.getElementById("btnHero").addEventListener("click", centerHero);
document.getElementById("btnNextLoot").addEventListener("click", jumpNextLoot);
document.getElementById("btnZoomIn").addEventListener("click", () => { scale = Math.min(64, scale * 1.25); render(); });
document.getElementById("btnZoomOut").addEventListener("click", () => { scale = Math.max(4, scale / 1.25); render(); });
window.addEventListener("resize", resize);

classifyRooms();
resize();
fitMap();
</script>
</body>
</html>
"""


def render_html(parsed: dict[str, Any], out_path: Path) -> Path:
    d = parsed["dungeon"]
    if not d:
        raise ValueError("No interactive dungeon data to render.")
    title = f"Level {d['level_name']} ({d['width']}x{d['height']})"
    payload = json.dumps(parsed, separators=(",", ":"))
    html = HTML_TEMPLATE.replace("__TITLE__", title).replace("__DATA_JSON__", payload)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(html, encoding="utf-8")
    return out_path


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def prompt_and_login(env: dict[str, str], session: dict[str, Any]) -> dict[str, Any]:
    email = env.get("NK_EMAIL") or os.environ.get("NK_EMAIL")
    password = env.get("NK_PASSWORD") or os.environ.get("NK_PASSWORD")
    if not email:
        email = input("Nonograms Katana email: ").strip()
    if not password:
        password = getpass.getpass("Nonograms Katana password: ")
    if not email or not password:
        raise RuntimeError("Email and password are required.")
    uid = get_or_create_uid(session)
    print(f"Signing in as {email.lower()} ...")
    new_session = login(email, password, uid)
    save_session(new_session)
    print(f"Signed in as '{new_session['user_name']}' (session cached in {SESSION_PATH.relative_to(REPO_ROOT)})")
    return new_session


def print_summary(parsed: dict[str, Any]) -> None:
    print(f"Guild save v{parsed['guild_version']} (synced {parsed['save_time_str']})")
    mode = parsed["dungeon_mode"]
    if mode == 0:
        print("Status: Not currently in a dungeon.")
        print("Tip: Enter a dungeon in Nonograms Katana, tap Sync, then re-run this script.")
        return
    if mode == 2:
        print("Status: Active run is an Auto-Expedition (no interactive tile map).")
        return
    d = parsed["dungeon"]
    w, h = d["width"], d["height"]
    chests = sum(1 for o in d["objects"] if o["category"] in ("chest", "loot") and not o["opened"] and not o["broken"])
    traps = sum(1 for o in d["objects"] if o["category"] == "trap" and not o["broken"] and not o["opened"])
    enemies = sum(1 for a in d["actors"] if a["role"] == "enemy" and a["hp"] > 0)
    bosses = sum(1 for a in d["actors"] if a["role"] == "boss" and a["hp"] > 0)
    secrets = sum(1 for a in d["tiles_a"] if a == 5)
    hero = d["hero"]
    hpos = f"({hero['x']}, {hero['y']}) HP={hero['hp']} EN={hero['energy']} MP={hero['mp']}" if hero else "unknown"
    print(
        f"Active Dungeon: Level {d['level_name']} | {w}x{h} | seed={d['seed']} | "
        f"Hero: {hpos}"
    )
    print(
        f"Remaining: {chests} chests/loot, {enemies} enemies, {bosses} bosses, "
        f"{traps} traps, {secrets} secret walls"
    )


def main() -> int:
    ap = argparse.ArgumentParser(description="Read-only live Nonograms Katana dungeon map viewer.")
    ap.add_argument("--login", action="store_true", help="Sign in (or refresh login) via ucdevs.com login.php")
    ap.add_argument("--file", type=Path, help="Read an offline guild.dat file instead of calling syncget4.php")
    ap.add_argument("--out", type=Path, default=DEFAULT_HTML_PATH, help="Output HTML map path (default: local/private/dungeon_map.html)")
    ap.add_argument("--dump-json", type=Path, help="Also write parsed dungeon JSON to this path")
    ap.add_argument("--no-open", action="store_true", help="Do not auto-open the HTML map in the browser")
    ap.add_argument("--debug", action="store_true", help="Save gunzipped guild body to local/private/last_guild_gunzip.bin")
    ap.add_argument("--watch", type=int, default=0, metavar="SEC", help="Re-fetch and regenerate HTML every N seconds")
    args = ap.parse_args()

    env = load_dotenv(REPO_ROOT / ".env")
    session = load_session()

    if args.login:
        session = prompt_and_login(env, session)
        if not args.file and args.watch == 0:
            # Continue directly to fetch map after login!
            pass

    def run_once(open_browser: bool) -> int:
        nonlocal session
        if args.file:
            raw = args.file.read_bytes()
        else:
            if not session.get("idn1") or not session.get("idn2"):
                session = prompt_and_login(env, session)
            try:
                raw, meta = fetch_cloud_guild(session)
            except RuntimeError as exc:
                if "login required" in str(exc).lower():
                    print("Session expired — please sign in again.")
                    session = prompt_and_login(env, session)
                    raw, meta = fetch_cloud_guild(session)
                else:
                    raise
            LAST_GUILD_PATH.parent.mkdir(parents=True, exist_ok=True)
            LAST_GUILD_PATH.write_bytes(raw)
            print(f"Downloaded guild.dat ({meta['guild_bytes']:,} bytes, read-only sync)")

        gunzip_out = (PRIVATE_DIR / "last_guild_gunzip.bin") if args.debug else None
        parsed = parse_guild_dat(raw, save_gunzip_path=gunzip_out)
        print_summary(parsed)

        if args.dump_json:
            args.dump_json.parent.mkdir(parents=True, exist_ok=True)
            args.dump_json.write_text(json.dumps(parsed, indent=2), encoding="utf-8")
            print(f"Wrote JSON: {args.dump_json}")

        if parsed["dungeon_mode"] == 1:
            html_path = render_html(parsed, args.out)
            print(f"Map written to: {html_path}")
            if open_browser and not args.no_open:
                webbrowser.open(html_path.resolve().as_uri())
        return 0

    try:
        if args.watch > 0:
            first = True
            while True:
                run_once(open_browser=first)
                first = False
                print(f"Next refresh in {args.watch}s (Ctrl+C to stop)...")
                time.sleep(args.watch)
        else:
            return run_once(open_browser=True)
    except KeyboardInterrupt:
        return 0
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
