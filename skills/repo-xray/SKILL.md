---
name: repo-xray
description: Map a local checkout or Git repository, trace imports, estimate blast radius, and review circular imports or repeated code before a change.
---

# Repo X-Ray

Use stock Node.js 18 or later and Git. Prefer a local checkout for private work. For remote repositories, use the user's configured Git credentials or SSH agent. Keep credentials out of command arguments and reports.

## Scan

Use the requested folder or repository and a fresh output directory outside the scanned tree.

```bash
node "<skill_dir>/scripts/xray.mjs" "<git-url-or-local-directory>" --out "<output-directory>"
```

## Read the report

- Check `xray.json` for the repository, coverage and revision when available. If the scan failed, surface the error and do not rely on older reports.
- For a requested file, inspect its `imports`, `directImporters` and `blastHops`. Identify the direct callers, downstream runtime files and relevant tests. Use the report's paths as evidence.
- For a repository review, summarize the highest-impact files, import cycles and repeated blocks. Use `xray.md` for an overview and the Mermaid diagram.
- Explain limitations. Static import resolution can miss dynamic imports, generated code and unsupported languages. A file with no detected importers may still run.

## Deliver

Link to `xray.html` for the interactive dependency graph, risk map, blast radius and code health views. Provide the Markdown and JSON paths where useful. Reports can include private paths and code excerpts. Keep them local unless the user requests sharing.

To run the local interface, start `node "<skill_dir>/scripts/serve.mjs"` and open the loopback address it prints. Enter the repository there.
