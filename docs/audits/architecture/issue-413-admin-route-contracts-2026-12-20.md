# Issue #413 — contratos das rotas administrativas

**Data:** 20/12/2026
**Base:** `main`, após a integração da PR #666
**Escopo:** auditoria documental das rotas administrativas; nenhuma alteração de runtime, contrato, migration, banco, secret, variável, Worker, schedule ou produção.

## 1. Resultado executivo

A matriz runtime da PR #661 identifica 11 rotas administrativas. Nesta revisão, os módulos de registro foram inspecionados diretamente:

- `api/modules/admin/audit_routes.py`
- `api/modules/admin/backup_list_routes.py`
- `api/modules/admin/backup_routes.py`
- `api/modules/admin/membership_routes.py`
- `api/modules/admin/rejection_routes.py`
- `api/modules/admin/access.py`

As rotas já estão parcialmente extraídas em módulos Admin, mas ainda são registradas no objeto Flask composto pelo entrypoint legado. Extração de handlers não equivale a bootstrap independente.

As rotas de auditoria e backups usam guardas de super-admin e, nas operações mutáveis, Actions globais adicionais. As rotas de membership e rejeição usam `require_admin`; as operações de membership delegam invariantes ao banco/RPCs. A rota `/api/admin/wipe` permanece no handler raiz; seu contrato destrutivo, token adicional, consumidor frontend, lista nominal das 29 tabelas e comportamento de falha parcial estão documentados. Permanecem pendentes a cobertura de testes específica e a avaliação de auditoria server-side.

## 2. Matriz rota a rota

