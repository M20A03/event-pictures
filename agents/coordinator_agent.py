"""Coordinator & Web Gateway A2A Agent: serves web UI and orchestrates A2A tasks."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import threading
import time
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler
from typing import Any
from urllib.parse import parse_qs, urlparse

from agents.a2a_common import A2AClient, get_allowed_cors_origin, make_a2a_server

_ADMIN_COOKIE_NAME = "ep_admin_session"
_ADMIN_SESSION_TTL = 3600  # 1 hour
_LOGIN_ATTEMPTS: dict[str, list[float]] = {}
_LOGIN_LOCK = threading.Lock()
_MAX_LOGIN_ATTEMPTS = 5
_LOGIN_WINDOW_SECONDS = 60.0


def build_coordinator_server(
    host: str = "127.0.0.1",
    port: int = 8080,
    catalog_url: str = "http://127.0.0.1:8001",
    judge_url: str = "http://127.0.0.1:8002",
):
    client = A2AClient()

    def send_json(
        handler: BaseHTTPRequestHandler,
        status: int,
        data: Any,
        extra_headers: list[tuple[str, str]] | None = None,
    ) -> None:
        raw = json.dumps(data).encode("utf-8")
        handler.send_response(status)
        handler.send_header("Content-Type", "application/json; charset=utf-8")
        handler.send_header("Content-Length", str(len(raw)))
        allowed = get_allowed_cors_origin(handler)
        if allowed:
            handler.send_header("Access-Control-Allow-Origin", allowed)
            handler.send_header("Access-Control-Allow-Credentials", "true")
            handler.send_header("Vary", "Origin")
        if extra_headers:
            for k, v in extra_headers:
                handler.send_header(k, v)
        handler.end_headers()
        handler.wfile.write(raw)

    def _get_admin_secrets() -> tuple[str, str] | None:
        pin = os.environ.get("ADMIN_PIN", "").strip()
        secret = os.environ.get("ADMIN_SESSION_SECRET", "").strip()
        if not pin or not secret:
            return None
        return pin, secret

    def _is_secure_request(handler: BaseHTTPRequestHandler) -> bool:
        proto = (handler.headers.get("X-Forwarded-Proto") or "").lower()
        return proto == "https" or bool(os.environ.get("RAILWAY_ENVIRONMENT"))

    def _sign_session_token(secret: str) -> str:
        exp = int(time.time()) + _ADMIN_SESSION_TTL
        nonce = secrets.token_hex(12)
        payload = f"{exp}.{nonce}"
        sig = hmac.new(secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()
        return base64.urlsafe_b64encode(f"{payload}.{sig}".encode("utf-8")).decode("ascii")

    def _verify_session_token(token: str, secret: str) -> bool:
        try:
            decoded = base64.urlsafe_b64decode(token.encode("ascii")).decode("utf-8")
            exp_s, nonce, sig = decoded.split(".", 2)
            payload = f"{exp_s}.{nonce}"
            expected_sig = hmac.new(secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()
            if not hmac.compare_digest(sig, expected_sig):
                return False
            return int(exp_s) > int(time.time())
        except Exception:
            return False

    def _has_valid_admin_cookie(handler: BaseHTTPRequestHandler) -> bool:
        creds = _get_admin_secrets()
        if not creds:
            return False
        _, secret = creds
        cookie_hdr = handler.headers.get("Cookie") or ""
        if not cookie_hdr:
            return False
        jar = SimpleCookie()
        try:
            jar.load(cookie_hdr)
        except Exception:
            return False
        morsel = jar.get(_ADMIN_COOKIE_NAME)
        if not morsel:
            return False
        return _verify_session_token(morsel.value, secret)

    def _check_csrf_origin(handler: BaseHTTPRequestHandler) -> bool:
        origin = (handler.headers.get("Origin") or "").strip()
        if not origin:
            return True
        if get_allowed_cors_origin(handler) == origin:
            return True
        host = (handler.headers.get("Host") or "").strip().lower()
        parsed = urlparse(origin)
        return bool(host and (parsed.netloc or "").lower() == host)

    def _require_admin(handler: BaseHTTPRequestHandler, check_csrf: bool = False) -> bool:
        if not _get_admin_secrets():
            send_json(handler, 503, {"error": "Admin authentication is not configured"})
            return False
        if check_csrf and not _check_csrf_origin(handler):
            send_json(handler, 403, {"error": "Forbidden: invalid request origin"})
            return False
        if not _has_valid_admin_cookie(handler):
            send_json(handler, 401, {"error": "Unauthorized: admin login required"})
            return False
        return True

    def _client_ip(handler: BaseHTTPRequestHandler) -> str:
        fwd = (handler.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
        return fwd or (handler.client_address[0] if handler.client_address else "unknown")

    def _is_rate_limited(ip: str) -> bool:
        now = time.time()
        with _LOGIN_LOCK:
            attempts = [t for t in _LOGIN_ATTEMPTS.get(ip, []) if now - t < _LOGIN_WINDOW_SECONDS]
            _LOGIN_ATTEMPTS[ip] = attempts
            return len(attempts) >= _MAX_LOGIN_ATTEMPTS

    def _record_failed_login(ip: str) -> None:
        now = time.time()
        with _LOGIN_LOCK:
            attempts = [t for t in _LOGIN_ATTEMPTS.get(ip, []) if now - t < _LOGIN_WINDOW_SECONDS]
            attempts.append(now)
            _LOGIN_ATTEMPTS[ip] = attempts

    def _clear_failed_login(ip: str) -> None:
        with _LOGIN_LOCK:
            _LOGIN_ATTEMPTS.pop(ip, None)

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
            if path == "/api/admin/session":
                send_json(handler, 200, {"authenticated": _has_valid_admin_cookie(handler)})
                return True
            if path == "/api/config":
                send_json(handler, 200, client.call(catalog_url, "get_config"))
                return True
            if path == "/api/host/state":
                qs = parse_qs(urlparse(raw_path).query)
                sid = (qs.get("session_id") or [""])[0]
                send_json(handler, 200, client.call(judge_url, "get_host_state", {"session_id": sid}))
                return True
            if path == "/api/admin/session/records":
                if not _require_admin(handler):
                    return True
                qs = parse_qs(urlparse(raw_path).query)
                sid = (qs.get("session_id") or [""])[0]
                send_json(handler, 200, client.call(judge_url, "get_session_records", {"session_id": sid}))
                return True
            if path == "/api/admin/overview":
                if not _require_admin(handler):
                    return True
                depts = client.call(catalog_url, "list_departments")["departments"]
                fac = client.call(catalog_url, "list_faculty")["faculty"]
                cfg = client.call(catalog_url, "get_config")
                admin_stats = client.call(judge_url, "get_admin_stats")
                stats = {
                    "total_faculty": len(fac),
                    "total_departments": len(depts),
                    **admin_stats.get("stats", {}),
                }
                send_json(
                    handler,
                    200,
                    {
                        "departments": depts,
                        "faculty": fac,
                        "config": cfg,
                        "stats": stats,
                        "sessions": admin_stats.get("sessions", []),
                    },
                )
                return True
            if path == "/api/round/state":
                qs = parse_qs(urlparse(raw_path).query)
                rid = (qs.get("round_id") or [""])[0]
                sid = (qs.get("session_id") or [""])[0]
                data = client.call(judge_url, "get_round_state", {"round_id": rid, "session_id": sid})
                send_json(handler, 200, data)
                return True
            if path == "/api/leaderboard/departments":
                qs = parse_qs(urlparse(raw_path).query)
                sid = (qs.get("session_id") or [""])[0]
                data = client.call(judge_url, "get_department_standings", {"session_id": sid})
                send_json(handler, 200, data)
                return True
            if path == "/api/leaderboard":
                qs = parse_qs(urlparse(raw_path).query)
                sid = (qs.get("session_id") or [""])[0]
                dept = (qs.get("department") or [""])[0]
                data = client.call(judge_url, "get_leaderboard", {"session_id": sid, "department": dept})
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

        if path == "/":
            send_json(
                handler,
                200,
                {
                    "service": "event-pictures-coordinator",
                    "status": "ok",
                    "message": "A2A Backend Gateway. Use the Next.js frontend to play.",
                },
            )
            return True
        return False

    def extra_post(handler: BaseHTTPRequestHandler, raw_path: str, raw_body: bytes) -> bool:
        path = raw_path.split("?", 1)[0]
        try:
            body = json.loads(raw_body.decode("utf-8")) if raw_body else {}
            if path in ("/api/admin/login", "/api/admin/verify-pin"):
                creds = _get_admin_secrets()
                if not creds:
                    send_json(handler, 503, {"ok": False, "error": "Admin authentication is not configured"})
                    return True
                ip = _client_ip(handler)
                if _is_rate_limited(ip):
                    send_json(handler, 429, {"ok": False, "error": "Too many failed login attempts. Try again shortly."})
                    return True
                expected_pin, secret = creds
                pin = str(body.get("pin") or "").strip()
                if not hmac.compare_digest(pin, expected_pin):
                    _record_failed_login(ip)
                    send_json(handler, 401, {"ok": False, "error": "Invalid Admin PIN"})
                    return True
                _clear_failed_login(ip)
                token = _sign_session_token(secret)
                secure_flag = "; Secure" if _is_secure_request(handler) else ""
                cookie = (
                    f"{_ADMIN_COOKIE_NAME}={token}; Path=/; HttpOnly; SameSite=Lax; "
                    f"Max-Age={_ADMIN_SESSION_TTL}{secure_flag}"
                )
                send_json(handler, 200, {"ok": True}, extra_headers=[("Set-Cookie", cookie)])
                return True
            if path == "/api/admin/logout":
                secure_flag = "; Secure" if _is_secure_request(handler) else ""
                cookie = f"{_ADMIN_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{secure_flag}"
                send_json(handler, 200, {"ok": True}, extra_headers=[("Set-Cookie", cookie)])
                return True
            protected_admin_paths = {
                "/api/round/delete",
                "/api/session/reset",
                "/api/admin/round/delete",
                "/api/admin/session/reset",
            }
            if (path.startswith("/api/admin/") or path in protected_admin_paths) and not _require_admin(
                handler, check_csrf=True
            ):
                return True
            route_map = {
                "/api/round/start": (judge_url, "start_round"),
                "/api/round/reveal": (judge_url, "reveal_tile"),
                "/api/round/guess": (judge_url, "submit_guess"),
                "/api/round/forfeit": (judge_url, "forfeit_round"),
                "/api/round/delete": (judge_url, "delete_round"),
                "/api/admin/round/delete": (judge_url, "delete_round"),
                "/api/session/new": (judge_url, "create_session_code"),
                "/api/session/join": (judge_url, "join_session"),
                "/api/session/teams": (judge_url, "manage_session_teams"),
                "/api/host/reset": (judge_url, "host_reset_session"),
                "/api/session/reset": (judge_url, "reset_leaderboard"),
                "/api/admin/session/reset": (judge_url, "reset_leaderboard"),
                "/api/admin/session/delete": (judge_url, "delete_session"),
                "/api/admin/session/player/delete": (judge_url, "manage_session_teams"),
                "/api/admin/reprocess-backgrounds": (catalog_url, "reprocess_backgrounds"),
                "/api/progress": (judge_url, "get_player_progress"),
                "/api/admin/faculty": (catalog_url, "upsert_faculty"),
                "/api/admin/faculty/update": (catalog_url, "update_faculty"),
                "/api/admin/faculty/delete": (catalog_url, "delete_faculty"),
                "/api/admin/department": (catalog_url, "upsert_department"),
                "/api/admin/department/delete": (catalog_url, "delete_department"),
                "/api/admin/allot": (catalog_url, "set_allotment"),
                "/api/admin/config": (catalog_url, "update_config"),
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
