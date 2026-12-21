/**
 * render.mjs
 *
 * Compiles an xray.json report into:
 *   1. Markdown + Mermaid architecture report (xray.md)
 *   2. Zero-network Cyber-Telemetry Web Application (xray.html) with an
 *      orbital X-Ray waiting animation and clean embedded client-ui.js.
 */

import { readFileSync } from "node:fs";

const CLIENT_UI_JS = [
  readFileSync(new URL("./graph.js", import.meta.url), "utf8"),
  readFileSync(new URL("./client-ui.js", import.meta.url), "utf8"),
].join("\n");
const BLAST_JS = readFileSync(new URL("./blast.js", import.meta.url), "utf8");
const INTERFACE_CSS = readFileSync(new URL("./interface.css", import.meta.url), "utf8").replace(
  /url\("assets\/([^"]+\.woff2)"\)/g,
  (_, filename) => {
    const font = readFileSync(new URL("./assets/" + filename, import.meta.url)).toString("base64");
    return 'url("data:font/woff2;base64,' + font + '")';
  }
);
const NOTICES = ["../LICENSE", "./assets/space-grotesk-OFL.txt", "./assets/inter-OFL.txt", "./assets/jetbrains-mono-OFL.txt"]
  .map(filename => readFileSync(new URL(filename, import.meta.url), "utf8"))
  .join("\n\n");
const FAVICON = readFileSync(new URL("./assets/ais-mark.svg", import.meta.url)).toString("base64");
const BRAND_MARK = readFileSync(new URL("./assets/ais-lockup.svg", import.meta.url), "utf8");

function sanitizeMermaidId(path, idx) {
  return `N${idx}_${path.replace(/[^a-zA-Z0-9]/g, "_").slice(-24)}`;
}

export function renderMarkdownReport(report) {
  const { summary, nodes, edges, fishbone, cycles, dryClusters } = report;
  const topFlowNodes = nodes
    .filter((n) => n.inDegree + n.outDegree > 0 && n.tier !== "non_critical")
    .slice(0, 24);
  const flowSet = new Set(topFlowNodes.map((n) => n.path));
  const idMap = new Map(topFlowNodes.map((n, idx) => [n.path, sanitizeMermaidId(n.path, idx)]));

  const mermaidLines = ["flowchart LR"];
  for (const n of topFlowNodes) {
    const id = idMap.get(n.path);
    const label = `${n.path} (${n.blastRadiusPct}%)`;
    mermaidLines.push(`  ${id}["${label.replace(/"/g, "'")}"]`);
  }
  for (const e of edges) {
    if (flowSet.has(e.from) && flowSet.has(e.to)) {
      mermaidLines.push(`  ${idMap.get(e.from)} --> ${idMap.get(e.to)}`);
    }
  }

  const topCritical = nodes.slice(0, 20);
  const tableRows = topCritical
    .map(
      (n) =>
        `| \`${n.path}\` | **${n.tier.toUpperCase()}** | ${n.domain} | ${n.blastCount} files (${n.blastRadiusPct}%) | ${n.inDegree} / ${n.outDegree} | ${n.riskScore} |`
    )
    .join("\n");

  const fishboneMd = fishbone
    .map((r) => {
      const items =
        r.topFiles.length > 0
          ? r.topFiles
              .map((f) => `  - \`${f.path}\` [${f.tier.toUpperCase()}, blast: ${f.blastRadiusPct}%]`)
              .join("\n")
          : "  - None detected";
      return `### ${r.rib}\n${items}`;
    })
    .join("\n\n");

  const dryMd =
    dryClusters.length > 0
      ? dryClusters
          .map(
            (c) =>
              `- **${c.sharedBlocks} shared block(s):** ${c.files
                .map((f) => `\`${f.file}\` (${f.lines})`)
                .join(" <-> ")}\n  - Preview: \`${c.sample.replace(/`/g, "'")}\``
          )
          .join("\n")
      : "- Zero cross-file duplicate code blocks detected.";

  const cycleMd =
    cycles.length > 0
      ? cycles.map((c) => `- Loop: ${c.map((p) => `\`${p}\``).join(" -> ")} -> \`${c[0]}\``).join("\n")
      : "- Zero circular dependency loops detected.";

  return `# Codebase X-Ray: ${report.repo}

Scanned at: \`${report.scannedAt}\`

## 1. Executive Summary

| Metric | Count |
| :--- | :--- |
| **Total Scanned Files** | ${summary.totalFiles} |
| **Dependency Connections** | ${summary.totalEdges} |
| **Critical / Core Files** | ${summary.tierCounts.critical} |
| **Structural / Glue Files** | ${summary.tierCounts.structural} |
| **Cosmetic / UI Leaf Files** | ${summary.tierCounts.cosmetic} |
| **Non-Critical (Tests / Docs / Config)** | ${summary.tierCounts.non_critical} |
| **Unreferenced Orphan Candidates** | ${summary.tierCounts.orphans} |
| **Circular Dependency Clusters** | ${summary.circularClusters} |
| **DRY Duplication Clusters** | ${summary.dryViolationClusters} |

---

## 2. Dependency Flowchart (Top Connected Runtime Nodes)

\`\`\`mermaid
${mermaidLines.join("\n")}
\`\`\`

---

## 3. Fishbone (Ishikawa) Outage & Blast Map

${fishboneMd}

---

## 4. Top 20 Blast Radius & Critical Files

| File | Tier | Domain | Transitive Blast Radius | Fan-In / Fan-Out | Risk Score |
| :--- | :--- | :--- | :--- | :--- | :--- |
${tableRows}

---

## 5. DRY Duplication Audit

${dryMd}

---

## 6. Circular Dependency Audit

${cycleMd}
`;
}