| Método e rota | Handler / módulo | Autenticação e autorização | Dados e efeitos | Consumidor / teste / observação |
|---|---|---|---|---|
| `GET /api/admin/audit-logs` | `admin_audit_logs_list`, `modules.admin.audit_routes` | `require_auth`; Action global `admin.audit.view`; `require_super_admin()` | Lê até 100 linhas de `workspace_audit_logs`, ordenadas por `created_at.desc`; Supabase/PostgREST, timeout 15s. | Consumidor confirmado: `BackupsPage` → `workspaceBackupService.listAuditLogs()` em `src/core/workspaces/backupService.ts`. |
| `GET /api/admin/backups` | `admin_backups_list`, `modules.admin.backup_list_routes` | `require_auth` + `require_super_admin()`; sem Action explícita no handler. | Lê `workspace_backups` não expirados, ordenados por criação; timeout 15s. | `BackupsPage` consome a listagem. Documentação antiga que descreve POST para listagem está divergente: runtime é GET. |
| `POST /api/admin/backups/prune` | `admin_backups_prune`, `modules.admin.backup_routes` | `require_auth`; Action global `admin.backup.delete`; `require_super_admin()`. | DELETE em `workspace_backups` com `expires_at < now`; operação de limpeza em lote. | `BackupsPage.pruneExpired()`. Preservar limite temporal e comportamento de erro. |
| `POST /api/admin/backups/<backup_id>/restore` | `admin_backups_restore`, `modules.admin.backup_routes` | `require_auth`; Action global `admin.backup.restore`; `require_super_admin()`; valida ID e payload do backup. | Lê backup; valida TTL e `workspace_data`; faz upsert em `workspaces`; grava `workspace_audit_logs`; remove backup consumido. Chamadas sequenciais, timeout 15s. | `BackupsPage` chama restore. Há múltiplos efeitos não transacionais no handler HTTP; qualquer refatoração deve preservar ordem, respostas e comportamento parcial. |
| `DELETE /api/admin/backups/<backup_id>` | `admin_backups_delete`, `modules.admin.backup_routes` | `require_auth`; Action global `admin.backup.delete`; `require_super_admin()`; valida ID. | DELETE de uma linha em `workspace_backups`. | A interface de backups tem operação de exclusão; consumidor direto deve permanecer confirmado no inventário de frontend. Não inferir rota morta pela busca incompleta. |
| `POST /api/admin/users/<user_id>/membership` | `admin_upsert_membership`, `modules.admin.membership_routes` | `require_auth` + `require_admin`; valida UUID, workspace e slug de role. | RPC `admin_upsert_membership` (migration 072). Cria/atualiza membership de uma unidade e ativa; exige profile `active`. | Consumidor confirmado: `AccessConfigurationSection.tsx` via `adminService.setMembership()`. Manter contrato do payload e erros mapeados. RPC é a fronteira de invariantes. |
| `DELETE /api/admin/users/<user_id>/membership` | `admin_remove_membership`, `modules.admin.membership_routes` | `require_auth` + `require_admin`; valida UUID e workspace. | RPC `admin_remove_membership` (migration 072); idempotente; remoção pode resultar em `removed=false`; dependentes de `managed_by` podem ser anulados via FK. Não exige profile active. | Consumidor confirmado: `AccessConfigurationSection.tsx` via `adminService.removeMembership()`. Não trocar por DELETE direto em PostgREST: preservar RPC e suas garantias. |
| `POST /api/admin/users/<user_id>/manager` | `admin_set_manager`, `modules.admin.membership_routes` | `require_auth` + `require_admin`; valida UUIDs e workspace. | RPC `admin_set_manager` (migration 072); trigger de banco protege mesma unidade, gestor ativo e ausência de ciclo. Exige profile active. | Consumidor confirmado: `AccessConfigurationSection.tsx` via `adminService.setMembershipManager()`. Preservar a validação estrutural no banco, além da validação HTTP. |
| `POST /api/admin/users/<user_id>/reject` | `admin_reject_user`, `modules.admin.rejection_routes` | `require_auth` + `require_admin`; docstring define super-admin-only. | Lê `profiles`; transição condicional `pending → rejected`; desativa identidade Auth; tenta compensar profile se ban falhar; grava auditoria em `app_audit_logs` via helper. Não apaga profile nem `auth.users`. | Consumidores confirmados: `RequestsPage.tsx`, `UserDetailPage.tsx` e `NotificationsSheet.tsx`, via `adminService.rejectUser()`. Preservar condição atômica, idempotência, conflito 409 e compensação; nunca substituir por delete. |
| `POST /api/admin/workspaces/<workspace_id>/delete` | `admin_workspace_delete_with_backup`, `modules.admin.backup_routes` | `require_auth`; Action global `admin.workspace.delete`; `require_super_admin()`; valida UUID. | Lê `workspaces`; cria `workspace_backups` com TTL; deleta workspace; grava `workspace_audit_logs`; prune best-effort. Chamadas sequenciais, timeout 15s. | `WorkspaceGate` chama a rota. Depois também chama `workspaceService.remove`, que pode executar remoção direta no Supabase: fluxo redundante e risco de segunda exclusão sem backup/auditoria. Não alterar sem mapear efeitos e corrigir contrato de forma coordenada. |
| `POST /api/admin/wipe` | `admin_wipe`, handler `root_api` em `api/app.py` | `require_auth` + `require_admin` + Action global `admin.system.wipe`; também exige `X-Wipe-Token` igual a `WIPE_TOKEN`. O handler documenta exigência de super-admin; frontend só exibe o controle para `user.is_super_admin`. | Executa DELETE sequencial na allowlist `WIPE_TABLES` de tabelas operacionais (29 tabelas segundo auditoria anterior; filhos primeiro para respeitar FKs). Workspaces, perfis e cargos são preservados. O token ausente/incorreto bloqueia a operação. Auditoria anterior registra ausência de log server-side específico do wipe. | Consumidor confirmado: `SettingsPage.tsx` → `wipeAllData()` em `src/lib/reset.ts`; duas confirmações explícitas. Após sucesso no servidor, limpa chaves `localStorage` com prefixo `labhub_` e IndexedDB `labhub`, depois recarrega. `VITE_WIPE_TOKEN` é enviado no header `X-Wipe-Token`. Operação destrutiva; preservar dupla confirmação, guards e ordem. |

## 3. Guardas e fronteiras de autorização

### 3.1 Rotas globais de auditoria e backup

