"""Conservative desktop CI scope. Unknown changes require the Windows job.

Only known web-only paths, documentation, and root npm version metadata
are exempt. Dependency, shared code, tooling and workflow changes are not.
Compare the full PR diff (merge base to head), without rename detection,
so moving a desktop file into a web-only path still requires validation.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path

WEB_ONLY_PREFIXES = (
    "src/apps/admin/",
    "src/apps/chamados/",
    "src/apps/chamados-publico/",
    "src/apps/reservalab/",
    "src/platform/Dashboard/",
    "src/platform/Coordinator/",
    "src/core/permissions/",
)
DOC_PREFIXES = ("docs/",)
SUPABASE_PREFIXES = ("supabase/",)
BACKEND_ONLY_PREFIXES = ("api/",)
WEB_ONLY_FILES = frozenset({"src/pages/Changelog.tsx"})
CI_ONLY_FILES = frozenset({
    ".github/workflows/ci.yml",
    ".github/workflows/ci-api.yml",
    ".github/workflows/ci-desktop.yml",
    ".github/workflows/cloudflare-preview-deploy.yml",
    "scripts/ci/desktop_scope.py",
    "scripts/tests/test_desktop_scope.py",
    ".gitignore",
    "cloudflare.config.ts",
    "public/_headers",
    "tsconfig.node.json",
    "vite.config.ts",
})
INFRA_ONLY_PREFIXES = ("cloudflare-api/", "src/cloudflare/")
DOC_FILES = frozenset({"CHANGELOG.md", "README.md"})
NPM_METADATA = frozenset({"package.json", "package-lock.json"})


def canonical(value: object) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def without_root_version(path: str, content: str) -> tuple[str, str]:
    data = json.loads(content)
    if not isinstance(data, dict) or data.get("name") != "labhub":
        raise ValueError("Unexpected npm manifest")
    version = data.pop("version")
    if not isinstance(version, str) or not re.fullmatch(r"\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?", version):
        raise ValueError("Unexpected version format")
    if path == "package-lock.json":
        root = data["packages"][""]
        if root.get("name") != "labhub" or root.pop("version") != version:
            raise ValueError("Inconsistent root lockfile version")
    return version, canonical(data)


def git(root: Path, *args: str) -> bytes:
    return subprocess.check_output(["git", *args], cwd=root)


def cloudflare_tooling_only(root: Path, base: str, head: str) -> bool:
    """Allow Cloudflare-only dev tooling updates without running Windows/Tauri CI."""
    allowed = {"@cloudflare/vite-plugin", "cf"}
    try:
        before_manifest = json.loads(git(root, "show", f"{base}:package.json"))
        after_manifest = json.loads(git(root, "show", f"{head}:package.json"))
        if before_manifest.get("dependencies", {}) != after_manifest.get("dependencies", {}):
            return False
        before_dev = before_manifest.get("devDependencies", {})
        after_dev = after_manifest.get("devDependencies", {})
        if any(k not in allowed or after_dev.get(k) != v for k, v in before_dev.items() if k not in after_dev or after_dev[k] != v):
            return False
        added_dev = {k: v for k, v in after_dev.items() if before_dev.get(k) != v}
        if not added_dev or not set(added_dev).issubset(allowed):
            return False

        before_lock = json.loads(git(root, "show", f"{base}:package-lock.json"))
        after_lock = json.loads(git(root, "show", f"{head}:package-lock.json"))
        before_root = before_lock["packages"][""]
        after_root = after_lock["packages"][""]
        if before_root.get("dependencies", {}) != after_root.get("dependencies", {}):
            return False
        if before_root.get("devDependencies", {}) != before_dev:
            return False
        if before_root.get("dependencies", {}) != before_manifest.get("dependencies", {}):
            return False
        if after_root.get("dependencies", {}) != after_manifest.get("dependencies", {}):
            return False
        if after_root.get("devDependencies", {}) != after_dev:
            return False

        old_packages = before_lock.get("packages", {})
        new_packages = after_lock.get("packages", {})
        changed = set(old_packages) | set(new_packages)
        changed = {key for key in changed if old_packages.get(key) != new_packages.get(key)}
        for key in changed:
            entry = new_packages.get(key) or old_packages.get(key)
            if key and not entry.get("dev", False):
                return False
        return True
    except (OSError, subprocess.CalledProcessError, UnicodeError, ValueError, KeyError, TypeError, AttributeError):
        return False


def metadata_only(root: Path, path: str, base: str, head: str) -> bool:
    try:
        before = git(root, "show", f"{base}:{path}").decode("utf-8")
        after = git(root, "show", f"{head}:{path}").decode("utf-8")
        return without_root_version(path, before)[1] == without_root_version(path, after)[1]
    except (OSError, subprocess.CalledProcessError, UnicodeError, ValueError, KeyError, TypeError, AttributeError):
        return False


def desktop_impact(root: Path, base: str, head: str) -> tuple[bool, list[str]]:
    if not all(re.fullmatch(r"[0-9a-f]{40}", sha) for sha in (base, head)):
        raise ValueError("Expected full commit SHAs")
    ancestor = git(root, "merge-base", base, head).decode("ascii").strip()
    changed = git(root, "diff", "--name-only", "-z", "--no-renames", ancestor, head, "--")
    paths = [os.fsdecode(p) for p in changed.split(b"\0") if p]
    reasons = []
    for path in paths:
        if path in NPM_METADATA:
            if not metadata_only(root, path, ancestor, head) and not cloudflare_tooling_only(root, ancestor, head):
                reasons.append(path)
        elif (path in WEB_ONLY_FILES or path in CI_ONLY_FILES or path in DOC_FILES
              or path.startswith(WEB_ONLY_PREFIXES)
              or path.startswith(SUPABASE_PREFIXES)
              or path.startswith(BACKEND_ONLY_PREFIXES)
              or path.startswith(INFRA_ONLY_PREFIXES)):
            continue
        elif path.startswith(DOC_PREFIXES) and path.lower().endswith(".md"):
            continue
        else:
            reasons.append(path)
    return bool(reasons), reasons


def main() -> None:
    # Errors in Git or the classifier fail the scope job, never silently skip.
    required, reasons = desktop_impact(Path.cwd(), os.environ["BASE_SHA"], os.environ["HEAD_SHA"])
    result = "true" if required else "false"
    print(f"Desktop validation required: {result}")
    for path in reasons:
        print("Desktop-relevant:", repr(path))
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"required={result}\n")


if __name__ == "__main__":
    main()
