#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const TV_ONLY_PREFIXES = ["src/apps/tv/", "src/tv-desktop/", "src-tauri/", "desktop/", "docs/tv/", "docs/labhub-tv/"];
const TV_ONLY_FILES = new Set([".github/workflows/ci-desktop.yml", ".github/workflows/desktop-release.yml", ".github/workflows/desktop-signed-release.yml", ".github/workflows/cloudflare-preview-deploy.yml", "scripts/ci/tv-change-scope.mjs", "scripts/ci/tv-change-scope.test.mjs", "vercel.json"]);

export function isTvOnlyChangeSet(paths) {
  return paths.length > 0 && paths.every((path) =>
    TV_ONLY_FILES.has(path) || TV_ONLY_PREFIXES.some((prefix) => path.startsWith(prefix))
  );
}

function changedFiles(base, head) {
  if (!base || !head || /^0+$/.test(base) || /^0+$/.test(head)) return null;
  try {
    return execFileSync("git", ["diff", "--name-only", "--no-renames", base, head], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    }).split(/\r?\n/).filter(Boolean);
  } catch { return null; }
}

function main() {
  const mode = process.argv[2] ?? "vercel";
  const base = mode === "worker" ? process.env.BASE_SHA : process.env.VERCEL_GIT_PREVIOUS_SHA;
  const head = mode === "worker" ? process.env.HEAD_SHA : process.env.VERCEL_GIT_COMMIT_SHA;
  const paths = changedFiles(base, head);
  const tvOnly = paths !== null && isTvOnlyChangeSet(paths);

  if (mode === "worker") {
    const output = `run_worker=${tvOnly ? "false" : "true"}\n`;
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
    console.log(paths === null ? "Could not determine changed files; running Worker validation." : `${paths.length} changed file(s); ${tvOnly ? "skipping" : "running"} Worker validation.`);
    console.log(output.trim());
  } else if (mode === "vercel") {
    if (tvOnly) {
      console.log(`TV-only change (${paths.length} file(s)); skipping Vercel build.`);
      process.exitCode = 0;
      return;
    }
    console.log(paths === null ? "Could not determine changed files; running Vercel build." : `${paths.length} changed file(s) include web/shared code; running Vercel build.`);
    process.exitCode = 1;
  } else {
    console.error(`Unknown mode: ${mode}`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
