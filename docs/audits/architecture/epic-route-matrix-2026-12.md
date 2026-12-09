# Epic LabHub — matriz inicial de rotas do backend

**Base:** `main` em `a5896e9c4a957d246390c619d2ae437951323b63` (09/12/2026)  
**Escopo:** inventário estático das declarações Flask em `api/app.py` e `src/apps/reservalab/api/app.py`.  
**Objetivo:** estabelecer uma matriz verificável para mapear consumidores, dependências, efeitos colaterais, contratos e risco de migração Cloudflare.

> Esta é uma fotografia do código. Decorators listados são apenas os decorators externos imediatamente associados à rota; ausência de decorator **não** significa endpoint público ou desprotegido — handlers podem validar token, assinatura, dispositivo, workspace ou autorização manualmente. Não remover nem alterar rotas com base apenas nesta tabela.

## 1. Resultado da extração

| Arquivo | Rotas declaradas | Registro |
|---|---:|---|
| `api/app.py` | 57 | `_route_once` no singleton Flask importado do ReservaLab |
| `src/apps/reservalab/api/app.py` | 15 | `app.route` no objeto Flask criado neste módulo |
| **Total** | **72** | Um único objeto Flask após a composição |

A extração foi feita no HEAD da base indicada, lendo os arquivos completos e associando cada declaração de rota ao handler e aos decorators adjacentes. Métodos e caminhos são os declarados no código.

## 2. Convenções de leitura

- **Decorator:** autenticação/escopo declarado diretamente na rota. Não substitui a leitura do corpo do handler nem das funções chamadas.
- **Consumidor confirmado:** referência encontrada no código do cliente, workflow ou suíte de testes.
- **Consumidor pendente:** ainda precisa de busca de referências por path/método, incluindo strings dinâmicas e integrações externas.
- **Risco:** estimativa de migração, não severidade de vulnerabilidade.
- **Manual:** revisar validações dentro do handler antes de concluir se a rota é pública, autenticada ou protegida por credencial de máquina.

## 3. Rotas de TV — `api/app.py`

| Linha | Método e path | Handler | Decorators externos | Consumidor / observação inicial | Risco |
|---:|---|---|---|---|---|
| 716 | POST `/api/tv/youtube/fetch` | `tv_youtube_fetch` | `require_auth`, `require_workspace`, `require_module_auth('tv')` | Consumidor pendente; revisar dependência YouTube e fluxo legado | Alto |
| 812 | POST `/api/tv/youtube/search` | `tv_youtube_search` | mesmos acima | Consumidor pendente; revisar fluxo legado | Alto |
| 861 | POST `/api/tv/calendar/extract` | `tv_calendar_extract` | mesmos acima | Consumidor pendente; revisar integração externa | Alto |
| 1223 | POST `/api/tv/source/fetch` | `tv_source_fetch` | mesmos acima | Consumidor pendente; revisar SSRF/allowlist e chamadas externas | Alto |
| 1294 | GET `/api/tv/youtube/live` | `tv_youtube_live` | nenhum declarado | Revisão manual obrigatória do handler e do consumidor | Alto |
| 1362 | POST `/api/tv/cloudinary/delete` | `tv_cloudinary_delete` | auth, workspace, módulo TV, `tv.content.manage` | Consumidor pendente; efeito destrutivo em mídia | Alto |
| 1403 | GET `/api/tv/health` | `tv_health` | nenhum declarado | Endpoint de saúde; confirmar se é usado por monitoramento externo | Baixo |
| 1533 | POST `/api/tv/activation/create` | `tv_activation_create` | nenhum declarado | Revisar fluxo de ativação legado e validações internas | Alto |
| 1635 | POST `/api/tv/activation/redeem` | `tv_activation_redeem` | nenhum declarado | **Consumidor confirmado:** `src/tv-desktop/deviceService.ts` | Alto |
| 1727 | POST `/api/tv/devices/provision` | `tv_device_provision` | nenhum declarado | **Consumidor confirmado:** `src/tv-desktop/deviceService.ts` | Alto |
| 1805 | GET `/api/tv/devices` | `tv_devices_list` | nenhum declarado | Revisar autenticação/identidade do dispositivo no handler | Alto |
| 1992 | GET `/api/tv/chamados/display` | `tv_chamados_display` | `require_auth` | **Suíte de testes específica**; consumidor runtime ainda a confirmar | Médio |
| 2066 | POST `/api/tv/station/auto-advance` | `tv_station_auto_advance` | `require_auth` | Consumidor runtime pendente | Médio |
| 2140 | POST `/api/tv/station/auto-advance/backstop` | `tv_station_auto_advance_backstop` | `require_cron` | **Consumidor confirmado:** `.github/workflows/tv-auto-advance.yml` | Alto |
| 2194 | POST `/api/tv/station/report-failure` | `tv_station_report_failure` | `require_auth` | Consumidor runtime pendente | Médio |
| 2289 | GET `/api/tv/request-qr` | `tv_request_qr` | `require_auth` | Revisar cliente que consome QR e fluxo de requisição | Médio |
| 2475 | GET `/api/tv/public/request/context` | `public_request_context` | nenhum declarado | Rota pública por nome; confirmar validação/limites no handler | Médio |
| 2549 | POST `/api/tv/public/request` | `public_request_create` | nenhum declarado | Rota pública por nome; confirmar validação, rate limit e efeitos | Alto |

