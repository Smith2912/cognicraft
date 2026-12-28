---
name: cognicraft
description: Plan, ground, claim, verify, track, and review architecture graphs and wave boards in CogniCraft V2 via the cognicraft MCP server. Use when scanning a codebase to propose grounded plans, running passive plan-vs-code drift checks, dispatching parallel subagents with atomic task claims, monitoring Mission Control waves/commands, grouping epics, or exporting/importing structured Markdown specs.
---

# CogniCraft V2 Agentic Control Plane

Use the `cognicraft` MCP server (**35 tools, 5 resources/templates**) for full read/write orchestration over CogniCraft project graphs, Mission Control telemetry, grounded `linkedFiles`, passive drift checks, atomic claims, verification proof, collapsible groups, and human-approved plan proposals.

## Store Targeting & Hybrid Split

- **Default shared Studio store** (`~/.cognicraft/store.json`, or `COGNICRAFT_STORE_PATH`): omit `workspacePath`. Changes stream live over WebSocket to Obsidian Studio (`● MCP Live`).
- **Repo-local hybrid store** (`<repo>/.cognicraft/plan.json`): pass `workspacePath: "<abs-repo-path>"` when storing a plan with a repository.
  - `plan.json` stays git-friendly (deterministic sorted JSON, trailing newline, zero ephemeral claims/drift/autopilot state).
  - `.gitignore` is auto-generated excluding `runtime.local.json`, `*.lock`, `*.tmp`, `cache/`.
  - `runtime.local.json` holds ephemeral `claims`, `autopilotStates`, and `drifts`.
  - Global `node:sqlite` index (`~/.cognicraft/index.db`) tracks registered workspaces, chronological `activity_events`, and bidirectional `ui_commands`.
- **Single-port UI:** Users launch everything on one port via `cognicraft up [repo-path] --port 4173` (or `COGNICRAFT_AUTO_UI=1` to auto-boot from MCP).

## Recommended Multi-Agent Workflow

1. **Ground the plan & inspect Mission Control**
   - Call `list_projects` (or `create_project`).
   - Call `get_mission_state` (or read `cognicraft://project/{projectId}/mission`) to inspect `autopilotState`, execution `waves`, `activeClaims`, `pendingProposals`, `groups`, `recentActivity`, and queued UI `commands`.
   - Call `poll_commands` early and acknowledge handled UI commands (`pause_autopilot`, `resume_autopilot`, `retry_node`, `dispatch_node`, `release_claim`) with `ack_command`.
   - On an existing repo, run `scan_codebase` (with optional `autoPropose: true`, `maxFiles` up to `25000`, `maxDepth`, `respectGitignore`, `focusPaths`, `excludeDirs`, `maxSuggestedNodes`) to fast-scan via `git ls-files` (BFS fallback), discover stack, Rust Cargo / JS workspace crates & internal dependency DAG edges, scripts, routes, and git branch/worktrees with grounded `linkedFiles`.

2. **Propose major plans for human approval**
   - Prefer `propose_plan` instead of direct `bulk_apply` for large architecture changes — it surfaces a floating review banner in Obsidian Studio with 1-click **Approve & Apply** / **Reject**.
   - Use CogniCraft spec conventions:
     - `Technology Stack` → **1. Core Technologies** (`iconId: "gear"`)
     - `Data Model: <Entity>` / `Schema: <Entity>` → **2. Data Models** (`iconId: "database"`)
     - `API: <METHOD /path>` → **3. API Endpoints** (`iconId: "api"`)
     - `Authentication Strategy` → **4. Authentication & Authorization** (`iconId: "github"`)
     - Tasks/bugs/UI → **5. Task Breakdown** (`iconId: "frontend" | "bug" | "feature"`)
     - `Key Considerations` → **6. Key Considerations & Future Work** (`iconId: "feature"`)
   - Organize large boards with `create_group`, `update_group`, and `delete_group`.

3. **Claim tasks atomically (honor autopilot pause)**
   - **Always respect `autopilotState === "paused"`** — `claim_task` automatically returns `reason: "autopilot_paused"` unless `force: true`.
   - Call `claim_task` (omit `nodeId` to auto-claim the next ready task; pass unique `agentId`, `branch`, `threadId`, and optional `leaseMinutes`).
   - If blocked, call `release_task` with `nextStatus: "Blocked"` and `reason: "<blocker>"`.

4. **Monitor drift, log progress, verify & unlock the next wave**
   - Call `log_activity` at key milestones so the Studio Mission drawer updates in real time.
   - Call `check_drift` (passive read-only check comparing `linkedFiles` / `filesTouched` against filesystem existence, git dirty files, and mtime after `verifiedAt`; never executes shell commands).
   - Run checks and call `verify_node` with `status: "passed" | "failed"`, `summary`, `command`, `filesTouched`, `verifiedBy`, and criteria updates.
   - Call `complete_task` (optionally `requireVerification: true`) to mark `Done`, clear the claim, and receive `newlyUnlockedTasks`.

5. **Spec round-tripping**
   - `import_markdown_spec` converts a PRD/Markdown plan into a layered DAG.
   - `export_markdown_spec` (or `cognicraft://project/{projectId}/spec.md`) includes claims, acceptance criteria checklists, and verification proof.
