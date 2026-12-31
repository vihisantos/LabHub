import test from "node:test";
import assert from "node:assert/strict";
import { isTvOnlyChangeSet } from "./tv-change-scope.mjs";

test("TV-only source and desktop workflow changes are classified as TV-only", () => {
  assert.equal(isTvOnlyChangeSet(["src-tauri/src/main.rs", "src/apps/tv/Player.tsx", ".github/workflows/ci-desktop.yml"]), true);
});
test("shared frontend changes keep web and Worker builds enabled", () => {
  assert.equal(isTvOnlyChangeSet(["src/apps/tv/Player.tsx", "src/components/Button.tsx"]), false);
});
test("dependency/config changes are treated conservatively as shared", () => {
  assert.equal(isTvOnlyChangeSet(["package.json"]), false);
  assert.equal(isTvOnlyChangeSet(["vite.config.ts"]), false);
});
test("Vercel deployment routing config does not trigger a Worker build", () => {
  assert.equal(isTvOnlyChangeSet(["vercel.json", "src/apps/tv/TvDiagnosticsPanel.tsx"]), true);
});
test("empty change sets are not considered safe to skip", () => {
  assert.equal(isTvOnlyChangeSet([]), false);
});