**Decisão provisória TV:** não remover em bloco as rotas restantes por a interface web de TV ter sido retirada. Ativação/provisionamento e backstop têm consumidores concretos. As rotas antigas de YouTube/calendário/fetch precisam de busca adicional e classificação individual.

## 4. Chamados — `api/app.py`

| Linha | Método e path | Handler | Decorators externos | Consumidor / observação inicial | Risco |
|---:|---|---|---|---|---|
| 3024 | GET `/api/chamados/workspaces` | `chamados_workspaces` | nenhum declarado | Revisar validação interna e consumidor | Médio |
| 3043 | POST `/api/chamados` | `chamados_create` | nenhum declarado | Fluxo central de criação; revisão manual obrigatória | Alto |
| 3225 | POST `/api/chamados/auto-archive` | `chamados_auto_archive` | `require_auth` | Revisar consumidor e idempotência | Alto |
| 3274 | GET `/api/chamados` | `chamados_list` | `require_auth` | Fluxo central; preservar filtros e escopo | Alto |
| 3438 | GET/PATCH/DELETE `/api/chamados/<ticket_id>` | `chamados_manage` | `require_auth` | Fluxo central; métodos têm efeitos e permissões distintos | Alto |
| 4100 | GET `/api/chamados/reports` | `chamados_reports` | `require_auth` | Relatórios; revisar RBAC e custo de consultas | Médio |
| 4242 | GET `/api/public/chamados/<tracking_token>` | `public_chamados_detail` | `require_tracking_token` | Público por token; manter escopo restrito ao chamado | Alto |
| 4257 | GET `/api/public/chamados/<tracking_token>/events` | `public_chamados_events` | `require_tracking_token` | Público por token; revisar paginação/limites | Médio |
| 4397 | POST `/api/public/chamados/<tracking_token>/feedback` | `public_chamados_feedback` | `require_tracking_token` | Público por token; efeito persistente | Alto |
| 4419 | POST `/api/public/chamados/<tracking_token>/subscribe` | `public_chamados_subscribe` | `require_tracking_token` | Público por token; inscrição Push | Alto |
| 4445 | POST `/api/chamados/push/test` | `chamados_push_test` | `require_auth` | Teste de Push; revisar elegibilidade e rate limit | Médio |
| 5906 | POST `/api/chamados/workflow/outbox/dispatch` | `chamados_workflow_outbox_dispatch` | `require_cron` | Worker/cron; preservar claim, retry e idempotência | Alto |
| 5924 | GET/POST `/api/chamados/reminders/check` | `chamados_reminders_check` | `require_cron` | Cron; preservar store PostgreSQL, locks e retry | Alto |
| 6946 | GET `/api/chamados/<ticket_id>/events` | `chamados_events_list` | `require_auth` | Timeline interna; preservar ownership/escopo | Alto |
| 7060 | POST `/api/chamados/<ticket_id>/events` | `chamados_events_create` | `require_auth` | Escrita de eventos e notificações | Alto |
| 7147 | POST `/api/chamados/<ticket_id>/feedback` | `chamados_feedback` | `require_auth` | Feedback autenticado; distinguir da rota pública | Médio |
| 7214 | POST `/api/chamados/<ticket_id>/claim` | `chamados_claim` | `require_auth` | Atribuição/claim; preservar concorrência e ownership | Alto |
| 7395 | POST `/api/chamados/<ticket_id>/resume` | `chamados_resume` | `require_auth` | Workflow de status; revisar transições | Alto |
| 7553 | POST `/api/chamados/<ticket_id>/transfer` | `chamados_transfer` | `require_auth` | Transferência; preservar escopo e eventos | Alto |
| 7851 | POST `/api/chamados/reports/weekly-email` | `chamados_reports_weekly_email` | auth, admin, `ticket.weeklyEmail` global | E-mail externo; revisar rate limit e execução | Alto |
| 7919 | POST `/api/chamados/photos/purge` | `chamados_photos_purge` | `require_cron` | Cron legado; confirmar schedule ativo antes de qualquer mudança | Alto |
| 7933 | POST `/api/chamados/photos/qstash/purge` | `chamados_photos_qstash_purge` | nenhum declarado | Callback QStash; `PHOTO_PURGE_PATH` definido em `src/apps/reservalab/api/notification_tick.py`; preservar verificação/replay | Alto |

