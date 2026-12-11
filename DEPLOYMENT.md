# Deployment Guide

## 1. Railway (Python A2A Backend)

1. Connect the `M20A03/event-pictures` GitHub repository (`Dockerfile` builder).
2. **Persistent Volume (Mandatory):** Mount a Railway Volume at **`/app/data`**.
   - Without a mounted volume, SQLite (`event_pictures.db`), standardized photos (`/app/data/photos`), and sliced tiles (`/app/data/tiles`) are lost on redeploy.
3. **Environment Variables:**
   - `HOST=0.0.0.0`
   - `PORT=8080`
   - `DATA_DIR=/app/data`
   - `ADMIN_PIN=<strong organizer PIN>`
   - `ADMIN_SESSION_SECRET=<64-char random secret>`
   - `ALLOWED_ORIGINS=https://event-pictures.vercel.app`
4. **Health Check:** `/health` returns `200 {"status":"ok"}`.

## 2. Vercel (Next.js 15 Frontend)

1. Import `M20A03/event-pictures` on Vercel (`main` branch).
2. `next.config.ts` rewrites `/api/:path*` to `BACKEND_URL` (default `https://event-pictures-production.up.railway.app/api/:path*`), which preserves `Set-Cookie` / `HttpOnly` admin cookies seamlessly on the same origin.
3. Optional Environment Variable: `BACKEND_URL` if deploying to a separate staging/preview Railway service.
