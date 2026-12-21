/* client-ui.js - Standalone zero-network browser runtime for Repo X-Ray HUD */

let currentTierFilter = 'all';
let selectedPath = (REPORT.nodes && REPORT.nodes[0]) ? REPORT.nodes[0].path : null;
let flowFocusPath = null;
let localEngineBase = null;
let scanTimerId = null;
let scanStartMs = 0;

const stages = {
  flow: { scale: 1, tx: 0, ty: 0, dragging: false, sx: 0, sy: 0, groupEl: null },
  fish: { scale: 1, tx: 0, ty: 0, dragging: false, sx: 0, sy: 0, groupEl: null }
};

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function tierColor(tier) {
  if (tier === 'critical') return '#ff8397';
  if (tier === 'structural') return '#ffcf87';
  if (tier === 'cosmetic') return '#83cbc4';
  return '#a1ac9e';
}

/* ---------------- ENGINE DISCOVERY & WAITING TELEMETRY ---------------- */

async function fetchWithTimeout(url, opts, ms) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, Object.assign({}, opts || {}, { signal: ctrl.signal }));
    clearTimeout(id);
    return res;
  } catch (e) {
    clearTimeout(id);
    throw e;
  }
}

async function detectLocalEngine() {
  const dot = document.getElementById('engine-status-dot');
  const spinner = document.getElementById('engine-spinner');
  const txt = document.getElementById('engine-status-text');

  if (spinner) spinner.style.display = 'inline-block';
  if (dot) dot.style.display = 'none';
  txt.textContent = 'PROBING ENGINE...';

  const candidates = [];
  if (location.protocol === 'http:' || location.protocol === 'https:') {
    candidates.push(location.origin);
  }
  candidates.push('http://127.0.0.1:7788');

  for (const base of candidates) {
    try {
      const res = await fetchWithTimeout(base + '/api/health', {}, 650);
      if (res.ok) {
        const data = await res.json();
        if (data && data.ok) {
          localEngineBase = base;
          if (spinner) spinner.style.display = 'none';
          if (dot) {
            dot.style.display = 'inline-block';
            dot.style.background = '#00f5a0';
            dot.style.color = '#00f5a0';
          }
          txt.textContent = 'LOCAL GIT ENGINE: ONLINE';
          txt.style.color = '#00f5a0';
          return;
        }
      }
    } catch (_) {
      // Ignore unreachable candidate
    }
  }

  localEngineBase = null;
  if (spinner) spinner.style.display = 'none';
  if (dot) {
    dot.style.display = 'inline-block';
    dot.style.background = '#00d2ff';
    dot.style.color = '#00d2ff';
  }
  txt.textContent = 'BROWSER SCANNER: READY';
  txt.style.color = '#00d2ff';
}

function setScanPhase(activeStep, pct, detailText) {
  for (let i = 1; i <= 4; i++) {
    const row = document.getElementById('phase-step-' + i);
    const icon = document.getElementById('phase-icon-' + i);
    if (!row || !icon) continue;
    row.classList.remove('done', 'active');
    if (i < activeStep) {
      row.classList.add('done');
      icon.innerHTML = '&#10003;';
    } else if (i === activeStep) {
      row.classList.add('active');
      icon.innerHTML = '<span class="mini-ring"></span>';
    } else {
      icon.textContent = '0' + i;
    }
  }
  const fill = document.getElementById('scan-progress-fill');
  if (fill) fill.parentElement?.setAttribute('aria-valuenow', String(pct));
  if (fill) fill.style.width = Math.max(6, Math.min(100, pct)) + '%';
  if (detailText) {
    document.getElementById('scan-modal-status').textContent = detailText;
  }
}

function openScanModal(target) {
  const overlay = document.getElementById('scan-modal');
  overlay.classList.add('open');
  for (const layer of document.querySelectorAll('body > .site-bar, body > main, body > .site-footer')) layer.inert = true;
  overlay.querySelector('[role=dialog]').focus();
  document.getElementById('scan-modal-eyebrow').textContent = 'X-RAY TELEMETRY SWEEP IN PROGRESS';
  document.getElementById('scan-modal-target').textContent = target;
  document.getElementById('scan-modal-error').style.display = 'none';
  document.getElementById('scan-modal-close').style.display = 'none';
  document.getElementById('scan-orbital-wrap').style.display = 'flex';
  document.getElementById('scan-submit-btn').disabled = true;

  setScanPhase(1, 12, 'Connecting to the repository…');

  scanStartMs = performance.now();
  const timerEl = document.getElementById('scan-elapsed-timer');
  if (scanTimerId) clearInterval(scanTimerId);
  scanTimerId = setInterval(() => {
    const sec = ((performance.now() - scanStartMs) / 1000).toFixed(1);
    if (timerEl) timerEl.textContent = sec + 's';
  }, 100);
}

function failScanModal(errMsg) {
  if (scanTimerId) { clearInterval(scanTimerId); scanTimerId = null; }
  document.getElementById('scan-modal-eyebrow').textContent = 'Could not analyze repository';
  const errEl = document.getElementById('scan-modal-error');
  errEl.style.display = 'block';
  errEl.textContent = errMsg;
  const close = document.getElementById('scan-modal-close');
  close.style.display = 'inline-block';
  close.focus();
  document.getElementById('scan-submit-btn').disabled = false;
}

function closeScanModal() {
  if (scanTimerId) { clearInterval(scanTimerId); scanTimerId = null; }
  const wasError = document.getElementById('scan-modal-close').style.display !== 'none';
  document.getElementById('scan-modal').classList.remove('open');
  for (const layer of document.querySelectorAll('body > .site-bar, body > main, body > .site-footer')) layer.inert = false;
  if (wasError) document.getElementById('repo-url-input').focus();
  document.getElementById('scan-submit-btn').disabled = false;
}

function loadNewReport(newReport) {
  setScanPhase(4, 100, 'Preparing the dependency report…');
  REPORT = newReport;
  document.body.classList.remove('sample-report');
  document.getElementById('report-kicker').textContent = 'Repository report';
  flowFocusPath = null;
  selectedPath = (REPORT.nodes && REPORT.nodes[0]) ? REPORT.nodes[0].path : null;
  document.title = 'Repo X-Ray · ' + REPORT.repo;
  resetStage('flow');
  resetStage('fish');
  document.getElementById('search-box').value = '';
  setTierFilter('all', document.querySelector('.pill-btn'));
  switchTab('flowchart');
  initHudHeader();
  renderFlowchart();
  renderFishbone();
  renderTable();
  if (selectedPath) inspectFile(selectedPath);
  else document.getElementById('shockwave-inspector').innerHTML = '';
  renderForensics();
  setTimeout(() => {
    closeScanModal();
    const reportHeading = document.getElementById('hud-repo-title');
    reportHeading.tabIndex = -1;
    reportHeading.focus();
  }, 220);
}