**Invariante Chamados:** manter contratos, autorização por workspace/usuário, ownership, transições, eventos, timeline, outbox, notificações, retries e comportamento após reconexão. A presença de `require_auth` não substitui RBAC/ownership dentro do handler.

## 5. Notificações — `api/app.py`

| Linha | Método e path | Handler | Decorators externos | Consumidor / observação inicial | Risco |
|---:|---|---|---|---|---|
| 6377 | POST `/api/notifications/worker` | `notifications_worker` | `require_cron` | Worker operacional; confirmar se é fallback/legado frente ao QStash | Alto |
| 6444 | POST `/api/notifications/qstash/tick` | `notifications_qstash_tick` | nenhum declarado | Callback QStash; `TICK_PATH` definido em `src/apps/reservalab/api/notification_tick.py`; validação de assinatura no handler | Alto |
| 6536 | POST `/api/app-notifications` | `app_notifications_persist` | auth, admin | Persistência de notificações in-app; revisar quem realmente chama | Médio |
| 6588 | GET `/api/app-notifications` | `app_notifications_list` | `require_auth` | Leitura do sino; preservar isolamento por usuário/workspace | Médio |

## 6. Administração — `api/app.py`

| Linha | Método e path | Handler | Decorators externos | Consumidor / observação inicial | Risco |
|---:|---|---|---|---|---|
| 6744 | POST `/api/admin/wipe` | `admin_wipe` | auth, admin, `admin.system.wipe` global | Destrutivo; preservar dupla autorização e auditoria | Crítico |
| 6858 | POST `/api/admin/app-data/describe` | `admin_app_data_describe` | auth, workspace, módulo TV, `admin.app.purge` workspace | Preparação de purge; revisar escopo | Alto |
| 6892 | POST `/api/admin/app-data/purge` | `admin_app_data_purge` | mesmos acima | Destrutivo; preservar backup/validação/auditoria | Crítico |
| 8083 | GET `/api/admin/backups` | `admin_backups_list` | `require_auth` | Revisar gate interno e exposição de metadados | Alto |
| 8108 | POST `/api/admin/backups/prune` | `admin_backups_prune` | auth, `admin.backup.delete` global | Destrutivo; revisar idempotência | Alto |
| 8133 | POST `/api/admin/backups/<backup_id>/restore` | `admin_backups_restore` | auth, `admin.backup.restore` global | Destrutivo; preservar validação/backup/auditoria | Crítico |
| 8211 | DELETE `/api/admin/backups/<backup_id>` | `admin_backups_delete` | auth, `admin.backup.delete` global | Destrutivo; revisar ownership do backup | Alto |
| 8237 | GET `/api/admin/audit-logs` | `admin_audit_logs_list` | auth, `admin.audit.view` global | Dados sensíveis; preservar autorização global | Alto |
| 8262 | POST `/api/admin/workspaces/<workspace_id>/delete` | `admin_workspace_delete_with_backup` | auth, `admin.workspace.delete` global | Destrutivo; backup obrigatório | Crítico |
| 8382 | POST `/api/admin/users/<user_id>/membership` | `admin_upsert_membership` | auth, admin legado | Alteração de membership/RBAC; revisar contrato e auditoria | Crítico |
| 8418 | DELETE `/api/admin/users/<user_id>/membership` | `admin_remove_membership` | auth, admin legado | Revogação de acesso; revisar efeitos e auditoria | Crítico |
| 8451 | POST `/api/admin/users/<user_id>/manager` | `admin_set_manager` | auth, admin legado | Alteração de gestão; revisar autorização | Alto |
| 8518 | POST `/api/admin/users/<user_id>/reject` | `admin_reject_user` | auth, admin legado | Rejeição/banimento; preservar auditoria e side effects | Alto |

