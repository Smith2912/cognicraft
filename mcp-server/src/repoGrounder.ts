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

export interface DiscoveredWorkspacePackage {
  name: string;
  path: string;
  kind: 'rust' | 'node' | 'go' | 'python';
  description?: string;
  fileCount: number;
  internalDeps: string[];
  linkedFiles: string[];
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

export interface SuggestedEdge {
  sourceRef: string;
  targetRef: string;
}

export interface ScanCodebaseOptions {
  maxFiles?: number;
  maxDepth?: number;
  respectGitignore?: boolean;
  focusPaths?: string[];
  excludeDirs?: string[];
  maxSuggestedNodes?: number;
}

export interface CodebaseScanResult {
  repoRoot: string;
  scanMethod: 'git-ls-files' | 'fs-bfs';
  scannedFileCount: number;
  totalDiscoveredFiles: number;
  truncated: boolean;
  truncationHint?: string;
  stack: string[];
  scripts: Record<string, string>;
  modules: DiscoveredModule[];
  workspacePackages: DiscoveredWorkspacePackage[];
  routes: DiscoveredRoute[];
  git: GitTelemetry;
  suggestedNodes: SuggestedNode[];
  suggestedEdges: SuggestedEdge[];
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
  'out',
  'obj',
  'logs',
  'tmp',
  'vendor',
  '.cargo',
  '.idea',
  '.vscode',
  'artifacts',
]);

const CODE_DIR_PRIORITY = [
  'src',
  'crates',
  'backend',
  'frontend',
  'packages',
  'apps',
  'services',
  'lib',
  'mcp-server',
  'scripts',
  'tools',
  'docs',
];

const ROUTE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.rs']);
const JS_ROUTE_REGEX = /\b(?:router|app)\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/g;
const RUST_ROUTE_ATTR_REGEX = /#\[(get|post|put|patch|delete)\(\s*"([^"]+)"/g;
const RUST_AXUM_ROUTE_REGEX = /\.route\(\s*"([^"]+)"/g;

const normalizePosixPath = (raw: string): string =>
  raw.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');

const toSafeRef = (prefix: string, name: string): string =>
  `${prefix}_${name.replace(/[^a-zA-Z0-9_]/g, '_')}`;

