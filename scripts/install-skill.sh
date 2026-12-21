#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
DEST_ROOT="${1:-$HOME/.agents/skills}"
SKILL_DEST="$DEST_ROOT/repo-xray"

mkdir -p "$SKILL_DEST/scripts"
cp "$REPO_ROOT/skills/repo-xray/SKILL.md" "$REPO_ROOT/LICENSE" "$SKILL_DEST/"
cp "$SCRIPT_DIR"/{xray.mjs,render.mjs,client-ui.js,graph.js,blast.js,interface.css,serve.mjs,example-report.json} "$SKILL_DEST/scripts/"
cp -R "$SCRIPT_DIR/assets" "$SKILL_DEST/scripts/"
chmod +x "$SKILL_DEST/scripts/xray.mjs" "$SKILL_DEST/scripts/serve.mjs"

echo "Installed repo-xray skill to $SKILL_DEST"