## 7. ReservaLab e Push — `src/apps/reservalab/api/app.py`

| Linha | Método e path | Handler | Decorators externos | Consumidor / observação inicial | Risco |
|---:|---|---|---|---|---|
| 959 | GET `/api/reservas` | `api_reservas` | nenhum declarado | Frontend ReservaLab; endpoint de leitura de planilha/cache; público por desenho atual, validar dados expostos | Médio |
| 1013 | GET `/api/health` | `health` | nenhum declarado | Health check; confirmar monitor externo | Baixo |
| 1098 | POST `/api/push/subscribe` | `push_subscribe` | `require_auth` | Inscrição Push; preservar vínculo user/workspace | Alto |
| 1175 | POST `/api/push/test-device` | `push_test_device` | `require_auth` | Teste de dispositivo; revisar rate limit e propriedade | Médio |
| 1695 | GET `/api/push/test` | `push_test` | auth, admin legado | Ferramenta administrativa; confirmar consumidor | Médio |
| 1712 | POST `/api/push/send` | `push_send` | auth, admin, `reservelab.push.manage` global | Envio administrativo; preservar segmentação e limites | Alto |
| 2253 | POST `/api/push/action` | `push_action` | auth, admin legado | Ação de aprovação/rejeição; revisar autorização por tipo | Alto |
| 2389 | GET `/api/push/check` | `push_check` | `require_cron` | Cron de reservas; confirmar schedule e possível sobreposição com QStash | Alto |
| 2713 | GET `/api/push/admin/subscriptions` | `push_admin_subscriptions` | auth, admin legado | Inspeção de inscrições; dados sensíveis | Alto |
| 2857 | POST `/api/push/notify-loan` | `push_notify_loan` | auth, active stock request, workspace, módulo stock, `stock.movement.create` workspace | **Sem consumidor frontend atual encontrado na revisão de `movementEffects.ts`**: o disparo legado foi removido; manter até confirmar chamadas externas/testes | Médio |
| 2867 | POST `/api/push/notify-return` | `push_notify_return` | mesmos acima | Mesma observação de notify-loan | Médio |
| 2890 | GET `/api/push/check-overdue` | `push_check_overdue` | `require_cron` | Cron de empréstimos vencidos; verificar schedule atual | Alto |
| 2991 | GET `/api/push/check-pcare` | `push_check_pcare` | `require_cron` | Cron PC Care; revisar segmentação por workspace antes de migração | Alto |
| 3282 | GET `/api/push/tablets/cleanup` | `push_tablets_cleanup` | `require_cron` | Retenção de reservas canceladas; confirmar schedule | Alto |
| 3362 | GET `/api/push/check-all` | `push_check_all` | `require_cron` | Agregador cron; código pula produtores periódicos quando QStash está habilitado e mantém limpeza de tablets | Alto |

## 8. Achados iniciais que afetam o plano

