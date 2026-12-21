#!/usr/bin/env node
/**
 * test-xray.mjs
 *
 * End-to-end self-test for repo-xray. Builds a temporary multi-file repository
 * with intentional blast radius chains, a circular dependency, a DRY duplicate
 * block, a cosmetic stylesheet, and an orphan file, then verifies every metric
 * and generated artifact.
 */

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeRepository } from "./xray.mjs";
import { renderHtmlReport, renderMarkdownReport } from "./render.mjs";

const tmpRepo = mkdtempSync(join(tmpdir(), "xray-selftest-"));

try {
  mkdirSync(join(tmpRepo, "src/auth"), { recursive: true });
  mkdirSync(join(tmpRepo, "src/db"), { recursive: true });
  mkdirSync(join(tmpRepo, "src/api"), { recursive: true });
  mkdirSync(join(tmpRepo, "src/ui"), { recursive: true });
  mkdirSync(join(tmpRepo, "tests"), { recursive: true });

  const sharedDupBlock = `
function validateTenantPayloadShape(payload) {
  if (!payload || typeof payload !== "object") throw new Error("Invalid payload");
  const tenantId = String(payload.tenantId || "").trim();
  const actorId = String(payload.actorId || "").trim();
  const scope = Array.isArray(payload.scope) ? payload.scope : [];
  if (!tenantId || !actorId) throw new Error("Missing tenant or actor identity");
  if (scope.length === 0) throw new Error("At least one permission scope required");
  const normalizedScope = scope.map((s) => String(s).toLowerCase().trim()).sort();
  const key = tenantId + ":" + actorId + ":" + normalizedScope.join(",");
  if (key.length > 512) throw new Error("Composite scope key exceeds 512 bytes");
  return { tenantId, actorId, normalizedScope, key };
}
`;

  // Core DB module imported by everyone (high blast radius)
  writeFileSync(
    join(tmpRepo, "src/db/schema.ts"),
    `export const USERS_TABLE = "users";\nexport function queryDb(sql) { return sql; }\n`
  );

  // Circular loop between cycleA and cycleB, both depending on schema.ts
  writeFileSync(
    join(tmpRepo, "src/auth/session.ts"),
    `import { queryDb } from "../db/schema";\nimport { checkPolicy } from "./policy";\n${sharedDupBlock}\nexport function verifySession(tok) { return checkPolicy(queryDb(tok)); }\n`
  );
  writeFileSync(
    join(tmpRepo, "src/auth/policy.ts"),
    `import { verifySession } from "./session";\nexport function checkPolicy(x) { return Boolean(x || verifySession); }\n`
  );

  // Structural API handlers importing auth/session + containing duplicate block
  writeFileSync(
    join(tmpRepo, "src/api/routes.ts"),
    `import { verifySession } from "../auth/session";\n${sharedDupBlock}\nexport function handleRequest(req) { return verifySession(req); }\n`
  );

  // Entrypoint
  writeFileSync(
    join(tmpRepo, "src/index.ts"),
    `import { handleRequest } from "./api/routes";\nimport "./ui/theme.css";\nexport function boot() { return handleRequest("ok"); }\n`
  );

  // Cosmetic leaf
  writeFileSync(
    join(tmpRepo, "src/ui/theme.css"),
    `:root { --bg: #0c0d10; --fg: #e8eaed; }\n`
  );

  // Orphan runtime file (nobody imports it)
  writeFileSync(
    join(tmpRepo, "src/api/legacy-unused.ts"),
    `export function oldHelper() { return 42; }\n`
  );

  // Non-critical test file
  writeFileSync(
    join(tmpRepo, "tests/routes.test.ts"),
    `import { handleRequest } from "../src/api/routes";\nconsole.log(handleRequest("test"));\n`
  );

  symlinkSync(tmpRepo, join(tmpRepo, "src", "loop"), "dir");
  writeFileSync(join(tmpRepo, "large.js"), " ".repeat(1_500_001));
  mkdirSync(join(tmpRepo, "tools"), { recursive: true });
  writeFileSync(join(tmpRepo, "tools/view.mjs"), 'export const ui = new URL("./ui.js", import.meta.url);');
  writeFileSync(join(tmpRepo, "tools/ui.js"), "export const ready = true;");
  writeFileSync(join(tmpRepo, "tools/ui.ts"), "export const ready = false;");
  const report = analyzeRepository(tmpRepo, "selftest/fixture");

  assert.equal(report.nodes.some(n => n.path.includes("loop/")), false);
  assert.deepEqual(report.nodes.find(n => n.path === "tools/view.mjs").imports, ["tools/ui.js"]);
  assert.equal(report.coverage.largeFiles, 1);
  assert.equal(report.coverage.sourceEligible, report.coverage.sourceRead + 1);

  // 1. Blast radius check: src/db/schema.ts should transitively impact session, policy, routes, index
  const schemaNode = report.nodes.find((n) => n.path === "src/db/schema.ts");
  assert.ok(schemaNode, "schema.ts node must exist");
  assert.equal(schemaNode.tier, "critical", "schema.ts must be classified as critical");
  assert.ok(schemaNode.blastCount >= 4, `Expected blastCount >= 4, got ${schemaNode.blastCount}`);

  assert.equal(schemaNode.blastCount, 4);
  assert.deepEqual(Object.fromEntries(schemaNode.blastHops.map(n => [n.path, n.hop])), {
    "src/auth/session.ts": 1, "src/auth/policy.ts": 2, "src/api/routes.ts": 2, "src/index.ts": 3,
  });

  // 2. Circular dependency check
  assert.equal(report.cycles.length, 1, "Must detect exact 1 circular dependency cluster");
  assert.deepEqual(
    [...report.cycles[0]].sort(),
    ["src/auth/policy.ts", "src/auth/session.ts"],
    "Cycle must contain policy.ts and session.ts"
  );

  // 3. DRY duplication check
  assert.ok(report.dryClusters.length >= 1, "Must detect duplicated code block across session.ts and routes.ts");

  // 4. Tier & Orphan checks
  const cssNode = report.nodes.find((n) => n.path === "src/ui/theme.css");
  assert.equal(cssNode.tier, "cosmetic", "theme.css must be classified as cosmetic");

  const orphanNode = report.nodes.find((n) => n.path === "src/api/legacy-unused.ts");
  assert.equal(orphanNode.isOrphan, true, "legacy-unused.ts must be flagged as orphan");

  const testNode = report.nodes.find((n) => n.path === "tests/routes.test.ts");
  assert.equal(testNode.tier, "non_critical", "test file must be classified as non_critical");

  // 5. Renderers & multi-hop shockwave check
  assert.ok(schemaNode.maxBlastDepth >= 3, "schema.ts must record >= 3 blast hops");
  const md = renderMarkdownReport(report);
  const html = renderHtmlReport(report);
  assert.ok(md.includes("flowchart LR"), "Markdown output must include Mermaid flowchart");
  assert.ok(html.includes('id="view-fishbone"'), "HTML output must include the risk map");
  assert.ok(html.includes('id="repo-url-input"'), "HTML output must include live top URL command bar");

  // 6. Compile extracted inline browser <script> to guarantee zero JS syntax errors
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "HTML must contain inline <script>");
  assert.doesNotThrow(() => new Function(scriptMatch[1]), "Inline browser JS must compile cleanly with zero syntax errors");

  // Test write sanity
  const outHtml = join(tmpRepo, "xray.html");
  writeFileSync(outHtml, html, "utf8");
  assert.ok(existsSync(outHtml) && readFileSync(outHtml, "utf8").length > 5000);

  console.log("PASS: All Repo X-Ray graph, blast-radius, cycle, DRY, tier, and HTML renderer tests passed.");
} finally {
  rmSync(tmpRepo, { recursive: true, force: true });
}
