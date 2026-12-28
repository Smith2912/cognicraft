---
name: cognicraft
description: Plan, track, inspect, and synchronize architecture graphs and task boards in CogniCraft via the cognicraft MCP server. Use when creating project specs, breaking down tasks, dispatching parallel subagents from ready tasks, updating node statuses, or exporting/importing structured Markdown specs.
---

# CogniCraft MCP Workflow

Use the `cognicraft` MCP server for full read/write access to CogniCraft project graphs, specs, and live Studio UI state.

## Store Targeting

- **Default shared Studio store** (`~/.cognicraft/store.json`, or `COGNICRAFT_STORE_PATH`): omit `workspacePath`. Changes sync live to the Obsidian Studio UI whenever the local backend is running (`MCP Live` badge).
- **Repo-local git-versioned store** (`<repo>/.cognicraft/plan.json`): pass `workspacePath: "<abs-repo-path>"` when you want a plan committed alongside a repository or isolated per worktree.

## Core Workflow

1. **Discover state at task start**
   - Call `list_projects` (create one with `create_project` if none matches).
   - Call `get_ready_tasks` to find every `To Do` node whose upstream dependencies are all `Done`.
   - Call `get_canvas` or `export_markdown_spec` when you need full architecture context.

2. **Architect a new project or feature in one shot**
   - Use `bulk_apply` with `autoLayout: true` and `ref` aliases on `CREATE_NODE` (referenced via `sourceRef`, `targetRef`, `parentRef`).
   - Follow CogniCraft's smart spec naming conventions so exported Markdown specs auto-categorize cleanly:
     - `Technology Stack` → **1. Core Technologies** (`iconId: "gear"`)
     - `Data Model: <Entity>` or `Schema: <Entity>` → **2. Data Models** (`iconId: "database"`)
     - `API: <METHOD /path>` → **3. API Endpoints** (`iconId: "api"`)
     - `Authentication Strategy` → **4. Authentication & Authorization** (`iconId: "github"`)
     - All other tasks/bugs/UI → **5. Task Breakdown** (`iconId: "frontend" | "bug" | "feature"`)
     - `Key Considerations` → **6. Key Considerations & Future Work** (`iconId: "feature"`)

3. **Claim, execute, and update nodes**
   - Before editing code for a node, call `update_node` with `status: "In Progress"`.
   - When discovering follow-up work, call `create_subtasks` linked to the parent node.
   - Attach GitHub issue or PR links via `githubIssueUrl` (`http://` / `https://` only).
   - Mark completed nodes `status: "Done"` (or `status: "Blocked"` with the blocker reason appended to `description`).

4. **Parallel multi-agent orchestration**
   - Call `get_ready_tasks` and assign each unblocked node ID to a separate delegated subagent.
   - Each subagent flips its own node to `In Progress`, completes the work, and flips it to `Done`, unlocking downstream tasks for the next wave.

5. **Spec round-tripping**
   - Use `import_markdown_spec` to convert an existing PRD/Markdown plan into canvas nodes and edges.
   - Use `export_markdown_spec` (or read `cognicraft://project/{projectId}/spec.md`) to generate a handoff spec for any IDE.