1. **Composição acoplada:** `api/app.py` importa o singleton Flask do ReservaLab e adiciona rotas nele. A extração deve começar por teste de bootstrap/identidade e inventário, não por criar outra instância Flask.
2. **TV Desktop continua dependendo do backend:** activation/redeem e devices/provision têm consumidor em `src/tv-desktop/deviceService.ts`; backstop tem workflow GitHub Actions. A remoção da UI web não torna esses endpoints descartáveis.
3. **Callbacks assinados são fronteiras de segurança:** QStash tick e purge usam validação interna; não inferir que estão públicos só pela ausência de decorator.
4. **Cron duplicado/legado precisa de prova:** `check-all`, `check`, `check-overdue`, `check-pcare`, worker e rotas QStash podem coexistir por compatibilidade/fallback. Antes de remover, conferir schedules reais, workflows, configuração e logs.
5. **Push de movimentação:** o frontend `src/apps/stock/utils/movementEffects.ts` documenta remoção do Push legado sem credencial/escopo. As rotas `notify-loan/return` continuam registradas, mas a referência frontend antiga não é prova de uso atual. Não reativar nem remover sem busca completa por consumidores externos e testes.
6. **Autorização:** rotas sem decorators precisam de revisão do corpo do handler; rotas com `require_auth` ainda podem depender de RBAC, ownership e escopo manual. A matriz não é auditoria de segurança concluída.
7. **Efeitos externos e dados:** mídia Cloudinary, Web Push, e-mail, planilhas, Supabase/PostgREST, Redis, PostgreSQL/outbox e QStash exigem mapeamento por handler antes de mover runtime.

## 9. Próxima rodada obrigatória para fechar a matriz

Para cada rota, completar as colunas ainda pendentes com evidência do HEAD:

- [ ] consumidores frontend/Tauri por chamada HTTP (path, método, headers e payload);
- [ ] consumidores em workflows, cron externos, scripts e integrações fora do repositório;
- [ ] autenticação efetiva: decorator + validação manual + RBAC + ownership + RLS;
- [ ] tabelas, RPCs, storage e campos usados;
- [ ] Redis/pg_store/QStash/Cloudinary/Web Push/e-mail/planilhas e comportamento em falha;
- [ ] efeitos colaterais, idempotência, retries, timeout e rate limit;
- [ ] testes de contrato existentes e lacunas;
- [ ] decisão individual: manter, adaptar, extrair, substituir ou remover — sempre com evidência.

## 10. Primeira candidata de baixo risco

Não selecionar ainda uma rota HTTP para migração. Primeiro fechar o mapa de consumidores e dependências. A primeira extração de código deve ser um serviço puro e já coberto por testes, sem alterar o bootstrap Flask, o contrato HTTP, o estado persistido ou o comportamento de produção.

**Status:** 72/72 declarações de rota extraídas e agrupadas; consumidores/dependências/efeitos completos ainda pendentes. Documento de trabalho, não autorização para remoção ou mudança de runtime.


## 11. Segunda rodada — evidências de consumidores e operação (09/12/2026)

Esta rodada complementa a matriz com buscas no código e leitura dos consumidores/configurações. A busca textual é evidência negativa limitada: não prova ausência de consumidores externos, URLs construídas dinamicamente ou chamadas feitas por integrações fora do repositório.

### 11.1 TV legado

| Rota | Evidência encontrada no repositório | Decisão provisória |
|---|---|---|
| POST `/api/tv/youtube/fetch` | Busca por handler/path encontrou somente teste de autenticação em `api/tests/test_auth_layer.py`; não foi encontrado consumidor runtime no índice consultado. | Candidata a descontinuação, ainda bloqueada por confirmação de consumidores externos e histórico operacional. |
| POST `/api/tv/youtube/search` | Busca encontrou somente teste de autenticação em `api/tests/test_auth_layer.py`. | Mesma decisão: não remover ainda. |
| POST `/api/tv/calendar/extract` | Busca encontrou testes de autenticação e proteção SSRF em `api/tests/test_auth_layer.py`; nenhum consumidor runtime encontrado. | Manter proteção SSRF; avaliar descontinuação somente após confirmação externa. |
| POST `/api/tv/source/fetch` | Busca pelo handler não retornou referência indexada. | Evidência insuficiente; revisar manualmente referências de path, strings dinâmicas e logs antes de qualquer decisão. |

