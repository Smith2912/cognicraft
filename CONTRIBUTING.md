# Contributing to CogniCraft

Thank you for contributing to CogniCraft!

## Prerequisites

- Node.js 22 LTS (Node 18+ minimum)
- npm
- PostgreSQL (optional — the app works offline with `localStorage`)

## Local Setup

1. Clone the repository and install dependencies for both frontend and backend:
   ```bash
   npm install
   cd backend && npm install && cd ..
   ```
2. Copy environment templates:
   - `.env.example` → `.env` (leave `VITE_API_URL=` empty in dev to use Vite's proxy)
   - `backend/.env.example` → `backend/.env`
3. Start both servers:
   ```bash
   npm run dev:all:open
   ```

## Workflow

1. Create a focused branch from `main` (e.g., `fix/canvas-pan` or `feat/ollama-provider`).
2. Keep commits clear and scoped (e.g., Conventional Commits like `fix:`, `feat:`, `chore:`, `docs:`).
3. Ensure no secrets, `.env` files, or build artifacts (`dist/`) are committed.
4. Open a pull request against `main` using the PR template.

## Required Checks

Before opening or merging a pull request, run both suites locally:

```bash
# Frontend
npm run typecheck && npm test && npm run build

# Backend
cd backend && npm run typecheck && npm test && npm run build
```

GitHub Actions CI runs these exact checks on every push and pull request to `main`.
