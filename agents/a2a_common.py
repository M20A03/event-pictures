"""Shared A2A (Agent-to-Agent) JSON-RPC 2.0 server and client utilities."""

from __future__ import annotations

import json
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable
import requests


class A2ARequestError(Exception):
    """Raised when an A2A task call fails."""


class A2AClient:
    """Minimal HTTP/JSON-RPC 2.0 client for Agent-to-Agent communication."""

    def __init__(self, timeout: float = 15.0) -> None:
        self.timeout = timeout

    def get_card(self, base_url: str) -> dict[str, Any]:
        resp = requests.get(f"{base_url.rstrip('/')}/.well-known/agent.json", timeout=self.timeout)
        resp.raise_for_status()
        return resp.json()

    def call(self, base_url: str, skill: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
        req_id = str(uuid.uuid4())
        body = {
            "jsonrpc": "2.0",
            "id": req_id,
            "method": "tasks/send",
            "params": {
                "id": str(uuid.uuid4()),
                "skill": skill,
                "input": payload or {},
            },
        }
        resp = requests.post(f"{base_url.rstrip('/')}/a2a", json=body, timeout=self.timeout)
        resp.raise_for_status()
        data = resp.json()
        if "error" in data and data["error"] is not None:
            err = data["error"]
            raise A2ARequestError(f"A2A error ({err.get('code')}): {err.get('message')}")
        result = data.get("result", {})
        artifacts = result.get("artifacts", [])
        if artifacts:
            return artifacts[0].get("data", {})
        return result


SkillHandler = Callable[[dict[str, Any]], dict[str, Any]]


def make_a2a_server(
    host: str,
    port: int,
    agent_card: dict[str, Any],
    skills: dict[str, SkillHandler],
    extra_get_handler: Callable[[BaseHTTPRequestHandler, str], bool] | None = None,
    extra_post_handler: Callable[[BaseHTTPRequestHandler, str, bytes], bool] | None = None,
) -> ThreadingHTTPServer:
    """Create a ThreadingHTTPServer exposing /.well-known/agent.json and /a2a."""

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            # Keep logs concise and structured
            pass

        def _send_json(self, status: int, payload: Any) -> None:
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(raw)

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Admin-Pin")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:
            path = self.path.split("?", 1)[0]
            if path == "/.well-known/agent.json":
                self._send_json(200, agent_card)
                return
            if path == "/health":
                self._send_json(200, {"status": "ok", "agent": agent_card["name"]})
                return
            if extra_get_handler and extra_get_handler(self, self.path):
                return
            self._send_json(404, {"error": "Not found"})

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            raw_body = self.rfile.read(length) if length > 0 else b"{}"
            path = self.path.split("?", 1)[0]

            if path == "/a2a":
                req_id = None
                try:
                    req = json.loads(raw_body.decode("utf-8"))
                    req_id = req.get("id")
                    method = req.get("method")
                    params = req.get("params") or {}
                    if method != "tasks/send":
                        self._send_json(
                            400,
                            {
                                "jsonrpc": "2.0",
                                "id": req_id,
                                "error": {"code": -32601, "message": f"Unsupported method: {method}"},
                            },
                        )
                        return
                    skill = params.get("skill")
                    handler = skills.get(skill)
                    if handler is None:
                        self._send_json(
                            404,
                            {
                                "jsonrpc": "2.0",
                                "id": req_id,
                                "error": {"code": -32602, "message": f"Unknown skill: {skill}"},
                            },
                        )
                        return
                    output = handler(params.get("input") or {})
                    self._send_json(
                        200,
                        {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "result": {
                                "id": params.get("id") or str(uuid.uuid4()),
                                "status": {"state": "completed"},
                                "artifacts": [{"name": skill, "data": output}],
                            },
                        },
                    )
                except ValueError as exc:
                    self._send_json(
                        400,
                        {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "error": {"code": -32602, "message": str(exc)},
                        },
                    )
                except Exception as exc:
                    self._send_json(
                        500,
                        {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "error": {"code": -32603, "message": str(exc)},
                        },
                    )
                return

            if extra_post_handler and extra_post_handler(self, self.path, raw_body):
                return
            self._send_json(404, {"error": "Not found"})

    return ThreadingHTTPServer((host, port), Handler)