A remoção da UI web de TV e a arquitetura Tauri-only reduzem a probabilidade de uso dessas rotas, mas não comprovam que estejam sem consumidores externos. Não remover neste PR.

### 11.2 Push legado de movimentação do Estoque

- `push_notify_loan` e `push_notify_return` delegam para `_notify_stock_movement` e exigem autenticação, conta ativa, workspace, módulo Stock e RBAC `stock.movement.create`.
- `src/apps/stock/utils/movementEffects.ts` declara explicitamente que o Push legado foi removido porque disparos sem token/workspace/confirmação de persistência eram descartados ou arriscados; novos avisos devem nascer de evento persistido no backend.
- A busca por símbolos localizou as declarações das rotas, mas nenhum consumidor frontend atual. Isso reforça a hipótese de legado, não autoriza remoção enquanto não forem verificados clientes externos e chamadas por path.
- Decisão provisória: manter as rotas protegidas, não reativar o fluxo antigo e planejar remoção em PR isolada depois da confirmação externa.

### 11.3 Worker de notificações e cron

- `POST /api/notifications/worker` é descrito no próprio handler como endpoint legado protegido por `CRON_SECRET` e chama `_run_notification_worker`.
- O callback QStash `POST /api/notifications/qstash/tick` também chama o mesmo núcleo de worker e drena o workflow outbox. Portanto, o núcleo não é exclusivo do endpoint legado e não deve ser movido/removido junto com ele.
- `vercel.json` declara somente o cron `/api/push/tablets/cleanup` em `0 6 * * *`; não declara `/api/push/check-all`. O workflow `.github/workflows/tv-auto-advance.yml` chama `/api/tv/station/auto-advance/backstop` a cada 5 minutos com `CRON_SECRET`.
- `GET /api/push/check-all` agrega seis verificações, mas quando `periodic_producers_enabled()` está ativo pula cinco produtores e preserva somente a limpeza de tablets. Isso é uma proteção de coexistência/fallback, não prova de que cron externo foi desativado.
- Decisão provisória: não remover rotas de cron até conferir schedules ativos no provedor, cron-jobs.org, QStash, GitHub Actions e histórico de execução. Preservar a limpeza de tablets e o backstop de TV.

### 11.4 Candidata para extração pura

A lógica de autenticação e verificação de assinatura em `src/apps/reservalab/api/notification_tick.py` já está separada do handler Flask e recebe `receiver_factory`/funções injetáveis em pontos críticos. Entretanto, o módulo ainda lê ambiente e contém publicação de rede; não classificá-lo como serviço puro integral.

Antes de escolher a primeira extração, localizar módulos de domínio sem I/O (especialmente cálculos/seleção de periodicidade e validação de payload), conferir seus testes atuais e provar que a extração não altera os contratos. A separação do worker/outbox, QStash ou bootstrap Flask não é candidata de baixo risco.

### 11.5 Pendências para fechar consumidores externos

- [ ] Conferir todos os schedules QStash ativos e seus destinos/body/cron, sem alterar configuração.
- [ ] Conferir cron-jobs.org e outros agendadores externos para rotas de Push/TV/notificações.
- [ ] Procurar chamadas por path em scripts, dispositivos instalados e integrações fora do GitHub.
- [ ] Verificar logs agregados de acesso por rota, se a retenção permitir, sem expor payloads/PII.
- [ ] Só então classificar rotas sem consumidor como remover/descontinuar, com janela de observação e rollback.

**Status desta rodada:** evidências internas adicionadas; consumidores externos e logs operacionais ainda pendentes. Nenhuma rota, schedule, segredo, migration, contrato ou runtime foi alterado.


### 11.6 Schedules QStash conferidos ao vivo (conta Primary / região US)

Consulta somente leitura realizada em 09/12/2026. Foram encontrados exatamente dois schedules ativos, ambos sem pausa:

