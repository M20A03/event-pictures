"""Catalog & Media A2A Agent: SQLite persistence + ffmpeg server-side tile slicing."""

from __future__ import annotations

import base64
import ipaddress
import os
import re
import socket
import sqlite3
import subprocess
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from agents.a2a_common import make_a2a_server

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("DATA_DIR", str(BASE_DIR / "data")))
PHOTOS_DIR = DATA_DIR / "photos"
TILES_DIR = DATA_DIR / "tiles"
DB_PATH = DATA_DIR / "event_pictures.db"

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB
MAX_IMAGE_DIM = 8000
MAX_IMAGE_PIXELS = 40_000_000
ALLOWED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP"}
_FACULTY_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,32}$")

_DB_LOCK = threading.Lock()


def _validate_faculty_id(fid: str) -> str:
    clean = (fid or "").strip()
    if not _FACULTY_ID_RE.fullmatch(clean):
        raise ValueError("Invalid faculty_id format")
    return clean


def _is_public_ip(ip_str: str) -> bool:
    ip = ipaddress.ip_address(ip_str)
    return not (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def _download_safe_image(image_url: str) -> bytes:
    import requests as _req

    parsed = urlparse(image_url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("image_url must be a valid http(s) URL")
    host = parsed.hostname
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror as exc:
        raise ValueError(f"Could not resolve image host: {exc}") from exc
    if not infos:
        raise ValueError("Could not resolve image host")
    for info in infos:
        ip_str = info[4][0]
        if not _is_public_ip(ip_str):
            raise ValueError("Remote image URL resolves to a disallowed private or internal IP")

    with _req.get(
        image_url,
        timeout=15,
        headers={"User-Agent": "EventPictures/1.0"},
        allow_redirects=False,
        stream=True,
    ) as resp:
        if 300 <= resp.status_code < 400:
            raise ValueError("Redirects are not allowed for remote image imports")
        resp.raise_for_status()
        chunks: list[bytes] = []
        total = 0
        for chunk in resp.iter_content(chunk_size=65536):
            if not chunk:
                continue
            total += len(chunk)
            if total > MAX_UPLOAD_BYTES:
                raise ValueError("Remote image exceeds 10 MB limit")
            chunks.append(chunk)
        return b"".join(chunks)


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    PHOTOS_DIR.mkdir(parents=True, exist_ok=True)
    TILES_DIR.mkdir(parents=True, exist_ok=True)
    with _DB_LOCK:
        conn = _get_conn()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS faculty (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    department TEXT NOT NULL,
                    designation TEXT NOT NULL DEFAULT 'Faculty',
                    photo_path TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS departments (
                    name TEXT PRIMARY KEY,
                    target_faculty_id TEXT,
                    grid_size INTEGER NOT NULL DEFAULT 4,
                    FOREIGN KEY (target_faculty_id) REFERENCES faculty(id)
                );

                CREATE TABLE IF NOT EXISTS rounds (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL DEFAULT 'default',
                    player_name TEXT NOT NULL,
                    department TEXT NOT NULL,
                    faculty_id TEXT NOT NULL,
                    grid_size INTEGER NOT NULL,
                    revealed_tiles TEXT NOT NULL DEFAULT '[]',
                    guesses_used INTEGER NOT NULL DEFAULT 0,
                    score INTEGER NOT NULL DEFAULT 100,
                    status TEXT NOT NULL DEFAULT 'active',
                    timer_started_at TEXT,
                    duration_seconds INTEGER NOT NULL DEFAULT 90,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sessions (
                    code TEXT PRIMARY KEY,
                    status TEXT NOT NULL DEFAULT 'active',
                    host_key TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS session_teams (
                    session_code TEXT NOT NULL,
                    team_name TEXT NOT NULL,
                    player_department TEXT NOT NULL DEFAULT '',
                    participant_type TEXT NOT NULL DEFAULT 'faculty',
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (session_code, team_name, player_department),
                    FOREIGN KEY (session_code) REFERENCES sessions(code) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS game_config (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_faculty_dept ON faculty(department);
                CREATE INDEX IF NOT EXISTS idx_rounds_session_status ON rounds(session_id, status);
                CREATE INDEX IF NOT EXISTS idx_rounds_player_session ON rounds(player_name, session_id);
                """
            )
            default_cfg = {
                "event_title": "Christmas Faculty Challenge",
                "duration_seconds": "90",
                "penalty_4x4": "10",
                "penalty_5x5": "8",
                "speed_bonus_points": "10",
                "speed_bonus_threshold": "30",
            }
            for k, v in default_cfg.items():
                conn.execute("INSERT OR IGNORE INTO game_config (key, value) VALUES (?, ?)", (k, v))
            cols = {r["name"] for r in conn.execute("PRAGMA table_info(rounds)").fetchall()}
            if "session_id" not in cols:
                conn.execute("ALTER TABLE rounds ADD COLUMN session_id TEXT NOT NULL DEFAULT 'default'")
            if "timer_started_at" not in cols:
                conn.execute("ALTER TABLE rounds ADD COLUMN timer_started_at TEXT")
            if "duration_seconds" not in cols:
                conn.execute("ALTER TABLE rounds ADD COLUMN duration_seconds INTEGER NOT NULL DEFAULT 90")
            if "player_department" not in cols:
                conn.execute("ALTER TABLE rounds ADD COLUMN player_department TEXT NOT NULL DEFAULT ''")
            if "participant_type" not in cols:
                conn.execute("ALTER TABLE rounds ADD COLUMN participant_type TEXT NOT NULL DEFAULT 'faculty'")
            st_cols = {r["name"] for r in conn.execute("PRAGMA table_info(session_teams)").fetchall()}
            if "player_department" not in st_cols:
                conn.execute("ALTER TABLE session_teams ADD COLUMN player_department TEXT NOT NULL DEFAULT ''")
            if "participant_type" not in st_cols:
                conn.execute("ALTER TABLE session_teams ADD COLUMN participant_type TEXT NOT NULL DEFAULT 'faculty'")
            sess_cols = {r["name"] for r in conn.execute("PRAGMA table_info(sessions)").fetchall()}
            if "host_key" not in sess_cols:
                conn.execute("ALTER TABLE sessions ADD COLUMN host_key TEXT NOT NULL DEFAULT ''")
            st_info = conn.execute("PRAGMA table_info(session_teams)").fetchall()
            pk_cols = [r["name"] for r in st_info if r["pk"] > 0]
            if pk_cols == ["session_code", "team_name"]:
                conn.executescript(
                    """
                    CREATE TABLE session_teams_v2 (
                        session_code TEXT NOT NULL,
                        team_name TEXT NOT NULL,
                        player_department TEXT NOT NULL DEFAULT '',
                        participant_type TEXT NOT NULL DEFAULT 'faculty',
                        created_at TEXT NOT NULL,
                        PRIMARY KEY (session_code, team_name, player_department),
                        FOREIGN KEY (session_code) REFERENCES sessions(code) ON DELETE CASCADE
                    );
                    INSERT OR IGNORE INTO session_teams_v2 (session_code, team_name, player_department, participant_type, created_at)
                    SELECT session_code, team_name, player_department, participant_type, created_at FROM session_teams;
                    DROP TABLE session_teams;
                    ALTER TABLE session_teams_v2 RENAME TO session_teams;
                    """
                )
            conn.commit()
        finally:
            conn.close()


def _remove_portrait_background(im: Any) -> Any:
    """Remove solid/wall backdrop via edge-connected BFS flood-fill into a 600x600 RGBA PNG."""
    from collections import deque
    from PIL import Image, ImageFilter, ImageOps

    has_existing_alpha = "A" in im.getbands() and im.getchannel("A").getextrema()[0] < 240
    fitted = ImageOps.contain(im.convert("RGBA"), (600, 600), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (600, 600), (0, 0, 0, 0))
    ox = (600 - fitted.width) // 2
    oy = (600 - fitted.height) // 2
    canvas.paste(fitted, (ox, oy), fitted)
    if has_existing_alpha:
        return canvas

    # Run fast BFS flood-fill at 200x200 on the pasted subject region
    small_w, small_h = 200, 200
    small = canvas.resize((small_w, small_h), Image.Resampling.BILINEAR)
    px = small.load()
    sx0 = max(0, (ox * small_w) // 600)
    sy0 = max(0, (oy * small_h) // 600)
    sx1 = min(small_w - 1, ((ox + fitted.width) * small_w) // 600 - 1)
    sy1 = min(small_h - 1, ((oy + fitted.height) * small_h) // 600 - 1)

    border_samples: list[tuple[int, int, int]] = []
    for x in range(sx0, sx1 + 1):
        r, g, b, a = px[x, sy0]
        if a > 200:
            border_samples.append((r, g, b))
    for y in range(sy0, sy1 + 1):
        for bx in (sx0, sx1):
            r, g, b, a = px[bx, y]
            if a > 200:
                border_samples.append((r, g, b))

    if not border_samples:
        return canvas

    border_samples.sort()
    mid = len(border_samples) // 2
    bg_r = sorted(c[0] for c in border_samples)[mid]
    bg_g = sorted(c[1] for c in border_samples)[mid]
    bg_b = sorted(c[2] for c in border_samples)[mid]

    def _dist2(c1: tuple[int, int, int], c2: tuple[int, int, int]) -> int:
        return (c1[0] - c2[0]) ** 2 + (c1[1] - c2[1]) ** 2 + (c1[2] - c2[2]) ** 2

    visited = bytearray(small_w * small_h)
    bg_mask = bytearray(small_w * small_h)
    q: deque[tuple[int, int]] = deque()
    max_bg_dist2 = 48 * 48
    max_step_dist2 = 22 * 22

    # Seed top, left, and right edges of the fitted photo (avoid bottom center torso)
    for x in range(sx0, sx1 + 1):
        idx = sy0 * small_w + x
        visited[idx] = 1
        q.append((x, sy0))
    for y in range(sy0, sy1 + 1):
        for bx in (sx0, sx1):
            idx = y * small_w + bx
            if not visited[idx]:
                visited[idx] = 1
                q.append((bx, y))

    while q:
        cx, cy = q.popleft()
        cr, cg, cb, ca = px[cx, cy]
        if ca < 128 or _dist2((cr, cg, cb), (bg_r, bg_g, bg_b)) <= max_bg_dist2:
            bg_mask[cy * small_w + cx] = 1
            for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                if sx0 <= nx <= sx1 and sy0 <= ny <= sy1:
                    nidx = ny * small_w + nx
                    if not visited[nidx]:
                        nr, ng, nb, na = px[nx, ny]
                        if na < 128 or _dist2((nr, ng, nb), (cr, cg, cb)) <= max_step_dist2:
                            visited[nidx] = 1
                            q.append((nx, ny))

    alpha_small = Image.new("L", (small_w, small_h), 0)
    apx = alpha_small.load()
    for y in range(sy0, sy1 + 1):
        for x in range(sx0, sx1 + 1):
            if not bg_mask[y * small_w + x] and px[x, y][3] >= 128:
                apx[x, y] = 255
    alpha_full = alpha_small.filter(ImageFilter.GaussianBlur(1.1)).resize((600, 600), Image.Resampling.BILINEAR)
    canvas.putalpha(alpha_full)
    return canvas


def _slice_photo_with_ffmpeg(src_path: Path, faculty_id: str, crop_focus: str = "center") -> Path:
    """Standardize whole teacher portrait to 600x600 RGBA PNG (background removed) and slice into 4x4 and 5x5 tiles."""
    std_path = PHOTOS_DIR / f"{faculty_id}.png"
    try:
        from PIL import Image, ImageOps

        Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
        with Image.open(src_path) as im:
            if (im.format or "").upper() not in ALLOWED_IMAGE_FORMATS:
                raise ValueError("Unsupported image format; only JPEG, PNG, and WebP are allowed")
            w, h = im.size
            if w <= 0 or h <= 0 or w > MAX_IMAGE_DIM or h > MAX_IMAGE_DIM or (w * h) > MAX_IMAGE_PIXELS:
                raise ValueError("Image dimensions exceed maximum allowed limits (8000x8000)")
            transposed = ImageOps.exif_transpose(im)
            square = _remove_portrait_background(transposed)
            square.save(std_path, format="PNG")
            for grid_size in (4, 5):
                tile_px = 600 // grid_size
                out_dir = TILES_DIR / faculty_id / str(grid_size)
                out_dir.mkdir(parents=True, exist_ok=True)
                for row in range(grid_size):
                    for col in range(grid_size):
                        idx = row * grid_size + col
                        x = col * tile_px
                        y = row * tile_px
                        square.crop((x, y, x + tile_px, y + tile_px)).save(out_dir / f"tile_{idx}.png", format="PNG")
        return std_path
    except ImportError:
        pass

    if crop_focus == "top":
        crop_expr = "crop=min(iw\\,ih):min(iw\\,ih):(iw-min(iw\\,ih))/2:0,scale=600:600"
    elif crop_focus == "bottom":
        crop_expr = "crop=min(iw\\,ih):min(iw\\,ih):(iw-min(iw\\,ih))/2:(ih-min(iw\\,ih)),scale=600:600"
    else:
        crop_expr = "crop=min(iw\\,ih):min(iw\\,ih),scale=600:600"
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-threads",
            "1",
            "-loglevel",
            "error",
            "-i",
            str(src_path),
            "-vf",
            crop_expr,
            str(std_path),
        ],
        check=True,
    )
    for grid_size in (4, 5):
        tile_px = 600 // grid_size
        out_dir = TILES_DIR / faculty_id / str(grid_size)
        out_dir.mkdir(parents=True, exist_ok=True)
        total = grid_size * grid_size
        split_labels = "".join(f"[s{i}]" for i in range(total))
        filters = [f"[0:v]split={total}{split_labels}"]
        cmd = ["ffmpeg", "-y", "-threads", "1", "-loglevel", "error", "-i", str(std_path)]
        maps: list[str] = []
        for row in range(grid_size):
            for col in range(grid_size):
                idx = row * grid_size + col
                x = col * tile_px
                y = row * tile_px
                filters.append(f"[s{idx}]crop={tile_px}:{tile_px}:{x}:{y}[o{idx}]")
                maps.extend(["-map", f"[o{idx}]", "-threads", "1", "-frames:v", "1", str(out_dir / f"tile_{idx}.png")])
        cmd.extend(["-filter_complex", ";".join(filters), *maps])
        subprocess.run(cmd, check=True)
    return std_path


def handle_list_departments(_: dict[str, Any]) -> dict[str, Any]:
    with _DB_LOCK:
        conn = _get_conn()
        try:
            rows = conn.execute(
                """
                SELECT d.name, d.target_faculty_id, d.grid_size,
                       COUNT(f.id) AS faculty_count,
                       tf.name AS target_name
                FROM departments d
                LEFT JOIN faculty f ON f.department = d.name
                LEFT JOIN faculty tf ON tf.id = d.target_faculty_id
                GROUP BY d.name
                ORDER BY d.name
                """
            ).fetchall()
            return {
                "departments": [
                    {
                        "name": r["name"],
                        "grid_size": r["grid_size"],
                        "faculty_count": r["faculty_count"],
                        "has_target": r["target_faculty_id"] is not None,
                        "target_faculty_id": r["target_faculty_id"],
                        "target_name": r["target_name"],
                    }
                    for r in rows
                ]
            }
        finally:
            conn.close()


def handle_list_faculty(inp: dict[str, Any]) -> dict[str, Any]:
    dept = inp.get("department")
    with _DB_LOCK:
        conn = _get_conn()
        try:
            if dept:
                rows = conn.execute(
                    "SELECT id, name, department, designation FROM faculty WHERE department = ? ORDER BY name",
                    (dept,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT id, name, department, designation FROM faculty ORDER BY department, name"
                ).fetchall()
            return {"faculty": [dict(r) for r in rows]}
        finally:
            conn.close()


def handle_upsert_faculty(inp: dict[str, Any]) -> dict[str, Any]:
    name = (inp.get("name") or "").strip()
    dept = (inp.get("department") or "").strip()
    desig = (inp.get("designation") or "Faculty").strip()
    image_b64 = (inp.get("image_base64") or "").strip()
    image_url = (inp.get("image_url") or "").strip()
    crop_focus = (inp.get("crop_focus") or "center").strip().lower()
    if crop_focus not in ("top", "center", "bottom"):
        crop_focus = "center"
    set_as_target = bool(inp.get("set_as_target", False))
    grid_size = int(inp.get("grid_size", 4))
    if grid_size not in (4, 5):
        raise ValueError("grid_size must be 4 or 5")
    if not name or not dept or (not image_b64 and not image_url):
        raise ValueError("name, department, and either image_base64 or image_url are required")

    if image_b64:
        if "," in image_b64:
            image_b64 = image_b64.split(",", 1)[1]
        if len(image_b64) > int(MAX_UPLOAD_BYTES * 1.4):
            raise ValueError("Uploaded image exceeds 10 MB limit")
        try:
            img_bytes = base64.b64decode(image_b64, validate=True)
        except Exception as exc:
            raise ValueError("Invalid base64 image payload") from exc
        if len(img_bytes) > MAX_UPLOAD_BYTES:
            raise ValueError("Uploaded image exceeds 10 MB limit")
    else:
        img_bytes = _download_safe_image(image_url)

    fid = str(uuid.uuid4())[:8]
    tmp_path = DATA_DIR / f"upload_{fid}.bin"
    tmp_path.write_bytes(img_bytes)
    try:
        std_path = _slice_photo_with_ffmpeg(tmp_path, fid, crop_focus=crop_focus)
    finally:
        if tmp_path.exists():
            tmp_path.unlink()

    with _DB_LOCK:
        conn = _get_conn()
        try:
            conn.execute(
                "INSERT INTO faculty (id, name, department, designation, photo_path, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (fid, name, dept, desig, str(std_path), _utc_now()),
            )
            conn.execute(
                "INSERT OR IGNORE INTO departments (name, target_faculty_id, grid_size) VALUES (?, ?, ?)",
                (dept, fid if set_as_target else None, grid_size),
            )
            if set_as_target:
                conn.execute(
                    "UPDATE departments SET target_faculty_id = ?, grid_size = ? WHERE name = ?",
                    (fid, grid_size, dept),
                )
            conn.commit()
        finally:
            conn.close()

    return {"faculty_id": fid, "name": name, "department": dept, "set_as_target": set_as_target}


def handle_delete_faculty(inp: dict[str, Any]) -> dict[str, Any]:
    fid = _validate_faculty_id(inp.get("faculty_id") or "")
    with _DB_LOCK:
        conn = _get_conn()
        try:
            row = conn.execute("SELECT department FROM faculty WHERE id = ?", (fid,)).fetchone()
            if not row:
                raise ValueError("Faculty not found")
            dept = row["department"]
            conn.execute("UPDATE departments SET target_faculty_id = NULL WHERE target_faculty_id = ?", (fid,))
            conn.execute("DELETE FROM faculty WHERE id = ?", (fid,))
            rem = conn.execute("SELECT COUNT(*) FROM faculty WHERE department = ?", (dept,)).fetchone()[0]
            if rem == 0:
                conn.execute("DELETE FROM departments WHERE name = ?", (dept,))
            conn.commit()
        finally:
            conn.close()
    return {"deleted": fid}


def handle_update_faculty(inp: dict[str, Any]) -> dict[str, Any]:
    fid = _validate_faculty_id(inp.get("faculty_id") or "")
    name = (inp.get("name") or "").strip()
    dept = (inp.get("department") or "").strip()
    desig = (inp.get("designation") or "Faculty").strip()
    if not name or not dept:
        raise ValueError("name and department are required")
    with _DB_LOCK:
        conn = _get_conn()
        try:
            row = conn.execute("SELECT department FROM faculty WHERE id = ?", (fid,)).fetchone()
            if not row:
                raise ValueError("Faculty not found")
            conn.execute(
                "UPDATE faculty SET name = ?, department = ?, designation = ? WHERE id = ?",
                (name, dept, desig, fid),
            )
            conn.execute("INSERT OR IGNORE INTO departments (name, target_faculty_id, grid_size) VALUES (?, NULL, 4)", (dept,))
            conn.commit()
        finally:
            conn.close()
    return {"faculty_id": fid, "name": name, "department": dept, "designation": desig}


def handle_upsert_department(inp: dict[str, Any]) -> dict[str, Any]:
    name = (inp.get("name") or "").strip()
    grid_size = int(inp.get("grid_size", 4))
    if not name:
        raise ValueError("Department name is required")
    if grid_size not in (4, 5):
        raise ValueError("grid_size must be 4 or 5")
    with _DB_LOCK:
        conn = _get_conn()
        try:
            existing = conn.execute("SELECT target_faculty_id FROM departments WHERE name = ?", (name,)).fetchone()
            if existing:
                conn.execute("UPDATE departments SET grid_size = ? WHERE name = ?", (grid_size, name))
            else:
                conn.execute("INSERT INTO departments (name, target_faculty_id, grid_size) VALUES (?, NULL, ?)", (name, grid_size))
            conn.commit()
        finally:
            conn.close()
    return {"name": name, "grid_size": grid_size}


def handle_delete_department(inp: dict[str, Any]) -> dict[str, Any]:
    name = (inp.get("name") or "").strip()
    if not name:
        raise ValueError("Department name is required")
    with _DB_LOCK:
        conn = _get_conn()
        try:
            cnt = conn.execute("SELECT COUNT(*) FROM faculty WHERE department = ?", (name,)).fetchone()[0]
            if cnt > 0:
                raise ValueError("Cannot delete a department that still has faculty members")
            conn.execute("DELETE FROM departments WHERE name = ?", (name,))
            conn.commit()
        finally:
            conn.close()
    return {"deleted": name}


def handle_get_config(_: dict[str, Any]) -> dict[str, Any]:
    with _DB_LOCK:
        conn = _get_conn()
        try:
            rows = conn.execute("SELECT key, value FROM game_config").fetchall()
            raw = {r["key"]: r["value"] for r in rows}
            return {
                "event_title": raw.get("event_title", "Christmas Faculty Challenge"),
                "duration_seconds": int(raw.get("duration_seconds", "90")),
                "penalty_4x4": int(raw.get("penalty_4x4", "10")),
                "penalty_5x5": int(raw.get("penalty_5x5", "8")),
                "speed_bonus_points": int(raw.get("speed_bonus_points", "10")),
                "speed_bonus_threshold": int(raw.get("speed_bonus_threshold", "30")),
            }
        finally:
            conn.close()


def handle_update_config(inp: dict[str, Any]) -> dict[str, Any]:
    title = str(inp.get("event_title") or "Christmas Faculty Challenge").strip()[:80]
    duration = int(inp.get("duration_seconds", 90))
    p4 = int(inp.get("penalty_4x4", 10))
    p5 = int(inp.get("penalty_5x5", 8))
    bonus_pts = int(inp.get("speed_bonus_points", 10))
    bonus_thr = int(inp.get("speed_bonus_threshold", 30))
    if not title:
        raise ValueError("event_title cannot be empty")
    if not (30 <= duration <= 300):
        raise ValueError("duration_seconds must be between 30 and 300")
    if not (1 <= p4 <= 50 and 1 <= p5 <= 50):
        raise ValueError("Tile penalties must be between 1 and 50")
    if not (0 <= bonus_pts <= 50 and 0 <= bonus_thr <= duration):
        raise ValueError("Invalid speed bonus configuration")
    updates = {
        "event_title": title,
        "duration_seconds": str(duration),
        "penalty_4x4": str(p4),
        "penalty_5x5": str(p5),
        "speed_bonus_points": str(bonus_pts),
        "speed_bonus_threshold": str(bonus_thr),
    }
    with _DB_LOCK:
        conn = _get_conn()
        try:
            for k, v in updates.items():
                conn.execute("INSERT OR REPLACE INTO game_config (key, value) VALUES (?, ?)", (k, v))
            conn.commit()
        finally:
            conn.close()
    return handle_get_config({})


def handle_set_allotment(inp: dict[str, Any]) -> dict[str, Any]:
    dept = (inp.get("department") or "").strip()
    fid = _validate_faculty_id(inp.get("target_faculty_id") or "")
    grid_size = int(inp.get("grid_size", 4))
    if grid_size not in (4, 5):
        raise ValueError("grid_size must be 4 or 5")
    if not dept or not fid:
        raise ValueError("department and target_faculty_id are required")

    with _DB_LOCK:
        conn = _get_conn()
        try:
            fac = conn.execute("SELECT id, department FROM faculty WHERE id = ?", (fid,)).fetchone()
            if not fac:
                raise ValueError("Faculty not found")
            if fac["department"] != dept:
                raise ValueError("Faculty does not belong to that department")
            conn.execute(
                "INSERT OR REPLACE INTO departments (name, target_faculty_id, grid_size) VALUES (?, ?, ?)",
                (dept, fid, grid_size),
            )
            conn.commit()
        finally:
            conn.close()
    return {"department": dept, "target_faculty_id": fid, "grid_size": grid_size}


def handle_get_department_target(inp: dict[str, Any]) -> dict[str, Any]:
    dept = (inp.get("department") or "").strip()
    mode = (inp.get("mode") or "random").strip().lower()
    exclude_ids = set(inp.get("exclude_ids") or [])
    with _DB_LOCK:
        conn = _get_conn()
        try:
            dept_row = conn.execute(
                "SELECT name AS department, grid_size, target_faculty_id FROM departments WHERE name = ?",
                (dept,),
            ).fetchone()
            if not dept_row:
                raise ValueError(f"Department not found: {dept}")

            if mode == "allotted" and dept_row["target_faculty_id"]:
                row = conn.execute(
                    "SELECT id, name, designation FROM faculty WHERE id = ?",
                    (dept_row["target_faculty_id"],),
                ).fetchone()
                if row:
                    return {
                        "department": dept,
                        "grid_size": dept_row["grid_size"],
                        "id": row["id"],
                        "name": row["name"],
                        "designation": row["designation"],
                    }

            rows = conn.execute(
                "SELECT id, name, designation FROM faculty WHERE department = ?",
                (dept,),
            ).fetchall()
            if not rows:
                raise ValueError(f"No faculty available for department: {dept}")
            candidates = [r for r in rows if r["id"] not in exclude_ids] or rows
            import random
            pick = random.choice(candidates)
            return {
                "department": dept,
                "grid_size": dept_row["grid_size"],
                "id": pick["id"],
                "name": pick["name"],
                "designation": pick["designation"],
            }
        finally:
            conn.close()


def handle_get_tile_bytes(inp: dict[str, Any]) -> dict[str, Any]:
    fid = _validate_faculty_id(inp.get("faculty_id") or "")
    grid_size = int(inp.get("grid_size", 4))
    tile_idx = int(inp.get("tile_index", -1))
    if grid_size not in (4, 5) or tile_idx < 0 or tile_idx >= grid_size * grid_size:
        raise ValueError("Invalid grid_size or tile_index")
    tile_path = (TILES_DIR / fid / str(grid_size) / f"tile_{tile_idx}.png").resolve()
    if not str(tile_path).startswith(str(TILES_DIR.resolve())) or not tile_path.is_file():
        raise ValueError("Tile image not found")
    b64 = base64.b64encode(tile_path.read_bytes()).decode("ascii")
    return {"tile_index": tile_idx, "data_url": f"data:image/png;base64,{b64}"}


def handle_get_full_photo(inp: dict[str, Any]) -> dict[str, Any]:
    fid = _validate_faculty_id(inp.get("faculty_id") or "")
    photo_path = (PHOTOS_DIR / f"{fid}.png").resolve()
    if not str(photo_path).startswith(str(PHOTOS_DIR.resolve())) or not photo_path.is_file():
        raise ValueError("Photo not found")
    b64 = base64.b64encode(photo_path.read_bytes()).decode("ascii")
    return {"faculty_id": fid, "data_url": f"data:image/png;base64,{b64}"}


def handle_reprocess_backgrounds(_: dict[str, Any]) -> dict[str, Any]:
    """Convert existing faculty photos to transparent RGBA PNGs and re-slice 4x4 and 5x5 tiles."""
    with _DB_LOCK:
        conn = _get_conn()
        try:
            rows = conn.execute("SELECT id, photo_path FROM faculty").fetchall()
        finally:
            conn.close()
    processed = 0
    for row in rows:
        p = Path(row["photo_path"])
        if p.is_file():
            _slice_photo_with_ffmpeg(p, row["id"], crop_focus="center")
            processed += 1
    return {"processed": processed}


def build_catalog_server(host: str = "127.0.0.1", port: int = 8001):
    init_db()
    card = {
        "name": "catalog-media-agent",
        "description": "Manages faculty database, department allotments, and server-side ffmpeg tile slicing.",
        "url": f"http://{host}:{port}",
        "version": "1.0.0",
        "protocol": "a2a/json-rpc-2.0",
        "capabilities": {"streaming": False, "pushNotifications": False},
        "skills": [
            {"id": "list_departments", "name": "List Departments"},
            {"id": "list_faculty", "name": "List Faculty"},
            {"id": "upsert_faculty", "name": "Upload & Slice Faculty Photo"},
            {"id": "update_faculty", "name": "Update Faculty Metadata"},
            {"id": "delete_faculty", "name": "Delete Faculty Member"},
            {"id": "upsert_department", "name": "Create or Update Department"},
            {"id": "delete_department", "name": "Delete Empty Department"},
            {"id": "set_allotment", "name": "Allot Mystery Faculty to Department"},
            {"id": "get_department_target", "name": "Get Department Mystery Target"},
            {"id": "get_tile_bytes", "name": "Get Single Sliced Tile"},
            {"id": "get_full_photo", "name": "Get Full Faculty Photo"},
            {"id": "get_config", "name": "Get Game Configuration"},
            {"id": "update_config", "name": "Update Game Configuration"},
            {"id": "reprocess_backgrounds", "name": "Remove Photo Backgrounds and Re-slice PNGs"},
        ],
    }
    skills = {
        "list_departments": handle_list_departments,
        "list_faculty": handle_list_faculty,
        "upsert_faculty": handle_upsert_faculty,
        "update_faculty": handle_update_faculty,
        "delete_faculty": handle_delete_faculty,
        "upsert_department": handle_upsert_department,
        "delete_department": handle_delete_department,
        "set_allotment": handle_set_allotment,
        "get_department_target": handle_get_department_target,
        "get_tile_bytes": handle_get_tile_bytes,
        "get_full_photo": handle_get_full_photo,
        "get_config": handle_get_config,
        "update_config": handle_update_config,
        "reprocess_backgrounds": handle_reprocess_backgrounds,
    }
    return make_a2a_server(host, port, card, skills)
