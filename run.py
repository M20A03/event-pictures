"""Launch all three A2A agents for Event Pictures."""

from __future__ import annotations

import os
import signal
import sys
import threading

from agents.catalog_agent import build_catalog_server
from agents.coordinator_agent import build_coordinator_server
from agents.judge_agent import build_judge_server


def main() -> None:
    web_host = os.environ.get("HOST", "127.0.0.1")
    internal_host = "127.0.0.1"
    catalog_port = int(os.environ.get("CATALOG_PORT", "8001"))
    judge_port = int(os.environ.get("JUDGE_PORT", "8002"))
    web_port = int(os.environ.get("PORT", "8080"))

    catalog_url = f"http://{internal_host}:{catalog_port}"
    judge_url = f"http://{internal_host}:{judge_port}"

    catalog_srv = build_catalog_server(internal_host, catalog_port)
    judge_srv = build_judge_server(internal_host, judge_port, catalog_url)
    coord_srv = build_coordinator_server(web_host, web_port, catalog_url, judge_url)

    servers = [catalog_srv, judge_srv, coord_srv]
    threads = [threading.Thread(target=s.serve_forever, daemon=True) for s in servers]
    for t in threads:
        t.start()

    print(f"Catalog & Media A2A Agent : {catalog_url}/.well-known/agent.json")
    print(f"Judge & Scoring A2A Agent : {judge_url}/.well-known/agent.json")
    print(f"Coordinator & Web UI      : http://{web_host}:{web_port}/")
    print(f"Admin Photo Uploader      : http://{web_host}:{web_port}/admin")

    stop_event = threading.Event()

    def _shutdown(signum, frame):
        stop_event.set()

    signal.signal(signal.SIGINT, _shutdown)
    signal.signal(signal.SIGTERM, _shutdown)
    stop_event.wait()

    for s in servers:
        s.shutdown()
        s.server_close()


if __name__ == "__main__":
    main()
