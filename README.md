# Repo X-Ray

Explore the files a change could affect before asking an agent to refactor them. A free tool from [AI Standards](https://www.aistandards.inc/).

**[Download the ZIP](https://github.com/anwesh-personal/repo-xray/archive/refs/heads/main.zip)**, unzip it and open `index.html`. No installation is needed for a public GitHub or GitLab repository. Select **Analyze repository** to scan [X-Ray itself](https://github.com/anwesh-personal/repo-xray) or paste your own link. The Fieldnotes graph is an offline example.

![Repo X-Ray showing an interactive dependency graph and the highest-impact files](docs/preview.png)

## Follow a change

- **Dependencies** shows which files import each other. Drag individual files, pan the canvas, pinch or zoom, and use **Fit** to recenter or **Reset** to restore the layout. Select a file with Enter and move it with the arrow keys. The overview prioritizes connected files. **Show more** displays up to 48 at once. Search and the file picker cover the full index.
- **Blast radius** traces the shortest known paths from a file to its runtime dependents. Follow a dot, filter direct or indirect effects, or choose an import to investigate. The plot groups three or more hops on the outer ring. The list keeps each exact distance, including files beyond the plot’s capacity. Motion can be paused.
- **Risk map** groups files by subsystem. **Code health** lists possible import cycles, repeated code blocks and unreferenced files.
- **Export impact brief** saves a Markdown handoff with coverage, revision when available, and priority files. JSON contains the graph.

## Read the scope first

X-Ray uses static patterns for JavaScript, TypeScript, Python, Rust and Go. Runtime resolution, aliases and generated code can change the real impact. The browser reads up to 180 GitHub sources under 400 KB, or 160 GitLab sources from up to five pages of the tree. It shows how many sources were read. A partial scan can miss connections. For larger projects use the local engine, which skips symlinks, common generated folders and files over 1.5 MB.

## Local and private repositories

Use Node.js 18 or later and Git. Run the following from this source folder.

```bash
node scripts/serve.mjs
# Open http://127.0.0.1:7788 and enter a local directory or a Git URL.

# Or generate standalone HTML, Markdown and JSON from the command line.
node scripts/xray.mjs . --out ../xray-report
```

Use Git’s credential manager or SSH for private repositories. Keep reports private when they contain internal paths or source excerpts. Opening the standalone HTML shows the bundled example offline. Submitting a public link contacts the Git provider.

## Verify the build

```bash
node scripts/test-xray.mjs
node scripts/test-serve.mjs
node scripts/build-example.mjs
```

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
