# Security Policy & Architecture

## Implemented Controls

1. **Admin Authentication:**
   - No hardcoded fallback credentials in production (`ADMIN_PIN` and `ADMIN_SESSION_SECRET` must be set via environment variables; missing secrets fail closed with `503`).
   - Timing-safe PIN verification (`hmac.compare_digest`), per-IP login rate limiting (`5` failed attempts / `60s` → `429`), and HMAC-SHA256 signed `HttpOnly`, `SameSite=Lax` (`Secure` on HTTPS) session cookies (`ep_admin_session`).
   - Origin/CSRF validation on state-changing `/api/admin/*` POST endpoints.
2. **Leaderboard & Round Integrity:**
   - Round deletion and session resets require organizer admin authentication.
   - `forfeit_round()` only permits forfeiting `status == 'active'` rounds owned by the session; completed (`won`), `forfeited`, and `expired` rounds are immutable.
3. **Anti-Cheat Tile Gating:**
   - Unrevealed tiles and `target_faculty_id` are never sent to the browser during an active round.
   - Countdown timer, tile penalties, and 1-guess-per-tile limits are enforced server-side.
4. **Media Upload & Path Safety:**
   - `16 MB` max request body, `10 MB` max decoded image size, JPEG/PNG/WebP validation via Pillow, `8000×8000` / `40M` pixel decompression-bomb limit.
   - `faculty_id` regex + `.resolve()` containment checks prevent path traversal.
   - Remote `image_url` imports block private/loopback/link-local/reserved IPs and disable HTTP redirects to prevent SSRF.