| Schedule | Cron UTC | Destino | Body fixo | Retry |
|---|---|---|---|---:|
| `scd_5i69LyhPtLo9X9V6BJrqJ9ET9uzX` | `*/5 * * * *` | `POST /api/notifications/qstash/tick` | `{"job":"labhub-notifications-periodic","version":1}` | 3 |
| `scd_5eNNwdKJgsMLVH3tYYp1MieM1atT` | `30 6 * * 0` | `POST /api/chamados/photos/qstash/purge` | `{"job":"labhub-chamados-photos-purge","version":1}` | 3 |

O schedule periódico de notificações retornou último estado `SUCCESS` na consulta. Não foi encontrado schedule QStash apontando para `/api/notifications/worker`, `/api/push/check-all`, rotas individuais de Push ou TV. Isso reduz a hipótese de que essas rotas sejam acionadas por QStash, mas não exclui cron-jobs.org, Vercel Cron, GitHub Actions, clientes externos ou chamadas manuais.

**Decisão:** manter os dois schedules sem alteração. Considerar QStash mapeado para esta conta/região; cron-jobs.org e outros provedores ainda pendentes.

### 11.7 Workflow GitHub Actions e cron efetivamente configurados (09/12/2026)

Leitura somente dos arquivos da branch-base atual. O diff entre a base anterior da matriz
(`f156e2b`) e `bc576067` não contém alterações em `api/app.py` nem em
`src/apps/reservalab/api/app.py`; as 72 declarações e linhas registradas permanecem
válidas para esses dois arquivos. A base documental, porém, foi atualizada para o HEAD
atual da `main`.

| Origem | Frequência / modo | Endpoint chamado | Observação operacional |
|---|---|---|---|
| `.github/workflows/push-cron.yml` | `3-59/5 * * * *` UTC + `workflow_dispatch` | `GET /api/push/check-all` | Chama o agregador; com QStash como owner dos produtores periódicos, ele pula os cinco produtores periódicos e mantém a limpeza de tablets. |
| Mesmo workflow | Mesma execução | `POST /api/notifications/worker` | Envia `publish_limit=5` e `consume_limit=5`; usa `CRON_SECRET`. |
| Mesmo workflow | Mesma execução | `POST /api/chamados/workflow/outbox/dispatch` | Dispatcher de Chamados; valida resposta JSON e erros/reconciliação. |
| `.github/workflows/tv-auto-advance.yml` | `*/5 * * * *` UTC + `workflow_dispatch` | `POST /api/tv/station/auto-advance/backstop` | Backstop da estação TV; usa `CRON_SECRET`. |
| QStash (Primary / US) | `*/5 * * * *` UTC | `POST /api/notifications/qstash/tick` | Body fixo `labhub-notifications-periodic`; assinatura QStash. |
| QStash (Primary / US) | `30 6 * * 0` UTC | `POST /api/chamados/photos/qstash/purge` | Purge semanal assinado; schedule ativo confirmado em consulta somente leitura. |
| Vercel Cron (`vercel.json`) | `0 6 * * *` UTC | `GET /api/push/tablets/cleanup` | Retenção diária de reservas canceladas. |
| `.github/workflows/photos-cleanup.yml` | Somente `workflow_dispatch` | `POST /api/chamados/photos/purge` | Caminho manual de recuperação; não possui schedule no YAML atual. |

**Interpretação segura:** o workflow `push-cron.yml` continua agendado e não é apenas manual.
Ele executa três endpoints na mesma execução. O schedule QStash periódico também está ativo;
a guarda `periodic_producers_enabled()` evita que `check-all` repita os cinco produtores
periódicos quando QStash é o owner, mas não desativa o worker legado nem o dispatcher
do workflow. Não presumir que esses caminhos são redundantes ou removíveis sem analisar
locks, deduplicação, outbox, logs e comportamento de falha.

**Correção documental necessária:** a seção de agendamentos em
`docs/operations/deployment.md` listava apenas `check-all` para o GitHub Actions e
omitia os dois endpoints adicionais, QStash e o backstop da TV. A tabela foi corrigida
nesta mesma etapa. Nenhum schedule, segredo, endpoint, workflow ou runtime foi alterado.

**Pendências:** confirmar cron-jobs.org e outros provedores externos; observar logs reais
de execução e duração; revisar a interação worker/QStash/dispatcher antes de qualquer
desativação. Não alterar a configuração atual como parte desta auditoria.
