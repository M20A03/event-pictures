"""Judge & Scoring A2A Agent: round state machine, penalty scoring, and leaderboard."""

from __future__ import annotations

import json
import secrets
import threading
import uuid
from datetime import datetime, timezone
from typing import Any

from agents.a2a_common import A2AClient, make_a2a_server
from agents.catalog_agent import _get_conn, init_db

_ROUND_LOCK = threading.Lock()


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _penalty_per_extra_tile(grid_size: int) -> int:
    return 10 if grid_size == 4 else 8


def make_judge_skills(catalog_url: str) -> dict[str, Any]:
    client = A2AClient()

    def start_round(inp: dict[str, Any]) -> dict[str, Any]:
        session_id = (inp.get("session_id") or "default").strip() or "default"
        player_name = (inp.get("player_name") or "Guest Team").strip() or "Guest Team"
        department = (inp.get("department") or "").strip()
        mode = (inp.get("mode") or "random").strip().lower()
        if not department:
            raise ValueError("department is required")

        # Avoid repeating the same faculty for the same player/session in random mode
        exclude_ids: list[str] = []
        if mode != "allotted":
            with _ROUND_LOCK:
                conn = _get_conn()
                try:
                    prev_rows = conn.execute(
                        "SELECT DISTINCT faculty_id FROM rounds WHERE session_id = ? AND LOWER(player_name) = LOWER(?) AND department = ?",
                        (session_id, player_name, department),
                    ).fetchall()
                    exclude_ids = [r["faculty_id"] for r in prev_rows]
                finally:
                    conn.close()

        target = client.call(
            catalog_url,
            "get_department_target",
            {"department": department, "mode": mode, "exclude_ids": exclude_ids},
        )
        grid_override = inp.get("grid_size")
        grid_size = int(grid_override) if grid_override in (4, 5, "4", "5") else int(target["grid_size"])
        faculty_list = client.call(catalog_url, "list_faculty", {"department": department})["faculty"]

        round_id = str(uuid.uuid4())[:12]
        now = _utc_now()
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                conn.execute(
                    """
                    INSERT INTO rounds (id, session_id, player_name, department, faculty_id, grid_size, revealed_tiles, guesses_used, score, status, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, '[]', 0, 100, 'active', ?, ?)
                    """,
                    (round_id, session_id, player_name, department, target["id"], grid_size, now, now),
                )
                conn.commit()
            finally:
                conn.close()

        return {
            "round_id": round_id,
            "session_id": session_id,
            "player_name": player_name,
            "department": department,
            "mode": mode,
            "grid_size": grid_size,
            "total_tiles": grid_size * grid_size,
            "penalty_per_extra_tile": _penalty_per_extra_tile(grid_size),
            "duration_seconds": 90,
            "remaining_seconds": 90,
            "revealed_tiles": [],
            "guesses_used": 0,
            "can_guess": False,
            "score": 100,
            "status": "active",
            "faculty_options": faculty_list,
        }

    def _calc_remaining(timer_started_at: str | None, duration_seconds: int) -> int:
        if not timer_started_at:
            return duration_seconds
        started = datetime.fromisoformat(timer_started_at)
        elapsed = (datetime.now(timezone.utc) - started).total_seconds()
        return max(0, int(duration_seconds - elapsed))

    def reveal_tile(inp: dict[str, Any]) -> dict[str, Any]:
        round_id = (inp.get("round_id") or "").strip()
        tile_index = int(inp.get("tile_index", -1))

        expired_faculty_id = None
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                row = conn.execute("SELECT * FROM rounds WHERE id = ?", (round_id,)).fetchone()
                if not row:
                    raise ValueError("Round not found")
                if row["status"] != "active":
                    raise ValueError("Round is already finished")
                grid_size = int(row["grid_size"])
                if tile_index < 0 or tile_index >= grid_size * grid_size:
                    raise ValueError("Invalid tile index")

                duration_seconds = int(row["duration_seconds"] or 90)
                timer_started_at = row["timer_started_at"]
                remaining = _calc_remaining(timer_started_at, duration_seconds)
                if timer_started_at and remaining <= 0:
                    conn.execute(
                        "UPDATE rounds SET score = 0, status = 'expired', updated_at = ? WHERE id = ?",
                        (_utc_now(), round_id),
                    )
                    conn.commit()
                    expired_faculty_id = row["faculty_id"]
                else:
                    revealed = json.loads(row["revealed_tiles"])
                    already = tile_index in revealed
                    score = int(row["score"])
                    deduction = 0

                    if not timer_started_at:
                        timer_started_at = _utc_now()
                        remaining = duration_seconds

                    if not already:
                        revealed.append(tile_index)
                        # First clue/tile is free (0 deduction); subsequent reveals cost points
                        if len(revealed) > 1:
                            deduction = _penalty_per_extra_tile(grid_size)
                            score = max(0, score - deduction)

                    conn.execute(
                        "UPDATE rounds SET revealed_tiles = ?, score = ?, timer_started_at = ?, updated_at = ? WHERE id = ?",
                        (json.dumps(revealed), score, timer_started_at, _utc_now(), round_id),
                    )
                    conn.commit()

                    faculty_id = row["faculty_id"]
                    guesses_used = int(row["guesses_used"])
            finally:
                conn.close()

        if expired_faculty_id:
            photo = client.call(catalog_url, "get_full_photo", {"faculty_id": expired_faculty_id})
            fac_list = client.call(catalog_url, "list_faculty", {})["faculty"]
            target_info = next((f for f in fac_list if f["id"] == expired_faculty_id), {})
            return {
                "round_id": round_id,
                "status": "expired",
                "score": 0,
                "remaining_seconds": 0,
                "full_photo_data_url": photo["data_url"],
                "correct_faculty": target_info,
            }

        tile_data = client.call(
            catalog_url,
            "get_tile_bytes",
            {"faculty_id": faculty_id, "grid_size": grid_size, "tile_index": tile_index},
        )
        hint_specialization = None
        if len(revealed) >= 2:
            fac_list = client.call(catalog_url, "list_faculty", {})["faculty"]
            target_info = next((f for f in fac_list if f["id"] == faculty_id), {})
            hint_specialization = target_info.get("designation")

        return {
            "round_id": round_id,
            "tile_index": tile_index,
            "data_url": tile_data["data_url"],
            "revealed_tiles": revealed,
            "guesses_used": guesses_used,
            "can_guess": len(revealed) > guesses_used,
            "deduction": deduction,
            "score": score,
            "remaining_seconds": remaining,
            "hint_specialization": hint_specialization,
            "status": "active",
        }

    def submit_guess(inp: dict[str, Any]) -> dict[str, Any]:
        round_id = (inp.get("round_id") or "").strip()
        guessed_id = (inp.get("guessed_faculty_id") or "").strip()

        expired_faculty_id = None
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                row = conn.execute("SELECT * FROM rounds WHERE id = ?", (round_id,)).fetchone()
                if not row:
                    raise ValueError("Round not found")
                if row["status"] != "active":
                    raise ValueError("Round is already finished")

                duration_seconds = int(row["duration_seconds"] or 90)
                remaining = _calc_remaining(row["timer_started_at"], duration_seconds)
                if row["timer_started_at"] and remaining <= 0:
                    conn.execute(
                        "UPDATE rounds SET score = 0, status = 'expired', updated_at = ? WHERE id = ?",
                        (_utc_now(), round_id),
                    )
                    conn.commit()
                    expired_faculty_id = row["faculty_id"]
                else:
                    revealed = json.loads(row["revealed_tiles"])
                    guesses_used = int(row["guesses_used"])
                    if len(revealed) == 0:
                        raise ValueError("Reveal at least one tile before guessing")
                    if guesses_used >= len(revealed):
                        raise ValueError("Flip another tile before making your next guess")

                    guesses_used += 1
                    correct = guessed_id == row["faculty_id"]
                    new_status = "won" if correct else "active"
                    score = int(row["score"])
                    speed_bonus = 0
                    if correct and remaining >= 30:
                        speed_bonus = 10
                        score += speed_bonus
                    faculty_id = row["faculty_id"]

                    conn.execute(
                        "UPDATE rounds SET guesses_used = ?, score = ?, status = ?, updated_at = ? WHERE id = ?",
                        (guesses_used, score, new_status, _utc_now(), round_id),
                    )
                    conn.commit()
            finally:
                conn.close()

        if expired_faculty_id:
            photo = client.call(catalog_url, "get_full_photo", {"faculty_id": expired_faculty_id})
            fac_list = client.call(catalog_url, "list_faculty", {})["faculty"]
            target_info = next((f for f in fac_list if f["id"] == expired_faculty_id), {})
            return {
                "round_id": round_id,
                "correct": False,
                "status": "expired",
                "score": 0,
                "remaining_seconds": 0,
                "full_photo_data_url": photo["data_url"],
                "correct_faculty": target_info,
            }

        result: dict[str, Any] = {
            "round_id": round_id,
            "correct": correct,
            "guesses_used": guesses_used,
            "revealed_count": len(revealed),
            "can_guess": (not correct) and (len(revealed) > guesses_used),
            "score": score,
            "speed_bonus": speed_bonus,
            "remaining_seconds": remaining,
            "status": new_status,
        }
        if correct:
            photo = client.call(catalog_url, "get_full_photo", {"faculty_id": faculty_id})
            fac_list = client.call(catalog_url, "list_faculty", {})["faculty"]
            target_info = next((f for f in fac_list if f["id"] == faculty_id), {})
            result["full_photo_data_url"] = photo["data_url"]
            result["correct_faculty"] = target_info
        return result

    def forfeit_round(inp: dict[str, Any]) -> dict[str, Any]:
        round_id = (inp.get("round_id") or "").strip()
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                row = conn.execute("SELECT * FROM rounds WHERE id = ?", (round_id,)).fetchone()
                if not row:
                    raise ValueError("Round not found")
                faculty_id = row["faculty_id"]
                conn.execute(
                    "UPDATE rounds SET score = 0, status = 'forfeited', updated_at = ? WHERE id = ?",
                    (_utc_now(), round_id),
                )
                conn.commit()
            finally:
                conn.close()

        photo = client.call(catalog_url, "get_full_photo", {"faculty_id": faculty_id})
        fac_list = client.call(catalog_url, "list_faculty", {})["faculty"]
        target_info = next((f for f in fac_list if f["id"] == faculty_id), {})
        return {
            "round_id": round_id,
            "status": "forfeited",
            "score": 0,
            "full_photo_data_url": photo["data_url"],
            "correct_faculty": target_info,
        }

    def get_leaderboard(inp: dict[str, Any]) -> dict[str, Any]:
        session_id = (inp.get("session_id") or "").strip()
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                if session_id:
                    rows = conn.execute(
                        """
                        SELECT id AS round_id, player_name, department, grid_size, score,
                               json_array_length(revealed_tiles) AS tiles_used,
                               updated_at
                        FROM rounds
                        WHERE status = 'won' AND session_id = ?
                        ORDER BY score DESC, tiles_used ASC, updated_at ASC
                        LIMIT 20
                        """,
                        (session_id,),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        """
                        SELECT id AS round_id, player_name, department, grid_size, score,
                               json_array_length(revealed_tiles) AS tiles_used,
                               updated_at
                        FROM rounds
                        WHERE status = 'won'
                        ORDER BY score DESC, tiles_used ASC, updated_at ASC
                        LIMIT 20
                        """
                    ).fetchall()
                return {"leaderboard": [dict(r) for r in rows]}
            finally:
                conn.close()

    def get_player_progress(inp: dict[str, Any]) -> dict[str, Any]:
        player_name = (inp.get("player_name") or "").strip()
        session_id = (inp.get("session_id") or "").strip()
        if not player_name:
            return {"completed_departments": []}
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                if session_id:
                    rows = conn.execute(
                        """
                        SELECT DISTINCT department FROM rounds
                        WHERE session_id = ? AND LOWER(player_name) = LOWER(?) AND status IN ('won', 'forfeited')
                        """,
                        (session_id, player_name),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        """
                        SELECT DISTINCT department FROM rounds
                        WHERE LOWER(player_name) = LOWER(?) AND status IN ('won', 'forfeited')
                        """,
                        (player_name,),
                    ).fetchall()
                return {"completed_departments": [r["department"] for r in rows]}
            finally:
                conn.close()

    def reset_leaderboard(inp: dict[str, Any]) -> dict[str, Any]:
        session_id = (inp.get("session_id") or "").strip()
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                if session_id:
                    cur = conn.execute("DELETE FROM rounds WHERE session_id = ?", (session_id,))
                else:
                    cur = conn.execute("DELETE FROM rounds")
                conn.commit()
                return {"cleared_rounds": cur.rowcount}
            finally:
                conn.close()

    def delete_round(inp: dict[str, Any]) -> dict[str, Any]:
        round_id = (inp.get("round_id") or "").strip()
        if not round_id:
            raise ValueError("round_id is required")
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                cur = conn.execute("DELETE FROM rounds WHERE id = ?", (round_id,))
                conn.commit()
                return {"deleted_round": round_id, "count": cur.rowcount}
            finally:
                conn.close()

    def create_session_code(_inp: dict[str, Any]) -> dict[str, Any]:
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                for _ in range(16):
                    code = "".join(secrets.choice(alphabet) for _ in range(6))
                    row = conn.execute(
                        "SELECT 1 FROM rounds WHERE session_id = ? LIMIT 1",
                        (code,),
                    ).fetchone()
                    if not row:
                        return {"session_id": code}
                return {"session_id": "".join(secrets.choice(alphabet) for _ in range(6))}
            finally:
                conn.close()

    return {
        "start_round": start_round,
        "reveal_tile": reveal_tile,
        "submit_guess": submit_guess,
        "forfeit_round": forfeit_round,
        "get_leaderboard": get_leaderboard,
        "get_player_progress": get_player_progress,
        "reset_leaderboard": reset_leaderboard,
        "delete_round": delete_round,
        "create_session_code": create_session_code,
    }


