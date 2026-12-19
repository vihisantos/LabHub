# Issue #413 — matriz de rotas runtime (19/12/2026)

**Fonte:** artefato do CI API, run `50554574431`, commit analisado `a517f0708c78c41b35eefc5585138191b2813394` (PR #661). Inventário bruto: [runtime-route-inventory-2026-12-19.json](./runtime-route-inventory-2026-12-19.json).

**Resultado:** 58 regras runtime, sendo 57 em `/api/` e uma rota estática. Distribuição dos handlers: 32 `root_api`, 15 `app` legado, 10 módulos Admin e 1 `flask.app`.

> Inventário runtime regenerado no CI da PR #661; a rota de remoção de membership foi conferida como `DELETE` no `app.url_map`. Esta é a matriz-base, não uma auditoria de segurança concluída. O inventário prova path, métodos, endpoint e módulo do handler; não prova autenticação efetiva, autorização/RBAC, tabelas/RPCs, consumidores ou ausência de consumidores. “Pendente” significa que o corpo do handler e as funções chamadas ainda precisam ser inspecionados. Não remover nem alterar rotas com base apenas neste mapa.

| Métodos | Path | Endpoint | Handler runtime | Autenticação / autorização | Tabelas / RPCs | Serviços / efeitos | Consumidores | Testes / contratos | Risco inicial |
|---|---|---|---|---|---|---|---|---|---|
| `GET` | `/api/admin/audit-logs` | `admin_audit_logs_list` | `modules.admin.audit_routes` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `GET` | `/api/admin/backups` | `admin_backups_list` | `modules.admin.backup_list_routes` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `DELETE` | `/api/admin/backups/<backup_id>` | `admin_backups_delete` | `modules.admin.backup_routes` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/admin/backups/<backup_id>/restore` | `admin_backups_restore` | `modules.admin.backup_routes` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/admin/backups/prune` | `admin_backups_prune` | `modules.admin.backup_routes` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/admin/users/<user_id>/manager` | `admin_set_manager` | `modules.admin.membership_routes` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `DELETE` | `/api/admin/users/<user_id>/membership` | `admin_remove_membership` | `modules.admin.membership_routes` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/admin/users/<user_id>/membership` | `admin_upsert_membership` | `modules.admin.membership_routes` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/admin/users/<user_id>/reject` | `admin_reject_user` | `modules.admin.rejection_routes` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/admin/wipe` | `admin_wipe` | `root_api` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
| `POST` | `/api/admin/workspaces/<workspace_id>/delete` | `admin_workspace_delete_with_backup` | `modules.admin.backup_routes` | Pendente | Pendente | Pendente | Pendente | Pendente | Alto — mutação/integração (triagem) |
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