function saveReport(content, extension, type) {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (REPORT.repo.replace(/[^a-zA-Z0-9_-]/g, '_') || 'repo') + '-xray.' + extension;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function downloadCurrentJson() {
  saveReport(JSON.stringify(REPORT, null, 2), 'json', 'application/json');
}

function highestImpact(nodes = REPORT.nodes, count = 5) {
  return nodes.filter(node => node.blastCount > 0)
    .sort((a, b) => b.blastCount - a.blastCount || b.inDegree - a.inDegree || a.path.localeCompare(b.path))
    .slice(0, count);
}

function coverageDescription() {
  const coverage = REPORT.coverage;
  if (!coverage) return 'Static imports in the files included in this report.';
  const count = coverage.sourceRead + ' of ' + coverage.sourceEligible + ' supported source files read';
  return count + (coverage.treeIncomplete ? ' · partial file inventory' : '') + ' · static imports';
}

function downloadImpactBrief() {
  const text = value => String(value ?? '').replace(/[\r\n|\x60]/g, ' ');
  const scope = REPORT.coverage;
  const { totalFiles, totalEdges, circularClusters, dryViolationClusters } = REPORT.summary;
  const rows = highestImpact().map(node =>
    '| ' + text(node.path) + ' | ' + node.blastCount + ' | ' + node.inDegree + ' | ' + (node.maxBlastDepth || 0) + ' |'
  );
  const lines = [
    '# Repo X-Ray impact brief', '',
    '**Repository** ' + text(REPORT.repo),
    '**Scanned at** ' + text(REPORT.scannedAt),
    ...(scope?.revision ? ['**Revision** ' + text(scope.revision)] : scope?.ref ? ['**Ref** ' + text(scope.ref)] : []),
    '**Coverage** ' + coverageDescription(), '',
    totalFiles + ' indexed files, ' + totalEdges + ' resolved imports, ' + circularClusters +
      ' cycle groups, and ' + dryViolationClusters + ' duplication clusters.', '',
    '## Highest downstream impact', '',
    ...(rows.length ? [
      '| File | Transitive dependents | Direct dependents | Max hops |',
      '| --- | ---: | ---: | ---: |', ...rows,
    ] : ['No downstream import chains were detected in the scanned files.']),
    '', 'Static dependency evidence. Runtime calls and dynamic imports can add dependencies.', '',
    '[AI Standards](https://www.aistandards.inc/)', '',
  ];
  saveReport(lines.join('\n'), 'md', 'text/markdown;charset=utf-8');
}

/* ---------------- PURE BROWSER GITHUB / GITLAB SCANNER ---------------- */

const IGNORED_SEGMENTS = new Set(['.git','node_modules','dist','build','out','target','.next','.venv','venv','__pycache__','coverage','vendor']);
const CODE_EXT_SET = new Set(['.ts','.tsx','.js','.jsx','.mjs','.cjs','.py','.rs','.go']);
const STYLE_EXT_SET = new Set(['.css','.scss','.sass','.less']);
const CONFIG_EXT_SET = new Set(['.json','.yml','.yaml','.toml','.sql','.sh']);
const DOC_EXT_SET = new Set(['.md','.mdx','.txt']);

function extOf(p) {
  const b = p.split('/').pop() || '';
  const i = b.lastIndexOf('.');
  return i >= 0 ? b.slice(i).toLowerCase() : '';
}

function dirOf(p) {
  const i = p.lastIndexOf('/');
  return i >= 0 ? p.slice(0, i) : '';
}

function normJoin(dir, rel) {
  const stack = dir ? dir.split('/') : [];
  for (const part of rel.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

function tryResolveBrowser(base, fileSet) {
  const exts = ['','.ts','.tsx','.js','.jsx','.mjs','.cjs','.py','.rs','.go','.css','.scss','.json','/index.ts','/index.tsx','/index.js','/index.jsx','/index.mjs','/__init__.py','/mod.rs'];
  for (const s of exts) {
    if (fileSet.has(base + s)) return base + s;
  }
  return null;
}

function isTestFileBrowser(rel) {
  const l = rel.toLowerCase();
  return l.includes('.test.') || l.includes('.spec.') || l.endsWith('_test.go') || l.startsWith('test/') || l.startsWith('tests/') || l.includes('/__tests__/') || l.includes('/examples/') || l.includes('/fixtures/');
}

function isEntryBrowser(rel) {
  const b = (rel.split('/').pop() || '').toLowerCase();
  const l = rel.toLowerCase();
  return /^(main|index|app|server|cli|mod|lib|page|layout|route|worker)\.(ts|tsx|js|jsx|mjs|py|rs|go)$/.test(b) || l.startsWith('scripts/') || l.startsWith('bin/') || l.startsWith('cmd/');
}

function parseImportsBrowser(rel, ext, content, fileSet) {
  const out = new Set();
  const dir = dirOf(rel);
  if (['.ts','.tsx','.js','.jsx','.mjs','.cjs'].includes(ext)) {
    const re1 = /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
    const re2 = /\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    const specs = [];
    let m;
    while ((m = re1.exec(content)) !== null) specs.push(m[1]);
    while ((m = re2.exec(content)) !== null) specs.push(m[1]);
    for (const raw of specs) {
      const sp = raw.split('?')[0];
      if (sp.startsWith('.')) {
        const base = normJoin(dir, sp);
        if (base.endsWith('.js') || base.endsWith('.mjs')) {
          const tsAlt = base.replace(/\.m?js$/, '.ts');
          if (fileSet.has(tsAlt)) { out.add(tsAlt); continue; }
        }
        const hit = tryResolveBrowser(base, fileSet);
        if (hit && hit !== rel) out.add(hit);
      } else if (sp.startsWith('@/') || sp.startsWith('~/')) {
        const sub = sp.slice(2);
        const hit = tryResolveBrowser('src/' + sub, fileSet) || tryResolveBrowser(sub, fileSet);
        if (hit && hit !== rel) out.add(hit);
      }
    }
  } else if (ext === '.py') {
    const re = /^\s*(?:from\s+([.\w]+)\s+import|import\s+([\w.]+))/gm;
    let m;
    while ((m = re.exec(content)) !== null) {
      const mod = (m[1] || m[2] || '').replace(/^\.+/, '').replace(/\./g, '/');
      if (!mod) continue;
      const hit = tryResolveBrowser(mod, fileSet) || tryResolveBrowser('src/' + mod, fileSet) || tryResolveBrowser(normJoin(dir, mod), fileSet);
      if (hit && hit !== rel) out.add(hit);
    }
  } else if (ext === '.rs') {
    const modRe = /^\s*(?:pub\s+)?mod\s+([a-zA-Z0-9_]+)\s*;/gm;
    const useRe = /^\s*(?:pub\s+)?use\s+crate::([a-zA-Z0-9_:]+)/gm;
    let m;
    while ((m = modRe.exec(content)) !== null) {
      const hit = tryResolveBrowser(normJoin(dir, m[1]), fileSet);
      if (hit && hit !== rel) out.add(hit);
    }
    const crateRoot = rel.includes('/src/') ? rel.slice(0, rel.indexOf('/src/') + 4) : 'src';
    while ((m = useRe.exec(content)) !== null) {
      const segs = m[1].split('::');
      for (let k = Math.min(3, segs.length); k >= 1; k--) {
        const hit = tryResolveBrowser(crateRoot + '/' + segs.slice(0, k).join('/'), fileSet);
        if (hit && hit !== rel) { out.add(hit); break; }
      }
    }
  }
  return [...out];
}

function simpleHash(str) {
  let h1 = 0xdeadbeef ^ str.length, h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

function buildReportInBrowser(filesWithText, allRelPaths, repoLabel, coverage) {
  const fileSet = new Set(allRelPaths);
  const adj = new Map();
  const rev = new Map();
  const locMap = new Map();
  const contentMap = new Map();

  for (const p of allRelPaths) { adj.set(p, []); rev.set(p, []); }
  for (const f of filesWithText) {
    contentMap.set(f.rel, f.content);
    locMap.set(f.rel, f.content.split('\n').length);
    const ext = extOf(f.rel);
    if (CODE_EXT_SET.has(ext)) {
      const imps = parseImportsBrowser(f.rel, ext, f.content, fileSet);
      adj.set(f.rel, imps);
      for (const t of imps) {
        if (!rev.has(t)) rev.set(t, []);
        rev.get(t).push(f.rel);
      }
    }
  }

  const runtimeTotal = Math.max(1, allRelPaths.filter(p => CODE_EXT_SET.has(extOf(p)) && !isTestFileBrowser(p)).length);
  const edges = [];
  for (const [s, arr] of adj.entries()) for (const t of arr) edges.push({ from: s, to: t });

  const nodes = [];
  for (const rel of allRelPaths) {
    const ext = extOf(rel);
    const hopMap = new Map();
    const q = (rev.get(rel) || []).map(p => ({ path: p, hop: 1 }));
    while (q.length) {
      const { path: curr, hop } = q.shift();
      if (hopMap.has(curr) || curr === rel) continue;
      hopMap.set(curr, hop);
      for (const nxt of rev.get(curr) || []) if (!hopMap.has(nxt)) q.push({ path: nxt, hop: hop + 1 });
    }
    const impactedFiles = [...hopMap.keys()].sort();
    const runtimeImpacted = impactedFiles.filter(p => !isTestFileBrowser(p));
    const blastHops = runtimeImpacted.map(p => ({ path: p, hop: hopMap.get(p) || 1 }));
    const maxBlastDepth = blastHops.reduce((m, x) => Math.max(m, x.hop), 0);
    const inDegree = (rev.get(rel) || []).length;
    const outDegree = (adj.get(rel) || []).length;
    const blastCount = runtimeImpacted.length;
    const blastRadiusPct = Math.min(100, Math.round((blastCount / runtimeTotal) * 1000) / 10);

    const lower = rel.toLowerCase();
    let domain = 'Core Logic & State';
    if (/(auth|security|token|jwt|session|crypto|permission|guard|rbac|acl|secret)/.test(lower)) domain = 'Auth & Security';
    else if (/(db|database|schema|migration|prisma|drizzle|sql|store|model|entity|repo)/.test(lower)) domain = 'Data & Schema';
    else if (/(route|router|api|gateway|server|endpoint|controller|handler|middleware|rpc)/.test(lower)) domain = 'Routing & API';
    else if (/(css|scss|theme|style|icon|ui|component|view|modal|banner|badge|button|layout)/.test(lower)) domain = 'UI & Cosmetics';
    else if (/(config|env|docker|compose|package\.json|cargo\.toml|pyproject|vite|tsconfig|workflow)/.test(lower)) domain = 'Build & Config';
    else if (isTestFileBrowser(rel) || DOC_EXT_SET.has(ext)) domain = 'Tests & Docs';

    let tier = 'structural';
    const baseName = rel.split('/').pop() || '';
    if (isTestFileBrowser(rel) || DOC_EXT_SET.has(ext)) tier = 'non_critical';
    else if (STYLE_EXT_SET.has(ext) || (blastCount === 0 && inDegree === 0 && /\b(components?|views?|ui|icons?|styles?|themes?)\b/.test(lower))) tier = 'cosmetic';
    else if (/^(package\.json|cargo\.toml|go\.mod|pyproject\.toml|docker-compose\.ya?ml|dockerfile)$/i.test(baseName) || blastRadiusPct >= 15 || blastCount >= 5 || (/(auth|security|schema|migration|database|db|router|gateway|kernel|engine|contract|config)/.test(lower) && (inDegree >= 1 || outDegree >= 2 || isEntryBrowser(rel))) || (isEntryBrowser(rel) && outDegree >= 3)) tier = 'critical';
    else if (CONFIG_EXT_SET.has(ext) && inDegree === 0) tier = 'non_critical';

    const isOrphan = CODE_EXT_SET.has(ext) && !isTestFileBrowser(rel) && !isEntryBrowser(rel) && inDegree === 0;
    const riskScore = Math.min(100, Math.round(blastRadiusPct * 0.65 + Math.min(20, inDegree * 4) + (tier === 'critical' ? 15 : 0)));

    nodes.push({
      path: rel, ext: ext || 'file', lines: locMap.get(rel) || 0, tier, domain,
      inDegree, outDegree, blastCount, blastRadiusPct, riskScore, churn: 0,
      isEntrypoint: isEntryBrowser(rel), isOrphan,
      imports: adj.get(rel) || [], directImporters: rev.get(rel) || [],
      impactedFiles, blastHops, maxBlastDepth
    });
  }
  nodes.sort((a, b) => b.riskScore - a.riskScore || b.blastCount - a.blastCount);

  let idx = 0; const indices = new Map(), low = new Map(), onSt = new Set(), st = [], cycles = [];
  function scc(v) {
    indices.set(v, idx); low.set(v, idx); idx++; st.push(v); onSt.add(v);
    for (const w of adj.get(v) || []) {
      if (!indices.has(w)) { scc(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (onSt.has(w)) low.set(v, Math.min(low.get(v), indices.get(w)));
    }
    if (low.get(v) === indices.get(v)) {
      const comp = []; let w;
      do { w = st.pop(); onSt.delete(w); comp.push(w); } while (w !== v);
      if (comp.length > 1) cycles.push(comp.reverse());
    }
  }
  for (const p of allRelPaths.filter(x => CODE_EXT_SET.has(extOf(x)))) if (!indices.has(p)) scc(p);

  const chunkMap = new Map();
  for (const [rel, content] of contentMap.entries()) {
    if (!CODE_EXT_SET.has(extOf(rel)) || isTestFileBrowser(rel)) continue;
    const norm = [];
    content.split('\n').forEach((ln, i) => {
      const t = ln.replace(/\/\/.*$/, '').replace(/#.*$/, '').trim();
      if (t.length >= 12 && !/^(import |export |use |from )/.test(t) && t !== '{' && t !== '}' && t !== '};') {
        norm.push({ lineNo: i + 1, text: t.replace(/\s+/g, ' ') });
      }
    });
    const seen = new Set();
    for (let i = 0; i <= norm.length - 8; i++) {
      const sl = norm.slice(i, i + 8);
      const txt = sl.map(x => x.text).join('\n');
      if (txt.length < 160) continue;
      const h = simpleHash(txt);
      if (seen.has(h)) continue; seen.add(h);
      if (!chunkMap.has(h)) chunkMap.set(h, []);
      chunkMap.get(h).push({ file: rel, startLine: sl[0].lineNo, endLine: sl[7].lineNo, preview: sl.slice(0, 3).map(x => x.text).join(' | ').slice(0, 140) });
    }
  }
  const pairMap = new Map();
  for (const occ of chunkMap.values()) {
    const uniq = [...new Map(occ.map(o => [o.file, o])).values()];
    if (uniq.length < 2 || uniq.length > 10) continue;
    const k = uniq.map(d => d.file).sort().join(' <-> ');
    if (!pairMap.has(k)) pairMap.set(k, { files: uniq.map(d => ({ file: d.file, lines: 'L' + d.startLine + '-L' + d.endLine })), sharedBlocks: 1, sample: uniq[0].preview });
    else pairMap.get(k).sharedBlocks++;
  }
  const dryClusters = [...pairMap.values()].sort((a, b) => b.sharedBlocks - a.sharedBlocks).slice(0, 25);

  const ribs = ['Auth & Security','Data & Schema','Routing & API','Core Logic & State','Build & Config','UI & Cosmetics'];
  const fishbone = ribs.map(rib => ({
    rib,
    topFiles: nodes.filter(n => n.domain === rib && n.tier !== 'non_critical').slice(0, 5).map(n => ({
      path: n.path, tier: n.tier, blastCount: n.blastCount, blastRadiusPct: n.blastRadiusPct, riskScore: n.riskScore
    }))
  }));

  return {
    scannedAt: new Date().toISOString(),
    repo: repoLabel,
    coverage: { ...coverage, sourceRead: filesWithText.length },
    summary: {
      totalFiles: nodes.length, totalEdges: edges.length, runtimeCodeFiles: runtimeTotal,
      circularClusters: cycles.length, dryViolationClusters: dryClusters.length,
      tierCounts: {
        critical: nodes.filter(n => n.tier === 'critical').length,
        structural: nodes.filter(n => n.tier === 'structural').length,
        cosmetic: nodes.filter(n => n.tier === 'cosmetic').length,
        non_critical: nodes.filter(n => n.tier === 'non_critical').length,
        orphans: nodes.filter(n => n.isOrphan).length
      }
    },
    fishbone, cycles, dryClusters, nodes, edges
  };
}

async function scanViaBrowserCors(rawUrl) {
  const ghMatch = rawUrl.match(/^https?:\/\/github\.com\/([^\/]+)\/([^\/?#]+?)(?:\.git)?(?:\/.*)?$/i);
  const glMatch = rawUrl.match(/^https?:\/\/gitlab\.com\/(.+?)(?:\.git)?(?:\/-\/.*)?\/?$/i);

  if (ghMatch) {
    const owner = ghMatch[1], repo = ghMatch[2];
    setScanPhase(1, 18, 'Querying GitHub repository metadata (' + owner + '/' + repo + ')...');
    const metaRes = await fetch('https://api.github.com/repos/' + owner + '/' + repo);
    if (!metaRes.ok) throw new Error('GitHub API returned HTTP ' + metaRes.status + '. For private repos or rate limits, start the local engine: node scripts/serve.mjs');
    const meta = await metaRes.json();
    const branch = meta.default_branch || 'main';

    const apiRoot = 'https://api.github.com/repos/' + owner + '/' + repo;
    const headRes = await fetch(apiRoot + '/commits/' + encodeURIComponent(branch));
    if (!headRes.ok) throw new Error('Could not resolve ' + branch + ' (HTTP ' + headRes.status + ').');
    const head = await headRes.json();
    const revision = head.sha;
    const treeSha = head.commit?.tree?.sha;
    if (!revision || !treeSha) throw new Error('GitHub did not return a revision and file tree for ' + branch + '.');

    setScanPhase(1, 28, 'Reading the file tree for ' + revision.slice(0, 8) + '…');
    const treeRes = await fetch(apiRoot + '/git/trees/' + encodeURIComponent(treeSha) + '?recursive=1');
    if (!treeRes.ok) throw new Error('Failed to read GitHub tree (HTTP ' + treeRes.status + ')');
    const treeJson = await treeRes.json();

    const blobs = (treeJson.tree || []).filter(item => {
      if (item.type !== 'blob') return false;
      const parts = item.path.split('/');
      return !parts.some(seg => IGNORED_SEGMENTS.has(seg));
    });
    const allPaths = blobs.map(b => b.path);
    const sourceBlobs = blobs.filter(b => CODE_EXT_SET.has(extOf(b.path)));
    const codeBlobs = sourceBlobs.filter(b => (b.size || 0) < 400000).slice(0, 180);

    const fetched = [];
    const BATCH = 15;
    for (let i = 0; i < codeBlobs.length; i += BATCH) {
      const doneCount = Math.min(codeBlobs.length, i + BATCH);
      const pct = 30 + Math.round((doneCount / Math.max(1, codeBlobs.length)) * 48);
      setScanPhase(2, pct, 'Reading source files (' + doneCount + ' / ' + codeBlobs.length + ')…');
      const slice = codeBlobs.slice(i, i + BATCH);
      const resArr = await Promise.allSettled(slice.map(async b => {
        const path = b.path.split('/').map(encodeURIComponent).join('/');
        const r = await fetch('https://raw.githubusercontent.com/' + owner + '/' + repo + '/' + encodeURIComponent(revision) + '/' + path);
        return r.ok ? { rel: b.path, content: await r.text() } : null;
      }));
      for (const item of resArr) if (item.status === 'fulfilled' && item.value) fetched.push(item.value);
    }
    if (codeBlobs.length && !fetched.length) throw new Error('GitHub returned a tree, but none of the requested source files could be read.');
    setScanPhase(3, 88, 'Resolving imports and downstream dependents…');
    await new Promise(r => setTimeout(r, 60));
    return buildReportInBrowser(fetched, allPaths, owner + '/' + repo, {
      provider: 'GitHub', ref: branch, revision, sourceEligible: sourceBlobs.length, treeIncomplete: Boolean(treeJson.truncated),
    });
  }

  if (glMatch) {
    const projPath = glMatch[1];
    const enc = encodeURIComponent(projPath);
    setScanPhase(1, 18, 'Querying GitLab project (' + projPath + ')...');
    const metaRes = await fetch('https://gitlab.com/api/v4/projects/' + enc);
    if (!metaRes.ok) throw new Error('GitLab API returned HTTP ' + metaRes.status + '. For private GitLab repos, start: node scripts/serve.mjs');
    const meta = await metaRes.json();
    const branch = meta.default_branch || 'main';

    let page = 1;
    const allBlobs = [];
    while (page <= 5) {
      setScanPhase(1, 20 + page * 3, 'Fetching GitLab tree page ' + page + '...');
      const tr = await fetch('https://gitlab.com/api/v4/projects/' + enc + '/repository/tree?recursive=true&per_page=100&page=' + page + '&ref=' + encodeURIComponent(branch));
      if (!tr.ok) throw new Error('Could not read the GitLab file tree (HTTP ' + tr.status + ').');
      const items = await tr.json();
      if (!items.length) break;
      allBlobs.push(...items.filter(x => x.type === 'blob' && !x.path.split('/').some(s => IGNORED_SEGMENTS.has(s))));
      if (items.length < 100) break;
      page++;
    }
    const allPaths = allBlobs.map(b => b.path);
    const sourceBlobs = allBlobs.filter(b => CODE_EXT_SET.has(extOf(b.path)));
    const codeBlobs = sourceBlobs.slice(0, 160);
    const fetched = [];
    const BATCH = 12;
    for (let i = 0; i < codeBlobs.length; i += BATCH) {
      const doneCount = Math.min(codeBlobs.length, i + BATCH);
      const pct = 35 + Math.round((doneCount / Math.max(1, codeBlobs.length)) * 45);
      setScanPhase(2, pct, 'Streaming GitLab source files (' + doneCount + ' / ' + codeBlobs.length + ')...');
      const slice = codeBlobs.slice(i, i + BATCH);
      const resArr = await Promise.allSettled(slice.map(async b => {
        const r = await fetch('https://gitlab.com/api/v4/projects/' + enc + '/repository/files/' + encodeURIComponent(b.path) + '/raw?ref=' + encodeURIComponent(branch));
        return r.ok ? { rel: b.path, content: await r.text() } : null;
      }));
      for (const item of resArr) if (item.status === 'fulfilled' && item.value) fetched.push(item.value);
    }
    if (codeBlobs.length && !fetched.length) throw new Error('GitLab returned a tree, but none of the requested source files could be read.');
    setScanPhase(3, 88, 'Resolving imports and downstream dependents…');
    await new Promise(r => setTimeout(r, 60));
    return buildReportInBrowser(fetched, allPaths, projPath, {
      provider: 'GitLab', ref: branch, sourceEligible: sourceBlobs.length, treeIncomplete: page > 5,
    });
  }

  throw new Error(
    'Direct Browser Mode supports public https://github.com/... and https://gitlab.com/... URLs.\n\n' +
    'To scan private repos, Bitbucket, Gitea, SSH URLs, or local folders, run the local engine:\n' +
    '  node scripts/serve.mjs\n' +
    'and open http://127.0.0.1:7788'
  );
}

async function handleUrlSubmit(ev) {
  ev.preventDefault();
  const input = document.getElementById('repo-url-input');
  const target = input.value.trim();
  if (!target) { input.focus(); return; }

  openScanModal(target);
  await detectLocalEngine();

  try {
    if (localEngineBase) {
      setScanPhase(2, 46, 'Cloning & analyzing via Local Git Engine (' + localEngineBase + ')...');
      try {
        const res = await fetch(localEngineBase + '/api/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || ('Scan failed with HTTP ' + res.status));
        setScanPhase(3, 92, 'Synthesizing multi-hop blast shockwaves...');
        loadNewReport(data.report);
        return;
      } catch (localErr) {
        if (/^https?:\/\/(github|gitlab)\.com\//i.test(target)) {
          setScanPhase(1, 20, 'Switching to Direct Browser API Scanner...');
          const report = await scanViaBrowserCors(target);
          loadNewReport(report);
          return;
        }
        throw localErr;
      }
    } else {
      const report = await scanViaBrowserCors(target);
      loadNewReport(report);
    }
  } catch (err) {
    failScanModal(err && err.message ? err.message : String(err));
  }
}

/* ---------------- HUD RENDERING ---------------- */

function switchTab(id, btn) {
  const active = btn || document.getElementById('tab-btn-' + id);
  document.querySelectorAll('.tab-btn').forEach(button => {
    button.classList.toggle('active', button === active);
    button.setAttribute('aria-pressed', String(button === active));
  });
  document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.id === 'view-' + id));
}

function jumpToShockwave(path) {
  switchTab('blast', null);
  inspectFile(path);
  document.getElementById('tab-btn-blast').focus();
}

function toggleFullscreen(id) {
  const stage = document.getElementById(id);
  const expanded = stage.classList.toggle('fullscreen');
  const button = stage.querySelector('[data-expand]');
  button.setAttribute('aria-pressed', String(expanded));
  button.textContent = expanded ? 'Exit expanded view' : 'Expand';
}

function initHudHeader() {
  document.getElementById('hud-repo-title').textContent = REPORT.repo;
  const { totalFiles, totalEdges, circularClusters, tierCounts } = REPORT.summary;
  const scanned = new Date(REPORT.scannedAt);
  const scanDate = Number.isNaN(scanned.getTime()) ? '' : 'Scanned ' + scanned.toLocaleDateString('en', { dateStyle: 'medium' });
  const context = [REPORT.coverage?.ref, REPORT.coverage?.revision?.slice(0, 8), scanDate].filter(Boolean);
  document.getElementById('hud-repo-sub').textContent = context.join(' · ');
  document.getElementById('source-coverage').textContent = coverageDescription();
  const metrics = [['Indexed files', totalFiles], ['Resolved imports', totalEdges], ['Critical files', tierCounts.critical], ['Cycle groups', circularClusters]];
  document.getElementById('hud-gauges').innerHTML = metrics.map(([label, value]) =>
    '<div class="gauge-card"><span class="gauge-val">' + esc(value) + '</span><span class="gauge-label">' + label + '</span></div>'
  ).join('');
}

function applyStageTransform(key) {
  const st = stages[key];
  if (st.groupEl) {
    st.groupEl.setAttribute('transform', 'translate(' + st.tx + ',' + st.ty + ') scale(' + st.scale + ')');
  }
}

function zoomStage(key, factor) {
  const st = stages[key];
  const scale = Math.max(0.35, Math.min(2.8, st.scale * factor));
  const box = st.groupEl?.ownerSVGElement?.viewBox.baseVal;
  if (box) {
    const ratio = scale / st.scale;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    st.tx = x + (st.tx - x) * ratio;
    st.ty = y + (st.ty - y) * ratio;
  }
  st.scale = scale;
  applyStageTransform(key);
}

function resetStage(key) {
  const st = stages[key];
  st.scale = 1;
  st.tx = 0;
  st.ty = 0;
  applyStageTransform(key);
}

function bindPanZoom(stageId, key) {
  const stage = document.getElementById(stageId);
  const state = stages[key];
  stage.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button, [data-file]')) return;
    const matrix = state.groupEl?.ownerSVGElement?.getScreenCTM();
    state.unitsPerPixel = matrix && matrix.a ? 1 / matrix.a : 1;
    state.dragging = true;
    state.sx = event.clientX * state.unitsPerPixel - state.tx;
    state.sy = event.clientY * state.unitsPerPixel - state.ty;
    stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener('pointermove', event => {
    if (!state.dragging) return;
    state.tx = event.clientX * state.unitsPerPixel - state.sx;
    state.ty = event.clientY * state.unitsPerPixel - state.sy;
    applyStageTransform(key);
  });
  stage.addEventListener('lostpointercapture', () => { state.dragging = false; });
  stage.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoomStage(key, event.deltaY < 0 ? 1.09 : 0.91);
  }, { passive: false });
}

function clearFlowFocus() {
  flowFocusPath = null;
  renderFlowchart();
}

function selectFlowNode(path) {
  flowFocusPath = path || null;
  renderFlowchart();
}

function renderFlowchart() {
  const lanes = [
    { name: 'Entry points', accepts: node => node.isEntrypoint && node.domain !== 'Data & Schema' },
    { name: 'Routes & API', accepts: node => node.domain === 'Routing & API' },
    { name: 'Data & configuration', accepts: node => ['Data & Schema', 'Build & Config'].includes(node.domain) },
    { name: 'Core & security', accepts: node => node.tier === 'critical' || node.domain === 'Auth & Security' },
    { name: 'Services & interface', accepts: () => true },
  ].map(lane => ({ ...lane, nodes: [] }));

  const connected = REPORT.nodes.filter(node => node.inDegree + node.outDegree > 0 || node.tier === 'critical');
  for (const node of connected.slice(0, 45)) {
    const lane = lanes.find(candidate => candidate.nodes.length < 9 && candidate.accepts(node));
    lane?.nodes.push(node);
  }

  const columns = [lanes[0], lanes[1], lanes[4], lanes[3], lanes[2]].filter(lane => lane.nodes.length);
  const nodeWidth = 188;
  const nodeHeight = 50;
  const width = Math.max(320, columns.length * 230 + 18);
  const rows = Math.max(0, ...columns.map(lane => lane.nodes.length));
  const height = Math.max(212, rows * 63 + 76);
  document.getElementById('flow-stage').style.setProperty('--graph-rows', rows);
  const positions = new Map();
  const laneMarkup = columns.map((lane, column) => {
    const x = 28 + column * 230;
    lane.nodes.forEach((node, row) => positions.set(node.path, { node, x, y: 56 + row * 63 }));
    return '<rect x="' + (x - 10) + '" y="12" width="' + (nodeWidth + 20) + '" height="' + (height - 24) +
      '" rx="9" fill="#101b2a" stroke="#29415a"/><text x="' + x + '" y="39" fill="#bacde7" font-size="13" font-weight="700">' + lane.name + '</text>';
  }).join('');

  const focus = positions.get(flowFocusPath)?.node;
  const imports = new Set(focus?.imports || []);
  const dependents = new Set(focus?.impactedFiles || []);
  const lines = REPORT.edges.map(edge => {
    const a = positions.get(edge.from);
    const b = positions.get(edge.to);
    if (!a || !b) return '';
    const outgoing = edge.from === focus?.path && imports.has(edge.to);
    const incoming = dependents.has(edge.from) && (edge.to === focus?.path || dependents.has(edge.to));
    const color = outgoing ? '#35f5c5' : incoming ? '#ff9ba7' : '#7192ad';
    const right = a.x <= b.x;
    const x1 = right ? a.x + nodeWidth : a.x;
    const x2 = right ? b.x : b.x + nodeWidth;
    const y1 = a.y + nodeHeight / 2;
    const y2 = b.y + nodeHeight / 2;
    const bend = Math.max(56, Math.abs(x2 - x1) / 2) * (right ? 1 : -1);
    return '<path d="M ' + x1 + ' ' + y1 + ' C ' + (x1 + bend) + ' ' + y1 + ', ' + (x2 - bend) + ' ' + y2 +
      ', ' + x2 + ' ' + y2 + '" fill="none" stroke="' + color + '" stroke-width="' + (outgoing || incoming ? 2.4 : 1.3) +
      '" opacity="' + (focus && !outgoing && !incoming ? '.22' : '1') + '"/>';
  }).join('');

  const nodes = [...positions.values()].map(({ node, x, y }) => {
    const selected = node.path === focus?.path;
    const affected = dependents.has(node.path);
    const imported = imports.has(node.path);
    const border = selected || imported ? '#35f5c5' : affected ? '#ff9ba7' : '#3d5571';
    const fill = selected ? '#173b3d' : affected ? '#392333' : '#192b3e';
    const color = { critical: '#ff9ba7', structural: '#ffc881', cosmetic: '#76d8ef' }[node.tier] || '#9eacc2';
    const filename = node.path.split('/').at(-1);
    const label = filename.length > 19 ? filename.slice(0, 16) + '…' : filename;
    return '<g class="node-group" role="button" tabindex="0" data-file="' + esc(node.path) +
      '" aria-label="' + esc(node.path) + '" aria-pressed="' + selected +
      '" opacity="' + (focus && !selected && !affected && !imported ? '.42' : '1') + '"><title>' + esc(node.path) + '</title>' +
      '<rect class="node-card" x="' + x + '" y="' + y + '" width="' + nodeWidth + '" height="' + nodeHeight +
      '" rx="6" fill="' + fill + '" stroke="' + border + '" stroke-width="' + (selected ? 2 : 1.2) + '"/>' +
      '<circle cx="' + (x + 13) + '" cy="' + (y + 17) + '" r="3.8" fill="' + color + '"/>' +
      '<text x="' + (x + 22) + '" y="' + (y + 22) + '" fill="#f4f8ff" font-size="13" font-weight="650" font-family="ui-monospace, monospace">' + esc(label) + '</text>' +
      '<text x="' + (x + 13) + '" y="' + (y + 40) + '" fill="#b7c6dc" font-size="11">' + node.blastCount + ' affected · ' + node.blastRadiusPct + '%</text></g>';
  }).join('');

  document.getElementById('flow-svg-mount').innerHTML = positions.size
    ? '<svg aria-label="Repository dependency graph" preserveAspectRatio="xMidYMin meet" viewBox="0 0 ' + width + ' ' + height + '">' +
      '<g id="flow-pan-group">' + laneMarkup + lines + nodes + '</g></svg>'
    : '<p class="graph-empty">No connected files in this report.</p>';
  stages.flow.groupEl = document.getElementById('flow-pan-group');
  applyStageTransform('flow');

  const select = document.getElementById('flow-file-select');
  select.innerHTML = '<option value="">Select a file</option>' + [...positions.keys()].map(path =>
    '<option value="' + esc(path) + '">' + esc(path) + '</option>'
  ).join('');
  select.value = focus?.path || '';
  select.disabled = !positions.size;
  const card = document.getElementById('flow-hud-card');
  if (!focus) {
    const priorities = highestImpact();
    card.innerHTML = priorities.length
      ? '<h3>Highest downstream impact</h3><ul class="shortlist">' + priorities.map(node =>
        '<li><button type="button" data-impact-file="' + esc(node.path) + '"><span class="mono">' + esc(node.path) +
        '</span><strong>' + node.blastCount + ' <span class="sr-only">dependents</span></strong></button></li>'
      ).join('') + '</ul><p class="panel-caption">Ranked by transitive dependents in this scan.</p>'
      : '<p class="sub-meta">No downstream import chains detected. Open Blast radius to inspect indexed files.</p>';
    return;
  }

  card.innerHTML = '<h3>' + esc(focus.path) + '</h3><p class="sub-meta">' + esc(focus.domain) + '</p>' +
    '<dl><dt>Files affected</dt><dd>' + focus.blastCount + ' (' + focus.blastRadiusPct + '%)</dd>' +
    '<dt>Direct imports</dt><dd>' + focus.imports.length + '</dd></dl>' +
    '<p class="sub-meta"><span style="color:var(--emerald)">Mint</span> marks imports. <span style="color:var(--critical)">Rose</span> marks dependents.</p>' +
    '<button class="tool-btn" type="button" id="open-file-impact">Inspect blast radius →</button>';
  document.getElementById('open-file-impact').addEventListener('click', () => jumpToShockwave(focus.path));
}

function renderFishbone() {
  const W = 1520, H = 660, spineY = 330;
  let inner = '';

  inner += '<line x1="80" y1="' + spineY + '" x2="1210" y2="' + spineY + '" stroke="url(#spineGrad)" stroke-width="5" filter="url(#fishGlow)"/>';
  inner += '<line class="wire-animated" x1="80" y1="' + spineY + '" x2="1210" y2="' + spineY + '" stroke="#ffffff" stroke-width="1.6" opacity="0.65"/>';

  inner += '<polygon points="1220,270 1445,270 1475,330 1445,390 1220,390 1195,330" fill="rgba(45,10,22,0.92)" stroke="#ff2e63" stroke-width="3" filter="url(#fishGlow)"/>';
  inner += '<text x="1235" y="316" fill="#ff8fa3" font-size="11" font-weight="800" font-family="ui-monospace, monospace" letter-spacing="1.8">CRITICAL EFFECT</text>';
  inner += '<text x="1235" y="340" fill="#ffffff" font-size="16" font-weight="800" font-family="ui-monospace, monospace">SYSTEM OUTAGE</text>';
  inner += '<text x="1235" y="360" fill="#fda4af" font-size="10.5" font-family="ui-monospace, monospace">BLAST CASCADE CORE</text>';

  const anchors = [
    { spineX: 350, tipX: 200, tipY: 66, top: true },
    { spineX: 730, tipX: 580, tipY: 66, top: true },
    { spineX: 1110, tipX: 960, tipY: 66, top: true },
    { spineX: 350, tipX: 200, tipY: 594, top: false },
    { spineX: 730, tipX: 580, tipY: 594, top: false },
    { spineX: 1110, tipX: 960, tipY: 594, top: false }
  ];

  REPORT.fishbone.forEach((ribObj, idx) => {
    const a = anchors[idx];
    if (!a) return;
    inner += '<line x1="' + a.tipX + '" y1="' + a.tipY + '" x2="' + a.spineX + '" y2="' + spineY + '" stroke="rgba(0, 210, 255, 0.45)" stroke-width="2.6"/>';
    inner += '<circle cx="' + a.spineX + '" cy="' + spineY + '" r="6" fill="#ff2e63"/>';

    const capY = a.top ? a.tipY - 34 : a.tipY + 10;
    inner += '<rect x="' + (a.tipX - 60) + '" y="' + capY + '" width="230" height="30" rx="8" fill="rgba(12, 20, 38, 0.95)" stroke="#00d2ff" stroke-width="1.6"/>';
    inner += '<text x="' + (a.tipX - 46) + '" y="' + (capY + 19) + '" fill="#00f5a0" font-size="11.5" font-weight="800" font-family="ui-monospace, monospace" letter-spacing="0.8">' + esc(ribObj.rib.toUpperCase()) + '</text>';

    const files = ribObj.topFiles.slice(0, 4);
    if (files.length === 0) {
      const ey = a.top ? a.tipY + 75 : a.tipY - 70;
      inner += '<text x="' + (a.tipX + 10) + '" y="' + ey + '" fill="#64748b" font-size="11" font-family="ui-monospace, monospace">No high-risk runtime nodes</text>';
    }
    files.forEach((f, fIdx) => {
      const t = 0.21 + fIdx * 0.21;
      const jx = a.tipX + (a.spineX - a.tipX) * t;
      const jy = a.tipY + (spineY - a.tipY) * t;
      const col = tierColor(f.tier);
      const shortP = f.path.length > 26 ? '..' + f.path.slice(-24) : f.path;

      inner += '<g class="node-group" role="button" tabindex="0" aria-label="' + esc(f.path) + '" data-file="' + esc(f.path) + '">';
      inner += '<line x1="' + (jx - 195) + '" y1="' + jy + '" x2="' + jx + '" y2="' + jy + '" stroke="' + col + '" stroke-width="1.8"/>';
      inner += '<circle cx="' + jx + '" cy="' + jy + '" r="4.5" fill="' + col + '"/>';
      inner += '<rect x="' + (jx - 200) + '" y="' + (jy - 24) + '" width="190" height="21" rx="5" fill="rgba(10,15,28,0.88)" stroke="rgba(255,255,255,0.1)"/>';
      inner += '<text x="' + (jx - 193) + '" y="' + (jy - 10) + '" fill="#eef2ff" font-size="10.5" font-family="ui-monospace, monospace">' + esc(shortP) + ' <tspan fill="' + col + '" font-weight="700">' + f.blastRadiusPct + '%</tspan></text>';
      inner += '</g>';
    });
  });

  const svg =
    '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="100%">' +
      '<defs>' +
        '<linearGradient id="spineGrad" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="#00d2ff"/><stop offset="55%" stop-color="#ffb800"/><stop offset="100%" stop-color="#ff2e63"/></linearGradient>' +
        '<filter id="fishGlow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>' +
      '</defs>' +
      '<g id="fish-pan-group">' + inner + '</g>' +
    '</svg>';

  document.getElementById('fish-svg-mount').innerHTML = svg;
  stages.fish.groupEl = document.getElementById('fish-pan-group');
  applyStageTransform('fish');
}

function setTierFilter(tier, btn) {
  currentTierFilter = tier;
  document.querySelectorAll('.pill-btn').forEach(button => {
    button.classList.toggle('active', button === btn);
    button.setAttribute('aria-pressed', String(button === btn));
  });
  renderTable();
}

function renderRadarSvg(node) {
  const cx = 180, cy = 135;
  const radii = [38, 76, 114];
  const hops = node.blastHops || [];

  let dots = '';
  hops.slice(0, 36).forEach((h, idx) => {
    const ringIdx = Math.min(2, (h.hop || 1) - 1);
    const r = radii[ringIdx];
    const angle = (idx * 137.5 * Math.PI) / 180;
    const dx = (cx + r * Math.cos(angle)).toFixed(1);
    const dy = (cy + r * Math.sin(angle)).toFixed(1);
    const col = ringIdx === 0 ? '#ff2e63' : (ringIdx === 1 ? '#ffb800' : '#00d2ff');
    dots += '<line x1="' + cx + '" y1="' + cy + '" x2="' + dx + '" y2="' + dy + '" stroke="' + col + '" stroke-width="0.7" opacity="0.28"/>';
    dots += '<circle cx="' + dx + '" cy="' + dy + '" r="4" fill="' + col + '"><title>Hop ' + h.hop + ': ' + esc(h.path) + '</title></circle>';
  });

  return '<svg viewBox="0 0 360 270" width="100%" height="235">' +
    '<circle cx="' + cx + '" cy="' + cy + '" r="114" fill="none" stroke="rgba(0,210,255,0.22)" stroke-dasharray="4 4"/>' +
    '<circle cx="' + cx + '" cy="' + cy + '" r="76" fill="none" stroke="rgba(255,184,0,0.28)" stroke-dasharray="4 4"/>' +
    '<circle cx="' + cx + '" cy="' + cy + '" r="38" fill="none" stroke="rgba(255,46,99,0.4)"/>' +
    '<g class="radar-sweep"><path d="M ' + cx + ' ' + cy + ' L ' + cx + ' 21 A 114 114 0 0 1 265 60 Z" fill="rgba(255,46,99,0.11)"/></g>' +
    dots +
    '<circle cx="' + cx + '" cy="' + cy + '" r="9" fill="#ffffff"/>' +
    '<circle cx="' + cx + '" cy="' + cy + '" r="15" fill="none" stroke="#ff2e63" stroke-width="2"/>' +
    '<text x="12" y="22" fill="#ff2e63" font-size="9.5" font-family="ui-monospace, monospace">RING 1: DIRECT HOP-1</text>' +
    '<text x="12" y="36" fill="#ffb800" font-size="9.5" font-family="ui-monospace, monospace">RING 2: HOP-2 CASCADE</text>' +
    '<text x="12" y="50" fill="#00d2ff" font-size="9.5" font-family="ui-monospace, monospace">RING 3: DEEP DOMINOES</text>' +
  '</svg>';
}

function inspectFile(path) {
  selectedPath = path;
  const n = REPORT.nodes.find(x => x.path === path);
  if (!n) return;

  const hops = (n.blastHops && n.blastHops.length)
    ? [...n.blastHops].sort((a, b) => a.hop - b.hop)
    : n.impactedFiles.map(p => ({ path: p, hop: 1 }));

  const hopHtml = hops.length
    ? hops.map(h => {
        const col = h.hop === 1 ? '#ff2e63' : (h.hop === 2 ? '#ffb800' : '#00d2ff');
        return '<div class="hop-row"><span class="mono">' + esc(h.path) + '</span><span class="hop-tag" style="color:' + col + ';border:1px solid ' + col + '">HOP ' + h.hop + '</span></div>';
      }).join('')
    : '<div class="sub-meta" style="padding:6px 0">No downstream files in the static dependency graph.</div>';

  const impHtml = n.imports.length
    ? n.imports.map(p => '<div class="hop-row"><span class="mono">' + esc(p) + '</span><span class="hop-tag" style="color:#00f5a0;border:1px solid rgba(0,245,160,0.4)">IMPORT</span></div>').join('')
    : '<div class="sub-meta" style="padding:6px 0">0 local module imports (leaf substrate).</div>';

  document.getElementById('shockwave-inspector').innerHTML =
    '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
      '<span class="tier-badge tier-' + esc(n.tier) + '">' + esc(n.tier.replace('_', '-')) + '</span>' +
      '<span class="sub-meta">RISK SCORE: <strong style="color:#fff">' + n.riskScore + '/100</strong></span>' +
    '</div>' +
    '<h3 class="mono" style="margin:10px 0 4px;font-size:14.5px;color:#fff">' + esc(n.path) + '</h3>' +
    '<div class="sub-meta">' + esc(n.domain) + '  //  ' + n.lines + ' LOC  //  ' + n.churn + ' RECENT COMMITS</div>' +
    '<div class="radar-stage">' + renderRadarSvg(n) + '</div>' +
    '<div style="font-family:var(--mono);font-size:11px;color:var(--critical);font-weight:700">DEPENDENT FILES · ' + n.blastCount + ' FILES (' + n.blastRadiusPct + '%)</div>' +
    '<div class="hop-list">' + hopHtml + '</div>' +
    '<div style="font-family:var(--mono);font-size:11px;color:var(--emerald);font-weight:700;margin-top:14px">DIRECT IMPORTS (' + n.imports.length + ')</div>' +
    '<div class="hop-list">' + impHtml + '</div>';

  renderTable();
}

function renderTable() {
  const q = document.getElementById('search-box').value.trim().toLowerCase();
  const filtered = REPORT.nodes.filter(n => {
    if (currentTierFilter === 'orphan' && !n.isOrphan) return false;
    if (currentTierFilter !== 'all' && currentTierFilter !== 'orphan' && n.tier !== currentTierFilter) return false;
    if (q && !n.path.toLowerCase().includes(q) && !n.domain.toLowerCase().includes(q)) return false;
    return true;
  });

  const body = document.getElementById('files-tbody');
  body.innerHTML = filtered.slice(0, 300).map(n => {
    const sel = n.path === selectedPath ? ' selected' : '';
    return '<tr class="file-row' + sel + '">' +
      '<td class="mono"><button class="file-link" type="button" data-file="' + esc(n.path) + '">' + esc(n.path) + '</button>' + (n.isOrphan ? ' <span class="tier-badge" style="color:#ffb800;margin-left:6px">ORPHAN</span>' : '') + '</td>' +
      '<td><span class="tier-badge tier-' + esc(n.tier) + '">' + esc(n.tier.replace('_', '-')) + '</span></td>' +
      '<td style="color:var(--muted);font-size:12px">' + esc(n.domain) + '</td>' +
      '<td class="mono"><div class="heat-track"><div class="heat-fill" style="width:' + n.blastRadiusPct + '%"></div></div>' + n.blastRadiusPct + '% <span style="color:var(--muted)">(' + n.blastCount + ')</span></td>' +
      '<td class="mono" style="color:var(--muted)">' + n.inDegree + ' / ' + n.outDegree + '</td>' +
    '</tr>';
  }).join('') || '<tr><td colspan="5">No matching files.</td></tr>';
}

function renderForensics() {
  const dryEl = document.getElementById('dry-list');
  if (REPORT.dryClusters.length === 0) {
    dryEl.innerHTML = '<div class="forensic-card"><span style="color:var(--emerald);font-family:var(--mono);font-weight:700">CLEAN //</span> Zero cross-file duplicate code blocks detected across runtime sources.</div>';
  } else {
    dryEl.innerHTML = REPORT.dryClusters.map(c =>
      '<div class="forensic-card">' +
        '<div style="display:flex;justify-content:space-between;align-items:center">' +
          '<span class="tier-badge tier-structural">' + c.sharedBlocks + ' SHARED BLOCK(S)</span>' +
          '<span class="sub-meta">' + c.files.length + ' FILES COUPLED</span>' +
        '</div>' +
        '<div class="mono" style="margin:10px 0">' +
          c.files.map(f => '<div style="padding:3px 0;color:#eef2ff">&bull; ' + esc(f.file) + ' <span style="color:var(--emerald)">[' + esc(f.lines) + ']</span></div>').join('') +
        '</div>' +
        '<div class="code-preview">' + esc(c.sample) + '</div>' +
      '</div>'
    ).join('');
  }

  const cycEl = document.getElementById('cycles-list');
  if (REPORT.cycles.length === 0) {
    cycEl.innerHTML = '<div class="forensic-card"><span style="color:var(--emerald);font-family:var(--mono);font-weight:700">ACYCLIC //</span> Zero circular import loops detected.</div>';
  } else {
    cycEl.innerHTML = REPORT.cycles.map(c =>
      '<div class="forensic-card" style="border-color:rgba(255,46,99,0.4)">' +
        '<span class="tier-badge tier-critical">CYCLE LOOP (' + c.length + ' NODES)</span>' +
        '<div class="mono" style="margin-top:10px;line-height:1.7">' + c.map(esc).join(' <span style="color:var(--critical)">&rarr;</span> ') + ' <span style="color:var(--critical)">&rarr;</span> ' + esc(c[0]) + '</div>' +
      '</div>'
    ).join('');
  }

  const orphans = REPORT.nodes.filter(n => n.isOrphan);
  const orpEl = document.getElementById('orphans-list');
  if (orphans.length === 0) {
    orpEl.innerHTML = '<div class="forensic-card"><span style="color:var(--emerald);font-family:var(--mono);font-weight:700">ZERO DEAD FILES //</span> Every non-entrypoint runtime module has at least one importer.</div>';
  } else {
    orpEl.innerHTML = '<div class="forensic-card"><div class="mono">' +
      orphans.slice(0, 80).map(o => '<div class="hop-row"><span>' + esc(o.path) + '</span><span class="sub-meta">' + o.lines + ' LOC</span></div>').join('') +
    '</div></div>';
  }
}

const graph = document.getElementById('flow-svg-mount');
document.getElementById('flow-hud-card').addEventListener('click', event => {
  const button = event.target.closest('[data-impact-file]');
  if (button) jumpToShockwave(button.dataset.impactFile);
});
function activateGraphNode(event) {
  const node = event.target.closest('[data-file]');
  if (!node) return;
  selectFlowNode(node.dataset.file);
  if (event.type === 'keydown') {
    [...graph.querySelectorAll('[data-file]')].find(item => item.dataset.file === node.dataset.file)?.focus();
  }
}
graph.addEventListener('click', activateGraphNode);
graph.addEventListener('keydown', event => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  activateGraphNode(event);
});
const riskMap = document.getElementById('fish-svg-mount');
function openRiskFile(event) {
  const node = event.target.closest('[data-file]');
  if (node) jumpToShockwave(node.dataset.file);
}
riskMap.addEventListener('click', openRiskFile);
riskMap.addEventListener('keydown', event => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  openRiskFile(event);
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  const expanded = document.querySelector('.stage-shell.fullscreen');
  if (expanded) toggleFullscreen(expanded.id);
});
document.getElementById('files-tbody').addEventListener('click', event => {
  const file = event.target.closest('button[data-file]');
  if (!file) return;
  inspectFile(file.dataset.file);
  [...document.querySelectorAll('#files-tbody button[data-file]')].find(item => item.dataset.file === file.dataset.file)?.focus();
});

initHudHeader();
bindPanZoom('flow-stage', 'flow');
bindPanZoom('fish-stage', 'fish');
renderFlowchart();
renderFishbone();
renderTable();
if (selectedPath) inspectFile(selectedPath);
renderForensics();
if (!SAMPLE_REPORT) detectLocalEngine();

document.getElementById('scan-modal').addEventListener('keydown', event => {
  const close = document.getElementById('scan-modal-close');
  const canDismiss = close.style.display === 'inline-block';
  if (event.key === 'Tab') {
    event.preventDefault();
    if (canDismiss) close.focus();
  }
  if (event.key === 'Escape' && canDismiss) closeScanModal();
});