def build_judge_server(host: str = "127.0.0.1", port: int = 8002, catalog_url: str = "http://127.0.0.1:8001"):
    init_db()
    card = {
        "name": "judge-scoring-agent",
        "description": "Runs game rounds, enforces 1st-tile-free penalty scoring, validates guesses, and tracks leaderboard.",
        "url": f"http://{host}:{port}",
        "version": "1.0.0",
        "protocol": "a2a/json-rpc-2.0",
        "capabilities": {"streaming": False, "pushNotifications": False},
        "skills": [
            {"id": "start_round", "name": "Start Department Round"},
            {"id": "reveal_tile", "name": "Reveal Grid Tile"},
            {"id": "submit_guess", "name": "Submit Faculty Guess"},
            {"id": "forfeit_round", "name": "Forfeit & Reveal Answer"},
            {"id": "get_leaderboard", "name": "Get Event Leaderboard"},
            {"id": "get_player_progress", "name": "Get Player Department Progress"},
            {"id": "reset_leaderboard", "name": "Reset Event Rounds"},
            {"id": "delete_round", "name": "Remove Round Entry"},
            {"id": "create_session_code", "name": "Generate Unique Session Code"},
        ],
    }
    return make_a2a_server(host, port, card, make_judge_skills(catalog_url))
