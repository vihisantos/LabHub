"""Exercise the real Git diff and package metadata comparison in disposable repos."""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts.ci.desktop_scope import desktop_impact


class DesktopScopeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.git("init", "-q")
        self.git("config", "user.email", "scope@example.invalid")
        self.git("config", "user.name", "Desktop scope tests")
        self.manifest("2.4.0")
        self.write("src-tauri/src/main.rs", "fn main() { changed }")
        self.write("src/apps/chamados/old.ts", "export {}")
        self.base = self.commit()

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root).decode().strip()

    def write(self, path, content):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")

    def manifest(self, version, dependency="1.0.0", nested="1.0.0"):
        self.write("package.json", json.dumps({
            "name": "labhub", "version": version, "dependencies": {"react": dependency},
        }))
        self.write("package-lock.json", json.dumps({
            "name": "labhub", "version": version, "lockfileVersion": 3,
            "packages": {
                "": {"name": "labhub", "version": version, "dependencies": {"react": dependency}},
                "node_modules/react": {"version": nested},
            },
        }))

    def commit(self):
        self.git("add", "-A")
        self.git("commit", "-qm", "test", "--allow-empty")
        return self.git("rev-parse", "HEAD")

    def check(self, required, reason=None):
        result, reasons = desktop_impact(self.root, self.base, self.commit())
        self.assertEqual(result, required, reasons)
        if reason:
            self.assertIn(reason, reasons)

    def test_only_web_version_and_changelog(self):
        self.manifest("2.5.0")
        self.write("CHANGELOG.md", "release")
        self.write("src/pages/Changelog.tsx", "export {}")
        self.check(False)

    def test_web_modules_and_docs(self):
        for path in ("src/apps/chamados/queue.ts", "src/apps/chamados-publico/new.tsx",
                     "src/apps/reservalab/page.tsx", "docs/guide.md"):
            self.write(path, "new")
        self.check(False)

    def test_desktop_workflow_definition_is_ci_only(self):
        self.write(".github/workflows/ci-desktop.yml", "workflow-only change")
        self.check(False)

    def test_dashboard_and_coordinator_platform_ui_are_web_only(self):
        for path in ("src/platform/Dashboard/QuickActions.tsx",
                     "src/platform/Coordinator/tabs/CoordinatorReservaLabTab.tsx",
                     "src/platform/Coordinator/tabs/__tests__/CoordinatorReservaLabTab.test.tsx"):
            self.write(path, "web-only platform UI")
        self.check(False)

    def test_core_permissions_are_web_only_for_tv(self):
        self.write("src/core/permissions/service.ts", "new")
        self.write("src/core/permissions/__tests__/leadership.test.ts", "new")
        self.check(False)

    def test_admin_is_web_only(self):
        for path in ("src/apps/admin/pages/UserDetailPage.tsx",
                     "src/apps/admin/components/__tests__/NotificationRulesTab.test.tsx"):
            self.write(path, "new")
        self.check(False)

    def test_supabase_changes_are_not_desktop(self):
        for path in ("supabase/migrations/126_example.sql",
                     "supabase/tests/rls/example.sql",
                     "supabase/config.toml",
                     "supabase/seed.sql"):
            self.write(path, "new")
        self.check(False)

    def test_api_backend_and_api_ci_changes_are_not_desktop(self):
        for path in ("api/tools/audit_runtime_routes.py",
                     "api/modules/chamados/routes.py",
                     ".github/workflows/ci-api.yml",
                     "scripts/ci/desktop_scope.py",
                     "scripts/tests/test_desktop_scope.py"):
            self.write(path, "backend or CI-only change")
        self.check(False)



    def test_cloudflare_infrastructure_does_not_require_desktop(self):
        for path in (
            ".github/workflows/ci.yml",
            ".github/workflows/cloudflare-preview-deploy.yml",
            ".gitignore",
            "cloudflare-api/src/worker.py",
            "cloudflare-api/pyproject.toml",
            "cloudflare-api/wrangler.jsonc",
            "cloudflare.config.ts",
            "public/_headers",
            "src/cloudflare/worker.ts",
            "src/cloudflare/worker.test.ts",
            "tsconfig.node.json",
            "vite.config.ts",
        ):
            self.write(path, "Cloudflare-only infrastructure change")
        self.check(False)

    def test_cloudflare_tooling_only_does_not_require_desktop(self):
        manifest = {
            "name": "labhub", "version": "2.5.0",
            "dependencies": {"react": "1.0.0"},
            "devDependencies": {"@cloudflare/vite-plugin": "^2.0.0", "cf": "^1.0.0"},
        }
        lock = {
            "name": "labhub", "version": "2.5.0", "lockfileVersion": 3,
            "packages": {
                "": {
                    "name": "labhub", "version": "2.5.0",
                    "dependencies": {"react": "1.0.0"},
                    "devDependencies": {"@cloudflare/vite-plugin": "^2.0.0", "cf": "^1.0.0"},
                },
                "node_modules/react": {"version": "1.0.0"},
                "node_modules/@cloudflare/vite-plugin": {"version": "2.0.0", "dev": True},
                "node_modules/cf": {"version": "1.1.0", "dev": True},
            },
        }
        self.write("package.json", json.dumps(manifest))
        self.write("package-lock.json", json.dumps(lock))
        self.check(False)

    def test_cloudflare_tooling_does_not_hide_runtime_dependency_change(self):
        manifest = {
            "name": "labhub", "version": "2.5.0",
            "dependencies": {"react": "2.0.0"},
            "devDependencies": {"@cloudflare/vite-plugin": "^2.0.0", "cf": "^1.0.0"},
        }
        lock = {
            "name": "labhub", "version": "2.5.0", "lockfileVersion": 3,
            "packages": {
                "": {
                    "name": "labhub", "version": "2.5.0",
                    "dependencies": {"react": "2.0.0"},
                    "devDependencies": {"@cloudflare/vite-plugin": "^2.0.0", "cf": "^1.0.0"},
                },
                "node_modules/react": {"version": "2.0.0"},
                "node_modules/@cloudflare/vite-plugin": {"version": "2.0.0", "dev": True},
                "node_modules/cf": {"version": "1.1.0", "dev": True},
            },
        }
        self.write("package.json", json.dumps(manifest))
        self.write("package-lock.json", json.dumps(lock))
        self.check(True, "package.json")

    def test_shared_dependency_change(self):
        self.manifest("2.5.0", dependency="2.0.0")
        self.check(True, "package.json")

    def test_transitive_lockfile_change(self):
        self.manifest("2.4.0", nested="2.0.0")
        self.check(True, "package-lock.json")

    def test_rust_change_with_web_release(self):
        self.manifest("2.5.0")
        self.write("src-tauri/src/main.rs", "fn main() { rust changed with web release }")
        self.check(True, "src-tauri/src/main.rs")

    def test_supabase_change_does_not_hide_desktop_change(self):
        self.write("supabase/migrations/126_example.sql", "new")
        self.write("src-tauri/src/main.rs", "fn main() { desktop changed }")
        self.check(True, "src-tauri/src/main.rs")

    def test_shared_source(self):
        self.write("src/lib/ToastContext.tsx", "changed")
        self.check(True, "src/lib/ToastContext.tsx")

    def test_desktop_config_and_workflow(self):
        self.write("vite.desktop.config.ts", "changed")
        self.write(".github/workflows/ci-desktop.yml", "changed")
        self.check(True, "vite.desktop.config.ts")

    def test_rename_out_of_desktop(self):
        self.git("mv", "src-tauri/src/main.rs", "src/apps/chamados/main.rs")
        self.check(True, "src-tauri/src/main.rs")

    def test_unknown_path(self):
        self.write("new-build.config.js", "changed")
        self.check(True, "new-build.config.js")

    def test_corrupt_package_json(self):
        self.write("package.json", "{invalid")
        self.check(True, "package.json")

    def test_deleted_manifest(self):
        (self.root / "package-lock.json").unlink()
        self.check(True, "package-lock.json")

    def test_empty_diff(self):
        self.check(False)

    def test_bad_sha_fails(self):
        with self.assertRaises(ValueError):
            desktop_impact(self.root, "bad", self.base)


if __name__ == "__main__":
    unittest.main()
