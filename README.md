# Event Pictures — Campus Faculty Grid Challenge

Interactive faculty photo guessing game built for **CHRIST (Deemed to be University), Bangalore Yeshwanthpur Campus** using an **A2A (Agent-to-Agent) JSON-RPC 2.0** Python backend and a **Next.js 15 + TypeScript + Tailwind CSS 4** frontend.

## Architecture

- **Next.js Frontend (`src/`)**: Single primary UI (`/`, `/host` Projector Mode, `/admin` Organizer Dashboard 2.0).
- **Coordinator & Web Gateway (`agents/coordinator_agent.py`)**: Serves `/api/*`, enforces signed `HttpOnly` admin session cookies, CSRF origin checks, and routes A2A JSON-RPC 2.0 calls.
- **Catalog & Media Agent (`agents/catalog_agent.py`)**: SQLite (`WAL` mode) persistence, `DATA_DIR` storage, SSRF-safe image ingestion (max 10 MB, JPEG/PNG/WebP), and `600×600` square + `4×4`/`5×5` tile slicing via Pillow/FFmpeg.
- **Judge & Scoring Agent (`agents/judge_agent.py`)**: Server-side round state machine, 1st-tile-free rule, incremental penalties, server-owned countdown timer, speed bonus, DB-backed sessions/teams, and round recovery.

## Local Development

```bash
# 1. Start Python A2A backend
export ADMIN_PIN="your-dev-pin"
export ADMIN_SESSION_SECRET="your-dev-secret"
python3 run.py

# 2. Run Next.js frontend
npm install
npm run dev
```

## Testing

```bash
python3 -m unittest discover -s tests -v
```