As rotas de auditoria e backup chamam `require_super_admin()`. Nas mutações de prune, restore, delete de backup e exclusão de workspace, também aplicam Actions globais:

- `admin.audit.view`
- `admin.backup.delete`
- `admin.backup.restore`
- `admin.workspace.delete`

A verificação da Action não substitui a guarda explícita de super-admin. A listagem de backups e a rota de auditoria não possuem Action adicional no próprio decorator/handler além da guarda de super-admin.

### 3.2 Membership e rejeição

As três rotas de membership e a rota de rejeição usam `require_admin`. O contrato da migration 072 e dos triggers associados é parte da autorização/integridade: o handler valida formato e chama RPC; o banco aplica invariantes de membership e hierarquia.

Na rejeição, a transição condicional no UPDATE é a garantia contra corrida entre leitura e escrita. O ban no Auth só ocorre se o UPDATE realmente retornou linha. Se o ban falha, há tentativa de rollback condicional. Esse comportamento não deve ser simplificado para uma sequência não condicional.

### 3.3 Wipe global

`POST /api/admin/wipe` é um fluxo distinto das operações de backup: exige sessão, `require_admin`, Action global `admin.system.wipe` e comparação do header `X-Wipe-Token` com `WIPE_TOKEN`. A tela `SettingsPage` restringe a ação a `is_super_admin` e exige duas confirmações; após sucesso remoto, `reset.ts` remove dados locais (`localStorage` `labhub_*` e IndexedDB `labhub`). A allowlist `WIPE_TABLES` contém 29 tabelas operacionais, excluindo workspaces, perfis e cargos, na ordem atual: `public.tv_music_tracks`, `public.tv_music_queues`, `public.tv_gallery_photos`, `public.tv_galleries`, `public.tv_schedule_targets`, `public.tv_schedule_days`, `public.tv_schedules`, `public.tv_events`, `public.tv_playlists`, `public.tv_announcements`, `public.tv_calendar_cache`, `public.tv_urgent_announcements`, `public.tv_activation_codes`, `public.tablet_reservations`, `public.chamados_tickets`; `stock.stock_movements`, `stock.stock_maintenance`, `stock.inventory_counts`, `stock.inventory_cycles`, `stock.stock_kits`, `stock.notifications`, `stock.stock_items`; `pcare.action_logs`, `pcare.pc_checklists`, `pcare.checklist_templates`, `pcare.part_usage`, `pcare.maintenance`, `pcare.parts`, `pcare.pcs`. O handler percorre a lista sequencialmente, sem transação nem rollback: `204` vira `ok`, `404` vira `sem-tabela`, outros status viram `HTTP <status>` e exceções viram `erro` (com log técnico); mesmo com falhas por tabela, continua o loop e retorna o mapa `wipe` em HTTP 200. Portanto, sucesso HTTP não significa que todas as tabelas foram limpas. Não foi identificado log de auditoria de negócio específico do wipe. Não confundir o token `VITE_WIPE_TOKEN`, enviado pelo bundle frontend, com um segredo server-side.

### 3.4 Workspace e isolamento

As rotas administrativas globais operam com credenciais de serviço e não usam filtro por workspace no handler. Isso é compatível com o escopo super-admin global, mas torna indispensável preservar a guarda de autorização antes de cada acesso. Não reclassificar essas rotas como operações de administrador local.

## 4. Consumidores frontend e divergências

Consumidores e referências encontrados na auditoria anterior:

- `BackupsPage`: GET de backups, prune, restore e ações de backup.
- `WorkspaceGate`: POST de exclusão de workspace com backup.
- `workspaceService.remove` / `useWorkspaces.remove`: caminho adicional de remoção direta do workspace; chamado após a rota com backup no fluxo identificado.
- Membership: `AccessConfigurationSection.tsx` chama `setMembership`, `removeMembership` e `setMembershipManager` por `adminService`.
- Rejeição: `RequestsPage.tsx`, `UserDetailPage.tsx` e `NotificationsSheet.tsx` chamam `adminService.rejectUser()`.
- Wipe global: `SettingsPage.tsx` apresenta a ação somente para super-admin, pede duas confirmações e chama `wipeAllData()`; `src/lib/reset.ts` envia `X-Wipe-Token` e só limpa os dados locais após sucesso remoto.
- A busca estática não comprova ausência de consumidores externos, scripts manuais ou chamadas dinâmicas. A ausência de referência textual não autoriza remoção.

