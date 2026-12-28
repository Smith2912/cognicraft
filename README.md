# CogniCraft

[![CI](https://github.com/Smith2912/cognicraft/actions/workflows/ci.yml/badge.svg)](https://github.com/Smith2912/cognicraft/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-7B61FF.svg)](./LICENSE)
[![React 19](https://img.shields.io/badge/React-19-61DAFB.svg?logo=react&logoColor=white)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind CSS v4](https://img.shields.io/badge/Tailwind_CSS-v4-38BDF8.svg?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)

Visual architecture and project planning workspace — **built primarily for [T3 Code](https://github.com/pingdotgg/t3code)**, and designed to work seamlessly with **any IDE** or AI coding workflow.

![CogniCraft Workspace Overview](./docs/screenshots/workspace-overview.png)

---

## Built for T3 Code — Works With Any IDE

Stop trying to hold an entire system architecture inside a linear chat thread or scattered scratch notes. CogniCraft turns brainstorming into a structured, visual blueprint you can hand straight off to your coding environment:

1. **Map visually** — Arrange tech stack choices, auth strategy, data models, API endpoints, UI tasks, bugs, and key considerations on an interactive node canvas with directional dependencies.
2. **Enrich with context** — Attach descriptions, status indicators, tags, icons, and direct **GitHub Issue** links (or open pre-filled issues on GitHub in one click).
3. **Export as a one-shot Markdown spec** — Click **Settings → Export Plan as Markdown** to generate a cleanly categorized `.md` specification ready for humans or AI agents.
4. **Ship in T3 Code or any IDE** — Drop the exported spec into a **T3 Code** thread/workspace to plan, execute, and verify end-to-end — or use it in **VS Code, Cursor, Windsurf, JetBrains IDEs, Neovim, Zed, Claude Code, Codex, GitHub Copilot**, or any Markdown-friendly tool.

> **Note:** Local HTTP/WebSocket automation (OpenClaw) is completely **optional** and disabled by default unless you configure `OPENCLAW_TOKEN`. Native **T3 Code MCP integration** works zero-DB out of the box via `~/.cognicraft/store.json` or repo-local `.cognicraft/plan.json`.

---

## T3 Code Native MCP Integration

CogniCraft ships a self-contained **Model Context Protocol (MCP) server** ([`mcp-server/`](./mcp-server)) giving T3 Code agents (main + delegated subagents) and any MCP-compatible IDE full read/write access to your architecture graphs, task statuses, and specs — with **zero PostgreSQL required**.

```text
T3 Code Agents (main + subagents)
        │  MCP stdio (26 tools + 4 resources)
        ▼
┌────────────────────────────┐
│      cognicraft-mcp        │  (mcp-server/dist/index.js)
│ • lockfile atomic claims   │
│ • verification proof       │
│ • proposal approval queue  │
└─────────────┬──────────────┘
              │  atomic JSON writes (~/.cognicraft/store.json or <repo>/.cognicraft/plan.json)
              ▼
┌────────────────────────────┐    WebSocket live sync    ┌─────────────────────────┐
│ Backend /api/v1/workspace  │ ◄───────────────────────► │ Obsidian Studio UI      │
│ (loopback-only, no DB)     │    (fs.watch + originId)  │ (● MCP Live + banner)   │
└────────────────────────────┘                           └─────────────────────────┘
```

### Build & Register in T3 Code

```bash
cd mcp-server
npm install
npm run build
```

Register the server in T3 Code (via `t3_mcp_server_update` or MCP config):

```json
{
  "name": "cognicraft",
  "server": {
    "enabled": true,
    "command": "node",
    "args": ["/absolute/path/to/cognicraft/mcp-server/dist/index.js"]
  }
}
```

- **Shared live Studio board:** Omit `workspacePath` (defaults to `~/.cognicraft/store.json`, override with `COGNICRAFT_STORE_PATH`). When the backend runs (`npm run dev` in `backend/`), edits made by agents stream live to the browser UI with an **`● MCP Live`** badge, and UI edits sync right back.
- **Git-versioned repo board:** Pass `workspacePath: "/path/to/repo"` on any tool call to target `<repo>/.cognicraft/plan.json`.
- **Companion agent skill:** See [`skills/cognicraft/SKILL.md`](./skills/cognicraft/SKILL.md) for recommended multi-agent planning & `get_ready_tasks` conventions.

### MCP Tools (26) & Resources (4)

| Group | Tools |
| --- | --- |
| **Projects** | `list_projects`, `get_project`, `create_project`, `update_project`, `delete_project` |
| **Read & Dispatch** | `get_canvas`, `get_node`, `search_nodes`, `get_ready_tasks` (excludes actively claimed nodes; surfaces expired claims) |
| **Agentic Control Plane** | `claim_task` (cross-process lockfile + expiring lease), `release_task`, `verify_node` (summary, command, `filesTouched`, criteria), `complete_task` (enforces `requireVerification` + returns `newlyUnlockedTasks`), `propose_plan`, `list_proposals`, `review_proposal` |
| **Graph Mutations** | `create_node`, `update_node`, `delete_node`, `create_subtasks`, `create_edge`, `delete_edge`, `bulk_apply` (`ref` aliases + `autoLayout`), `auto_layout` |
| **Specs** | `export_markdown_spec` (includes claims, criteria & verification proof), `import_markdown_spec` |

Resources: `cognicraft://projects`, `cognicraft://project/{projectId}/canvas`, `cognicraft://project/{projectId}/spec.md`, `cognicraft://project/{projectId}/proposals`.

---

## Visual Walkthrough

### Node Editor & GitHub Issue Linking
Select any node to edit its title, description, status, icon, tags, and linked GitHub Issue — or generate descriptions and non-overlapping subtasks directly into the graph.

![Node Editor Sidebar and Selected Node](./docs/screenshots/node-editor.png)

### Application Settings, Team Roles & Markdown Export
Manage multiple projects with owner/editor/viewer roles, toggle AI action approval gating (**enabled by default**), connect optional GitHub OAuth cloud sync, and export your full plan as Markdown.

![Application Settings Modal](./docs/screenshots/settings-and-export.png)

---

## Structured Markdown Export Conventions

When you export a project via **Settings → Export Plan as Markdown**, CogniCraft automatically categorizes nodes into a structured development specification based on node titles:

| Node Title Pattern | Exported Spec Section |
| --- | --- |
| Contains `Technology Stack` or `Tech Stack` | `## 1. Core Technologies` |
| Starts with `Data Model:` or `Schema:` | `## 2. Data Models (Database Schema)` |
| Starts with `API:` (plus connected subtasks) | `## 3. API Endpoints` |
| Contains `Authentication`, `Authorization`, or `Auth Strategy` | `## 4. Authentication & Authorization` |
| All other nodes & connected subtasks | `## 5. Task Breakdown / Feature Implementation Plan` |
| Contains `Considerations` or `Future Work` | `## 6. Key Considerations & Future Work` |

Exported tasks use standard GitHub-Flavored Markdown checkboxes (`[x]` for Done, `[ ]` otherwise).

---

## Core Features

- **Interactive SVG Canvas:** Create, resize, drag (including multi-node selection drag), connect with directional handles, snap to grid, auto-layout DAGs/trees/cycles, zoom with mouse wheel, and pan freely.
- **Undo/Redo History:** Bounded history stack wired to canvas drags, resizes, connections, edits, deletions, copy/paste, and batch AI actions.
- **Search & Filter:** Instantly filter visible nodes and connected edges by title, description, or tag from the header search bar.
- **GitHub Issue Workflow:** Link existing GitHub Issues (`https://github.com/.../issues/...`) to nodes or launch a pre-filled **Create Issue on GitHub** tab from the node editor.
- **Offline-First + Optional Cloud Sync:** Runs immediately in `localStorage` with zero backend required. Optionally connect PostgreSQL + GitHub OAuth (`POST /api/v1/auth/exchange` single-use code flow + JWT refresh rotation) to sync projects, nodes, tags, edges, and team roles across devices.
- **Optional Local Automation API:** Loopback-only HTTP and WebSocket API with fail-closed token verification (`crypto.timingSafeEqual`), rate limiting, and AI action approval gating.

---

## Keyboard Shortcuts

| Shortcut / Action | Behavior |
| --- | --- |
| Double-click canvas | Create a new node at cursor |
| Right-click canvas / edge | Context menu (create, copy, paste, delete edge) |
| `Ctrl/Cmd + C` / `Ctrl/Cmd + V` | Copy / paste selected nodes (and internal edges) |
| `Ctrl/Cmd + Z` | Undo |
| `Ctrl/Cmd + Shift + Z` or `Ctrl + Y` | Redo |
| `Delete` / `Backspace` | Delete selected node(s) or selected edge |
| `Shift + Click` / marquee drag | Multi-select nodes |
| `Alt + Left-Click` or Middle-Click drag | Pan canvas |
| Scroll wheel | Zoom centered on cursor |

---

## Tech Stack

- **Frontend:** React 19, TypeScript 5, Vite 6, Tailwind CSS v4, Axios, Zod v4, Vitest
- **Backend (optional):** Node.js 22, Express 4, Sequelize 6, PostgreSQL, Passport (GitHub OAuth), WebSocket (`ws`), Vitest + Supertest

---

## Quick Start

### Option 1: Instant Offline Mode (Frontend Only)
No database or API keys required — works out of the box in `localStorage`:

```bash
npm install
npm run dev
```

Open `http://localhost:5173`.

### Option 2: Full-Stack Mode (With Optional Backend & Cloud Sync)

**Prerequisites:** Node.js 22 LTS (Node 18+ minimum); PostgreSQL for persistent sync.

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

---

## Environment Variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `VITE_API_URL` | Frontend | Leave empty in dev (Vite proxy); set to backend origin without trailing `/api` in production |
| `VITE_OPENCLAW_TOKEN` | Frontend | Optional local automation token matching backend `OPENCLAW_TOKEN` (leave blank to disable WS/polling) |
| `DATABASE_URL` | Backend | PostgreSQL connection URI (required in production) |
| `JWT_SECRET` / `REFRESH_TOKEN_SECRET` | Backend | Signing secrets (32+ chars, non-default required in production) |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Backend | GitHub OAuth credentials (optional in dev; OAuth endpoints return `503` when unset) |
| `OPENCLAW_TOKEN` | Backend | Optional — enables `/api/v1/openclaw/*` HTTP & WS endpoints (fails closed with `503` when unset) |
| `OPENCLAW_ALLOW_REMOTE` | Backend | Defaults to `false` (loopback socket IPs only) |

---

## Database & Migrations

When using PostgreSQL, ensure `DATABASE_URL` is configured in `backend/.env` and apply SQL migrations (`001` through `007`):

```bash
cd backend
npm run migrate
```

See [docs/DATABASE_SETUP.md](./docs/DATABASE_SETUP.md) for local PostgreSQL setup and troubleshooting.

---

## Optional Local Automation API

CogniCraft ships an optional loopback-only automation API (`/api/v1/openclaw/*`) that lets **T3 Code scripts, OpenClaw, or any local IDE helper** push `CREATE_NODE`, `UPDATE_NODE`, `CREATE_SUBTASKS`, and `CREATE_EDGE` actions onto a canvas:

- Disabled by default (`503`) unless `OPENCLAW_TOKEN` is configured.
- Accepts loopback socket addresses (`127.0.0.1` / `::1`) only unless `OPENCLAW_ALLOW_REMOTE=true` is explicitly set.
- WebSocket clients (`/api/v1/openclaw/ws?projectId=<uuid>`) authenticate via `X-OpenClaw-Token` header or a first-frame `{ "type": "auth", "token": "..." }` message (no tokens in query strings).
- The built-in chat assistant (`services/geminiService.ts`) is currently a deterministic local template placeholder emitting sample JSON actions — use your own spec export workflow in T3 Code / any IDE or plug in a local LLM provider.

---

## Testing & Verification

```bash
# Frontend
npm run typecheck && npm test && npm run build

# Backend
cd backend && npm run typecheck && npm test && npm run build

# MCP Server
cd mcp-server && npm run typecheck && npm test && npm run build
```

---

## Project Structure

```text
cognicraft/
├── App.tsx                  # Main workspace state & orchestration
├── AppWithAuth.tsx          # AuthWrapper + MigrationDialog shell
├── appReducer.ts            # Canvas state & bounded undo/redo reducer
├── components/              # Canvas, NodeItem, EdgeItem, NodeEditorSidebar, ChatPanel, SettingsPanel, Header
├── services/                # API client, auth, DTO mappers, layout, Markdown export, persistence, URL/UUID utils
├── tests/                   # Frontend Vitest suites
├── backend/
│   ├── src/                 # Express server, routes, Sequelize models, workspace & OpenClaw hubs, migrations
│   └── tests/               # Backend Vitest + Supertest suites
├── mcp-server/
│   ├── src/                 # cognicraft-mcp stdio server (26 tools, 4 resources, lockfile claims, proposals, layout, Markdown I/O)
│   └── tests/               # MCP InMemoryTransport integration suite
├── skills/cognicraft/       # Companion T3 Code agent workflow skill (SKILL.md)
├── docs/                    # Setup guides, architecture notes, and screenshots
└── .github/                 # CI workflow, Dependabot config, issue & PR templates
```

---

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