export function renderHtmlReport(report, { sample = false } = {}) {
  const targetUrl = sample ? String(report.targetUrl ?? "").replace(/[&<">]/g, character => ({"&":"&amp;","<":"&lt;","\"":"&quot;",">":"&gt;"})[character]) : "";
  const safeJson = JSON.stringify(report).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#04060b">
  <meta name="description" content="Map a repository and see what a change could affect. A free tool from AI Standards.">
  <title>Repo X-Ray</title>
  <link rel="icon" href="data:image/svg+xml;base64,${FAVICON}">
  <style>${INTERFACE_CSS}</style>
</head>
<body class="xray${sample ? " sample-report" : ""}">
  <a class="skip-link" href="#main">Skip to the Git field</a>
  <header class="site-bar">
    <div class="wrap">
      <div class="tool-lockup">
        <span class="tool-emblem" aria-hidden="true"></span>
        <div><h1 id="tool-title">Repo X-Ray</h1><p>Dependency and impact console</p></div>
      </div>
      <a class="nlogo" href="https://www.aistandards.inc/" aria-label="AI Standards website">${BRAND_MARK}</a>
    </div>
  </header>

  <div class="scan-modal-backdrop" id="scan-modal">
    <div class="scan-modal" role="dialog" aria-modal="true" aria-labelledby="scan-modal-eyebrow" tabindex="-1">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <div class="eyebrow" id="scan-modal-eyebrow">X-RAY TELEMETRY SWEEP IN PROGRESS</div>
        <div style="font-size:12px;color:var(--emerald);font-weight:800" id="scan-elapsed-timer">0.0s</div>
      </div>

      <div class="orbital-row" id="scan-orbital-wrap">
        <svg class="orbital-svg" aria-hidden="true" viewBox="0 0 78 78">
          <circle cx="39" cy="39" r="34" fill="none" stroke="rgba(0,245,160,0.14)" stroke-width="2"/>
          <g class="orbit-outer">
            <circle cx="39" cy="39" r="34" fill="none" stroke="#00f5a0" stroke-width="2.5" stroke-dasharray="48 165" stroke-linecap="round"/>
          </g>
          <circle cx="39" cy="39" r="23" fill="none" stroke="rgba(0,210,255,0.16)" stroke-width="2"/>
          <g class="orbit-inner">
            <circle cx="39" cy="39" r="23" fill="none" stroke="#00d2ff" stroke-width="2.5" stroke-dasharray="32 115" stroke-linecap="round"/>
          </g>
          <circle cx="39" cy="39" r="7" fill="#ff2e63"/>
        </svg>
        <div style="min-width:0;flex:1">
          <div style="font-size:15px;font-weight:800;color:#fff;word-break:break-all" id="scan-modal-target">Connecting...</div>
          <div style="font-size:11.5px;color:var(--muted);margin-top:5px" id="scan-modal-status" role="status">Initializing dependency graph &amp; shockwave parser...</div>
        </div>
      </div>

      <div class="progress-track" role="progressbar" aria-label="Analysis progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="progress-fill" id="scan-progress-fill"></div></div>

      <div class="phase-stepper">
        <div class="phase-item active" id="phase-step-1"><span class="phase-badge" id="phase-icon-1">01</span><span>TARGET HANDSHAKE</span></div>
        <div class="phase-item" id="phase-step-2"><span class="phase-badge" id="phase-icon-2">02</span><span>SOURCE &amp; IMPORTS</span></div>
        <div class="phase-item" id="phase-step-3"><span class="phase-badge" id="phase-icon-3">03</span><span>BLAST BFS &amp; CYCLES</span></div>
        <div class="phase-item" id="phase-step-4"><span class="phase-badge" id="phase-icon-4">04</span><span>FISHBONE &amp; DRY HUD</span></div>
      </div>

      <div id="scan-modal-error" role="alert" style="display:none;margin-top:14px;padding:12px;border-radius:8px;background:rgba(255,46,99,0.14);border:1px solid var(--critical);color:#fda4af;font-size:12px;white-space:pre-wrap"></div>
      <div style="margin-top:12px;text-align:right">
        <button class="tool-btn" id="scan-modal-close" style="display:none" onclick="closeScanModal()">CLOSE</button>
      </div>
    </div>
  </div>

  <main id="main">
    <section class="tool-intro" aria-label="Analysis input">
      <div class="wrap">
        <div class="source-panel">
          <label class="field-label" for="repo-url-input">Git repository URL or local path</label>
          <form class="source-form" onsubmit="handleUrlSubmit(event)">
            <input type="text" id="repo-url-input" value="${targetUrl}" placeholder="https://github.com/owner/repo" aria-describedby="source-help" autocomplete="off" spellcheck="false" enterkeyhint="go" required>
            <button type="submit" id="scan-submit-btn" class="button button-primary">Analyze repository <span aria-hidden="true">→</span></button>
          </form>
          <div class="source-meta">
            <span id="source-help">Public GitHub or GitLab repositories</span>
            <span class="engine-pill" id="engine-status-pill">
              <span class="mini-ring" id="engine-spinner" aria-hidden="true"></span>
              <span class="engine-dot" id="engine-status-dot" aria-hidden="true"></span>
              <span id="engine-status-text" role="status">Checking local engine…</span>
            </span>
            <details>
              <summary>Local or private repository</summary>
              <p>From the source folder, run <code>node scripts/serve.mjs</code>. Open <a href="http://127.0.0.1:7788">127.0.0.1:7788</a> and enter the path or Git URL there.</p>
            </details>
          </div>
        </div>
      </div>
    </section>
    <section class="wrap report-workspace" aria-labelledby="hud-repo-title">
      <header class="report-head">
        <div class="report-identity">
          <p class="report-kicker" id="report-kicker">${sample ? "Example graph · Select Analyze repository to scan the Git URL" : "Repository report"}</p>
          <h2 id="hud-repo-title"></h2>
          <p class="sub-meta" id="hud-repo-sub"></p>
        </div>
        <div class="report-actions">
          <button type="button" class="tool-btn primary-export" onclick="downloadImpactBrief()">Export impact brief <span aria-hidden="true">↓</span></button>
          <button type="button" class="tool-btn" onclick="downloadCurrentJson()">JSON <span aria-hidden="true">↓</span></button>
        </div>
      </header>
      <div class="metric-strip" id="hud-gauges" aria-label="Repository metrics"></div>
      <p class="source-coverage" id="source-coverage"></p>

      <nav class="nav-deck" aria-label="Report views">
        <div class="tab-group">
          <button class="tab-btn active" id="tab-btn-flowchart" aria-controls="view-flowchart" aria-pressed="true" onclick="switchTab('flowchart', this)">Dependencies</button>
          <button class="tab-btn" id="tab-btn-fishbone" aria-controls="view-fishbone" aria-pressed="false" onclick="switchTab('fishbone', this)">Risk map</button>
          <button class="tab-btn" id="tab-btn-blast" aria-controls="view-blast" aria-pressed="false" onclick="switchTab('blast', this)">Blast radius</button>
          <button class="tab-btn" id="tab-btn-dry" aria-controls="view-dry" aria-pressed="false" onclick="switchTab('dry', this)">Code health</button>
        </div>
      </nav>

      <section id="view-flowchart" class="view active" aria-label="Dependency graph">
        <div class="panel-heading">
          <h3>Dependency graph</h3>
          <div class="legend-strip" aria-label="File tiers">
            <span><i class="legend-dot" style="background:var(--critical)" aria-hidden="true"></i>Critical</span>
            <span><i class="legend-dot" style="background:var(--structural)" aria-hidden="true"></i>Structural</span>
            <span><i class="legend-dot" style="background:var(--cosmetic)" aria-hidden="true"></i>UI and styles</span>
            <span><i class="legend-dot" style="background:var(--muted)" aria-hidden="true"></i>Non-critical</span>
          </div>
        </div>
        <div class="canvas-layout">
          <div class="stage-shell" id="flow-stage">
            <div class="stage-toolbar">
              <label class="flow-filter">
                <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="8" cy="8" r="5.5"/><path d="m12 12 5 5"/></svg>
                <input id="flow-search" type="search" aria-label="Filter graph by file path" placeholder="Filter paths…" autocomplete="off" spellcheck="false">
              </label>
              <div class="flow-controls">
                <button class="tool-btn" aria-label="Zoom graph out" title="Zoom out (−)" onclick="flowGraph.zoom(1 / 1.25)">−</button>
                <output id="flow-zoom" aria-live="off" aria-label="Zoom level"></output>
                <button class="tool-btn" aria-label="Zoom graph in" title="Zoom in (+)" onclick="flowGraph.zoom(1.25)">+</button>
                <button class="tool-btn" title="Fit all visible files (0)" onclick="flowGraph.fit()">Fit</button>
                <button class="tool-btn" title="Restore the original layout and clear filters" onclick="flowGraph.reset()">Reset</button>
                <button class="tool-btn" data-expand aria-pressed="false" onclick="toggleFullscreen('flow-stage')">Expand</button>
              </div>
            </div>
            <div id="flow-svg-mount" class="graph-mount" tabindex="0" role="group" aria-label="Interactive dependency graph" aria-describedby="flow-help">
              <p class="sr-only" id="flow-help">Arrows point from a file to its imports. Drag a file to move it or the canvas to pan. Use pinch or Control and scroll to zoom. On the keyboard, press plus or minus to zoom and zero to fit. Arrow keys move a focused file or pan the canvas. Enter selects a file.</p>
              <svg aria-label="Repository dependency graph" role="group">
                <defs>
                  <linearGradient id="flow-face" x1="0" y1="0" x2=".3" y2="1"><stop stop-color="#1d3044"/><stop offset="1" stop-color="#111f30"/></linearGradient>
                  <marker id="flow-arrow" orient="auto" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" refX="9" refY="5"><path d="M0 0 10 5 0 10 2 5Z" fill="#6ecadd"/></marker>
                  <marker id="flow-import" orient="auto" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" refX="9" refY="5"><path d="M0 0 10 5 0 10 2 5Z" fill="var(--mint)"/></marker>
                  <marker id="flow-dependent" orient="auto" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" refX="9" refY="5"><path d="M0 0 10 5 0 10 2 5Z" fill="var(--rose)"/></marker>
                </defs>
                <g id="flow-pan-group"></g>
              </svg>
              <p id="flow-empty" hidden></p>
            </div>
            <div class="flow-status">
              <span id="flow-counts" role="status"></span>
              <button class="tool-btn" id="flow-more" aria-pressed="false" hidden>Show more</button>
              <span id="flow-tips">Drag files or canvas · Arrows point to imports</span>
              <button class="tool-btn" id="flow-blast" hidden></button>
            </div>
          </div>
          <aside class="floating-card">
            <div class="panel-heading"><h3>File inspector</h3></div>
            <label class="field-label" for="flow-file-select">Find an indexed file
              <select id="flow-file-select" onchange="flowGraph.select(this.value)"></select>
            </label>
            <div id="flow-hud-card" class="graph-inspector" aria-live="polite"></div>
          </aside>
        </div>
      </section>

      <section id="view-fishbone" class="view" aria-label="Risk map">
        <div class="panel-heading"><h3>Impact by subsystem</h3><p class="sub-meta">Select a file to inspect its dependents.</p></div>
        <div class="stage-shell" id="fish-stage">
          <div class="stage-toolbar">
            <button class="tool-btn" aria-label="Zoom risk map in" onclick="zoomStage('fish', 1.2)">+</button>
            <button class="tool-btn" aria-label="Zoom risk map out" onclick="zoomStage('fish', 0.82)">−</button>
            <button class="tool-btn" onclick="resetStage('fish')">Fit</button>
            <button class="tool-btn" data-expand aria-pressed="false" onclick="toggleFullscreen('fish-stage')">Expand</button>
          </div>
          <div id="fish-svg-mount" class="graph-mount"></div>
        </div>
      </section>

      <section id="view-blast" class="view" aria-label="Blast radius">
        <section class="glass-panel shockwave-panel" id="shockwave-inspector" aria-label="Selected file details"></section>
        <div id="file-inventory" class="panel-heading"><h3>File inventory</h3><span id="file-total" class="sub-meta" role="status"></span></div>
        <div class="control-bar">
          <input type="search" id="search-box" class="search-input" aria-label="Search files" placeholder="Search path or subsystem" oninput="renderTable()">
          <button class="pill-btn active" aria-pressed="true" onclick="setTierFilter('all', this)">All</button>
          <button class="pill-btn" aria-pressed="false" onclick="setTierFilter('critical', this)">Critical</button>
          <button class="pill-btn" aria-pressed="false" onclick="setTierFilter('structural', this)">Structural</button>
          <button class="pill-btn" aria-pressed="false" onclick="setTierFilter('cosmetic', this)">UI and styles</button>
          <button class="pill-btn" aria-pressed="false" onclick="setTierFilter('non_critical', this)">Other</button>
          <button class="pill-btn" aria-pressed="false" onclick="setTierFilter('orphan', this)">Orphans</button>
        </div>
        <div class="inventory-layout">
          <div class="glass-panel table-scroll">
            <table>
              <thead><tr><th scope="col">File</th><th scope="col">Tier</th><th scope="col">Subsystem</th><th scope="col">Dependents</th><th scope="col">Fan-in / out</th></tr></thead>
              <tbody id="files-tbody"></tbody>
            </table>
          </div>
          <button class="tool-btn" type="button" id="more-files" hidden>Show more files</button>
        </div>
      </section>

      <section id="view-dry" class="view" aria-label="Code health">
        <div class="forensics-grid">
          <div><h3 class="panel-title">Duplicate code</h3><div id="dry-list"></div></div>
          <div>
            <h3 class="panel-title">Circular dependencies</h3><div id="cycles-list"></div>
            <h3 class="panel-title" style="margin-top:1.1rem">Unreferenced files</h3><div id="orphans-list"></div>
          </div>
        </div>
      </section>
    </section>
  </main>
  <footer class="site-footer" id="about">
    <div class="wrap footer-inner">
      <div>
        <h2>A free tool from AI Standards</h2>
        <p>We build enterprise AI governance infrastructure. We’re sharing Repo X-Ray to help teams understand dependencies before changing code.</p>
      </div>
      <a class="site-link" href="https://www.aistandards.inc/">Visit AI Standards&nbsp; ↗</a>
    </div>
  </footer>
  <script type="text/plain" id="license-notices">${NOTICES}</script>
  <script>
let REPORT = ${safeJson};
const SAMPLE_REPORT = ${sample};

${BLAST_JS}
${CLIENT_UI_JS}
  </script>
</body>
</html>
`;
}
