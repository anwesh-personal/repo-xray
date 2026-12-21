# Repo X-Ray

A free developer tool from [AI Standards](https://www.aistandards.inc/). Map a repository before you refactor it or hand it to an agent. X-Ray shows how files connect and which parts of the codebase a change could affect.

- **Dependencies and risk map** show resolved imports and the files with the most downstream dependents.
- **Blast radius** lets you search the inventory and inspect transitive dependents.
- **Code health** lists detected import cycles, repeated code blocks, and unreferenced file candidates.
- **Export impact brief** downloads Markdown with the scan scope, revision when available, and highest-impact files. The JSON export includes the graph.

The report describes static imports resolved from the files read. Browser scans report their coverage. A file with no detected dependents can still have callers that resolve at runtime.

## Quick start

The Git field starts with [this repository](https://github.com/anwesh-personal/repo-xray). Select **Analyze repository** to inspect it, or paste a Git URL of your own.

Open `index.html`, paste a public GitHub or GitLab repository URL, and select **Analyze repository**. The Fieldnotes example is available as soon as the page opens. For a local or private repository, run the local engine.

Requires only stock Node.js (`node >= 18`) and `git`. Zero `npm install` needed!

```bash
# 1. Clone the project
git clone https://github.com/anwesh-personal/repo-xray.git
cd repo-xray

# 2. Launch the Live Browser HUD (paste any GitHub/GitLab/Bitbucket URL in the top bar!)
node scripts/serve.mjs
# Open http://127.0.0.1:7788 in your browser

# 3. Or run headless via CLI to generate standalone artifacts
node scripts/xray.mjs https://github.com/expressjs/express --out ./xray-express

# 4. Open any standalone xray.html directly (even via file://, the top URL bar can scan public GitHub & GitLab repos directly in the browser!)
open ./xray-express/xray.html

# 5. Run the built-in verification test suite
node scripts/test-xray.mjs
```

---

## Installing as an AI Agent Skill (Antigravity / Claude Code / Cursor)

Install `repo-xray` globally into `~/.agents/skills/repo-xray` (or pass your workspace `.agents/skills` path) in one command:

```bash
# Install globally for your AI agent
bash scripts/install-skill.sh

# Or install into a specific project workspace
bash scripts/install-skill.sh /path/to/your/project/.agents/skills
```

Once installed, simply paste any GitHub or GitLab URL into your AI chat and say:
> *"X-Ray `https://gitlab.com/org/service` and show me the blast radius, fishbone map, and DRY violations."*

---

## Git Basics: Forking, Branching, and Customizing

If you are new to Git or want to tune the classification rules for your own tech stack, follow these steps:

### 1. Fork the Repository
Click the **Fork** button in the top-right corner of this GitHub page to create a personal copy under your own GitHub account.

### 2. Clone Your Fork Locally
```bash
git clone https://github.com/YOUR_USERNAME/repo-xray.git
cd repo-xray
```

### 3. Create a Feature Branch
Always create a dedicated branch before tweaking classification thresholds or adding language parsers:
```bash
git checkout -b add-custom-domain-rules
```

### 4. Test Your Changes
Edit `scripts/xray.mjs` or `scripts/render.mjs`, then run the automated self-test suite to verify nothing broke:
```bash
node scripts/test-xray.mjs
```

### 5. Commit, Push, and Open a Pull Request
```bash
git add .
git commit -m "feat(classifier): add custom domain rules for billing services"
git push origin add-custom-domain-rules
```
Open your fork on GitHub and click **Compare & pull request** to merge your branch into `main`.

---

## License

The code is available under the [MIT License](LICENSE). Bundled font notices are in `scripts/assets/`.
