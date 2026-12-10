"""Catalog & Media A2A Agent: SQLite persistence + ffmpeg server-side tile slicing."""

from __future__ import annotations

import base64
import os
import sqlite3
import subprocess
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from agents.a2a_common import make_a2a_server

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
PHOTOS_DIR = DATA_DIR / "photos"
TILES_DIR = DATA_DIR / "tiles"
DB_PATH = DATA_DIR / "event_pictures.db"

_DB_LOCK = threading.Lock()


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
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
                    player_name TEXT NOT NULL,
                    department TEXT NOT NULL,
                    faculty_id TEXT NOT NULL,
                    grid_size INTEGER NOT NULL,
                    revealed_tiles TEXT NOT NULL DEFAULT '[]',
                    guesses_used INTEGER NOT NULL DEFAULT 0,
                    score INTEGER NOT NULL DEFAULT 100,
                    status TEXT NOT NULL DEFAULT 'active',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                """
            )
            conn.commit()
        finally:
            conn.close()


def _slice_photo_with_ffmpeg(src_path: Path, faculty_id: str, crop_focus: str = "center") -> Path:
    """Standardize photo to 600x600 square PNG and slice into 4x4 and 5x5 tile grids."""
    std_path = PHOTOS_DIR / f"{faculty_id}.png"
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
        for row in range(grid_size):
            for col in range(grid_size):
                idx = row * grid_size + col
                x = col * tile_px
                y = row * tile_px
                tile_file = out_dir / f"tile_{idx}.png"
                subprocess.run(
                    [
                        "ffmpeg",
                        "-y",
                        "-loglevel",
                        "error",
                        "-i",
                        str(std_path),
                        "-vf",
                        f"crop={tile_px}:{tile_px}:{x}:{y}",
                        str(tile_file),
                    ],
                    check=True,
                )
    return std_path


def _generate_demo_portrait(dest: Path, bg_hex: str, accent_hex: str, initials: str) -> None:
    """Generate a clean editorial geometric portrait card using ffmpeg for demo seeding."""
    # Draw a crisp 600x600 portrait silhouette + geometric badge using ffmpeg lavfi
    vf = (
        f"drawbox=x=210:y=115:w=180:h=180:color={accent_hex}:t=fill,"
        f"drawbox=x=140:y=320:w=320:h=240:color={accent_hex}@0.85:t=fill,"
        f"drawbox=x=30:y=30:w=540:h=540:color=#F5EFE6@0.35:t=3"
    )
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            f"color=c={bg_hex}:s=600x600:d=1",
            "-vf",
            vf,
            "-frames:v",
            "1",
            str(dest),
        ],
        check=True,
    )


def seed_demo_data_if_empty() -> None:
    """Seed sample departments and faculty only when the database is empty."""
    with _DB_LOCK:
        conn = _get_conn()
        try:
            count = conn.execute("SELECT COUNT(*) FROM faculty").fetchone()[0]
            if count > 0:
                return
        finally:
            conn.close()

    demo_faculty = [
        ("Dr. Aarav Mehta", "Computer Science", "Professor & HOD", "#14362B", "#C89B3C", True),
        ("Prof. Nidhi Rao", "Computer Science", "Associate Professor", "#1B4332", "#D9A441", False),
        ("Dr. Vikram Nair", "Computer Science", "Assistant Professor", "#0F2922", "#E0B65B", False),
        ("Dr. Priya Iyer", "Electronics & Comm", "Professor", "#2C1810", "#D49B35", True),
        ("Prof. Rohan Kulkarni", "Electronics & Comm", "Associate Professor", "#3D1F14", "#C88D32", False),
        ("Dr. Ananya Sen", "Mechanical Engg", "Professor & Dean", "#1A2639", "#C89B3C", True),
        ("Prof. Kabir Verma", "Mechanical Engg", "Assistant Professor", "#24344D", "#DFB15B", False),
        ("Dr. Meera Joshi", "Mathematics", "Professor", "#2B192E", "#D4A348", True),
        ("Prof. Siddharth Bose", "Mathematics", "Associate Professor", "#3B213F", "#C89B3C", False),
    ]

    tmp_dir = DATA_DIR / "tmp_seed"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    for name, dept, desig, bg, accent, is_target in demo_faculty:
        fid = str(uuid.uuid4())[:8]
        raw_img = tmp_dir / f"{fid}.png"
        initials = "".join(p[0] for p in name.split()[:2])
        _generate_demo_portrait(raw_img, bg, accent, initials)
        std_path = _slice_photo_with_ffmpeg(raw_img, fid)
        with _DB_LOCK:
            conn = _get_conn()
            try:
                conn.execute(
                    "INSERT INTO faculty (id, name, department, designation, photo_path, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (fid, name, dept, desig, str(std_path), _utc_now()),
                )
                conn.execute(
                    "INSERT OR IGNORE INTO departments (name, target_faculty_id, grid_size) VALUES (?, NULL, 4)",
                    (dept,),
                )
                if is_target:
                    conn.execute(
                        "UPDATE departments SET target_faculty_id = ? WHERE name = ?",
                        (fid, dept),
                    )
                conn.commit()
            finally:
                conn.close()
        if raw_img.exists():
            raw_img.unlink()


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
    import requests as _req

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
        img_bytes = base64.b64decode(image_b64)
    else:
        if not image_url.startswith(("http://", "https://")):
            raise ValueError("image_url must start with http:// or https://")
        resp = _req.get(image_url, timeout=15, headers={"User-Agent": "EventPictures/1.0"})
        resp.raise_for_status()
        if len(resp.content) > 10 * 1024 * 1024:
            raise ValueError("Remote image exceeds 10 MB limit")
        img_bytes = resp.content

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
    fid = (inp.get("faculty_id") or "").strip()
    if not fid:
        raise ValueError("faculty_id is required")
    with _DB_LOCK:
        conn = _get_conn()
        try:
            conn.execute("UPDATE departments SET target_faculty_id = NULL WHERE target_faculty_id = ?", (fid,))
            cur = conn.execute("DELETE FROM faculty WHERE id = ?", (fid,))
            conn.commit()
            if cur.rowcount == 0:
                raise ValueError("Faculty not found")
        finally:
            conn.close()
    return {"deleted": fid}


def handle_set_allotment(inp: dict[str, Any]) -> dict[str, Any]:
    dept = (inp.get("department") or "").strip()
    fid = (inp.get("target_faculty_id") or "").strip()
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
    with _DB_LOCK:
        conn = _get_conn()
        try:
            row = conn.execute(
                """
                SELECT d.name AS department, d.grid_size, f.id, f.name, f.designation
                FROM departments d
                JOIN faculty f ON f.id = d.target_faculty_id
                WHERE d.name = ?
                """,
                (dept,),
            ).fetchone()
            if not row:
                raise ValueError(f"No mystery faculty allotted for department: {dept}")
            return dict(row)
        finally:
            conn.close()


def handle_get_tile_bytes(inp: dict[str, Any]) -> dict[str, Any]:
    fid = inp.get("faculty_id") or ""
    grid_size = int(inp.get("grid_size", 4))
    tile_idx = int(inp.get("tile_index", -1))
    if grid_size not in (4, 5) or tile_idx < 0 or tile_idx >= grid_size * grid_size:
        raise ValueError("Invalid grid_size or tile_index")
    tile_path = TILES_DIR / fid / str(grid_size) / f"tile_{tile_idx}.png"
    if not tile_path.is_file():
        raise ValueError("Tile image not found")
    b64 = base64.b64encode(tile_path.read_bytes()).decode("ascii")
    return {"tile_index": tile_idx, "data_url": f"data:image/png;base64,{b64}"}


def handle_get_full_photo(inp: dict[str, Any]) -> dict[str, Any]:
    fid = inp.get("faculty_id") or ""
    photo_path = PHOTOS_DIR / f"{fid}.png"
    if not photo_path.is_file():
        raise ValueError("Photo not found")
    b64 = base64.b64encode(photo_path.read_bytes()).decode("ascii")
    return {"faculty_id": fid, "data_url": f"data:image/png;base64,{b64}"}


def build_catalog_server(host: str = "127.0.0.1", port: int = 8001):
    init_db()
    seed_demo_data_if_empty()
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
            {"id": "delete_faculty", "name": "Delete Faculty Member"},
            {"id": "set_allotment", "name": "Allot Mystery Faculty to Department"},
            {"id": "get_department_target", "name": "Get Department Mystery Target"},
            {"id": "get_tile_bytes", "name": "Get Single Sliced Tile"},
            {"id": "get_full_photo", "name": "Get Full Faculty Photo"},
        ],
    }
    skills = {
        "list_departments": handle_list_departments,
        "list_faculty": handle_list_faculty,
        "upsert_faculty": handle_upsert_faculty,
        "delete_faculty": handle_delete_faculty,
        "set_allotment": handle_set_allotment,
        "get_department_target": handle_get_department_target,
        "get_tile_bytes": handle_get_tile_bytes,
        "get_full_photo": handle_get_full_photo,
    }
    return make_a2a_server(host, port, card, skills)
