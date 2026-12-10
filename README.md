# Event Pictures — Christmas Faculty Grid Challenge

A decoupled **A2A (Agent-to-Agent)** web game built with Python 3, SQLite, `ffmpeg`, and a tactile 3D-flip web UI.

## Quick Start

```bash
python3 run.py
```

- **Play UI:** `http://127.0.0.1:8080/`
- **Admin & Photo Upload:** `http://127.0.0.1:8080/admin`
- **A2A Agent Cards:**
  - Catalog & Media Agent: `http://127.0.0.1:8001/.well-known/agent.json`
  - Judge & Scoring Agent: `http://127.0.0.1:8002/.well-known/agent.json`
  - Coordinator & Gateway: `http://127.0.0.1:8080/.well-known/agent.json`

## Run Tests

```bash
python3 -m unittest discover -s tests -v
```
