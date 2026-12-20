# Issue #413 — contratos das rotas centrais de Chamados

**Data:** 20/12/2026  
**Base:** `main`, commit `3d1e0fc7c87895fa2b3fc76fec660ee1045c420e` (após PR #667)  
**Escopo:** auditoria estática dos fluxos de domínio e acompanhamento público. Nenhuma alteração de runtime, contrato, banco, migration, secret, variável, Worker, schedule ou produção.

## 1. Resultado executivo

Esta rodada cobre criação, leitura, atendimento, timeline e acompanhamento público. Os handlers continuam em `api/app.py`, registrados no Flask composto pelo entrypoint legado; extração de arquivos não equivale a bootstrap independente.

Achados centrais:

- A criação é pública, aplica rate limit por IP, valida workspace/módulo, grava o ticket sem responsável e devolve o tracking token uma única vez. Só o hash SHA-256 é persistido.
- A lista operacional e a pessoal compartilham `GET /api/chamados`, mas não a autorização: `ticket.view` por workspace versus `reportedByUserId = g.user_id`. A via pessoal não concede acesso à fila.
- O detalhe individual permite leitura pessoal do próprio solicitante somente depois do gate de workspace. PATCH, DELETE e timeline mantêm permissões próprias.
- As mutações combinam RBAC, membership, ownership e transições de estado. Claim, feedback, retomada e transferência usam writes condicionais; o perdedor da corrida não deve criar evento, auditoria ou Push.
- O professor sem conta usa tracking token limitado a um único ticket. O token trafega em `X-Tracking-Token`; o segmento de URL usado pelo cliente é neutro. O ticket é resolvido no servidor.
- Push é produzido pelo domínio Chamados, mas transporte, targeting e entrega pertencem ao Core global. `chamado_push_subscriptions`, `push_subscriptions`, `notification_outbox` e `chamados_workflow_outbox` têm responsabilidades distintas.

Nenhuma ausência de referência textual foi tratada como prova de rota morta ou de inexistência de consumidor externo.

## 2. Matriz de contratos

| Método e rota | Autenticação / autorização | Dados e efeitos | Consumidor confirmado | Testes / limites |
|---|---|---|---|---|
| `GET /api/chamados/workspaces` | Público por design; sem decorator. | Lê `workspaces` via service role; retorna `id,name,slug,location`. | Formulário público do professor. | Não foi localizado teste dedicado da listagem. O gate do módulo é aplicado na criação. |
| `POST /api/chamados` | Público; rate limit por IP. JWT válido opcional só associa `reportedByUserId`; inválido/ausente resulta em anônimo. | Valida campos, foto, workspace e módulo; consulta último número; insere em `chamados_tickets` como `aberto`, sem responsável; persiste hash do token; notifica, agenda workflow, pede tick e grava `app_audit_logs`. Token cru só na resposta inicial. | `TicketForm` → `ticketService.create/createWithToken`. | `test_auth_layer.py`, `test_workspace_isolation.py`, `test_chamados_p2_atomicidade.py`. Não transformar em rota autenticada. |
| `POST /api/chamados/auto-archive` | `require_auth`; super-admin global; demais usuários precisam de `ticket.view` e `ticket.close` nos workspaces. | RPC `auto_archive_resolved_tickets`; transição e evento na mesma transação, com `FOR UPDATE SKIP LOCKED`. | `ticketService.autoArchiveResolved()`, chamado em abertura/refresh explícito/retorno online, não no polling. | Cobertura específica da RPC deve ser confirmada antes de extração. |
| `GET /api/chamados` | `require_auth`; fila operacional exige `ticket.view` por workspace. | Lê `chamados_tickets` com allowlist e projeção defensiva; filtros `workspace_id/status/reportedBy`, paginação `limit/offset` e snapshot completo. | `TicketList` / `TicketsContext` / `useTickets` → `ticketService.pullRemote()`. | `test_chamados_mine_scope.py`, `test_workspace_isolation.py`, `test_chamados_data_minimization.py`. Snapshot incompleto não autoriza remoções do cache. |
| `GET /api/chamados?mine=true` | `require_auth`; identidade vem de `g.user_id`; não exige `ticket.view`. Workspace explícito só estreita por membership. | Filtro obrigatório `reportedByUserId=eq.<JWT sub>`; histórico inclui arquivados. `reportedBy` e e-mail são texto livre, nunca identidade. | `MyTickets` → `useMyTickets` → `ticketService.listMine()`; sem fila, cache compartilhado, Realtime ou fallback operacional. | `test_chamados_mine_scope.py` (A–G), testes de serviço/cache. |
| `GET /api/chamados/<ticket_id>` | `require_auth`; primeiro valida workspace; depois `ticket.view` ou, se negado, o próprio solicitante (`reportedByUserId == g.user_id`). | Lê `chamados_tickets`; `_project_internal_ticket` exclui hash do token e campos internos. | `TicketDetail`: cache da fila ou `ticketService.getByIdRemote()` para deep link pessoal. | `test_chamados_own_ticket_detail.py`, `test_chamados_data_minimization.py`, `test_workspace_isolation.py`. Via pessoal somente leitura. |
| `PATCH /api/chamados/<ticket_id>` | `require_auth`; valida workspace e ownership. Calcula todas as Actions antes de escrever: `ticket.status/close/reopen/assign/edit`. Atribuição exige assigner e destinatário ativo/elegível no workspace do ticket. | Atualiza `chamados_tickets`; pode criar `ticket_events`, auditoria e notificações. Allowlist de campos, transições e motivos estruturados; `em_espera` só sai por retomada; `indeferido` é final. | `ticketService.update/patchRemote`, `useTickets`, `TicketDetail`, ações em lote. | `test_chamados_p2_atomicidade.py`, `test_chamados_p3_retomada_transferencia.py`, testes de transição e isolamento. Não é uma Action genérica. |
| `DELETE /api/chamados/<ticket_id>` | `require_auth`; valida workspace, ownership e `ticket.delete` antes de efeitos. | Apaga `chamados_tickets`; tenta destruir fotos Cloudinary em best-effort; grava auditoria. Falha Cloudinary não reverte delete. | `ticketService.remove()` / operação de remoção em Chamados. | Testes de autorização/isolamento. Risco a avaliar: referências de fotos podem ficar órfãs após apagar o ticket, fora do alcance do purge que parte dos tickets existentes. |
| `POST /api/chamados/<ticket_id>/claim` | `require_auth`; workspace e Action `ticket.claim`; não permite assumir `em_espera`. | PATCH condicional do ticket elegível/sem responsável; somente após sucesso cria evento/auditoria e Push segmentado via Core. | `ticketService.claim()` → ação de começar atendimento. | Suíte de concorrência/autorização; `test_chamados_p3_retomada_transferencia.py` registra que claim rejeita `em_espera`. Não localizado teste isolado com nome `test_chamados_claim.py`. |
| `GET /api/chamados/<ticket_id>/events` | `require_auth` + `ticket.view` no workspace. Ser solicitante não concede timeline interna. | Lê `ticket_events` com projeção própria, sem dados internos de escopo. | `ticketService.getEvents()` → timeline de `TicketDetail`. | `test_auth_layer.py`, `test_chamados_own_timeline.py`, minimização. |
| `POST /api/chamados/<ticket_id>/events` | `require_auth` + `ticket.comment`; valida ownership. | Insere comentário/evento em `ticket_events`; anexos passam pelo fluxo de mídia; notificações podem ser produzidas conforme o evento. | `ticketService.addEvent()` → comentários/anexos em `TicketDetail`. | Testes de eventos, autorização e fotos; confirmar cobertura de falhas Cloudinary/limites antes de extrair. |
| `POST /api/chamados/<ticket_id>/feedback` | `require_auth`; membership e `reportedByUserId == g.user_id`; não exige `ticket.view`. | Núcleo `_write_chamado_feedback` compartilhado com rota pública. Só `resolvido/fechado`; nota 1–5; comentário até 500 caracteres; PATCH condicional em `feedbackRating IS NULL` e status elegível. | `FeedbackReminder` → `ticketService.submitFeedback()`. | `test_chamados_feedback_authenticated.py`, `test_chamados_p2_atomicidade.py`; corrida perdedora recebe 409. |
| `POST /api/chamados/<ticket_id>/resume` | `require_auth`; exige `ticket.status` e `ticket.claim`. Técnico elegível pode retomar `em_espera`, mesmo se havia outro responsável. | PATCH condicional `em_espera → em_atendimento`; ator vira responsável. Evento, auditoria e Push só após escrita vencedora. | `ticketService.resume()` → retomada em `TicketDetail`. | `test_chamados_p3_retomada_transferencia.py`; fakes simulam condição/409, não corrida real no PostgreSQL. |
| `POST /api/chamados/<ticket_id>/transfer` | `require_auth`; responsável atual ou assigner (`ticket.assign`). Destinatário diferente, perfil/membership ativos no workspace do ticket e elegível por `ticket.claim`. | PATCH condicional no status e responsável anteriores; nome canônico do perfil; evento, auditoria e Push após sucesso. | `ticketService.transfer()` → transferência em `TicketDetail`. | `test_chamados_p3_retomada_transferencia.py`, `test_chamados_p2_atomicidade.py`; E2E staging continua sendo evidência separada. |
| `GET /api/public/chamados/<tracking_token>` | Público; `require_tracking_token` valida `X-Tracking-Token` e resolve o ticket. | Lê `chamados_tickets`; retorna `_project_public_ticket`, mais estreita que a projeção interna. | `TicketSuccess`, `TrackPage`, `FeedbackPage` via `publicTicketService.getByToken()`. | `test_tracking_token.py`; credencial limitada a um ticket. |
| `GET /api/public/chamados/<tracking_token>/events` | Público por token; ticket vem de `g.tracking_ticket`, nunca de ID do cliente. | Lê `ticket_events` daquele ticket; projeta evento, autor, conteúdo, fotos, data e motivo estruturado. | `TrackPage` → `publicTicketService.getEvents()`. | `test_tracking_token.py`; não equivale à timeline interna. |
| `POST /api/public/chamados/<tracking_token>/feedback` | Público por token, restrito ao ticket resolvido no servidor. | Reusa `_write_chamado_feedback`; mesmas regras e PATCH atômico do caminho autenticado. | `FeedbackPage` → `publicTicketService.submitFeedback()`. | `test_tracking_token.py`, `test_chamados_p2_atomicidade.py`; os dois caminhos disputam a mesma coluna e só um grava. |
| `POST /api/public/chamados/<tracking_token>/subscribe` | Público por token, restrito ao ticket. | Valida store e grava inscrição em `chamado_push_subscriptions`, chaveada pelo endpoint. Não concede acesso ao workspace. | `publicTicketService.subscribe()`. | `test_tracking_token.py` e fakes de pg_store. Inscrição por ticket não é inscrição global do dispositivo. |

## 3. Fronteiras de dados e notificações

- `chamados_tickets`: registro autoritativo; RLS fechado para `anon` e `authenticated`; service role somente no backend.
- `ticket_events`: timeline, comentários, motivos estruturados e referências de fotos.
- `workspaces`: lista pública de campus e validação do módulo habilitado.
- `app_audit_logs` e `rbac_audit_logs`: auditoria de negócio e de autorização.
- `auto_archive_resolved_tickets`: RPC transacional de arquivamento.
- `chamado_push_subscriptions`: inscrição anônima por ticket; `push_subscriptions`: inscrição global de dispositivo.
- Chamados produz eventos de domínio; Core mantém targeting, subscriptions globais, deduplicação, `notification_outbox`, dispatcher e entrega.
- `chamados_workflow_outbox` permanece separada da `notification_outbox` global. A primeira sustenta o workflow de lembretes por ticket; a segunda sustenta entrega global de notificações.

## 4. Testes e ressalvas

Testes relevantes localizados:

- `api/tests/test_auth_layer.py`: autenticação e preservação de criação pública.
- `api/tests/test_workspace_isolation.py`: isolamento por workspace.
- `api/tests/test_chamados_mine_scope.py`: escopo pessoal da lista.
- `api/tests/test_chamados_own_ticket_detail.py` e `test_chamados_own_timeline.py`: detalhe pessoal e limite da timeline.
- `api/tests/test_chamados_feedback_authenticated.py`: feedback autenticado.
- `api/tests/test_chamados_p2_atomicidade.py`: feedback atômico, atribuição e criação sem responsável forjado.
- `api/tests/test_chamados_p3_retomada_transferencia.py`: retomada e transferência.
- `api/tests/test_tracking_token.py`: acesso público por token.
- `api/tests/test_chamados_data_minimization.py`: projeções e minimização.
- `api/tests/test_chamados_no_runtime_ddl.py`: ausência de DDL em runtime.

Limites: FakeRequests/SequenceResponse provam contrato da chamada e tratamento de 0 linhas, não concorrência real no banco. Busca estática não prova ausência de consumidores externos/dinâmicos. A validação de bootstrap independente ainda não foi executada.

## 5. Decisões para desacoplamento

1. Preservar criação pública e acompanhamento por token como contratos separados da autenticação de usuário.
2. Manter lista operacional e pessoal distintas; a coleção pessoal não pode alimentar cache da fila.
3. Preservar ordem workspace → Action/ownership → mutação.
4. Preservar writes condicionais e garantir que efeitos posteriores ocorram somente após a escrita vencedora.
5. Preservar projeções interna/pública, RLS fechado e service role no servidor.
6. Extrair regras e produtores de domínio para Chamados somente com fronteira explícita; transporte, targeting e entrega permanecem no Core.
7. Não remover rotas, Actions, RPCs, tabelas, migrations, políticas, triggers, stores, tokens ou compatibilidade nesta auditoria.

## 6. Próximas rodadas

Ainda faltam:
- `GET /api/chamados/reports` e `POST /api/chamados/reports/weekly-email` (RBAC e Resend);
- `POST /api/chamados/reminders/check` e `POST /api/chamados/workflow/outbox/dispatch` (cron, QStash, locks, retries e workflow outbox);
- `POST /api/chamados/photos/purge` e `POST /api/chamados/photos/qstash/purge` (retenção, assinatura e Cloudinary);
- `POST /api/chamados/push/test` (diagnóstico pessoal, distinto do envio global);
- consumidores dinâmicos/externos, reconciliação da matriz runtime e prova de bootstrap independente.

Esta entrega fecha somente as rotas centrais de domínio e acompanhamento público. A issue #413 permanece aberta.
