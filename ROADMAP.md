# CogniCraft Roadmap

## Phase 0 — Security Foundation ✅
- OpenClaw loopback-socket-only check + fail-closed `timingSafeEqual` token gating
- Rate limiting on `/api/v1/openclaw` and header/first-message WS auth
- Production env secret validation & `http`/`https` URL sanitization
- Owner-only deletion & team management; explicit field allowlists on node endpoints

## Phase 1 — Core Stability ✅
- Snapshot validation + corrupt non-array recovery + `chatMessages` autosave hashing
- Tailwind v4 `@theme` styling, undo/redo wiring, multi-node drag, Alt/middle-mouse pan
- Frontend & backend Vitest/Supertest suites + GitHub Actions CI

## Phase 2 — Auth & Multi-User ✅
- Working JWT sign/verify with `issuer`/`audience`/`expiresIn` + `/auth/refresh`
- Single-use OAuth code exchange wired between `AuthWrapper` and `App`
- Project `tags` persistence, UUID IDs, DTO mappers, and FK-safe deletions

## Phase 3 — AI Layer (Local-First) 🚧
- Done: Strict Zod v4 JSON action parsing, approval gate enabled by default (apply & dismiss), batch non-overlapping placement
- Pending: Replace deterministic local placeholder (`services/geminiService.ts`) with a real local LLM runtime (e.g. Ollama / llama.cpp)

## Phase 4 — Collaboration 🚧
- Pending: realtime sync, presence, conflict resolution

## Phase 5 — Automation Engine 🚧
- Pending: action queue UI + retries + logs

## Phase 6 — Production & Launch 🚧
- Pending: billing, backups, compliance

## Phase 7 — Platform Expansion 🚧
- Pending: integrations, marketplace
