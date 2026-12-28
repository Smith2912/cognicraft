# CogniCraft

[![CI](https://github.com/Smith2912/cognicraft/actions/workflows/ci.yml/badge.svg)](https://github.com/Smith2912/cognicraft/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-7B61FF.svg)](./LICENSE)

Security-first visual project planning workspace featuring an interactive SVG node canvas, Markdown specification export, optional PostgreSQL + GitHub OAuth sync, and local OpenClaw automation.

## Features

- **Interactive Node Canvas:** Create, edit, resize, connect, search/filter, copy/paste (`Ctrl/Cmd+C`, `Ctrl/Cmd+V`), delete (`Delete`/`Backspace`), multi-node drag, grid snap, auto-layout, zoom, and pan (Alt+Left-Click or middle-mouse drag).
- **Undo/Redo History:** Bounded history stack wired to canvas drags, resizes, connections, edits, deletions, and batch AI actions (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`, `Ctrl+Y`).
- **Markdown Spec Export:** Exports categorized development specifications (`Technology Stack`, `Data Model:*`, `API:*`, `Authentication`, task breakdown, and `Key Considerations`) with GFM checkboxes.
- **Offline-First + Cloud Sync:** Works immediately in `localStorage` and optionally syncs projects, nodes, tags, edges, and team roles to PostgreSQL behind GitHub OAuth.
- **OpenClaw Local Automation:** Loopback-only HTTP & WebSocket API with fail-closed `OPENCLAW_TOKEN` verification (`crypto.timingSafeEqual`), rate limiting, and AI action approval gating (enabled by default in **Settings → AI Safety**).

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4, Axios, Zod v4, Vitest
- **Backend:** Node.js 22, Express 4, Sequelize 6, PostgreSQL, Passport (GitHub OAuth), WebSocket (`ws`), Vitest + Supertest

## Quick Start

**Prerequisites:** Node.js 22 LTS (Node 18+ minimum); PostgreSQL is optional for cloud sync.

1. Install dependencies:
   ```bash
   npm install
   cd backend && npm install && cd ..
   ```
2. Copy environment templates:
   - `.env.example` → `.env` (leave `VITE_API_URL=` empty in dev to use Vite's `/api` and `/health` proxy)
   - `backend/.env.example` → `backend/.env`
3. Start frontend and backend together:
   ```bash
   npm run dev:all:open
   ```
   - Frontend: `http://localhost:5173`
   - Backend: `http://localhost:3001`
   - Health Check: `http://localhost:3001/health`

## Environment Variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `VITE_API_URL` | Frontend | Leave empty in dev (Vite proxy); set to backend origin without trailing `/api` in production |
| `VITE_OPENCLAW_TOKEN` | Frontend | Local automation token matching backend `OPENCLAW_TOKEN` |
| `DATABASE_URL` | Backend | PostgreSQL connection URI (required in production) |
| `JWT_SECRET` / `REFRESH_TOKEN_SECRET` | Backend | Signing secrets (32+ chars, non-default required in production) |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Backend | GitHub OAuth credentials (optional in dev; returns `503` when unset) |
| `OPENCLAW_TOKEN` | Backend | Required to enable `/api/v1/openclaw/*` HTTP and WS endpoints (fails closed with `503`) |
| `OPENCLAW_ALLOW_REMOTE` | Backend | Defaults to `false` (loopback socket IPs only) |

## Database & Migrations

Ensure PostgreSQL is running and `DATABASE_URL` is set in `backend/.env`, then apply SQL migrations (`001` through `007`):

```bash
cd backend
npm run migrate
```

See [docs/DATABASE_SETUP.md](./docs/DATABASE_SETUP.md) for local PostgreSQL setup instructions.

## Authentication & OpenClaw Security

- **GitHub OAuth:** Uses a single-use exchange code redirect (`/auth/success?code=...` → `POST /api/v1/auth/exchange`) so JWTs are never exposed in URLs, plus `POST /api/v1/auth/refresh` for token renewal.
- **OpenClaw WebSocket Auth:** Authenticates via `X-OpenClaw-Token` header or a first-frame `{ "type": "auth", "token": "..." }` message (no tokens in query strings).
- **Local AI Status:** The built-in chat assistant (`services/geminiService.ts`) is currently a deterministic template placeholder emitting example JSON actions. Connect a local LLM runtime or OpenClaw automation script for live AI planning.

## Testing & Verification

```bash
# Frontend
npm run typecheck && npm test && npm run build

# Backend
cd backend && npm run typecheck && npm test && npm run build
```

## Documentation

- [ROADMAP.md](./ROADMAP.md) — Current phase status and upcoming work
- [docs/SETUP_GUIDE.md](./docs/SETUP_GUIDE.md) — Detailed local development setup
- [docs/DATABASE_SETUP.md](./docs/DATABASE_SETUP.md) — PostgreSQL configuration & troubleshooting
- [docs/MIGRATION_STATUS.md](./docs/MIGRATION_STATUS.md) — Current frontend/backend architecture
- [docs/PLAN.md](./docs/PLAN.md) — Original product planning notes
- [docs/CogniCraft_BackEnd_Plan.md](./docs/CogniCraft_BackEnd_Plan.md) — Backend architecture design notes
- [backend/README.md](./backend/README.md) & [backend/GITHUB_OAUTH_SETUP.md](./backend/GITHUB_OAUTH_SETUP.md) — Backend API & OAuth reference

## Contributing & Security

- Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request.
- Please report vulnerabilities privately per [SECURITY.md](./SECURITY.md).
- Licensed under the [MIT License](./LICENSE).
