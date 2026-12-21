#!/usr/bin/env node
/**
 * xray.mjs
 *
 * Zero-dependency codebase X-Ray scanner for GitHub, GitLab, Bitbucket,
 * Gitea, or local repositories.
 *
 * Generates:
 *   - xray.json : Full dependency graph, blast radius scores, file tiers,
 *                 circular dependencies, fishbone risk ribs, and DRY clusters.
 *   - xray.md   : Markdown + Mermaid architecture report.
 *   - xray.html : Zero-network interactive visual dashboard (Flowchart,
 *                 Fishbone diagram, Blast Radius Explorer, and DRY Audit).
 *
 * Usage:
 *   node scripts/xray.mjs <git-url-or-local-path> [--out ./xray-report]
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  lstatSync,
  writeFileSync,
} from "node:fs";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { renderHtmlReport, renderMarkdownReport } from "./render.mjs";

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".cache",
  ".venv",
  "venv",
  "__pycache__",
  "coverage",
  ".idea",
  ".vscode",
  "vendor",
]);

const CODE_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".rs",
  ".go",
]);

const STYLE_EXTS = new Set([".css", ".scss", ".sass", ".less"]);
const CONFIG_EXTS = new Set([".json", ".yml", ".yaml", ".toml", ".sql", ".sh"]);
const DOC_EXTS = new Set([".md", ".mdx", ".txt"]);

function parseArgs(argv) {
  const args = argv.slice(2);
  let target = "";
  let outDir = resolve(process.cwd(), "xray-out");

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--help" || a === "-h") {
      console.log(`Usage:
  node scripts/xray.mjs <git-url-or-local-path> [--out ./xray-out]

Examples:
  node scripts/xray.mjs https://github.com/org/repo
  node scripts/xray.mjs https://gitlab.com/org/repo.git --out ./gitlab-audit
  node scripts/xray.mjs ./my-local-project`);
      process.exit(0);
    } else if (a === "--out" && args[i + 1]) {
      outDir = resolve(process.cwd(), args[++i]);
    } else if (!a.startsWith("-")) {
      target = a;
    }
  }

  if (!target) {
    console.error("Error: Missing repository URL or local directory path.");
    console.error("Run: node scripts/xray.mjs --help");
    process.exit(1);
  }
  return { target, outDir };
}

function isRemoteGitUrl(str) {
  return (
    str.startsWith("http://") ||
    str.startsWith("https://") ||
    str.startsWith("git@") ||
    str.startsWith("ssh://")
  );
}

function deriveRepoName(target) {
  if (isRemoteGitUrl(target)) {
    const cleaned = target.replace(/\/+$/, "").replace(/\.git$/, "");
    const parts = cleaned.split(/[/:]/);
    return parts.slice(-2).join("/");
  }
  return basename(resolve(target));
}

function walkRepo(rootDir, coverage) {
  if (!lstatSync(rootDir).isDirectory()) throw new Error("Select a repository directory.");

  const files = [];
  function visit(current) {
    let entries = [];
    try {
      entries = readdirSync(current);
    } catch (error) {
      if (current === rootDir) throw error;
      coverage.treeIncomplete = true;
      return;
    }
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry)) continue;
      const full = join(current, entry);
      let st;
      try {
        st = lstatSync(full);
      } catch {
        coverage.treeIncomplete = true;
        continue;
      }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        visit(full);
      } else if (st.isFile() && st.size > 1_500_000) {
        coverage.largeFiles++;
        if (CODE_EXTS.has(extname(entry).toLowerCase())) coverage.excludedSource++;
      } else if (st.isFile()) {
        const rel = relative(rootDir, full).replace(/\\/g, "/");
        files.push({ rel, full, ext: extname(entry).toLowerCase(), size: st.size });
      }
    }
  }
  visit(rootDir);
  return files.sort((a, b) => a.rel.localeCompare(b.rel));
}

function getGitChurn(rootDir, coverage) {
  const churn = new Map();
  if (!existsSync(join(rootDir, ".git"))) return churn;
  try {
    const out = execFileSync(
      "git",
      ["log", "-n", "100", "--name-only", "--pretty=format:"],
      { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15_000, maxBuffer: 8 * 1024 * 1024 }
    );
    for (const line of out.split("\n")) {
      const f = line.trim().replace(/\\/g, "/");
      if (!f) continue;
      churn.set(f, (churn.get(f) || 0) + 1);
    }
  } catch {
    coverage.churnUnavailable = true;
  }
  return churn;
}

function tryResolveCandidate(baseNoExt, fileSet) {
  const candidates = [
    baseNoExt,
    `${baseNoExt}.ts`,
    `${baseNoExt}.tsx`,
    `${baseNoExt}.js`,
    `${baseNoExt}.jsx`,
    `${baseNoExt}.mjs`,
    `${baseNoExt}.cjs`,
    `${baseNoExt}.py`,
    `${baseNoExt}.rs`,
    `${baseNoExt}.go`,
    `${baseNoExt}.css`,
    `${baseNoExt}.scss`,
    `${baseNoExt}.json`,
    `${baseNoExt}/index.ts`,
    `${baseNoExt}/index.tsx`,
    `${baseNoExt}/index.js`,
    `${baseNoExt}/index.jsx`,
    `${baseNoExt}/index.mjs`,
    `${baseNoExt}/__init__.py`,
    `${baseNoExt}/mod.rs`,
  ];
  for (const c of candidates) {
    const norm = c.replace(/^\.\//, "");
    if (fileSet.has(norm)) return norm;
  }
  return null;
}

function parseFileImports(file, content, fileSet, allFiles, goModuleName) {
  const resolved = new Set();
  const ext = file.ext;
  const dir = dirname(file.rel) === "." ? "" : dirname(file.rel);

  if ([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"].includes(ext)) {
    const specs = [];
    const staticRe = /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
    const dynRe = /\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    let m;
    while ((m = staticRe.exec(content)) !== null) specs.push(m[1]);
    while ((m = dynRe.exec(content)) !== null) specs.push(m[1]);
    const resources = /\bnew\s+URL\(\s*['"](\.[^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g;
    while ((m = resources.exec(content)) !== null) {
      // Only code and styles are runtime dependencies here. Build output paths
      // and image files also use new URL(..., import.meta.url).
      if (/\.(?:[cm]?js|jsx|tsx?|css|scss|sass|less)$/i.test(m[1])) specs.push(m[1]);
    }

    for (const raw of specs) {
      const spec = raw.split("?")[0];
      let candidateBase = null;
      if (spec.startsWith(".")) {
        candidateBase = join(dir, spec).replace(/\\/g, "/");
        if (!fileSet.has(candidateBase) && (candidateBase.endsWith(".js") || candidateBase.endsWith(".mjs"))) {
          const tsAlt = candidateBase.replace(/\.m?js$/, ".ts");
          if (fileSet.has(tsAlt)) {
            resolved.add(tsAlt);
            continue;
          }
        }
      } else if (spec.startsWith("@/") || spec.startsWith("~/")) {
        const stripped = spec.slice(2);
        const hit =
          tryResolveCandidate(`src/${stripped}`, fileSet) ||
          tryResolveCandidate(stripped, fileSet);
        if (hit && hit !== file.rel) resolved.add(hit);
        continue;
      }
      if (candidateBase) {
        const hit = tryResolveCandidate(candidateBase, fileSet);
        if (hit && hit !== file.rel) resolved.add(hit);
      }
    }
  } else if (ext === ".py") {
    const fromRe = /^\s*from\s+([.\w]+)\s+import\s+([\w, *]+)/gm;
    const impRe = /^\s*import\s+([\w.]+)/gm;
    let m;
    while ((m = fromRe.exec(content)) !== null) {
      const modPath = m[1];
      if (modPath.startsWith(".")) {
        const dots = modPath.match(/^\.+/)[0].length;
        const rest = modPath.slice(dots).replace(/\./g, "/");
        let baseDir = dir;
        for (let i = 1; i < dots; i++) baseDir = dirname(baseDir);
        const targetBase = [baseDir === "." ? "" : baseDir, rest].filter(Boolean).join("/");
        const hit = tryResolveCandidate(targetBase, fileSet);
        if (hit && hit !== file.rel) resolved.add(hit);
      } else {
        const slashPath = modPath.replace(/\./g, "/");
        const hit =
          tryResolveCandidate(slashPath, fileSet) ||
          tryResolveCandidate(`src/${slashPath}`, fileSet);
        if (hit && hit !== file.rel) resolved.add(hit);
      }
    }
    while ((m = impRe.exec(content)) !== null) {
      const slashPath = m[1].replace(/\./g, "/");
      const hit =
        tryResolveCandidate(slashPath, fileSet) ||
        tryResolveCandidate(`src/${slashPath}`, fileSet);
      if (hit && hit !== file.rel) resolved.add(hit);
    }
  } else if (ext === ".rs") {
    const modRe = /^\s*(?:pub\s+)?mod\s+([a-zA-Z0-9_]+)\s*;/gm;
    const useRe = /^\s*(?:pub\s+)?use\s+crate::([a-zA-Z0-9_:]+)/gm;
    let m;
    while ((m = modRe.exec(content)) !== null) {
      const modName = m[1];
      const hit =
        tryResolveCandidate(join(dir, modName).replace(/\\/g, "/"), fileSet) ||
        tryResolveCandidate(
          join(dir, basename(file.rel, ".rs"), modName).replace(/\\/g, "/"),
          fileSet
        );
      if (hit && hit !== file.rel) resolved.add(hit);
    }
    const crateRoot = file.rel.includes("/src/")
      ? file.rel.slice(0, file.rel.indexOf("/src/") + 4)
      : "src";
    while ((m = useRe.exec(content)) !== null) {
      const segs = m[1].split("::");
      for (let len = Math.min(segs.length, 3); len >= 1; len--) {
        const sub = segs.slice(0, len).join("/");
        const hit = tryResolveCandidate(`${crateRoot}/${sub}`, fileSet);
        if (hit && hit !== file.rel) {
          resolved.add(hit);
          break;
        }
      }
    }
  } else if (ext === ".go" && goModuleName) {
    const goRe = /"([^"]+)"/g;
    let m;
    while ((m = goRe.exec(content)) !== null) {
      const pkg = m[1];
      if (pkg.startsWith(goModuleName + "/")) {
        const subDir = pkg.slice(goModuleName.length + 1);
        for (const f of allFiles) {
          if (f.ext === ".go" && dirname(f.rel) === subDir && f.rel !== file.rel && !f.rel.endsWith("_test.go")) {
            resolved.add(f.rel);
          }
        }
      }
    }
  }

  return [...resolved];
}

function findCircularDependencies(nodes, adjacency) {
  let index = 0;
  const indices = new Map();
  const lowlink = new Map();
  const onStack = new Set();
  const stack = [];
  const cycles = [];

  function strongConnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    for (const w of adjacency.get(v) || []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const scc = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      if (scc.length > 1) {
        cycles.push(scc.reverse());
      }
    }
  }

  for (const n of nodes) {
    if (!indices.has(n)) strongConnect(n);
  }
  return cycles;
}

function detectDryViolations(codeFilesWithContent) {
  const WINDOW = 8;
  const chunkMap = new Map();

  for (const { rel, content } of codeFilesWithContent) {
    if (isTestPath(rel)) continue;
    const rawLines = content.split("\n");
    const normLines = [];

    for (let i = 0; i < rawLines.length; i++) {
      const trimmed = rawLines[i]
        .replace(/\/\/.*$/, "")
        .replace(/#.*$/, "")
        .trim();
      if (
        trimmed.length < 12 ||
        trimmed.startsWith("import ") ||
        trimmed.startsWith("export ") ||
        trimmed.startsWith("use ") ||
        trimmed.startsWith("from ") ||
        trimmed === "{" ||
        trimmed === "}" ||
        trimmed === "};"
      ) {
        continue;
      }
      normLines.push({ lineNo: i + 1, text: trimmed.replace(/\s+/g, " ") });
    }

    if (normLines.length < WINDOW) continue;
    const seenInSameFile = new Set();

    for (let i = 0; i <= normLines.length - WINDOW; i += 1) {
      const slice = normLines.slice(i, i + WINDOW);
      const blockText = slice.map((s) => s.text).join("\n");
      if (blockText.length < 160) continue;
      const hash = createHash("sha256").update(blockText).digest("hex").slice(0, 16);
      if (seenInSameFile.has(hash)) continue;
      seenInSameFile.add(hash);

      const entry = {
        file: rel,
        startLine: slice[0].lineNo,
        endLine: slice[slice.length - 1].lineNo,
        preview: slice.slice(0, 3).map((s) => s.text).join(" | ").slice(0, 140),
      };
      if (!chunkMap.has(hash)) chunkMap.set(hash, []);
      chunkMap.get(hash).push(entry);
    }
  }

  const pairMap = new Map();
  for (const occurrences of chunkMap.values()) {
    const distinctFiles = [...new Map(occurrences.map((o) => [o.file, o])).values()];
    if (distinctFiles.length < 2 || distinctFiles.length > 10) continue;

    const key = distinctFiles.map((d) => d.file).sort().join(" <-> ");
    if (!pairMap.has(key)) {
      pairMap.set(key, {
        files: distinctFiles.map((d) => ({
          file: d.file,
          lines: `L${d.startLine}-L${d.endLine}`,
        })),
        sharedBlocks: 1,
        sample: distinctFiles[0].preview,
      });
    } else {
      pairMap.get(key).sharedBlocks += 1;
    }
  }

  return [...pairMap.values()]
    .sort((a, b) => b.sharedBlocks - a.sharedBlocks)
    .slice(0, 25);
}

function isTestPath(rel) {
  const lower = rel.toLowerCase();
  return (
    /(^|\/)test[-_][^/]+\.[^.]+$/.test(lower) ||
    lower.includes(".test.") ||
    lower.includes(".spec.") ||
    lower.endsWith("_test.go") ||
    lower.endsWith("_test.rs") ||
    lower.startsWith("test/") ||
    lower.startsWith("tests/") ||
    lower.includes("/__tests__/") ||
    lower.includes("/fixtures/") ||
    lower.includes("/examples/")
  );
}

function isEntrypointPath(rel) {
  const base = basename(rel).toLowerCase();
  const lower = rel.toLowerCase();
  return (
    /^(main|index|app|server|cli|mod|lib|page|layout|route|worker)\.(ts|tsx|js|jsx|mjs|py|rs|go)$/.test(base) ||
    lower.startsWith("scripts/") ||
    lower.startsWith("bin/") ||
    lower.startsWith("cmd/")
  );
}

function classifyDomainRib(rel) {
  const lower = rel.toLowerCase();
  if (/(auth|security|token|jwt|session|crypto|permission|guard|rbac|acl|secret)/.test(lower)) {
    return "Auth & Security";
  }
  if (/(db|database|schema|migration|prisma|drizzle|sql|store|model|entity|repo)/.test(lower)) {
    return "Data & Schema";
  }
  if (/(route|router|api|gateway|server|endpoint|controller|handler|middleware|rpc)/.test(lower)) {
    return "Routing & API";
  }
  if (/(css|scss|theme|style|icon|ui|component|view|modal|banner|badge|button|layout)/.test(lower)) {
    return "UI & Cosmetics";
  }
  if (/(config|env|docker|compose|package\.json|cargo\.toml|pyproject|vite|tsconfig|workflow)/.test(lower)) {
    return "Build & Config";
  }
  if (isTestPath(rel) || DOC_EXTS.has(extname(lower))) {
    return "Tests & Docs";
  }
  return "Core Logic & State";
}

function classifyTier(file, blastCount, blastRadiusPct, inDegree, outDegree) {
  const lower = file.rel.toLowerCase();

  if (isTestPath(file.rel) || DOC_EXTS.has(file.ext)) {
    return "non_critical";
  }
  if (STYLE_EXTS.has(file.ext)) {
    return "cosmetic";
  }
  if (
    blastCount === 0 &&
    inDegree === 0 &&
    /\b(components?|views?|ui|icons?|styles?|themes?)\b/.test(lower)
  ) {
    return "cosmetic";
  }

  const isHighRiskDomain =
    /(auth|security|schema|migration|database|db|router|gateway|kernel|engine|contract|config)/.test(
      lower
    );
  const isRootManifest = /^(package\.json|cargo\.toml|go\.mod|pyproject\.toml|docker-compose\.ya?ml|dockerfile)$/i.test(
    basename(file.rel)
  );

  if (
    isRootManifest ||
    blastRadiusPct >= 15 ||
    blastCount >= 5 ||
    (isHighRiskDomain && (inDegree >= 1 || outDegree >= 2 || isEntrypointPath(file.rel))) ||
    (isEntrypointPath(file.rel) && outDegree >= 3)
  ) {
    return "critical";
  }

  if (CONFIG_EXTS.has(file.ext) && inDegree === 0) {
    return "non_critical";
  }

  return "structural";
}

export function analyzeRepository(rootDir, repoLabel) {
  const coverage = { treeIncomplete: false, largeFiles: 0, excludedSource: 0 };
  const allFiles = walkRepo(rootDir, coverage);
  const fileSet = new Set(allFiles.map((f) => f.rel));
  const churnMap = getGitChurn(rootDir, coverage);

  let goModuleName = "";
  if (fileSet.has("go.mod")) {
    const gm = readFileSync(join(rootDir, "go.mod"), "utf8");
    const m = gm.match(/^\s*module\s+(\S+)/m);
    if (m) goModuleName = m[1];
  }

  const adjacency = new Map();
  const reverseAdjacency = new Map();
  const lineCounts = new Map();
  const codeFilesWithContent = [];

  for (const f of allFiles) {
    adjacency.set(f.rel, []);
    reverseAdjacency.set(f.rel, []);
  }

  for (const f of allFiles) {
    if (CODE_EXTS.has(f.ext) || STYLE_EXTS.has(f.ext) || CONFIG_EXTS.has(f.ext) || DOC_EXTS.has(f.ext)) {
      let content = "";
      try {
        content = readFileSync(f.full, "utf8");
      } catch {
        continue;
      }
      lineCounts.set(f.rel, content.split("\n").length);

      if (CODE_EXTS.has(f.ext)) {
        codeFilesWithContent.push({ rel: f.rel, content });
        const imports = parseFileImports(f, content, fileSet, allFiles, goModuleName);
        adjacency.set(f.rel, imports);
        for (const target of imports) {
          if (!reverseAdjacency.has(target)) reverseAdjacency.set(target, []);
          reverseAdjacency.get(target).push(f.rel);
        }
      }
    }
  }

  const totalRuntimeCodeFiles = Math.max(
    1,
    allFiles.filter((f) => CODE_EXTS.has(f.ext) && !isTestPath(f.rel)).length
  );

  const nodes = [];
  const edges = [];

  for (const [src, targets] of adjacency.entries()) {
    for (const dst of targets) {
      edges.push({ from: src, to: dst });
    }
  }

  for (const f of allFiles) {
    const hopMap = new Map();
    const queue = (reverseAdjacency.get(f.rel) || []).map((p) => ({ path: p, hop: 1 }));
    for (let i = 0; i < queue.length; i++) {
      const { path: curr, hop } = queue[i];
      if (hopMap.has(curr) || curr === f.rel) continue;
      hopMap.set(curr, hop);
      for (const next of reverseAdjacency.get(curr) || []) {
        if (!hopMap.has(next)) queue.push({ path: next, hop: hop + 1 });
      }
    }

    const impactedFiles = [...hopMap.keys()].sort();
    const runtimeImpacted = impactedFiles.filter((p) => !isTestPath(p));
    const blastHops = runtimeImpacted.map((p) => ({ path: p, hop: hopMap.get(p) || 1 }));
    const maxBlastDepth = blastHops.reduce((m, x) => Math.max(m, x.hop), 0);
    const inDegree = (reverseAdjacency.get(f.rel) || []).length;
    const outDegree = (adjacency.get(f.rel) || []).length;
    const blastCount = runtimeImpacted.length;
    const blastRadiusPct = Math.min(
      100,
      Math.round((blastCount / totalRuntimeCodeFiles) * 1000) / 10
    );
    const tier = classifyTier(f, blastCount, blastRadiusPct, inDegree, outDegree);
    const domain = classifyDomainRib(f.rel);
    const isOrphan =
      CODE_EXTS.has(f.ext) &&
      !isTestPath(f.rel) &&
      !isEntrypointPath(f.rel) &&
      inDegree === 0;

    const riskScore = Math.min(
      100,
      Math.round(
        blastRadiusPct * 0.65 +
          Math.min(20, inDegree * 4) +
          (tier === "critical" ? 15 : 0) +
          Math.min(10, (churnMap.get(f.rel) || 0) * 1.5)
      )
    );

    nodes.push({
      path: f.rel,
      ext: f.ext || "file",
      lines: lineCounts.get(f.rel) ?? null,
      tier,
      domain,
      inDegree,
      outDegree,
      blastCount,
      blastRadiusPct,
      riskScore,
      churn: churnMap.size ? churnMap.get(f.rel) || 0 : null,
      isEntrypoint: isEntrypointPath(f.rel),
      isOrphan,
      imports: adjacency.get(f.rel) || [],
      directImporters: reverseAdjacency.get(f.rel) || [],
      impactedFiles,
      blastHops,
      maxBlastDepth,
    });
  }

  nodes.sort((a, b) => b.riskScore - a.riskScore || b.blastCount - a.blastCount);

  const codeNodePaths = allFiles.filter((f) => CODE_EXTS.has(f.ext)).map((f) => f.rel);
  const cycles = findCircularDependencies(codeNodePaths, adjacency);
  const dryClusters = detectDryViolations(codeFilesWithContent);

  const fishboneRibNames = [
    "Auth & Security",
    "Data & Schema",
    "Routing & API",
    "Core Logic & State",
    "Build & Config",
    "UI & Cosmetics",
  ];

  const fishbone = fishboneRibNames.map((rib) => ({
    rib,
    topFiles: nodes
      .filter((n) => n.domain === rib && n.tier !== "non_critical")
      .slice(0, 5)
      .map((n) => ({
        path: n.path,
        tier: n.tier,
        blastCount: n.blastCount,
        blastRadiusPct: n.blastRadiusPct,
        riskScore: n.riskScore,
      })),
  }));

  const tierCounts = {
    critical: nodes.filter((n) => n.tier === "critical").length,
    structural: nodes.filter((n) => n.tier === "structural").length,
    cosmetic: nodes.filter((n) => n.tier === "cosmetic").length,
    non_critical: nodes.filter((n) => n.tier === "non_critical").length,
    orphans: nodes.filter((n) => n.isOrphan).length,
  };

  return {
    scannedAt: new Date().toISOString(),
    repo: repoLabel,
    coverage: {
      provider: "Local checkout", ...coverage,
      sourceEligible: coverage.excludedSource + allFiles.filter((file) => CODE_EXTS.has(file.ext)).length,
      sourceRead: codeFilesWithContent.length,
    },
    summary: {
      totalFiles: nodes.length,
      totalEdges: edges.length,
      runtimeCodeFiles: allFiles.filter(f => CODE_EXTS.has(f.ext) && !isTestPath(f.rel)).length,
      circularClusters: cycles.length,
      dryViolationClusters: dryClusters.length,
      tierCounts,
    },
    fishbone,
    cycles,
    dryClusters,
    nodes,
    edges,
  };
}

export function analyzeTarget(target) {
  if (!target || target.startsWith("-") || /[\r\n\0]/.test(target)) throw new Error("Invalid repository path.");
  if (/^https?:\/\/[^/]*@/i.test(target) || /^(?:https?|ssh):\/\/[^/?#]*:[^/@]+@/i.test(target)) {
    throw new Error("Use a Git credential manager instead of including credentials in the URL.");
  }
  if (isRemoteGitUrl(target) && !target.startsWith("git@")) {
    const url = new URL(target);
    if (!url.hostname || url.username && url.protocol !== "ssh:" || url.password || url.pathname.length < 2) throw new Error("Invalid repository URL.");
    url.search = url.hash = "";
    target = url.href;
  }
  const label = deriveRepoName(target);
  if (!isRemoteGitUrl(target)) {
    const dir = resolve(target);
    if (!existsSync(dir)) throw new Error("Local path not found.");
    return analyzeRepository(dir, label);
  }
  const scratch = mkdtempSync(join(tmpdir(), "repo-xray-"));
  const original = lstatSync(scratch);
  try {
    try {
      execFileSync("git", ["clone", "--depth", "50", "--", target, scratch], {
        stdio: ["ignore", "pipe", "pipe"], timeout: 120_000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      });
    } catch (error) {
      throw new Error(error.code === "ETIMEDOUT" ? "Git clone timed out." : "Unable to clone. Check the repository URL and your Git credentials.");
    }
    const report = analyzeRepository(scratch, label);
    report.coverage.revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: scratch, encoding: "utf8" }).trim();
    return report;
  } finally {
    const current = lstatSync(scratch);
    if (!current.isDirectory() || current.dev !== original.dev || current.ino !== original.ino) {
      throw new Error("Temporary directory changed. Cleanup was cancelled.");
    }
    rmSync(scratch, { recursive: true, maxRetries: 3 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { target, outDir } = parseArgs(process.argv);
  try {
    const report = analyzeTarget(target);
    mkdirSync(outDir, { recursive: true });
    const jsonPath = join(outDir, "xray.json");
    const mdPath = join(outDir, "xray.md");
    const htmlPath = join(outDir, "xray.html");

    writeFileSync(jsonPath, JSON.stringify(report, null, 2) + "\n", "utf8");
    writeFileSync(mdPath, renderMarkdownReport(report), "utf8");
    writeFileSync(htmlPath, renderHtmlReport(report), "utf8");

    console.log(
      `Done! Scanned ${report.summary.totalFiles} files and ${report.summary.totalEdges} connections.`
    );
    console.log(
      `Tiers -> Critical: ${report.summary.tierCounts.critical} | Structural: ${report.summary.tierCounts.structural} | Cosmetic: ${report.summary.tierCounts.cosmetic} | Non-Critical: ${report.summary.tierCounts.non_critical}`
    );
    console.log(
      `Audits -> Circular Loops: ${report.summary.circularClusters} | DRY Duplicate Clusters: ${report.summary.dryViolationClusters} | Orphan Candidates: ${report.summary.tierCounts.orphans}`
    );
    console.log(`Outputs written to:`);
    console.log(`  HTML Dashboard : ${htmlPath}`);
    console.log(`  Markdown/Mermaid: ${mdPath}`);
    console.log(`  Agent JSON     : ${jsonPath}`);
  } catch (error) {
    console.error("X-Ray error:", error.message);
    process.exitCode = 1;
  }
}
