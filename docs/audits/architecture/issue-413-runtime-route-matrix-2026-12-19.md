# Issue #413 — matriz de rotas runtime (19/12/2026)

**Fonte:** artefato do CI API, run `50554574431`, commit analisado `a517f0708c78c41b35eefc5585138191b2813394` (PR #661). Inventário bruto: [runtime-route-inventory-2026-12-19.json](./runtime-route-inventory-2026-12-19.json).

**Resultado:** 58 regras runtime, sendo 57 em `/api/` e uma rota estática. Distribuição dos handlers: 32 `root_api`, 15 `app` legado, 10 módulos Admin e 1 `flask.app`.

> Inventário runtime regenerado no CI da PR #661; a rota de remoção de membership foi conferida como `DELETE` no `app.url_map`. Esta é a matriz-base, não uma auditoria de segurança concluída. O inventário prova path, métodos, endpoint e módulo do handler; não prova autenticação efetiva, autorização/RBAC, tabelas/RPCs, consumidores ou ausência de consumidores. “Pendente” significa que o corpo do handler e as funções chamadas ainda precisam ser inspecionados. Não remover nem alterar rotas com base apenas neste mapa.

| Métodos | Path | Endpoint | Handler runtime | Autenticação / autorização | Tabelas / RPCs | Serviços / efeitos | Consumidores | Testes / contratos | Risco inicial |
|---|---|---|---|---|---|---|---|---|---|
| `GET` | `/api/admin/audit-logs` | `admin_audit_logs_list` | `modules.admin.audit_routes` | `require_auth` + Action global `admin.audit.view` + `require_super_admin()` | `workspace_audit_logs` (até 100; `created_at.desc`) via Supabase/PostgREST | Leitura; timeout 15s | `BackupsPage` → `workspaceBackupService.listAuditLogs()` (`src/core/workspaces/backupService.ts`); sem consumidor externo confirmado | Suíte API Admin cobre guards; teste específico de contrato/rota ainda precisa ser associado nominalmente | Médio — leitura global privilegiada; preservar super-admin + Action |
| `GET` | `/api/admin/backups` | `admin_backups_list` | `modules.admin.backup_list_routes` | `require_auth` + `require_super_admin()`; sem Action explícita no handler | `workspace_backups` não expirados, ordenados por criação; Supabase/PostgREST, timeout 15s | Leitura de backups globais | `BackupsPage`; sem consumidor externo confirmado. Documentação antiga que indica POST diverge do runtime GET | Suíte API Admin; associar casos específicos de acesso/erro antes de extração | Médio — leitura global de backups; preservar super-admin |
| `DELETE` | `/api/admin/backups/<backup_id>` | `admin_backups_delete` | `modules.admin.backup_routes` | `require_auth` + Action global `admin.backup.delete` + `require_super_admin()`; valida ID | DELETE em `workspace_backups` por ID; timeout 15s | Exclusão de um backup | Interface `BackupsPage` possui ação de exclusão, mas chamada direta ainda não confirmada; não inferir rota morta | Suíte API Admin; confirmar caso específico e payload frontend | Alto — exclusão privilegiada; consumidor direto pendente |
| `POST` | `/api/admin/backups/<backup_id>/restore` | `admin_backups_restore` | `modules.admin.backup_routes` | `require_auth` + Action global `admin.backup.restore` + `require_super_admin()`; valida ID/payload | Lê `workspace_backups`; valida TTL/`workspace_data`; upsert `workspaces`; grava `workspace_audit_logs`; consome backup | Múltiplas chamadas sequenciais, timeout 15s; não transacional | `BackupsPage` chama restore | Suíte API Admin cobre operações de backup; cenários de falha parcial/ordem precisam ser garantidos explicitamente | Alto — restauração global com efeitos sequenciais |
| `POST` | `/api/admin/backups/prune` | `admin_backups_prune` | `modules.admin.backup_routes` | `require_auth` + Action global `admin.backup.delete` + `require_super_admin()` | DELETE em `workspace_backups` onde `expires_at < now` | Limpeza em lote; timeout 15s | `BackupsPage.pruneExpired()` | Suíte API Admin; preservar limite temporal e comportamento de erro | Alto — exclusão em lote privilegiada |
| `POST` | `/api/admin/users/<user_id>/manager` | `admin_set_manager` | `modules.admin.membership_routes` | `require_auth` + `require_admin`; valida UUIDs/workspace | RPC `admin_set_manager` (migration 072); trigger 045 valida mesma unidade, gestor ativo e ausência de ciclo | Atualiza/limpa `managed_by`; exige profile active; RPC/trigger são fronteira de integridade | `AccessConfigurationSection.tsx` → `adminService.setMembershipManager()` | Suíte API Admin + invariantes SQL; testar workspace, gestor ativo e ciclo antes de extração | Alto — alteração hierárquica; manter validação no banco |
| `DELETE` | `/api/admin/users/<user_id>/membership` | `admin_remove_membership` | `modules.admin.membership_routes` | `require_auth` + `require_admin`; valida UUID/workspace | RPC `admin_remove_membership` (migration 072); FK 045 pode limpar `managed_by` dependente | Idempotente (`removed=false` se ausente); não exige profile active | `AccessConfigurationSection.tsx` → `adminService.removeMembership()` | Suíte API Admin + migration/RPC; preservar idempotência e efeito FK | Alto — revogação de acesso; não substituir por DELETE direto |
| `POST` | `/api/admin/users/<user_id>/membership` | `admin_upsert_membership` | `modules.admin.membership_routes` | `require_auth` + `require_admin`; valida UUID, workspace e role slug | RPC `admin_upsert_membership` (migration 072) | Cria/atualiza membership de uma unidade, ativa membership suspensa/removida; exige profile active; `managed_by` preservado | `AccessConfigurationSection.tsx` → `adminService.setMembership()` | Suíte API Admin + RPC; preservar payload, erros mapeados e invariantes do banco | Alto — concessão/alteração de acesso |
| `POST` | `/api/admin/users/<user_id>/reject` | `admin_reject_user` | `modules.admin.rejection_routes` | `require_auth` + `require_admin` (docstring define super-admin-only) | Lê/atualiza `profiles`; desativa identidade via Auth Admin; auditoria em `app_audit_logs` via helper | Transição condicional `pending → rejected`; idempotência; conflito 409; compensação condicional se ban falha; não apaga profile/Auth user | `RequestsPage.tsx`, `UserDetailPage.tsx`, `NotificationsSheet.tsx` → `adminService.rejectUser()` | Suíte API Admin; preservar teste concorrente, ban/rollback e estados 200/409/502 | Alto — decisão de acesso e identidade; sequência sensível a corrida |
| `POST` | `/api/admin/wipe` | `admin_wipe` | `root_api` | `require_auth` + `require_admin` + Action `admin.system.wipe` + header `X-Wipe-Token` (`WIPE_TOKEN`); handler documenta super-admin; UI restringe a `is_super_admin` | DELETE sequencial em allowlist `WIPE_TABLES` (29 tabelas operacionais); preserva workspaces/perfis/cargos | Sem transação/rollback; continua após falhas; HTTP 200 pode conter falhas por tabela; token frontend `VITE_WIPE_TOKEN` não é segredo server-side; limpeza local após sucesso remoto | `SettingsPage.tsx` → `wipeAllData()` (`src/lib/reset.ts`); duas confirmações; remove `labhub_*` do localStorage e IndexedDB `labhub` | Suíte API Admin; faltam cenários por resultado (204/404/HTTP/exception), falha parcial e auditoria server-side | Crítico — operação destrutiva global; preservar guards, token, ordem e relatório parcial |
| `POST` | `/api/admin/workspaces/<workspace_id>/delete` | `admin_workspace_delete_with_backup` | `modules.admin.backup_routes` | `require_auth` + Action `admin.workspace.delete` + `require_super_admin()`; valida UUID | Lê `workspaces`; cria `workspace_backups` com TTL; deleta workspace; grava `workspace_audit_logs`; prune best-effort | Sequência HTTP não transacional; timeout 15s; backup precisa preceder delete | `WorkspaceGate`; depois chama também `workspaceService.remove`, que pode fazer segunda remoção direta sem backup/auditoria | Suíte API Admin; testar falhas em cada etapa e confirmar contrato frontend duplicado | Crítico — exclusão global; risco de segunda remoção no cliente |
| `GET` | `/api/app-notifications` | `app_notifications_list` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Médio — leitura (validar escopo/custo) |
| `POST` | `/api/app-notifications` | `app_notifications_persist` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/chamados` | `chamados_create` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/chamados` | `chamados_list` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Médio — leitura (validar escopo/custo) |
| `DELETE,GET,PATCH` | `/api/chamados/<ticket_id>` | `chamados_manage` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/chamados/<ticket_id>/claim` | `chamados_claim` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/chamados/<ticket_id>/events` | `chamados_events_create` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/chamados/<ticket_id>/events` | `chamados_events_list` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Médio — leitura (validar escopo/custo) |
| `POST` | `/api/chamados/<ticket_id>/feedback` | `chamados_feedback` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/chamados/<ticket_id>/resume` | `chamados_resume` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/chamados/<ticket_id>/transfer` | `chamados_transfer` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/chamados/auto-archive` | `chamados_auto_archive` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/chamados/photos/purge` | `chamados_photos_purge` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/chamados/photos/qstash/purge` | `chamados_photos_qstash_purge` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/chamados/push/test` | `chamados_push_test` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET,POST` | `/api/chamados/reminders/check` | `chamados_reminders_check` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/chamados/reports` | `chamados_reports` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Médio — leitura (validar escopo/custo) |
| `POST` | `/api/chamados/reports/weekly-email` | `chamados_reports_weekly_email` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/chamados/workflow/outbox/dispatch` | `chamados_workflow_outbox_dispatch` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/chamados/workspaces` | `chamados_workspaces` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Médio — leitura (validar escopo/custo) |
| `GET` | `/api/health` | `health` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Baixo — health (validar monitor) |
| `POST` | `/api/notifications/qstash/tick` | `notifications_qstash_tick` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/notifications/worker` | `notifications_worker` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/public/chamados/<tracking_token>` | `public_chamados_detail` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Médio — leitura (validar escopo/custo) |
| `GET` | `/api/public/chamados/<tracking_token>/events` | `public_chamados_events` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Médio — leitura (validar escopo/custo) |
| `POST` | `/api/public/chamados/<tracking_token>/feedback` | `public_chamados_feedback` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/public/chamados/<tracking_token>/subscribe` | `public_chamados_subscribe` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/push/action` | `push_action` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/push/admin/subscriptions` | `push_admin_subscriptions` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/push/check` | `push_check` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/push/check-all` | `push_check_all` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/push/check-overdue` | `push_check_overdue` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/push/check-pcare` | `push_check_pcare` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/push/notify-loan` | `push_notify_loan` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/push/notify-return` | `push_notify_return` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/push/send` | `push_send` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/push/subscribe` | `push_subscribe` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/push/tablets/cleanup` | `push_tablets_cleanup` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/push/test` | `push_test` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/push/test-device` | `push_test_device` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/reservas` | `api_reservas` | `app` | Pendente | Pendente | Pendente | Pendente | Pendente | Médio — leitura (validar escopo/custo) |
| `GET` | `/api/tv/chamados/display` | `tv_chamados_display` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Médio — leitura (validar escopo/custo) |
| `GET` | `/api/tv/health` | `tv_health` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Baixo — health (validar monitor) |
| `POST` | `/api/tv/public/request` | `public_request_create` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/tv/public/request/context` | `public_request_context` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/tv/request-qr` | `tv_request_qr` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Médio — leitura (validar escopo/custo) |
| `GET` | `/static/<path:filename>` | `static` | `flask.app` | Pendente | Pendente | Pendente | Pendente | Pendente | Médio — leitura (validar escopo/custo) |

## Como fechar cada linha

1. **Autorização:** decorators + validações internas; distinguir sessão, admin/super-admin, RBAC por ação/escopo, workspace ownership, token público, assinatura QStash e credencial cron. Ausência de decorator não significa rota pública.
2. **Dados:** tabelas, views, RPCs, Storage e APIs externas efetivamente chamadas, inclusive por helpers.
3. **Serviços/efeitos:** Supabase, Redis/Upstash, QStash, Push/VAPID, e-mail, Cloudinary; registrar locks, retries, idempotência e limites.
4. **Consumidores:** frontend/hooks/services, workflows, Vercel config/cron, QStash schedules, TV/Tauri, integrações e documentação operacional. Busca textual isolada não prova reachability.
5. **Testes:** testes específicos e contratos; registrar explicitamente quando não houver cobertura.
6. **Risco:** reavaliar depois da inspeção; o rótulo inicial é triagem por mutação/integração, não severidade de vulnerabilidade.

## Próximos blocos

- [ ] Completar os cinco campos pendentes para as 57 rotas API.
- [ ] Mapear separadamente consumidores de cron/QStash e rotas operacionais Push.
- [ ] Revisar especialmente as 32 rotas em `root_api`.
- [ ] Revisar as 15 rotas do legado `app`, preservando ReservaLab e Push.
- [ ] Reconciliar a matriz estática anterior com o inventário runtime e explicar divergências.
- [ ] Validar inicialização e contratos dos consumidores relevantes.
- [ ] Registrar decisão por rota: manter compatibilidade, extrair, migrar consumidor ou remover somente com evidência.

Nenhuma rota, import, serviço, tabela, migration, secret, variável, schedule, Worker ou configuração de produção foi alterada. A issue #413 permanece aberta até completar a análise e os critérios de aceite.
