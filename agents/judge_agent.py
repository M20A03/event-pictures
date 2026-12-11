"""Judge & Scoring A2A Agent: round state machine, penalty scoring, and leaderboard."""

from __future__ import annotations

import hmac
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


def _penalty_per_extra_tile(grid_size: int, cfg: dict[str, Any] | None = None) -> int:
    if cfg:
        return int(cfg.get("penalty_4x4", 10)) if grid_size == 4 else int(cfg.get("penalty_5x5", 8))
    return 10 if grid_size == 4 else 8


def make_judge_skills(catalog_url: str) -> dict[str, Any]:
    client = A2AClient()

    def start_round(inp: dict[str, Any]) -> dict[str, Any]:
        session_id = (inp.get("session_id") or "default").strip() or "default"
        player_name = (inp.get("player_name") or "").strip()
        department = (inp.get("department") or "").strip()
        player_department = (inp.get("player_department") or department).strip()
        participant_type = (inp.get("participant_type") or "faculty").strip().lower()
        if participant_type not in ("faculty", "team"):
            participant_type = "faculty"
        mode = (inp.get("mode") or "random").strip().lower()
        if not player_name:
            raise ValueError("player_name is required")
        if not department:
            raise ValueError("department is required")

        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                if session_id == "default":
                    conn.execute(
                        "INSERT OR IGNORE INTO sessions (code, status, created_at) VALUES ('default', 'active', ?)",
                        (_utc_now(),),
                    )
                    conn.commit()
                else:
                    s_row = conn.execute(
                        "SELECT status FROM sessions WHERE code = ?",
                        (session_id,),
                    ).fetchone()
                    if not s_row or s_row["status"] != "active":
                        raise ValueError("Invalid or expired session code")
                if mode == "allotted":
                    done_row = conn.execute(
                        """
                        SELECT 1 FROM rounds
                        WHERE session_id = ? AND LOWER(player_name) = LOWER(?) AND department = ?
                              AND status IN ('won', 'forfeited', 'expired')
                        LIMIT 1
                        """,
                        (session_id, player_name, department),
                    ).fetchone()
                    if done_row:
                        raise ValueError("You have already completed this department in Official Allotted mode.")
            finally:
                conn.close()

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
        cfg = client.call(catalog_url, "get_config", {})
        duration_seconds = int(cfg.get("duration_seconds", 90))
        grid_override = inp.get("grid_size")
        grid_size = int(grid_override) if grid_override in (4, 5, "4", "5") else int(target["grid_size"])
        faculty_list = client.call(catalog_url, "list_faculty", {"department": department})["faculty"]
        penalty_per_extra = _penalty_per_extra_tile(grid_size, cfg)

        round_id = str(uuid.uuid4())[:12]
        now = _utc_now()
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                conn.execute(
                    """
                    INSERT INTO rounds (id, session_id, player_name, department, player_department, participant_type, faculty_id, grid_size, revealed_tiles, guesses_used, score, status, duration_seconds, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', 0, 100, 'active', ?, ?, ?)
                    """,
                    (round_id, session_id, player_name, department, player_department, participant_type, target["id"], grid_size, duration_seconds, now, now),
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
            "penalty_per_extra_tile": penalty_per_extra,
            "duration_seconds": duration_seconds,
            "remaining_seconds": duration_seconds,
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
                        # First tile is free (0 deduction); from 2nd tile: center tiles cost -20, side tiles cost -10
                        if len(revealed) > 1:
                            r_idx = tile_index // grid_size
                            c_idx = tile_index % grid_size
                            is_center = (1 <= r_idx <= grid_size - 2) and (1 <= c_idx <= grid_size - 2)
                            deduction = 20 if is_center else 10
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
                    wrong_guess_deduction = 0
                    cfg = client.call(catalog_url, "get_config", {})
                    bonus_thr = int(cfg.get("speed_bonus_threshold", 30))
                    bonus_pts = int(cfg.get("speed_bonus_points", 10))
                    if correct and remaining >= bonus_thr:
                        speed_bonus = bonus_pts
                        score += speed_bonus
                    elif not correct:
                        wrong_guess_deduction = 10
                        score = max(0, score - wrong_guess_deduction)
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
            "wrong_guess_deduction": wrong_guess_deduction,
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
        session_id = (inp.get("session_id") or "").strip()
        if not round_id:
            raise ValueError("round_id is required")
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                row = conn.execute("SELECT * FROM rounds WHERE id = ?", (round_id,)).fetchone()
                if not row:
                    raise ValueError("Round not found")
                if session_id and row["session_id"] != session_id:
                    raise ValueError("Round does not belong to this session")
                if row["status"] != "active":
                    raise ValueError("Only active rounds can be forfeited")
                faculty_id = row["faculty_id"]
                conn.execute(
                    "UPDATE rounds SET score = 0, status = 'forfeited', updated_at = ? WHERE id = ? AND status = 'active'",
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
        department = (inp.get("department") or "").strip()
        clauses = ["status = 'won'"]
        params: list[Any] = []
        if session_id:
            clauses.append("session_id = ?")
            params.append(session_id)
        if department:
            clauses.append("department = ?")
            params.append(department)
        where_sql = " AND ".join(clauses)
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                rows = conn.execute(
                    f"""
                    SELECT id AS round_id, session_id, player_name, department, grid_size, score,
                           json_array_length(revealed_tiles) AS tiles_used,
                           updated_at
                    FROM rounds
                    WHERE {where_sql}
                    ORDER BY score DESC, tiles_used ASC, updated_at ASC
                    LIMIT 25
                    """,
                    tuple(params),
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
        now = _utc_now()
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                for _ in range(32):
                    code = "".join(secrets.choice(alphabet) for _ in range(6))
                    exists = conn.execute(
                        "SELECT 1 FROM sessions WHERE code = ? UNION SELECT 1 FROM rounds WHERE session_id = ? LIMIT 1",
                        (code, code),
                    ).fetchone()
                    if not exists:
                        host_key = secrets.token_hex(12)
                        conn.execute(
                            "INSERT INTO sessions (code, status, host_key, created_at) VALUES (?, 'active', ?, ?)",
                            (code, host_key, now),
                        )
                        conn.commit()
                        return {"session_id": code, "host_key": host_key, "teams": [], "status": "active"}
                raise ValueError("Unable to allocate unique session code")
            finally:
                conn.close()

    def join_session(inp: dict[str, Any]) -> dict[str, Any]:
        code = (inp.get("session_id") or "").strip().upper()
        if not code:
            raise ValueError("session_id is required")
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                s_row = conn.execute("SELECT code, status FROM sessions WHERE code = ?", (code,)).fetchone()
                if not s_row or s_row["status"] != "active":
                    raise ValueError("Session not found or expired")
                team_rows = conn.execute(
                    "SELECT team_name, player_department, participant_type FROM session_teams WHERE session_code = ? ORDER BY created_at ASC, team_name ASC",
                    (code,),
                ).fetchall()
                teams = [r["team_name"] for r in team_rows]
                participants = [dict(r) for r in team_rows]
                return {"session_id": code, "status": s_row["status"], "teams": teams, "participants": participants}
            finally:
                conn.close()

    def manage_session_teams(inp: dict[str, Any]) -> dict[str, Any]:
        code = (inp.get("session_id") or "").strip().upper()
        action = (inp.get("action") or "list").strip().lower()
        team_name = (inp.get("team_name") or "").strip()
        new_name = (inp.get("new_name") or "").strip()
        player_dept = (inp.get("player_department") or "").strip()
        participant_type = (inp.get("participant_type") or "faculty").strip().lower()
        if participant_type not in ("faculty", "team"):
            participant_type = "faculty"
        if not code:
            raise ValueError("session_id is required")
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                s_row = conn.execute("SELECT code, status FROM sessions WHERE code = ?", (code,)).fetchone()
                if not s_row or s_row["status"] != "active":
                    raise ValueError("Session not found or expired")
                current_rows = conn.execute(
                    "SELECT team_name, player_department FROM session_teams WHERE session_code = ? ORDER BY created_at ASC, team_name ASC",
                    (code,),
                ).fetchall()
                if action == "add":
                    if not team_name:
                        raise ValueError("Name is required")
                    if len(current_rows) >= 500:
                        raise ValueError("Maximum 500 participants allowed per session")
                    if any(
                        r["team_name"].lower() == team_name.lower()
                        and (r["player_department"] or "").lower() == player_dept.lower()
                        for r in current_rows
                    ):
                        raise ValueError("Duplicate name in the same department")
                    conn.execute(
                        "INSERT INTO session_teams (session_code, team_name, player_department, participant_type, created_at) VALUES (?, ?, ?, ?, ?)",
                        (code, team_name, player_dept, participant_type, _utc_now()),
                    )
                    conn.commit()
                elif action == "remove":
                    if not team_name:
                        raise ValueError("team_name is required")
                    if player_dept:
                        conn.execute(
                            "DELETE FROM session_teams WHERE session_code = ? AND team_name = ? AND player_department = ?",
                            (code, team_name, player_dept),
                        )
                    else:
                        conn.execute(
                            "DELETE FROM session_teams WHERE session_code = ? AND team_name = ?",
                            (code, team_name),
                        )
                    conn.commit()
                elif action == "rename":
                    if not team_name or not new_name:
                        raise ValueError("team_name and new_name are required")
                    if any(
                        r["team_name"].lower() == new_name.lower()
                        and (r["player_department"] or "").lower() == player_dept.lower()
                        and r["team_name"] != team_name
                        for r in current_rows
                    ):
                        raise ValueError("Duplicate name in the same department")
                    conn.execute(
                        "UPDATE session_teams SET team_name = ? WHERE session_code = ? AND team_name = ?",
                        (new_name, code, team_name),
                    )
                    conn.commit()
                updated_rows = conn.execute(
                    "SELECT team_name, player_department, participant_type FROM session_teams WHERE session_code = ? ORDER BY created_at ASC, team_name ASC",
                    (code,),
                ).fetchall()
                updated = [r["team_name"] for r in updated_rows]
                participants = [dict(r) for r in updated_rows]
                return {"session_id": code, "teams": updated, "participants": participants}
            finally:
                conn.close()

    def get_department_standings(inp: dict[str, Any]) -> dict[str, Any]:
        session_id = (inp.get("session_id") or "").strip()
        where_sql = "status = 'won' AND session_id = ?" if session_id else "status = 'won'"
        params = (session_id,) if session_id else ()
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                rows = conn.execute(
                    f"""
                    SELECT CASE WHEN player_department != '' THEN player_department ELSE department END AS department,
                           SUM(score) AS total_score,
                           COUNT(*) AS wins,
                           COUNT(DISTINCT LOWER(player_name)) AS participants,
                           MAX(score) AS best_score
                    FROM rounds
                    WHERE {where_sql}
                    GROUP BY CASE WHEN player_department != '' THEN player_department ELSE department END
                    ORDER BY total_score DESC, wins DESC, best_score DESC
                    """,
                    params,
                ).fetchall()
                return {"standings": [dict(r) for r in rows]}
            finally:
                conn.close()

    def get_round_state(inp: dict[str, Any]) -> dict[str, Any]:
        round_id = (inp.get("round_id") or "").strip()
        session_id = (inp.get("session_id") or "").strip()
        if not round_id:
            raise ValueError("round_id is required")
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                row = conn.execute("SELECT * FROM rounds WHERE id = ?", (round_id,)).fetchone()
                if not row:
                    raise ValueError("Round not found")
                if session_id and row["session_id"] != session_id:
                    raise ValueError("Round does not belong to this session")
                revealed = json.loads(row["revealed_tiles"])
                grid_size = int(row["grid_size"])
                duration_seconds = int(row["duration_seconds"] or 90)
                remaining = _calc_remaining(row["timer_started_at"], duration_seconds)
                status = row["status"]
                score = int(row["score"])
                if status == "active" and row["timer_started_at"] and remaining <= 0:
                    status = "expired"
                    score = 0
                    conn.execute(
                        "UPDATE rounds SET score = 0, status = 'expired', updated_at = ? WHERE id = ?",
                        (_utc_now(), round_id),
                    )
                    conn.commit()
                faculty_id = row["faculty_id"]
                department = row["department"]
                player_name = row["player_name"]
                guesses_used = int(row["guesses_used"])
                round_session_id = row["session_id"]
            finally:
                conn.close()

        faculty_list = client.call(catalog_url, "list_faculty", {"department": department})["faculty"]
        tiles_data: list[dict[str, Any]] = []
        for idx in revealed:
            tile = client.call(
                catalog_url,
                "get_tile_bytes",
                {"faculty_id": faculty_id, "grid_size": grid_size, "tile_index": idx},
            )
            tiles_data.append({"tile_index": idx, "data_url": tile["data_url"]})

        hint_spec = None
        if len(revealed) >= 2:
            target_info = next((f for f in faculty_list if f["id"] == faculty_id), {})
            hint_spec = target_info.get("designation")

        resp: dict[str, Any] = {
            "round_id": round_id,
            "session_id": round_session_id,
            "player_name": player_name,
            "department": department,
            "grid_size": grid_size,
            "total_tiles": grid_size * grid_size,
            "penalty_per_extra_tile": _penalty_per_extra_tile(grid_size),
            "duration_seconds": duration_seconds,
            "remaining_seconds": remaining,
            "revealed_tiles": tiles_data,
            "guesses_used": guesses_used,
            "can_guess": status == "active" and (len(revealed) > guesses_used),
            "score": score,
            "status": status,
            "faculty_options": faculty_list,
            "hint_specialization": hint_spec,
        }
        if status in ("won", "forfeited", "expired"):
            photo = client.call(catalog_url, "get_full_photo", {"faculty_id": faculty_id})
            target_info = next((f for f in faculty_list if f["id"] == faculty_id), {})
            resp["full_photo_data_url"] = photo["data_url"]
            resp["correct_faculty"] = target_info
        return resp

    def get_host_state(inp: dict[str, Any]) -> dict[str, Any]:
        code = (inp.get("session_id") or "").strip().upper()
        if not code:
            raise ValueError("session_id is required")
        cfg = client.call(catalog_url, "get_config", {})
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                s_row = conn.execute("SELECT code, status FROM sessions WHERE code = ?", (code,)).fetchone()
                if not s_row or s_row["status"] != "active":
                    raise ValueError("Session not found or expired")
                teams = [
                    r["team_name"]
                    for r in conn.execute(
                        "SELECT team_name FROM session_teams WHERE session_code = ? ORDER BY created_at ASC, team_name ASC",
                        (code,),
                    ).fetchall()
                ]
                active_count = conn.execute(
                    "SELECT COUNT(*) FROM rounds WHERE session_id = ? AND status = 'active'",
                    (code,),
                ).fetchone()[0]
                active_rows = conn.execute(
                    """
                    SELECT id, player_name, department, grid_size, revealed_tiles, score, status, timer_started_at, duration_seconds
                    FROM rounds
                    WHERE session_id = ? AND status = 'active'
                    ORDER BY updated_at DESC
                    LIMIT 6
                    """,
                    (code,),
                ).fetchall()
                active_rounds = []
                for ar in active_rows:
                    rev = json.loads(ar["revealed_tiles"])
                    dur = int(ar["duration_seconds"] or 90)
                    active_rounds.append(
                        {
                            "round_id": ar["id"],
                            "player_name": ar["player_name"],
                            "department": ar["department"],
                            "grid_size": ar["grid_size"],
                            "total_tiles": int(ar["grid_size"]) ** 2,
                            "tiles_revealed": len(rev),
                            "score": ar["score"],
                            "remaining_seconds": _calc_remaining(ar["timer_started_at"], dur),
                            "status": ar["status"],
                        }
                    )
                active_round = active_rounds[0] if active_rounds else None
                lb_rows = conn.execute(
                    """
                    SELECT id AS round_id, player_name, department, grid_size, score,
                           json_array_length(revealed_tiles) AS tiles_used, updated_at
                    FROM rounds
                    WHERE status = 'won' AND session_id = ?
                    ORDER BY score DESC, tiles_used ASC, updated_at ASC
                    LIMIT 20
                    """,
                    (code,),
                ).fetchall()
                dept_rows = conn.execute(
                    """
                    SELECT CASE WHEN player_department != '' THEN player_department ELSE department END AS department,
                           SUM(score) AS total_score,
                           COUNT(*) AS wins,
                           COUNT(DISTINCT LOWER(player_name)) AS participants,
                           MAX(score) AS best_score
                    FROM rounds
                    WHERE status = 'won' AND session_id = ?
                    GROUP BY CASE WHEN player_department != '' THEN player_department ELSE department END
                    ORDER BY total_score DESC, wins DESC, best_score DESC
                    """,
                    (code,),
                ).fetchall()
                return {
                    "session_id": code,
                    "teams": teams,
                    "active_count": active_count,
                    "active_round": active_round,
                    "active_rounds": active_rounds,
                    "leaderboard": [dict(r) for r in lb_rows],
                    "department_standings": [dict(r) for r in dept_rows],
                    "config": cfg,
                }
            finally:
                conn.close()

    def host_reset_session(inp: dict[str, Any]) -> dict[str, Any]:
        code = (inp.get("session_id") or "").strip().upper()
        host_key = (inp.get("host_key") or "").strip()
        if not code or not host_key:
            raise ValueError("session_id and host_key are required")
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                s_row = conn.execute("SELECT host_key FROM sessions WHERE code = ?", (code,)).fetchone()
                if not s_row or not s_row["host_key"] or not hmac.compare_digest(host_key, s_row["host_key"]):
                    raise ValueError("Unauthorized: invalid host_key for this session")
                cur = conn.execute("DELETE FROM rounds WHERE session_id = ?", (code,))
                conn.commit()
                return {"session_id": code, "cleared_rounds": cur.rowcount}
            finally:
                conn.close()

    def get_admin_stats(_inp: dict[str, Any]) -> dict[str, Any]:
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                total_sessions = conn.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]
                total_teams = conn.execute("SELECT COUNT(*) FROM session_teams").fetchone()[0]
                completed_rounds = conn.execute("SELECT COUNT(*) FROM rounds WHERE status = 'won'").fetchone()[0]
                high_row = conn.execute("SELECT MAX(score) FROM rounds WHERE status = 'won'").fetchone()
                highest_score = int(high_row[0] or 0)
                sessions = [
                    dict(r)
                    for r in conn.execute(
                        """
                        SELECT s.code, s.status, s.created_at,
                               (SELECT COUNT(*) FROM session_teams st WHERE st.session_code = s.code) AS team_count,
                               (SELECT COUNT(*) FROM rounds r WHERE r.session_id = s.code AND r.status = 'won') AS completed_rounds
                        FROM sessions s
                        ORDER BY s.created_at DESC
                        LIMIT 50
                        """
                    ).fetchall()
                ]
                return {
                    "stats": {
                        "total_sessions": total_sessions,
                        "total_teams": total_teams,
                        "completed_rounds": completed_rounds,
                        "highest_score": highest_score,
                    },
                    "sessions": sessions,
                }
            finally:
                conn.close()

    def get_session_records(inp: dict[str, Any]) -> dict[str, Any]:
        code = (inp.get("session_id") or "").strip().upper()
        if not code:
            raise ValueError("session_id is required")
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                s_row = conn.execute("SELECT code, status, created_at FROM sessions WHERE code = ?", (code,)).fetchone()
                if not s_row:
                    raise ValueError("Session not found")
                players = [
                    dict(r)
                    for r in conn.execute(
                        """
                        SELECT team_name AS player_name, player_department, participant_type, created_at
                        FROM session_teams
                        WHERE session_code = ?
                        ORDER BY created_at ASC, team_name ASC
                        """,
                        (code,),
                    ).fetchall()
                ]
                rounds = [
                    dict(r)
                    for r in conn.execute(
                        """
                        SELECT id AS round_id, session_id, player_name, player_department, department,
                               grid_size, json_array_length(revealed_tiles) AS tiles_used,
                               score, status, updated_at
                        FROM rounds
                        WHERE session_id = ?
                        ORDER BY updated_at DESC
                        """,
                        (code,),
                    ).fetchall()
                ]
            finally:
                conn.close()
        standings = get_department_standings({"session_id": code}).get("standings", [])
        return {
            "session": dict(s_row),
            "players": players,
            "rounds": rounds,
            "department_standings": standings,
        }

    def delete_session(inp: dict[str, Any]) -> dict[str, Any]:
        code = (inp.get("session_id") or "").strip().upper()
        if not code:
            raise ValueError("session_id is required")
        with _ROUND_LOCK:
            conn = _get_conn()
            try:
                cur_r = conn.execute("DELETE FROM rounds WHERE session_id = ?", (code,))
                cur_p = conn.execute("DELETE FROM session_teams WHERE session_code = ?", (code,))
                cur_s = conn.execute("DELETE FROM sessions WHERE code = ?", (code,))
                conn.commit()
                return {
                    "deleted_session": code,
                    "deleted_rounds": cur_r.rowcount,
                    "deleted_players": cur_p.rowcount,
                    "deleted": cur_s.rowcount > 0,
                }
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
        "join_session": join_session,
        "manage_session_teams": manage_session_teams,
        "get_round_state": get_round_state,
        "get_host_state": get_host_state,
        "host_reset_session": host_reset_session,
        "get_admin_stats": get_admin_stats,
        "get_session_records": get_session_records,
        "delete_session": delete_session,
        "get_department_standings": get_department_standings,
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
            {"id": "join_session", "name": "Join & Validate Session"},
            {"id": "manage_session_teams", "name": "Manage Backend Session Teams"},
            {"id": "get_round_state", "name": "Recover Authoritative Round State"},
            {"id": "get_host_state", "name": "Get Live Host Projector State"},
            {"id": "host_reset_session", "name": "Reset Session With Per-Session Host Key"},
            {"id": "get_admin_stats", "name": "Get Organizer Session & Analytics Stats"},
            {"id": "get_session_records", "name": "Get Detailed Records For A Session"},
            {"id": "delete_session", "name": "Delete Session And All Its Records"},
            {"id": "get_department_standings", "name": "Get Department Championship Standings"},
        ],
    }
    return make_a2a_server(host, port, card, make_judge_skills(catalog_url))
