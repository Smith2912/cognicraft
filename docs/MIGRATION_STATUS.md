# Migration Status

## Overview
CogniCraft supports both offline `localStorage` usage and optional full-stack cloud sync (PostgreSQL + GitHub OAuth + JWT refresh tokens).

## Current Architecture

### Frontend (React 19 + TypeScript + Vite + Tailwind CSS v4)
- **Theme & Canvas:** Tailwind CSS v4 `@theme` palette, SVG canvas with zoom, Alt/middle-mouse pan, multi-node drag, grid snapping, and undo/redo history.
- **Auth:** `AuthWrapper` is the single source of truth, handling the one-time OAuth code redirect (`/auth/success?code=...` → `POST /api/v1/auth/exchange`) and passing state into `App`.
- **Services:** `apiClient` (single-flight 401 token refresh), `projectService` (camelCase ↔ snake_case DTO mappers), `projectRepository` (debounced autosave including `chatMessages`, corrupt-data recovery), and `migrationService` (UUID remapping during import).
- **Local AI:** `services/geminiService.ts` is currently a deterministic template placeholder — it emits sample JSON actions for `"create node(s)"` and `"subtasks ... titled '...'"` prompts and echoes other messages.

### Backend (Node.js / Express / Sequelize / PostgreSQL / WebSocket)
- **Database:** SQL migrations (`001`–`007`) with `npm run migrate`, `ON DELETE CASCADE` foreign keys, and `tags JSONB` on `nodes`.
- **Authentication:** JWT access & refresh tokens with matching `issuer`/`audience`/`expiresIn`, single-use OAuth exchange code flow, and conditional GitHub strategy registration (`503` when unconfigured).
- **Authorization & Validation:** Owner-only project deletion and team changes, explicit field allowlists on node endpoints, public-only owner projections, and `http`/`https` URL validation.
- **OpenClaw Local API:** Loopback socket IP check only, fail-closed `OPENCLAW_TOKEN` verification via `crypto.timingSafeEqual`, rate limiting, bounded queue, deduplicated delivery, and header/first-message WebSocket auth.

## Tests & CI
- Frontend unit tests: `npm test` (Vitest)
- Backend unit & route tests: `cd backend && npm test` (Vitest + Supertest)
- GitHub Actions CI: `.github/workflows/ci.yml`