Divergências documentais já observadas:
- A documentação de backups descreve listagem como POST; runtime e frontend usam GET.
- A referência de `/api/admin/audit-logs` descreve RBAC logs, mas o handler consulta `workspace_audit_logs`.
- O fluxo de exclusão de workspace combina endpoint com backup/auditoria e uma segunda remoção direta no cliente; precisa de tratamento próprio, não de limpeza oportunista nesta auditoria.

## 5. Testes e evidências que devem acompanhar futura extração

A suíte de API contém cobertura administrativa para guards, payloads, RPCs, isolamento e operações de backup/membership/rejeição. Antes de mover qualquer handler, confirmar e ampliar cobertura para:

1. Matriz de status HTTP para usuário anônimo, admin local, super-admin e usuário sem Action.
2. Rejeição concorrente: profile deixa de estar pending entre leitura e UPDATE; nenhuma identidade aprovada pode ser banida.
3. Falha do Auth ban e compensação condicional do profile.
4. Restore: backup ausente/expirado/inválido, falha no upsert, auditoria e consumo do backup.
5. Exclusão de workspace: backup deve ser criado antes da exclusão; falha ao criar backup deve impedir delete; falha de auditoria/prune deve manter o comportamento documentado.
6. RPCs de membership: validação de profile active, idempotência de remoção, workspace correto, manager ativo e ausência de ciclos.
7. Consumidores frontend: contratos HTTP, payloads e comportamento após sucesso/falha.
8. `/api/admin/wipe`: adicionar testes para cada resultado por tabela (`ok`, `sem-tabela`, status HTTP e exceção), confirmar que falhas parciais permanecem visíveis no payload HTTP 200, validar token e avaliar auditoria server-side.

Os testes não substituem verificação dos guards reais nem das funções SQL. A migration 072 e os triggers/FKs que protegem `managed_by` precisam permanecer no conjunto de evidências.

## 6. Limites e riscos de arquitetura

- Os módulos Admin recebem dependências por injeção e registram handlers, mas ainda são compostos no Flask compartilhado.
- `api/app.py` ainda importa o singleton legado de `src/apps/reservalab/api/app.py`; esta PR não elimina a dependência estrutural do bootstrap.
- Credenciais service_role ignoram RLS. O controle de acesso HTTP e as políticas/RPCs são fronteiras críticas e devem ser testadas fail-closed.
- As sequências de restore, rejeição e exclusão de workspace possuem múltiplos passos HTTP; não presumir atomicidade transacional.
- A rota `/api/admin/wipe` permanece pendente e não pode ser considerada auditada por estar listada no inventário.
- A duplicidade entre endpoint de exclusão com backup e remoção direta no frontend é um risco identificado, não uma autorização para mudar comportamento nesta PR.

## 7. Próximos passos para a Issue #413

1. Lista nominal das 29 tabelas e semântica de falha parcial agora documentadas; ainda avaliar testes específicos e estratégia de auditoria do wipe.
2. Completar referência frontend por chamada, tela e permissão para membership/rejeição/backup/wipe.
3. Fechar as rotas restantes da matriz runtime, incluindo handlers ainda no legado.
4. Mapear consumidores dinâmicos/externos e workflows.
5. Executar prova de bootstrap independente em testes isolados, sem remover imports ou inicializações antes da matriz completa.
6. Só então propor extrações pequenas com testes de contrato e regressão.

## 8. Não alterar nesta etapa

Não remover rotas, RPCs, migrations, tabelas, colunas, triggers, guards, Actions, shims, imports legados, credenciais, schedules ou integrações. Não executar operações de banco nem alterar Supabase, Redis, QStash, Worker, Vercel ou produção. Esta PR documenta evidências e pendências; não fecha a Issue #413.
