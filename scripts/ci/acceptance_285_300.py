"""Real PostgreSQL acceptance checks for issues #285 and #300.

Only the disposable GitHub Actions PostgreSQL service is supported. Synthetic
migrations run in a separate randomly named database; RBAC fixtures, including
the table-level grants needed to model Supabase defaults, are rolled back.
Never grant EXECUTE to the helper under test or connect to a shared project.
"""
from __future__ import annotations

import uuid

import psycopg
from psycopg import sql

CI_DSN = "postgresql://postgres:postgres@localhost:5432/postgres"


def require_disposable(dsn: str) -> None:
    if dsn != CI_DSN:
        raise RuntimeError("Acceptance checks require the disposable PostgreSQL CI service")


def check_workspace_acl(dsn: str) -> None:
    require_disposable(dsn)
    helper = "public.can_manage_workspace_apps(uuid)"
    with psycopg.connect(dsn) as conn:
        try:
            # PUBLIC is a pseudo-role (OID 0), not a pg_roles entry.
            acl = conn.execute(
                """SELECT has_function_privilege('authenticated', p.oid, 'EXECUTE'),
                          has_function_privilege('anon', p.oid, 'EXECUTE'),
                          has_function_privilege(p.proowner, p.oid, 'EXECUTE'),
                          EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,
                            acldefault('f', p.proowner))) a
                            WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'),
                          p.prosecdef, 'search_path=public' = ANY(p.proconfig)
                   FROM pg_proc p WHERE p.oid = %s::regprocedure""", (helper,)
            ).fetchone()
            assert acl == (True, False, True, False, True, True), (
                "Unexpected helper ACL, SECURITY DEFINER or search_path"
            )

            # The vanilla PG stub lacks Supabase's default PUBLIC-schema table
            # grants. Reproduce only the required relation ACLs in this rolled
            # back transaction; do not grant EXECUTE on either helper.
            conn.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_app_settings TO authenticated")
            conn.execute("GRANT SELECT, INSERT ON public.app_data_backups TO authenticated")
            ws_a, ws_b = uuid.uuid4(), uuid.uuid4()
            for ws in (ws_a, ws_b):
                conn.execute(
                    "INSERT INTO public.workspaces (id, name, slug) VALUES (%s, %s, %s)",
                    (ws, "CI ACL", "ci-acl-" + ws.hex),
                )
            users = {key: uuid.uuid4() for key in ("manager", "viewer", "inactive", "super", "outsider")}
            for key, uid in users.items():
                email = f"ci-acl-{uid.hex}@labhub-ci.test"
                conn.execute(
                    """INSERT INTO auth.users (id, instance_id, aud, role, email,
                       email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                       is_sso_user, is_anonymous)
                       VALUES (%s, '00000000-0000-0000-0000-000000000000',
                       'authenticated', 'authenticated', %s, now(),
                       '{"provider":"email","providers":["email"]}'::jsonb,
                       '{"name":"CI ACL"}'::jsonb, false, false)""", (uid, email)
                )
                updated = conn.execute(
                    "UPDATE public.profiles SET status='active', is_super_admin=%s WHERE id=%s",
                    (key == "super", uid),
                )
                assert updated.rowcount == 1, "Auth fixture failed to create profile"

            for key, role, status in (
                ("manager", "adm", "active"), ("viewer", "vis", "active"),
                ("inactive", "adm", "suspended"),
            ):
                result = conn.execute(
                    """INSERT INTO public.memberships (profile_id, workspace_id, role_id, status)
                       SELECT %s, %s, id, %s FROM public.roles WHERE slug=%s""",
                    (users[key], ws_a, status, role),
                )
                assert result.rowcount == 1, "Missing expected RBAC role"
            assert conn.execute(
                """SELECT count(*) FROM public.role_permissions rp JOIN public.roles r ON r.id=rp.role_id
                   WHERE r.slug='adm' AND rp.action='admin.app.purge' AND rp.scope='workspace'"""
            ).fetchone()[0] == 1, "Missing admin workspace action"

            def as_user(uid):
                conn.execute("SET LOCAL ROLE authenticated")
                conn.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (str(uid),))
                conn.execute("SELECT set_config('request.jwt.claim.role', 'authenticated', true)")
                conn.execute("SELECT set_config('request.jwt.claims', %s, true)",
                             ('{"sub":"' + str(uid) + '","role":"authenticated"}',))
                assert conn.execute(
                    "SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user"
                ).fetchone() == ("authenticated", False, False), "RLS session bypasses policy"

            def denied_insert(table, workspace, app_id):
                try:
                    with conn.transaction():
                        conn.execute(
                            sql.SQL("INSERT INTO public.{} (workspace_id, app_id) VALUES (%s, %s)")
                            .format(sql.Identifier(table)), (workspace, app_id),
                        )
                except psycopg.errors.InsufficientPrivilege as exc:
                    assert "row-level security" in str(exc).lower(), "Denied for wrong reason"
                else:
                    raise AssertionError(f"RLS unexpectedly allowed {table}")

            for key, workspace, allowed in (
                ("super", ws_b, True), ("manager", ws_a, True),
                ("manager", ws_b, False), ("viewer", ws_a, False),
                ("inactive", ws_a, False), ("outsider", ws_a, False),
            ):
                app_id = "ci-" + uuid.uuid4().hex
                as_user(users[key])
                try:
                    assert conn.execute(
                        "SELECT public.can_manage_workspace_apps(%s)", (workspace,)
                    ).fetchone()[0] is allowed, f"Incorrect helper decision: {key}"
                    assert conn.execute(
                        "SELECT public.can_manage_workspace_apps(NULL)"
                    ).fetchone()[0] is False, "NULL workspace must be denied"
                    if allowed:
                        conn.execute(
                            "INSERT INTO public.workspace_app_settings (workspace_id, app_id) VALUES (%s, %s)",
                            (workspace, app_id),
                        )
                        assert conn.execute(
                            "UPDATE public.workspace_app_settings SET settings='{\"ci\":true}' WHERE workspace_id=%s AND app_id=%s",
                            (workspace, app_id),
                        ).rowcount == 1, "Allowed settings update failed"
                        conn.execute(
                            "INSERT INTO public.app_data_backups (workspace_id, app_id) VALUES (%s, %s)",
                            (workspace, app_id),
                        )
                        assert conn.execute(
                            "DELETE FROM public.workspace_app_settings WHERE workspace_id=%s AND app_id=%s",
                            (workspace, app_id),
                        ).rowcount == 1, "Allowed settings delete failed"
                    else:
                        denied_insert("workspace_app_settings", workspace, app_id)
                        denied_insert("app_data_backups", workspace, app_id)
                finally:
                    conn.execute("RESET ROLE")
        finally:
            conn.rollback()