const runGit = (cwd: string, args: string[], timeout = 4000, maxBuffer = 8 * 1024 * 1024): string | null => {
  try {
    return execFileSync('git', args, {
      cwd,
      timeout,
      maxBuffer,
      windowsHide: true,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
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

  const inside = runGit(resolvedRoot, ['rev-parse', '--is-inside-work-tree'])?.trim();
  if (inside !== 'true') {
    return {
      isGitRepo: false,
      repoRoot: resolvedRoot,
      dirtyFiles: [],
      worktrees: [],
      checkedAt,
    };
  }

  const branch = runGit(resolvedRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])?.trim() || undefined;
  const headSha = runGit(resolvedRoot, ['rev-parse', '--short', 'HEAD'])?.trim() || undefined;
  const statusRaw = runGit(resolvedRoot, ['status', '--porcelain'])?.trim() || null;
  const worktreeRaw = runGit(resolvedRoot, ['worktree', 'list', '--porcelain'])?.trim() || null;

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

const readTextSafe = (filePath: string): string | null => {
  try {
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, 'utf8');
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

const addStackFromCargoDepNames = (depNames: Iterable<string>, stack: Set<string>): void => {
  for (const rawName of depNames) {
    const name = rawName.toLowerCase();
    if (name === 'serde' || name === 'serde_json') stack.add('Serde');
    else if (name === 'tokio') stack.add('Tokio');
    else if (name === 'axum') stack.add('Axum');
    else if (name === 'actix-web' || name === 'actix') stack.add('Actix');
    else if (name === 'tonic') stack.add('Tonic');
    else if (name === 'sqlx') stack.add('SQLx');
    else if (name === 'diesel') stack.add('Diesel');
    else if (name === 'clap') stack.add('Clap');
    else if (name === 'tracing') stack.add('Tracing');
    else if (name === 'windows-sys' || name === 'windows') stack.add('Windows Sys');
    else if (name === 'wasm-bindgen' || name === 'web-sys') stack.add('WASM');
  }
};

const stripTomlComment = (line: string): string => {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && line[i - 1] !== '\\') inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble) return line.slice(0, i);
  }
  return line;
};

const parseTomlSections = (content: string): Map<string, string[]> => {
  const sections = new Map<string, string[]>();
  let current = '';
  sections.set(current, []);

  for (const rawLine of content.split(/\r?\n/)) {
    const line = stripTomlComment(rawLine).trim();
    if (!line) continue;
    if (line.startsWith('[') && line.endsWith(']') && !line.startsWith('[[')) {
      current = line.slice(1, -1).trim();
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    const bucket = sections.get(current) ?? [];
    bucket.push(line);
    sections.set(current, bucket);
  }
  return sections;
};

const extractTomlStringValue = (lines: string[], key: string): string | undefined => {
  const pattern = new RegExp(`^${key}\\s*=\\s*"([^"]*)"`);
  for (const line of lines) {
    const match = line.match(pattern);
    if (match?.[1]) return match[1].trim();
  }
  return undefined;
};

const extractTomlStringArray = (lines: string[], key: string): string[] => {
  const joined = lines.join('\n');
  const pattern = new RegExp(`${key}\\s*=\\s*\\[([\\s\\S]*?)\\]`);
  const match = joined.match(pattern);
  if (!match?.[1]) return [];
  const items: string[] = [];
  const itemRegex = /["']([^"']+)["']/g;
  let itemMatch: RegExpExecArray | null;
  while ((itemMatch = itemRegex.exec(match[1])) !== null) {
    if (itemMatch[1]) items.push(normalizePosixPath(itemMatch[1]));
  }
  return items;
};

const extractCargoDepKeys = (lines: string[]): string[] => {
  const keys: string[] = [];
  for (const line of lines) {
    const match = line.match(/^([A-Za-z0-9_-]+)(?:\.workspace)?\s*=/);
    if (match?.[1]) keys.push(match[1]);
  }
  return keys;
};

const expandSimpleWorkspaceGlobs = (repoRoot: string, patterns: string[]): string[] => {
  const results = new Set<string>();
  for (const rawPattern of patterns) {
    const pat = normalizePosixPath(rawPattern);
    if (!pat) continue;
    if (pat.endsWith('/*')) {
      const parentRel = pat.slice(0, -2);
      const parentAbs = path.join(repoRoot, parentRel);
      if (!fs.existsSync(parentAbs) || !fs.statSync(parentAbs).isDirectory()) continue;
      for (const entry of fs.readdirSync(parentAbs, { withFileTypes: true })) {
        if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) {
          results.add(normalizePosixPath(`${parentRel}/${entry.name}`));
        }
      }
    } else if (!pat.includes('*')) {
      results.add(pat);
    }
  }
  return Array.from(results);
};

interface SimpleGitignoreRules {
  ignoredDirs: Set<string>;
  ignoredTopPaths: Set<string>;
  ignoredExtensions: Set<string>;
}

const parseRootGitignore = (repoRoot: string): SimpleGitignoreRules => {
  const rules: SimpleGitignoreRules = {
    ignoredDirs: new Set(),
    ignoredTopPaths: new Set(),
    ignoredExtensions: new Set(),
  };
  const content = readTextSafe(path.join(repoRoot, '.gitignore'));
  if (!content) return rules;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    if (line.startsWith('*.') && !line.slice(2).includes('/')) {
      rules.ignoredExtensions.add(line.slice(1).toLowerCase());
      continue;
    }
    const anchored = line.startsWith('/');
    const cleaned = normalizePosixPath(line.replace(/^\//, ''));
    if (!cleaned || cleaned.includes('*')) continue;
    if (anchored || cleaned.includes('/')) {
      rules.ignoredTopPaths.add(cleaned);
    } else {
      rules.ignoredDirs.add(cleaned);
    }
  }
  return rules;
};

const pathMatchesFocus = (relPath: string, focusPrefixes: string[]): boolean => {
  if (focusPrefixes.length === 0) return true;
  return focusPrefixes.some((prefix) => relPath === prefix || relPath.startsWith(`${prefix}/`));
};

const pathHasExcludedDir = (relPath: string, excludedDirs: Set<string>): boolean => {
  const parts = relPath.split('/');
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (excludedDirs.has(parts[i]!)) return true;
  }
  return false;
};

const discoverFiles = (
  resolvedRoot: string,
  git: GitTelemetry,
  options: {
    maxFiles: number;
    maxDepth: number;
    respectGitignore: boolean;
    focusPrefixes: string[];
    excludedDirs: Set<string>;
  }
): { files: string[]; totalDiscoveredFiles: number; truncated: boolean; scanMethod: 'git-ls-files' | 'fs-bfs' } => {
  if (options.respectGitignore && git.isGitRepo) {
    const lsRaw = runGit(
      resolvedRoot,
      ['-c', 'core.quotepath=false', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'],
      8000,
      64 * 1024 * 1024
    );
    if (lsRaw !== null) {
      const filtered: string[] = [];
      const seen = new Set<string>();
      for (const rawEntry of lsRaw.split('\0')) {
        if (!rawEntry) continue;
        const relPath = normalizePosixPath(rawEntry);
        if (!relPath || seen.has(relPath)) continue;
        const depth = relPath.split('/').length - 1;
        if (depth > options.maxDepth) continue;
        if (pathHasExcludedDir(relPath, options.excludedDirs)) continue;
        if (!pathMatchesFocus(relPath, options.focusPrefixes)) continue;
        seen.add(relPath);
        filtered.push(relPath);
      }
      filtered.sort((a, b) => a.localeCompare(b));
      const truncated = filtered.length > options.maxFiles;
      return {
        files: truncated ? filtered.slice(0, options.maxFiles) : filtered,
        totalDiscoveredFiles: filtered.length,
        truncated,
        scanMethod: 'git-ls-files',
      };
    }
  }

  // Fallback: gitignore-aware Breadth-First Search so all top-level dirs are sampled evenly
  const gitignore = options.respectGitignore
    ? parseRootGitignore(resolvedRoot)
    : { ignoredDirs: new Set<string>(), ignoredTopPaths: new Set<string>(), ignoredExtensions: new Set<string>() };

  const files: string[] = [];
  let truncated = false;
  const queue: Array<{ dir: string; depth: number }> = [{ dir: resolvedRoot, depth: 0 }];

  while (queue.length > 0) {
    const item = queue.shift()!;
    if (item.depth > options.maxDepth) continue;

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(item.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const absPath = path.join(item.dir, entry.name);
      const relPath = normalizePosixPath(path.relative(resolvedRoot, absPath));
      if (!relPath) continue;

      if (entry.isDirectory()) {
        if (options.excludedDirs.has(entry.name)) continue;
        if (gitignore.ignoredDirs.has(entry.name)) continue;
        if (gitignore.ignoredTopPaths.has(relPath)) continue;
        if (item.depth + 1 > options.maxDepth) continue;
        if (
          options.focusPrefixes.length > 0 &&
          !options.focusPrefixes.some(
            (prefix) => prefix === relPath || prefix.startsWith(`${relPath}/`) || relPath.startsWith(`${prefix}/`)
          )
        ) {
          continue;
        }
        queue.push({ dir: absPath, depth: item.depth + 1 });
        continue;
      }

      if (!entry.isFile()) continue;
      if (gitignore.ignoredTopPaths.has(relPath)) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (ext && gitignore.ignoredExtensions.has(ext)) continue;
      if (!pathMatchesFocus(relPath, options.focusPrefixes)) continue;

      if (files.length >= options.maxFiles) {
        truncated = true;
        return { files, totalDiscoveredFiles: files.length + 1, truncated, scanMethod: 'fs-bfs' };
      }
      files.push(relPath);
    }
  }

  return { files, totalDiscoveredFiles: files.length, truncated, scanMethod: 'fs-bfs' };
};

const pickPackageKeyFiles = (pkgPath: string, manifestFile: string, pkgFiles: string[]): string[] => {
  const result: string[] = [];
  const add = (file: string) => {
    if (!result.includes(file) && result.length < 6) result.push(file);
  };
  add(manifestFile);
  for (const preferred of [
    `${pkgPath}/src/lib.rs`,
    `${pkgPath}/src/main.rs`,
    `${pkgPath}/src/index.ts`,
    `${pkgPath}/src/index.js`,
  ]) {
    if (pkgFiles.includes(preferred)) add(preferred);
  }
  for (const file of pkgFiles) {
    if (result.length >= 6) break;
    add(file);
  }
  return result;
};

const discoverCargoWorkspace = (
  resolvedRoot: string,
  scannedFiles: string[],
  stack: Set<string>,
  scripts: Record<string, string>
): DiscoveredWorkspacePackage[] => {
  const rootCargoContent = readTextSafe(path.join(resolvedRoot, 'Cargo.toml'));
  if (!rootCargoContent) return [];
  stack.add('Rust');

  scripts['cargo:check'] = 'cargo check --workspace';
  scripts['cargo:test'] = 'cargo test --workspace';
  scripts['cargo:build'] = 'cargo build --workspace';

  const rootSections = parseTomlSections(rootCargoContent);
  const wsPkgLines = rootSections.get('workspace.package') ?? [];
  const edition = extractTomlStringValue(wsPkgLines, 'edition');
  if (edition) stack.add(`Rust Edition ${edition}`);

  const wsDepLines = rootSections.get('workspace.dependencies') ?? [];
  addStackFromCargoDepNames(extractCargoDepKeys(wsDepLines), stack);
  const rootDepLines = rootSections.get('dependencies') ?? [];
  addStackFromCargoDepNames(extractCargoDepKeys(rootDepLines), stack);

  const wsLines = rootSections.get('workspace') ?? [];
  const rawMembers = extractTomlStringArray(wsLines, 'members');
  const memberPaths = expandSimpleWorkspaceGlobs(resolvedRoot, rawMembers);
  if (memberPaths.length === 0) return [];

  const parsedCrates: Array<{
    name: string;
    path: string;
    description?: string;
    deps: string[];
    manifestFile: string;
  }> = [];

  for (const memberPath of memberPaths) {
    const manifestRel = normalizePosixPath(`${memberPath}/Cargo.toml`);
    const manifestContent = readTextSafe(path.join(resolvedRoot, manifestRel));
    if (!manifestContent) continue;
    const sections = parseTomlSections(manifestContent);
    const pkgLines = sections.get('package') ?? [];
    const name = extractTomlStringValue(pkgLines, 'name') || path.basename(memberPath);
    const description = extractTomlStringValue(pkgLines, 'description');

    const depKeys = new Set<string>();
    for (const [sectionName, sectionLines] of sections.entries()) {
      if (sectionName === 'dependencies' || (sectionName.startsWith('target.') && sectionName.endsWith('.dependencies'))) {
        for (const dep of extractCargoDepKeys(sectionLines)) {
          depKeys.add(dep);
        }
      }
    }
    addStackFromCargoDepNames(depKeys, stack);
    parsedCrates.push({
      name,
      path: memberPath,
      description,
      deps: Array.from(depKeys),
      manifestFile: manifestRel,
    });
  }

  const crateNameSet = new Set(parsedCrates.map((c) => c.name));
  return parsedCrates
    .map((crate) => {
      const crateFiles = scannedFiles.filter((f) => f === crate.manifestFile || f.startsWith(`${crate.path}/`));
      const internalDeps = crate.deps.filter((d) => d !== crate.name && crateNameSet.has(d)).sort();
      return {
        name: crate.name,
        path: crate.path,
        kind: 'rust' as const,
        description: crate.description,
        fileCount: crateFiles.length,
        internalDeps,
        linkedFiles: pickPackageKeyFiles(crate.path, crate.manifestFile, crateFiles),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
};

const discoverNodeWorkspace = (
  resolvedRoot: string,
  scannedFiles: string[],
  rootPkg: Record<string, any> | null,
  stack: Set<string>,
  scripts: Record<string, string>
): DiscoveredWorkspacePackage[] => {
  let candidatePaths: string[] = [];
  if (rootPkg?.workspaces) {
    const rawPatterns = Array.isArray(rootPkg.workspaces)
      ? rootPkg.workspaces
      : Array.isArray(rootPkg.workspaces?.packages)
      ? rootPkg.workspaces.packages
      : [];
    candidatePaths = expandSimpleWorkspaceGlobs(
      resolvedRoot,
      rawPatterns.filter((p: unknown): p is string => typeof p === 'string')
    );
  }

  if (candidatePaths.length === 0) {
    const topEntries = fs.readdirSync(resolvedRoot, { withFileTypes: true });
    for (const entry of topEntries) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
      if (fs.existsSync(path.join(resolvedRoot, entry.name, 'package.json'))) {
        candidatePaths.push(entry.name);
      }
    }
  }

  const parsed: Array<{
    name: string;
    path: string;
    description?: string;
    deps: string[];
    manifestFile: string;
  }> = [];

  for (const pkgRelPath of candidatePaths) {
    const manifestRel = normalizePosixPath(`${pkgRelPath}/package.json`);
    const subPkg = readPackageJson(path.join(resolvedRoot, manifestRel));
    if (!subPkg) continue;
    stack.add('Node.js');
    addStackFromPackage(subPkg, stack);
    if (subPkg.scripts && typeof subPkg.scripts === 'object') {
      for (const [k, v] of Object.entries(subPkg.scripts)) {
        if (typeof v === 'string') scripts[`${path.basename(pkgRelPath)}:${k}`] = v;
      }
    }
    const deps = Object.keys({
      ...(subPkg.dependencies && typeof subPkg.dependencies === 'object' ? subPkg.dependencies : {}),
    });
    parsed.push({
      name: typeof subPkg.name === 'string' && subPkg.name.trim() ? subPkg.name.trim() : path.basename(pkgRelPath),
      path: pkgRelPath,
      description: typeof subPkg.description === 'string' ? subPkg.description.trim() : undefined,
      deps,
      manifestFile: manifestRel,
    });
  }

  if (parsed.length < 2) return [];
  const nameSet = new Set(parsed.map((p) => p.name));
  return parsed
    .map((pkg) => {
      const pkgFiles = scannedFiles.filter((f) => f === pkg.manifestFile || f.startsWith(`${pkg.path}/`));
      const internalDeps = pkg.deps.filter((d) => d !== pkg.name && nameSet.has(d)).sort();
      return {
        name: pkg.name,
        path: pkg.path,
        kind: 'node' as const,
        description: pkg.description,
        fileCount: pkgFiles.length,
        internalDeps,
        linkedFiles: pickPackageKeyFiles(pkg.path, pkg.manifestFile, pkgFiles),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
};

export const scanCodebase = (
  repoRoot: string,
  options: ScanCodebaseOptions = {}
): CodebaseScanResult => {
  const resolvedRoot = path.resolve(repoRoot);
  if (!fs.existsSync(resolvedRoot) || !fs.statSync(resolvedRoot).isDirectory()) {
    throw new Error(`Directory not found: ${resolvedRoot}`);
  }

  const maxFiles = Math.max(20, Math.min(25_000, Math.floor(options.maxFiles ?? 5000)));
  const maxDepth = Math.max(1, Math.min(16, Math.floor(options.maxDepth ?? 8)));
  const respectGitignore = options.respectGitignore !== false;
  const maxSuggestedNodes = Math.max(3, Math.min(40, Math.floor(options.maxSuggestedNodes ?? 20)));
  const focusPrefixes = (options.focusPaths || []).map(normalizePosixPath).filter(Boolean);
  const excludedDirs = new Set(SKIP_DIRS);
  for (const dir of options.excludeDirs || []) {
    const cleaned = dir.trim();
    if (cleaned) excludedDirs.add(cleaned);
  }

  const git = getGitTelemetry(resolvedRoot);
  const stack = new Set<string>();
  const scripts: Record<string, string> = {};
  const moduleFiles = new Map<string, string[]>();
  const routes: DiscoveredRoute[] = [];
  const workflowFiles: string[] = [];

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

  const discovery = discoverFiles(resolvedRoot, git, {
    maxFiles,
    maxDepth,
    respectGitignore,
    focusPrefixes,
    excludedDirs,
  });

  for (const relPath of discovery.files) {
    const firstSegment = relPath.includes('/') ? relPath.split('/')[0]! : '(root)';
    const bucket = moduleFiles.get(firstSegment) ?? [];
    bucket.push(relPath);
    moduleFiles.set(firstSegment, bucket);

    if (relPath.startsWith('.github/workflows/') && (relPath.endsWith('.yml') || relPath.endsWith('.yaml'))) {
      stack.add('GitHub Actions');
      workflowFiles.push(relPath);
    }

    const ext = path.extname(relPath).toLowerCase();
    if (routes.length < 60 && ROUTE_EXTS.has(ext)) {
      const absPath = path.join(resolvedRoot, relPath);
      try {
        const stat = fs.statSync(absPath);
        if (stat.size <= 160_000) {
          const content = fs.readFileSync(absPath, 'utf8');
          if (ext === '.rs') {
            RUST_ROUTE_ATTR_REGEX.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = RUST_ROUTE_ATTR_REGEX.exec(content)) !== null && routes.length < 60) {
              if (m[1] && m[2]) routes.push({ method: m[1].toUpperCase(), path: m[2], file: relPath });
            }
            RUST_AXUM_ROUTE_REGEX.lastIndex = 0;
            while ((m = RUST_AXUM_ROUTE_REGEX.exec(content)) !== null && routes.length < 60) {
              if (m[1]) routes.push({ method: 'ROUTE', path: m[1], file: relPath });
            }
          } else {
            JS_ROUTE_REGEX.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = JS_ROUTE_REGEX.exec(content)) !== null && routes.length < 60) {
              if (m[1] && m[2]) routes.push({ method: m[1].toUpperCase(), path: m[2], file: relPath });
            }
          }
        }
      } catch {
        // ignore unreadable files
      }
    }
  }

  const cargoPackages = discoverCargoWorkspace(resolvedRoot, discovery.files, stack, scripts);
  const nodePackages = discoverNodeWorkspace(resolvedRoot, discovery.files, rootPkg, stack, scripts);
  const workspacePackages = [...cargoPackages, ...nodePackages];

  // Ensure depth-1 subpackage scripts/stack still detected when only 1 node subpackage exists
  if (nodePackages.length === 0) {
    for (const entry of fs.readdirSync(resolvedRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || excludedDirs.has(entry.name)) continue;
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
  }

  const modules: DiscoveredModule[] = Array.from(moduleFiles.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .map(([name, files]) => ({
      name,
      fileCount: files.length,
      keyFiles: files.slice(0, 6),
    }));

  const stackList = Array.from(stack);
  const stackFiles: string[] = [];
  if (fs.existsSync(path.join(resolvedRoot, 'Cargo.toml'))) stackFiles.push('Cargo.toml');
  if (fs.existsSync(path.join(resolvedRoot, 'package.json'))) stackFiles.push('package.json');

  const suggestedNodes: SuggestedNode[] = [
    {
      ref: 'stack',
      title: 'Technology Stack',
      description: stackList.length > 0 ? stackList.join(', ') : 'Repository stack',
      tags: ['Architecture'],
      iconId: 'gear',
      linkedFiles: stackFiles,
    },
  ];
  const suggestedEdges: SuggestedEdge[] = [];
  const edgeSeen = new Set<string>();
  const addEdge = (sourceRef: string, targetRef: string) => {
    const key = `${sourceRef}->${targetRef}`;
    if (sourceRef === targetRef || edgeSeen.has(key)) return;
    edgeSeen.add(key);
    suggestedEdges.push({ sourceRef, targetRef });
  };

  const reserveCount = (routes.length > 0 ? 1 : 0) + (workflowFiles.length > 0 ? 1 : 0);
  const bodyBudget = Math.max(1, maxSuggestedNodes - 1 - reserveCount);

  if (workspacePackages.length >= 2) {
    const selectedPackages = workspacePackages.slice(0, bodyBudget);
    const refByName = new Map<string, string>();
    for (const pkg of selectedPackages) {
      const ref = toSafeRef('pkg', pkg.name);
      refByName.set(pkg.name, ref);
      const isRust = pkg.kind === 'rust';
      const depLine = pkg.internalDeps.length > 0 ? `Deps: ${pkg.internalDeps.join(', ')}` : 'Root/standalone package';
      suggestedNodes.push({
        ref,
        title: isRust ? `Crate: ${pkg.name}` : `Package: ${pkg.name}`,
        description: [
          pkg.description || `${pkg.fileCount} file(s) in ${pkg.path}/`,
          depLine,
        ].join('\n'),
        tags: [isRust ? 'Rust' : 'Node', pkg.internalDeps.length > 0 ? 'Module' : 'Core'],
        iconId: isRust ? 'gear' : /back|server|api/i.test(pkg.name) ? 'api' : 'feature',
        linkedFiles: pkg.linkedFiles.slice(0, 6),
      });
    }

    for (const pkg of selectedPackages) {
      const targetRef = refByName.get(pkg.name)!;
      const resolvedDeps = pkg.internalDeps
        .map((depName) => refByName.get(depName))
        .filter((r): r is string => Boolean(r));
      if (resolvedDeps.length > 0) {
        for (const depRef of resolvedDeps) {
          addEdge(depRef, targetRef);
        }
      } else {
        addEdge('stack', targetRef);
      }
    }
  } else {
    const candidateModules = modules
      .filter((m) => m.name !== '(root)' && m.name !== '.github')
      .sort((a, b) => {
        const pa = CODE_DIR_PRIORITY.indexOf(a.name.toLowerCase());
        const pb = CODE_DIR_PRIORITY.indexOf(b.name.toLowerCase());
        const scoreA = pa === -1 ? (a.name.toLowerCase() === 'assets' ? 999 : 100) : pa;
        const scoreB = pb === -1 ? (b.name.toLowerCase() === 'assets' ? 999 : 100) : pb;
        if (scoreA !== scoreB) return scoreA - scoreB;
        return b.fileCount - a.fileCount;
      })
      .slice(0, bodyBudget);

    for (const mod of candidateModules) {
      const ref = toSafeRef('mod', mod.name);
      const isBackend = /back|server|api|service/i.test(mod.name);
      const isFrontend = /front|client|ui|web|app|component/i.test(mod.name);
      const isTest = /test|spec/i.test(mod.name);
      suggestedNodes.push({
        ref,
        title: `Module: ${mod.name}`,
        description: `${mod.fileCount} file(s) detected in ${mod.name}/`,
        tags: isBackend ? ['Backend'] : isFrontend ? ['Frontend'] : isTest ? ['Test'] : ['Feature'],
        iconId: isBackend ? 'api' : isFrontend ? 'frontend' : 'feature',
        linkedFiles: mod.keyFiles.slice(0, 4),
      });
      addEdge('stack', ref);
    }
  }

  if (routes.length > 0) {
    const routeFiles = Array.from(new Set(routes.map((r) => r.file))).slice(0, 4);
    suggestedNodes.push({
      ref: 'api_routes',
      title: `API: ${routes.length} Route(s) Detected`,
      description: routes
        .slice(0, 8)
        .map((r) => `${r.method} ${r.path}`)
        .join('\n'),
      tags: ['API', 'Backend'],
      iconId: 'api',
      linkedFiles: routeFiles,
    });
    addEdge('stack', 'api_routes');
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
    addEdge('stack', 'ci');
  }

  const truncationHint = discovery.truncated
    ? `Scanned ${discovery.files.length} of ${discovery.totalDiscoveredFiles} discovered files (cap maxFiles=${maxFiles}). Re-run with focusPaths (e.g. ["crates"]) or higher maxFiles (up to 25000).`
    : undefined;

  return {
    repoRoot: resolvedRoot,
    scanMethod: discovery.scanMethod,
    scannedFileCount: discovery.files.length,
    totalDiscoveredFiles: discovery.totalDiscoveredFiles,
    truncated: discovery.truncated,
    truncationHint,
    stack: stackList,
    scripts,
    modules,
    workspacePackages,
    routes,
    git,
    suggestedNodes,
    suggestedEdges,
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
