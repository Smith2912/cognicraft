import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { NodeData, NodeDriftInfo } from './types.js';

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

export interface DiscoveredModule {
  name: string;
  fileCount: number;
  keyFiles: string[];
}

export interface DiscoveredRoute {
  method: string;
  path: string;
  file: string;
}

export interface SuggestedNode {
  ref: string;
  title: string;
  description: string;
  tags: string[];
  iconId: string;
  linkedFiles: string[];
}

export interface CodebaseScanResult {
  repoRoot: string;
  scannedFileCount: number;
  truncated: boolean;
  stack: string[];
  scripts: Record<string, string>;
  modules: DiscoveredModule[];
  routes: DiscoveredRoute[];
  git: GitTelemetry;
  suggestedNodes: SuggestedNode[];
  checkedAt: number;
}

export interface NodeDriftCheckItem {
  nodeId: string;
  title: string;
  drift: NodeDriftInfo;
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

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.turbo',
  'coverage',
  '.cognicraft',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.cache',
]);

const ROUTE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
const ROUTE_REGEX = /\b(?:router|app)\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/g;

const normalizePosixPath = (raw: string): string =>
  raw.trim().replace(/\\/g, '/').replace(/^\.\//, '');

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
      filePart = segments[segments.length - 1] ?? filePart;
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

const readPackageJson = (filePath: string): Record<string, any> | null => {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : null;
  } catch {
    return null;
  }
};

const addStackFromPackage = (pkg: Record<string, any>, stack: Set<string>): void => {
  const deps: Record<string, unknown> = {
    ...(pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {}),
    ...(pkg.devDependencies && typeof pkg.devDependencies === 'object' ? pkg.devDependencies : {}),
  };
  const keys = Object.keys(deps);
  const has = (name: string) => keys.includes(name);
  const hasPrefix = (prefix: string) => keys.some((k) => k.startsWith(prefix));

  if (has('typescript')) stack.add('TypeScript');
  if (has('react') || has('react-dom')) stack.add('React');
  if (has('vite')) stack.add('Vite');
  if (has('express')) stack.add('Express');
  if (has('fastify')) stack.add('Fastify');
  if (has('hono')) stack.add('Hono');
  if (has('vitest')) stack.add('Vitest');
  if (has('jest')) stack.add('Jest');
  if (has('tailwindcss') || hasPrefix('@tailwindcss/')) stack.add('Tailwind CSS');
  if (has('@modelcontextprotocol/sdk')) stack.add('MCP SDK');
  if (has('ws')) stack.add('WebSocket');
  if (has('sequelize') || has('pg') || has('prisma')) stack.add('SQL/ORM');
};

