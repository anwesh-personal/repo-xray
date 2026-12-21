#!/usr/bin/env node
/**
 * serve.mjs
 *
 * Zero-dependency local HTTP server for Repo X-Ray (binds 127.0.0.1:7788).
 * Powers the live top URL Command Bar inside the browser HUD so you can paste
 * ANY GitHub, GitLab, Bitbucket, Gitea, SSH (git@...), or local folder path
 * and watch the Flowchart, Fishbone Reactor, Shockwave Radar, and DRY audit
 * render live in seconds.
 *
 * Usage:
 *   node scripts/serve.mjs [--port 7788]
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { analyzeRepository } from "./xray.mjs";
import { renderHtmlReport } from "./render.mjs";

const exampleReport = JSON.parse(readFileSync(new URL("./example-report.json", import.meta.url), "utf8"));

let port = Number(process.env.PORT || 7788);
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--port" && args[i + 1]) {
    port = Number(args[++i]);
  }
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

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function sendJson(res, status, obj) {
  setCors(res);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

let cachedBootHtml = "";

const server = createServer((req, res) => {
  setCors(res);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === "GET" && (req.url === "/" || req.url?.startsWith("/?"))) {
    if (!cachedBootHtml) {
      cachedBootHtml = renderHtmlReport(exampleReport, { sample: true });
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(cachedBootHtml);
    return;
  }

  if (req.method === "GET" && req.url === "/api/health") {
    sendJson(res, 200, { ok: true, mode: "local-git-engine", port });
    return;
  }

  if (req.method === "POST" && req.url === "/api/scan") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 65536) req.destroy();
    });
    req.on("end", () => {
      let tempCloneDir = "";
      try {
        const parsed = JSON.parse(body || "{}");
        const target = String(parsed.target || "").trim();
        if (!target || target.startsWith("-")) {
          sendJson(res, 400, { ok: false, error: "Invalid repository URL or local path." });
          return;
        }

        let scanDir = "";
        const label = deriveRepoName(target);

        if (isRemoteGitUrl(target)) {
          tempCloneDir = mkdtempSync(join(tmpdir(), "repo-xray-live-"));
          execFileSync("git", ["clone", "--depth", "50", "--", target, tempCloneDir], {
            stdio: ["ignore", "pipe", "pipe"],
            timeout: 120_000,
          });
          scanDir = tempCloneDir;
        } else {
          scanDir = resolve(target);
          if (!existsSync(scanDir)) {
            sendJson(res, 404, { ok: false, error: `Local path not found: ${scanDir}` });
            return;
          }
        }

        const report = analyzeRepository(scanDir, label);
        sendJson(res, 200, { ok: true, report });
      } catch (err) {
        const msg = err && err.stderr ? String(err.stderr) : err && err.message ? err.message : String(err);
        sendJson(res, 500, { ok: false, error: msg.slice(0, 1200) });
      } finally {
        if (tempCloneDir && existsSync(tempCloneDir)) {
          rmSync(tempCloneDir, { recursive: true, force: true });
        }
      }
    });
    return;
  }

  sendJson(res, 404, { ok: false, error: "Not found" });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Repo X-Ray Live HUD running at: http://127.0.0.1:${port}`);
  console.log(`Paste any GitHub, GitLab, Bitbucket, Gitea URL or local path into the top bar.`);
});
