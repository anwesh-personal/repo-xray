---
name: repo-xray
description: Scan any GitHub, GitLab, Bitbucket, Gitea URL or local repository path to generate an interactive Architecture Flowchart, Fishbone (Ishikawa) outage risk diagram, DRY duplication audit, circular dependency check, and exact file-by-file Blast Radius tier classification (Critical/Core, Structural, Cosmetic, Non-Critical). Activate whenever the user drops a repository link or asks for blast radius, architecture map, fishbone, flowchart, critical files, or DRY analysis.
---

# Repo X-Ray Skill

Never guess file criticality or blast radius by reading random files. Always compute the static dependency graph mathematically first using `xray.mjs`, then synthesize your architectural review from the verified `xray.json` ledger.

## Execution Procedure

1. **Run the Deterministic Scanner**
   Execute `xray.mjs` against the user's remote Git URL (GitHub, GitLab, Bitbucket, Gitea, SSH, or HTTPS) or local folder path:
   ```bash
   node <skill_dir>/scripts/xray.mjs "<git-url-or-local-path>" --out ./xray-report
   ```
   *(If running inside the `repo-xray` repository directly, use `node scripts/xray.mjs ...`.)*

2. **Inspect the Generated Ledger (`./xray-report/xray.json` and `./xray-report/xray.md`)**
   Read `./xray-report/xray.md` (and `xray.json` for deep drill-downs) to report:
   * **Critical / Core Files:** High transitive blast radius files where a single breaking edit cascades across the codebase, plus auth, schema, and entrypoint gates.
   * **Structural Glue:** Controllers, services, routers, and state adapters.
   * **Cosmetic Files:** Pure leaf stylesheets and UI presentation nodes with 0% logic blast radius.
   * **Non-Critical & Orphans:** Tests, docs, static configs, and unreferenced orphan code files (`inDegree == 0`).
   * **Fishbone (Ishikawa) Outage Ribs:** Top failure vectors across Auth & Security, Data & Schema, Routing & API, Core Logic, Build & Config, and UI.
   * **DRY & Cycle Violations:** Exact cross-file duplicated code blocks (with line ranges) and Tarjan circular import loops.

3. **Deliver the Interactive Dashboard**
   * Embed or summarize the Mermaid `flowchart LR` from `xray.md` directly in chat.
   * Give the user a clickable link to `./xray-report/xray.html` (zero-network standalone interactive viewer with 4 tabs: Architecture Flowchart, Fishbone Outage Map, Blast Radius Explorer, and DRY/Cycle Audit).
