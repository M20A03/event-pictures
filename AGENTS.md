# Event Pictures — Agent Instructions

## 4-Part Loop Framework (Mandatory Execution Loop)

Every task in this repository MUST follow **The 4-Part Loop Framework**:

1. **CONTEXT** — Establish background, boundaries, and constraints before editing:
   - Project: **Event Pictures** — Christmas Faculty Photo Guessing Game (4×4 = 16 tiles or 5×5 = 25 tiles).
   - Rules: One mystery faculty photo allotted per department; first tile reveal/guess has **0 deduction**; each additional tile reveal deducts points; players identify the person from a department-filtered faculty list.
   - Architecture: **A2A (Agent-to-Agent) protocol over HTTP/JSON-RPC** with `/.well-known/agent.json` Agent Cards — **NO MCP**.
   - Aesthetic: Editorial, intentional, festive-academic design (deep evergreen, warm parchment/ivory, muted gold accents, crisp serif/sans typography) — **no generic "vibe-coded" AI slop** (no purple gradients, no excessive emojis, no placeholder cards).

2. **EXECUTION PROTOCOL** — Exact steps to build and modify:
   - Keep agents decoupled:
     - **Catalog & Media Agent** (`agents/catalog_agent.py`): SQLite database (`data/event_pictures.db`), `ffmpeg`-based server-side 1:1 square standardization + 4×4/5×5 tile slicing, department allotment, and A2A JSON-RPC endpoint (`/.well-known/agent.json`, `/a2a`).
     - **Judge & Scoring Agent** (`agents/judge_agent.py`): Round state machine, 1st-tile-free + incremental reveal penalty scoring, guess validation, and leaderboard persistence (`/.well-known/agent.json`, `/a2a`).
     - **Coordinator & Web Gateway** (`agents/coordinator_agent.py`): Serves the web UI (`web/`), proxies A2A tasks between the UI and backend agents, and enforces anti-cheat tile gating (never exposes unrevealed tiles or `facultyId` before round completion).
   - Never expose the full unrevealed photo or target identity to the browser during an active round.

3. **BUILT-IN CRITIC** — Evaluate every change against clear standards (score 1–10 and fix anything below bar):
   - **Anti-Cheat Integrity**: Can a player inspect Network/DOM to see unrevealed tiles or the answer? (Must be NO.)
   - **A2A Compliance**: Do all backend agents expose `/.well-known/agent.json` and communicate via A2A JSON-RPC tasks? (Must be YES.)
   - **UI Craft**: Is the layout uncluttered, responsive, tactile (3D tile flip), and free of generic AI-slop patterns? (Score ≥ 9/10.)
   - **Verification**: Are all APIs, tile slicing, scoring rules, and UI flows tested against the running servers? (Must pass 100%.)

4. **EXIT CONDITION** — Measurable bar to finish:
   - Automated integration tests pass (A2A agent cards, department allotment, 4×4 & 5×5 tile slicing, free first reveal, penalty deductions, guess validation, admin upload).
   - Critic score ≥ 9/10 on Security/Anti-Cheat, A2A Compliance, and UI Craft.
   - Zero unresolved errors in logs before reporting completion.
