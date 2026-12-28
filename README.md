# CogniCraft

Security-first visual planning workspace with optional PostgreSQL/GitHub OAuth sync and OpenClaw local automation.

## Run Locally

**Prerequisites:** Node.js 18+ (PostgreSQL optional for cloud sync)

1. Install dependencies:
   ```bash
   npm install
   cd backend && npm install && cd ..
   ```
2. Copy environment templates:
   - Root `.env.example` → `.env` (leave `VITE_API_URL=` empty in dev to use Vite's proxy)
   - `backend/.env.example` → `backend/.env` (set `OPENCLAW_TOKEN`, and strong `JWT_SECRET`/`REFRESH_TOKEN_SECRET` for production)
3. Run backend + frontend:
   ```bash
   npm run dev:all:open
   ```
   - Frontend: http://localhost:5173
   - Backend: http://localhost:3001
   - Health Check: http://localhost:3001/health

## Backend Setup

- Ensure PostgreSQL is running and `DATABASE_URL` is configured in `backend/.env`.
- Run migrations from `backend/`:
  ```bash
  npm run migrate
  ```
  Applies all SQL files in `backend/src/migrations/` in sorted order (`001` through `007`).

## Authentication

- GitHub OAuth endpoints return `503` in development until `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` are configured.
- Production startup requires `DATABASE_URL`, strong `JWT_SECRET` / `REFRESH_TOKEN_SECRET` (32+ chars), and GitHub OAuth credentials.
- Users can also work completely offline with a local display profile.

## OpenClaw (Local Automation)

- OpenClaw HTTP and WebSocket endpoints accept loopback socket connections only (`OPENCLAW_ALLOW_REMOTE=false` by default) and fail closed (`503`) unless `OPENCLAW_TOKEN` is set.
- WebSocket clients authenticate via `X-OpenClaw-Token` header or a first-frame `{ "type": "auth", "token": "..." }` message (no token in query strings).
- AI chat actions require approval **by default** (`Settings → AI Safety`).
- **Note:** The built-in local AI chat service (`services/geminiService.ts`) is currently a deterministic template placeholder — connect a local LLM runtime or OpenClaw automation script to emit JSON actions.

## Testing & Verification

```bash
npm run typecheck && npm test && npm run build
cd backend && npm run typecheck && npm test && npm run build
```

## UX Highlights

- Edge & node delete (context menu or Delete/Backspace)
- Undo/Redo (toolbar buttons or Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y)
- Node copy/paste (Ctrl/Cmd+C, Ctrl/Cmd+V)
- Multi-node drag, Alt+Left-Click or middle-mouse pan, mouse-wheel zoom
- Node search/filter (header search bar)

## Roadmap

See `ROADMAP.md` for current phase status.
