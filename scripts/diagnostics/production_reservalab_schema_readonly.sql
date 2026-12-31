-- LabHub / ReservaLab — diagnóstico somente leitura de produção
-- Execute no SQL Editor do projeto Supabase de PRODUÇÃO.
-- Este arquivo contém exclusivamente SELECT/CTE e consultas ao catálogo.
-- Não executa DDL/DML, não altera schema, dados ou histórico de migrations.

-- 1) Existência das relações relevantes.
SELECT n.nspname AS schema_name, c.relname AS relation_name,
       CASE c.relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'partitioned_table'
         WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized_view'
         WHEN 'f' THEN 'foreign_table' ELSE c.relkind::text END AS relation_type,
       c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('lab_reservations','workspaces','profiles','roles',
                    'role_permissions','memberships','membership_overrides')
ORDER BY c.relname;

-- 2) Colunas, tipos, nulabilidade e defaults da tabela existente.
SELECT ordinal_position, column_name, data_type, udt_name, is_nullable,
       column_default, character_maximum_length
FROM information_schema.columns
WHERE table_schema='public' AND table_name='lab_reservations'
ORDER BY ordinal_position;

-- 3) Constraints e suas definições.
SELECT con.conname, con.contype, con.convalidated,
       pg_get_constraintdef(con.oid, true) AS definition
FROM pg_constraint con
JOIN pg_class rel ON rel.oid=con.conrelid
JOIN pg_namespace ns ON ns.oid=rel.relnamespace
WHERE ns.nspname='public' AND rel.relname='lab_reservations'
ORDER BY con.contype, con.conname;

-- 4) Índices e definições.
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname='public' AND tablename='lab_reservations'
ORDER BY indexname;

-- 5) Policies RLS.
SELECT p.polname, p.polcmd, p.polpermissive,
       ARRAY(SELECT r.rolname FROM pg_roles r WHERE r.oid=ANY(p.polroles)) AS roles,
       pg_get_expr(p.polqual,p.polrelid) AS using_expression,
       pg_get_expr(p.polwithcheck,p.polrelid) AS with_check_expression
FROM pg_policy p
JOIN pg_class c ON c.oid=p.polrelid
JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname='lab_reservations'
ORDER BY p.polname;

-- 6) Triggers ativos e funções chamadas.
SELECT t.tgname, t.tgenabled, pg_get_triggerdef(t.oid,true) AS trigger_definition,
       pn.nspname AS function_schema, proc.proname AS function_name,
       pg_get_function_identity_arguments(proc.oid) AS function_arguments
FROM pg_trigger t
JOIN pg_class c ON c.oid=t.tgrelid
JOIN pg_namespace n ON n.oid=c.relnamespace
JOIN pg_proc proc ON proc.oid=t.tgfoid
JOIN pg_namespace pn ON pn.oid=proc.pronamespace
WHERE n.nspname='public' AND c.relname='lab_reservations'
  AND NOT t.tgisinternal
ORDER BY t.tgname;

-- 7) Funções ReservaLab relevantes: assinatura, retorno, segurança e definição.
SELECT n.nspname AS function_schema, p.proname,
       pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_get_function_result(p.oid) AS return_type,
       p.prosecdef AS security_definer,
       p.proconfig AS function_settings,
       pg_get_functiondef(p.oid) AS definition
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public'
  AND p.proname IN ('user_can_manage_lab_reservations',
                    'reservelab_workspace_enabled',
                    'guard_lab_reservation_conflict',
                    'enqueue_lab_reservation_notification')
ORDER BY p.proname, arguments;

-- 8) Grants da tabela.
SELECT grantee, privilege_type, is_grantable
FROM information_schema.role_table_grants
WHERE table_schema='public' AND table_name='lab_reservations'
ORDER BY grantee, privilege_type;

-- 9) Histórico de migrations do runner LabHub.
-- O runner usa public.schema_migrations(version, filename, applied_at, duration_ms).
-- Primeiro confirme a existência da tabela e inspecione suas colunas.
SELECT to_regclass('public.schema_migrations') AS migration_history_table;

SELECT ordinal_position, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema='public' AND table_name='schema_migrations'
ORDER BY ordinal_position;

-- Se migration_history_table retornar 'schema_migrations', execute separadamente
-- esta consulta para ver as migrations 133–156 e a linha de baseline:
-- SELECT version, filename, applied_at, duration_ms
-- FROM public.schema_migrations
-- WHERE version BETWEEN '133' AND '156' OR filename='__baseline__'
-- ORDER BY version;
