---
name: cognicraft
description: Plan, claim, verify, track, and review architecture graphs and task boards in CogniCraft via the cognicraft MCP server. Use when proposing architecture plans for human approval, dispatching parallel subagents with atomic task claims, recording test/verification proof, unlocking downstream waves, or exporting/importing structured Markdown specs.
---

# CogniCraft Agentic Control Plane

Use the `cognicraft` MCP server (26 tools, 4 resources) for full read/write orchestration over CogniCraft project graphs, atomic claims, verification proof, and human-approved plan proposals.

## Store Targeting

- **Default shared Studio store** (`~/.cognicraft/store.json`, or `COGNICRAFT_STORE_PATH`): omit `workspacePath`. Changes stream live over WebSocket to the Obsidian Studio UI (`● MCP Live`).
- **Repo-local git-versioned store** (`<repo>/.cognicraft/plan.json`): pass `workspacePath: "<abs-repo-path>"` when you want a plan committed alongside a repository or isolated per worktree.

## Recommended Workflow

1. **Discover state & pending proposals**
   - Call `list_projects` (create one with `create_project` if needed).
   - Call `get_ready_tasks` to list unclaimed `To Do` nodes whose upstream dependencies are all `Done`, plus active `claimed` tasks and `expiredClaims`.
   - Call `list_proposals` or read `cognicraft://project/{projectId}/proposals` before proposing duplicate work.

2. **Propose major plans for human approval (optional gate)**
   - For large architectural changes, prefer `propose_plan` instead of direct `bulk_apply`. It displays a floating **Agent Proposal** review banner inside the Obsidian Studio UI with 1-click **Approve & Apply** / **Reject**.
   - Follow CogniCraft's spec section conventions:
     - `Technology Stack` → **1. Core Technologies** (`iconId: "gear"`)
     - `Data Model: <Entity>` / `Schema: <Entity>` → **2. Data Models** (`iconId: "database"`)
     - `API: <METHOD /path>` → **3. API Endpoints** (`iconId: "api"`)
     - `Authentication Strategy` → **4. Authentication & Authorization** (`iconId: "github"`)
     - Tasks/bugs/UI → **5. Task Breakdown** (`iconId: "frontend" | "bug" | "feature"`)
     - `Key Considerations` → **6. Key Considerations & Future Work** (`iconId: "feature"`)
   - Use `bulk_apply` directly (with `ref` aliases + `autoLayout: true`) when autonomous edits are explicitly authorized.

3. **Claim tasks atomically (parallel subagents)**
   - Call `claim_task` (omit `nodeId` to auto-claim the next ready unclaimed task; pass `agentId`, `branch`, `threadId`, and optional `leaseMinutes`).
   - A cross-process lockfile (`<storePath>.lock`) prevents two parallel agents from claiming the same node.
   - If blocked, call `release_task` with `nextStatus: "Blocked"` and `reason: "<blocker>"`.

4. **Verify and complete with downstream unlocking**
   - Define or update `acceptanceCriteria` on nodes.
   - After running checks, call `verify_node` with `status: "passed" | "failed"`, `summary`, `command`, `filesTouched`, `verifiedBy`, and `criteriaUpdates` / `markAllCriteriaDone`.
   - Call `complete_task` (optionally with `requireVerification: true`) to mark `Done`, clear the claim, and immediately receive `newlyUnlockedTasks` for the next parallel wave.

5. **Spec round-tripping**
   - `import_markdown_spec` turns an existing PRD/Markdown plan into a layered, auto-routed graph.
   - `export_markdown_spec` (or `cognicraft://project/{projectId}/spec.md`) includes active claims, acceptance criteria checklists, and verification proof.
