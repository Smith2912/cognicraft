import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { WorkspaceNode, WorkspaceNodeDriftInfo } from './workspaceStore.js';

export interface GitWorktreeInfo {
  path: string;
  branch?: string;
  head?: string;
}

export interface GitTelemetry {
  isGitRepo: boolean;
  repoRoot: string;
  branch?: string;
  headSha?: string;
  dirtyFiles: string[];
  worktrees: GitWorktreeInfo[];
  checkedAt: number;
}

export interface NodeDriftCheckItem {
  nodeId: string;
  title: string;
  drift: WorkspaceNodeDriftInfo;
}

export interface ProjectDriftReport {
  repoRoot: string;
  git: GitTelemetry;
  checkedAt: number;
  summary: {
    totalChecked: number;
    clean: number;
    drifted: number;
    missing: number;
  };
  results: NodeDriftCheckItem[];
}

export interface RunCheckResult {
  ok: boolean;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

const normalizePosixPath = (raw: string): string =>
  raw.trim().replace(/\\/g, '/').replace(/^\.\//, '');

const tailOutput = (raw: string | undefined | null, maxChars = 4000): string => {
  if (!raw) return '';
  return raw.length > maxChars ? raw.slice(-maxChars) : raw;
};

const runGit = (cwd: string, args: string[]): string | null => {
  try {
    return execFileSync('git', args, {
      cwd,
      timeout: 4000,
      windowsHide: true,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
};

const parsePorcelainStatus = (raw: string | null): string[] => {
  if (!raw) return [];
  const files: string[] = [];
  const seen = new Set<string>();
  for (const line of raw.split(/\r?\n/)) {
    if (line.length < 4) continue;
    let filePart = line.slice(3).trim();
    if (filePart.includes(' -> ')) {
      const segments = filePart.split(' -> ');
      const last = segments[segments.length - 1];
      if (last) filePart = last;
    }
    if (filePart.startsWith('"') && filePart.endsWith('"') && filePart.length >= 2) {
      filePart = filePart.slice(1, -1);
    }
    const normalized = normalizePosixPath(filePart);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    files.push(normalized);
  }
  return files;
};

const parseWorktrees = (raw: string | null): GitWorktreeInfo[] => {
  if (!raw) return [];
  const worktrees: GitWorktreeInfo[] = [];
  let current: GitWorktreeInfo | null = null;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (current) {
        worktrees.push(current);
        current = null;
      }
      continue;
    }
    if (trimmed.startsWith('worktree ')) {
      if (current) worktrees.push(current);
      current = { path: trimmed.slice('worktree '.length).trim() };
    } else if (current && trimmed.startsWith('HEAD ')) {
      current.head = trimmed.slice('HEAD '.length).trim().slice(0, 7);
    } else if (current && trimmed.startsWith('branch ')) {
      current.branch = trimmed.slice('branch '.length).trim().replace(/^refs\/heads\//, '');
    }
  }
  if (current) worktrees.push(current);
  return worktrees;
};

export const getGitTelemetry = (repoRoot: string): GitTelemetry => {
  const resolvedRoot = path.resolve(repoRoot);
  const checkedAt = Date.now();
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    return {
      isGitRepo: false,
      repoRoot: resolvedRoot,
      dirtyFiles: [],
      worktrees: [],
      checkedAt,
    };
  }

  const inside = runGit(resolvedRoot, ['rev-parse', '--is-inside-work-tree']);
  if (inside !== 'true') {
    return {
      isGitRepo: false,
      repoRoot: resolvedRoot,
      dirtyFiles: [],
      worktrees: [],
      checkedAt,
    };
  }

  const branch = runGit(resolvedRoot, ['rev-parse', '--abbrev-ref', 'HEAD']) || undefined;
  const headSha = runGit(resolvedRoot, ['rev-parse', '--short', 'HEAD']) || undefined;
  const statusRaw = runGit(resolvedRoot, ['status', '--porcelain']);
  const worktreeRaw = runGit(resolvedRoot, ['worktree', 'list', '--porcelain']);

  return {
    isGitRepo: true,
    repoRoot: resolvedRoot,
    branch,
    headSha,
    dirtyFiles: parsePorcelainStatus(statusRaw),
    worktrees: parseWorktrees(worktreeRaw),
    checkedAt,
  };
};

export const checkProjectDrift = (
  nodes: WorkspaceNode[],
  repoRoot: string,
  options: { nodeId?: string } = {}
): ProjectDriftReport => {
  const resolvedRoot = path.resolve(repoRoot);
  const git = getGitTelemetry(resolvedRoot);
  const dirtySet = new Set(git.dirtyFiles.map(normalizePosixPath));
  const checkedAt = Date.now();
  const targetNodes = options.nodeId ? nodes.filter((n) => n.id === options.nodeId) : nodes;

  const results: NodeDriftCheckItem[] = [];
  let clean = 0;
  let drifted = 0;
  let missing = 0;

  for (const node of targetNodes) {
    const trackedFiles =
      Array.isArray(node.linkedFiles) && node.linkedFiles.length > 0
        ? node.linkedFiles
        : Array.isArray(node.verification?.filesTouched)
        ? node.verification.filesTouched
        : [];
    if (trackedFiles.length === 0) continue;

    const changedFiles: string[] = [];
    const missingFiles: string[] = [];
    const verifiedAt = node.verification?.verifiedAt;

    for (const rawFile of trackedFiles) {
      const normalized = normalizePosixPath(rawFile);
      if (!normalized) continue;
      const absPath = path.resolve(resolvedRoot, normalized);
      const relCheck = path.relative(resolvedRoot, absPath);
      if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
        missingFiles.push(normalized);
        continue;
      }
      if (!fs.existsSync(absPath)) {
        missingFiles.push(normalized);
        continue;
      }
      let isChanged = dirtySet.has(normalized);
      if (!isChanged && typeof verifiedAt === 'number') {
        try {
          const stat = fs.statSync(absPath);
          if (stat.mtimeMs > verifiedAt + 1000) {
            isChanged = true;
          }
        } catch {
          // ignore stat errors
        }
      }
      if (isChanged) {
        changedFiles.push(normalized);
      }
    }

    let status: WorkspaceNodeDriftInfo['status'] = 'clean';
    let summary = `All ${trackedFiles.length} linked file(s) clean`;
    if (missingFiles.length > 0) {
      status = 'missing';
      summary = `${missingFiles.length} missing file(s): ${missingFiles.slice(0, 3).join(', ')}`;
      missing += 1;
    } else if (changedFiles.length > 0) {
      status = 'drifted';
      summary = `${changedFiles.length} file(s) changed: ${changedFiles.slice(0, 3).join(', ')}`;
      drifted += 1;
    } else {
      clean += 1;
    }

    results.push({
      nodeId: node.id,
      title: node.title,
      drift: {
        status,
        checkedAt,
        branch: git.branch,
        changedFiles,
        missingFiles,
        summary,
      },
    });
  }

  return {
    repoRoot: resolvedRoot,
    git,
    checkedAt,
    summary: {
      totalChecked: results.length,
      clean,
      drifted,
      missing,
    },
    results,
  };
};

export const runVerificationCommand = (
  repoRoot: string,
  command: string,
  timeoutMs = 30_000
): RunCheckResult => {
  const trimmed = command.trim();
  if (!trimmed) {
    throw new Error('Verification command cannot be empty');
  }
  if (trimmed.length > 300) {
    throw new Error('Verification command exceeds 300 characters');
  }
  if (/[\r\n]/.test(trimmed)) {
    throw new Error('Verification command must be a single line');
  }
  const resolvedRoot = path.resolve(repoRoot);
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    throw new Error(`Repository directory not found: ${resolvedRoot}`);
  }

  const startedAt = Date.now();
  const proc = spawnSync(trimmed, {
    cwd: resolvedRoot,
    shell: true,
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
    encoding: 'utf8',
  });
  const durationMs = Date.now() - startedAt;
  const timedOut = (proc.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
  const exitCode = typeof proc.status === 'number' ? proc.status : timedOut ? 124 : 1;

  return {
    ok: !timedOut && exitCode === 0,
    exitCode,
    durationMs,
    stdout: tailOutput(proc.stdout),
    stderr: tailOutput(proc.stderr || (proc.error ? proc.error.message : '')),
    timedOut,
  };
};