export const scanCodebase = (
  repoRoot: string,
  options: { maxFiles?: number; maxDepth?: number } = {}
): CodebaseScanResult => {
  const resolvedRoot = path.resolve(repoRoot);
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    throw new Error(`Directory not found: ${resolvedRoot}`);
  }

  const maxFiles = Math.max(20, Math.min(2000, Math.floor(options.maxFiles ?? 400)));
  const maxDepth = Math.max(1, Math.min(10, Math.floor(options.maxDepth ?? 5)));
  const stack = new Set<string>();
  const scripts: Record<string, string> = {};
  const moduleFiles = new Map<string, string[]>();
  const routes: DiscoveredRoute[] = [];
  const workflowFiles: string[] = [];
  let scannedFileCount = 0;
  let truncated = false;

  const rootPkg = readPackageJson(path.join(resolvedRoot, 'package.json'));
  if (rootPkg) {
    stack.add('Node.js');
    addStackFromPackage(rootPkg, stack);
    if (rootPkg.scripts && typeof rootPkg.scripts === 'object') {
      for (const [k, v] of Object.entries(rootPkg.scripts)) {
        if (typeof v === 'string') scripts[`root:${k}`] = v;
      }
    }
  }

  if (fs.existsSync(path.join(resolvedRoot, 'Cargo.toml'))) stack.add('Rust');
  if (
    fs.existsSync(path.join(resolvedRoot, 'pyproject.toml')) ||
    fs.existsSync(path.join(resolvedRoot, 'requirements.txt'))
  ) {
    stack.add('Python');
  }
  if (fs.existsSync(path.join(resolvedRoot, 'go.mod'))) stack.add('Go');
  if (
    fs.existsSync(path.join(resolvedRoot, 'Dockerfile')) ||
    fs.existsSync(path.join(resolvedRoot, 'docker-compose.yml'))
  ) {
    stack.add('Docker');
  }
  if (fs.existsSync(path.join(resolvedRoot, 'prisma', 'schema.prisma'))) stack.add('Prisma');

  const topEntries = fs.readdirSync(resolvedRoot, { withFileTypes: true });
  for (const entry of topEntries) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
    const subPkg = readPackageJson(path.join(resolvedRoot, entry.name, 'package.json'));
    if (subPkg) {
      stack.add('Node.js');
      addStackFromPackage(subPkg, stack);
      if (subPkg.scripts && typeof subPkg.scripts === 'object') {
        for (const [k, v] of Object.entries(subPkg.scripts)) {
          if (typeof v === 'string') scripts[`${entry.name}:${k}`] = v;
        }
      }
    }
  }

  const walk = (dir: string, depth: number): void => {
    if (depth > maxDepth || scannedFileCount >= maxFiles) {
      if (scannedFileCount >= maxFiles) truncated = true;
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (scannedFileCount >= maxFiles) {
        truncated = true;
        return;
      }
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(path.join(dir, entry.name), depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      scannedFileCount += 1;

      const absPath = path.join(dir, entry.name);
      const relPath = normalizePosixPath(path.relative(resolvedRoot, absPath));
      if (!relPath) continue;

      const firstSegment = relPath.includes('/') ? relPath.split('/')[0]! : '(root)';
      const bucket = moduleFiles.get(firstSegment) ?? [];
      bucket.push(relPath);
      moduleFiles.set(firstSegment, bucket);

      if (relPath.startsWith('.github/workflows/') && (relPath.endsWith('.yml') || relPath.endsWith('.yaml'))) {
        stack.add('GitHub Actions');
        workflowFiles.push(relPath);
      }

      if (routes.length < 40 && ROUTE_EXTS.has(path.extname(entry.name).toLowerCase())) {
        try {
          const stat = fs.statSync(absPath);
          if (stat.size <= 120_000) {
            const content = fs.readFileSync(absPath, 'utf8');
            ROUTE_REGEX.lastIndex = 0;
            let match: RegExpExecArray | null;
            while ((match = ROUTE_REGEX.exec(content)) !== null && routes.length < 40) {
              const method = (match[1] ?? '').toUpperCase();
              const routePath = match[2] ?? '';
              if (method && routePath) {
                routes.push({ method, path: routePath, file: relPath });
              }
            }
          }
        } catch {
          // ignore unreadable files
        }
      }
    }
  };

  walk(resolvedRoot, 0);

  const modules: DiscoveredModule[] = Array.from(moduleFiles.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .map(([name, files]) => ({
      name,
      fileCount: files.length,
      keyFiles: files.slice(0, 6),
    }));

  const git = getGitTelemetry(resolvedRoot);
  const stackList = Array.from(stack);

  const suggestedNodes: SuggestedNode[] = [
    {
      ref: 'stack',
      title: 'Technology Stack',
      description: stackList.length > 0 ? stackList.join(', ') : 'Repository stack',
      tags: ['Architecture'],
      iconId: 'gear',
      linkedFiles: fs.existsSync(path.join(resolvedRoot, 'package.json')) ? ['package.json'] : [],
    },
  ];

  for (const mod of modules.filter((m) => m.name !== '(root)' && m.name !== '.github').slice(0, 5)) {
    const isBackend = /back|server|api|service/i.test(mod.name);
    const isFrontend = /front|client|ui|web|app|component/i.test(mod.name);
    const isTest = /test|spec/i.test(mod.name);
    suggestedNodes.push({
      ref: `mod_${mod.name.replace(/[^a-zA-Z0-9_]/g, '_')}`,
      title: `Module: ${mod.name}`,
      description: `${mod.fileCount} file(s) detected in ${mod.name}/`,
      tags: isBackend ? ['Backend'] : isFrontend ? ['Frontend'] : isTest ? ['Test'] : ['Feature'],
      iconId: isBackend ? 'api' : isFrontend ? 'frontend' : 'feature',
      linkedFiles: mod.keyFiles.slice(0, 4),
    });
  }

  if (routes.length > 0) {
    const routeFiles = Array.from(new Set(routes.map((r) => r.file))).slice(0, 4);
    suggestedNodes.push({
      ref: 'api_routes',
      title: `API: ${routes.length} Route(s) Detected`,
      description: routes
        .slice(0, 6)
        .map((r) => `${r.method} ${r.path}`)
        .join('\n'),
      tags: ['API', 'Backend'],
      iconId: 'api',
      linkedFiles: routeFiles,
    });
  }

  if (workflowFiles.length > 0) {
    suggestedNodes.push({
      ref: 'ci',
      title: 'CI/CD Workflows',
      description: `Automated workflows: ${workflowFiles.join(', ')}`,
      tags: ['DevOps'],
      iconId: 'gear',
      linkedFiles: workflowFiles.slice(0, 4),
    });
  }

  return {
    repoRoot: resolvedRoot,
    scannedFileCount,
    truncated,
    stack: stackList,
    scripts,
    modules,
    routes,
    git,
    suggestedNodes,
    checkedAt: Date.now(),
  };
};

export const checkProjectDrift = (
  nodes: NodeData[],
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
        ? node.verification!.filesTouched!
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

    let status: NodeDriftInfo['status'] = 'clean';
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
