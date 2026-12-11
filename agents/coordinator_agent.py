"""Coordinator & Web Gateway A2A Agent: serves web UI and orchestrates A2A tasks."""

from __future__ import annotations

import json
import mimetypes
import os
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from agents.a2a_common import A2AClient, make_a2a_server

BASE_DIR = Path(__file__).resolve().parent.parent
WEB_DIR = BASE_DIR / "web"


def build_coordinator_server(
    host: str = "127.0.0.1",
    port: int = 8080,
    catalog_url: str = "http://127.0.0.1:8001",
    judge_url: str = "http://127.0.0.1:8002",
):
    client = A2AClient()

    def send_json(handler: BaseHTTPRequestHandler, status: int, data: Any) -> None:
        raw = json.dumps(data).encode("utf-8")
        handler.send_response(status)
        handler.send_header("Content-Type", "application/json; charset=utf-8")
        handler.send_header("Content-Length", str(len(raw)))
        handler.send_header("Access-Control-Allow-Origin", "*")
        handler.end_headers()
        handler.wfile.write(raw)

    def send_file(handler: BaseHTTPRequestHandler, file_path: Path) -> bool:
        if not file_path.is_file():
            return False
        mime, _ = mimetypes.guess_type(str(file_path))
        raw = file_path.read_bytes()
        handler.send_response(200)
        handler.send_header("Content-Type", mime or "application/octet-stream")
        handler.send_header("Content-Length", str(len(raw)))
        handler.end_headers()
        handler.wfile.write(raw)
        return True

    def _check_admin_pin(handler: BaseHTTPRequestHandler) -> bool:
        expected = os.environ.get("ADMIN_PIN", "2512")
        provided = (handler.headers.get("X-Admin-Pin") or "").strip()
        if provided != expected:
            send_json(handler, 401, {"error": "Unauthorized: valid X-Admin-Pin required"})
            return False
        return True

    def extra_get(handler: BaseHTTPRequestHandler, raw_path: str) -> bool:
        path = raw_path.split("?", 1)[0]
        try:
            if path == "/api/departments":
                data = client.call(catalog_url, "list_departments")
                # Strip target_faculty_id & target_name from public play endpoint!
                public_depts = [
                    {
                        "name": d["name"],
                        "grid_size": d["grid_size"],
                        "faculty_count": d["faculty_count"],
                        "has_target": d["has_target"],
                    }
                    for d in data["departments"]
                ]
                send_json(handler, 200, {"departments": public_depts})
                return True
            if path == "/api/admin/overview":
                if not _check_admin_pin(handler):
                    return True
                depts = client.call(catalog_url, "list_departments")["departments"]
                fac = client.call(catalog_url, "list_faculty")["faculty"]
                send_json(handler, 200, {"departments": depts, "faculty": fac})
                return True
            if path == "/api/leaderboard":
                qs = parse_qs(urlparse(raw_path).query)
                sid = (qs.get("session_id") or [""])[0]
                data = client.call(judge_url, "get_leaderboard", {"session_id": sid})
                send_json(handler, 200, data)
                return True
            if path == "/api/a2a/agents":
                cards = [
                    client.get_card(catalog_url),
                    client.get_card(judge_url),
                    client.get_card(f"http://{host}:{port}"),
                ]
                send_json(handler, 200, {"agents": cards})
                return True
        except Exception as exc:
            send_json(handler, 500, {"error": str(exc)})
            return True

        # Static web files
        if path == "/" or path == "/index.html":
            return send_file(handler, WEB_DIR / "index.html")
        if path == "/admin" or path == "/admin.html":
            return send_file(handler, WEB_DIR / "admin.html")
        rel = path.lstrip("/")
        candidate = (WEB_DIR / rel).resolve()
        if str(candidate).startswith(str(WEB_DIR.resolve())) and send_file(handler, candidate):
            return True
        return False

    def extra_post(handler: BaseHTTPRequestHandler, raw_path: str, raw_body: bytes) -> bool:
        path = raw_path.split("?", 1)[0]
        try:
            body = json.loads(raw_body.decode("utf-8")) if raw_body else {}
            if path == "/api/admin/verify-pin":
                expected = os.environ.get("ADMIN_PIN", "2512")
                pin = str(body.get("pin") or "").strip()
                if pin != expected:
                    send_json(handler, 401, {"ok": False, "error": "Invalid Admin PIN"})
                    return True
                send_json(handler, 200, {"ok": True})
                return True
            if path.startswith("/api/admin/") and not _check_admin_pin(handler):
                return True
            route_map = {
                "/api/round/start": (judge_url, "start_round"),
                "/api/round/reveal": (judge_url, "reveal_tile"),
                "/api/round/guess": (judge_url, "submit_guess"),
                "/api/round/forfeit": (judge_url, "forfeit_round"),
                "/api/round/delete": (judge_url, "delete_round"),
                "/api/session/new": (judge_url, "create_session_code"),
                "/api/session/reset": (judge_url, "reset_leaderboard"),
                "/api/progress": (judge_url, "get_player_progress"),
                "/api/admin/faculty": (catalog_url, "upsert_faculty"),
                "/api/admin/faculty/delete": (catalog_url, "delete_faculty"),
                "/api/admin/allot": (catalog_url, "set_allotment"),
                "/api/admin/reset-leaderboard": (judge_url, "reset_leaderboard"),
            }
            if path in route_map:
                target_url, skill = route_map[path]
                data = client.call(target_url, skill, body)
                send_json(handler, 200, data)
                return True
        except Exception as exc:
            send_json(handler, 400, {"error": str(exc)})
            return True
        return False

    def coordinator_status(_: dict[str, Any]) -> dict[str, Any]:
        return {
            "status": "online",
            "downstream_agents": [catalog_url, judge_url],
        }

    card = {
        "name": "event-pictures-coordinator",
        "description": "Web gateway & A2A coordinator orchestrating Catalog/Media and Judge/Scoring agents.",
        "url": f"http://{host}:{port}",
        "version": "1.0.0",
        "protocol": "a2a/json-rpc-2.0",
        "capabilities": {"streaming": False, "pushNotifications": False},
        "skills": [
            {"id": "coordinator_status", "name": "Coordinator Health & Topology"},
        ],
    }
    return make_a2a_server(
        host,
        port,
        card,
        {"coordinator_status": coordinator_status},
        extra_get_handler=extra_get,
        extra_post_handler=extra_post,
    )
