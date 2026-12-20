# Issue #413 — contratos das rotas legadas de Push (19/12/2026)

**Base:** `main` após a integração da PR #663. Auditoria estática e de testes; não altera runtime nem confirma consumidores externos/remotos não versionados.

## Escopo e conclusão

Esta rodada aprofunda as 15 rotas registradas pelo módulo legado `src/apps/reservalab/api/app.py`, com foco nas rotas Push. O inventário runtime #661 confirma os paths/métodos e o handler `app`; o código e os testes localizados confirmam contratos de autenticação, targeting e efeitos.

O legado não é apenas “o backend de ReservaLab”: ele ainda hospeda endpoints e políticas de Push usados por ReservaLab, Estoque, PC Care, Chamados e outros produtores. A extração futura deve mover a infraestrutura de notificações para `api/core/notifications`, nunca para dentro de Chamados. A camada de domínio de cada módulo permanece produtora; Core mantém targeting/entrega compartilhados, com membership ativa, Actions, workspace e fail-closed.

## Matriz de contratos Push

| Método e rota | Handler | Autorização observada | Dados/efeitos observados | Consumidores e testes |
|---|---|---|---|---|
| POST `/api/push/subscribe` | `push_subscribe` | `require_auth`; identidade vem de `g.user`, não do body | Lê perfil e memberships ativas via Supabase service_role; persiste inscrição no store PostgreSQL; endpoint é hasheado; preferências são armazenadas como metadados, não como autoridade de targeting | Cliente Push do PWA; `test_auth_layer.py::TestPushSubscribeUntrusted` valida que metadados de identidade enviados pelo cliente não prevalecem |
| POST `/api/push/test-device` | `push_test_device` | `require_auth`; compara inscrição e user_id da sessão | Encontra somente a inscrição do próprio usuário; envia diagnóstico Web Push; distingue accepted/rejected/unknown; 2xx significa aceito pelo provedor, não exibido no dispositivo | `api/tests/test_push_notify.py` cobre chamada do handler e contrato do envio |
| GET `/api/push/test` | `push_test` | autenticação + admin legado | Ferramenta de diagnóstico administrativo; efeitos e consumidores de UI ainda precisam de confirmação específica | Nenhum consumidor frontend conclusivo documentado nesta rodada; manter |
| POST `/api/push/send` | `push_send` | `require_auth`, `require_admin`, Action global `reservelab.push.manage` | Envio administrativo segmentado; usa subscriptions, targeting por módulo/workspace/usuário e limites de envio | `test_auth_layer.py`, `test_rbac_etapa6.py`; preservar gate global e segmentação |
| POST `/api/push/action` | `push_action` | `require_auth` + `require_admin` legado; handler executa fluxo de aprovação/rejeição | Altera estado de usuário pendente e identidade Auth, com compensação e auditoria; não é uma ação genérica de notificação | `api/tests/test_push_action_legacy_writes.py`; preservar semântica e compensação |
| GET `/api/push/check` | `push_check` | `require_cron` (CRON_SECRET) | Produtor periódico de alertas de reservas; consulta planilhas por workspace e usa fila/outbox/dedup; pula quando QStash é owner | Chamado pelo agregador `check-all` no fallback; `test_push_cron.py`, testes de planilha e Push |
| GET `/api/push/check-overdue` | `push_check_overdue` | `require_cron` | Consulta `stock.stock_movements` para empréstimos sem devolução e janela de 12h; enfileira alertas Stock com dedup | Produtor periódico; executado pelo fluxo agregado/fallback; coberto parcialmente por testes Push/cron |
| GET `/api/push/check-pcare` | `push_check_pcare` | `require_cron` | Consulta dados de peças/manutenções no schema `pcare`; publica alertas de estoque baixo/manutenção | Produtor periódico de PC Care; consumidor operacional é o fluxo agregado/fallback |
| POST `/api/push/notify-loan` | `push_notify_loan` | JWT, conta ativa, workspace, módulo Stock e Action `stock.movement.create` no workspace | Valida movimento e registra evento de notificação Stock no Core; não deve ser usado como disparo paralelo sem persistência autoritativa do movimento | Busca não encontrou consumidor frontend atual em `movementEffects.ts`; testes/integrações externas ainda precisam ser descartados antes de qualquer remoção |
| POST `/api/push/notify-return` | `push_notify_return` | Igual a notify-loan | Mesmo contrato, evento de devolução | Mesma ressalva; manter protegido |
| GET `/api/push/admin/subscriptions` | `push_admin_subscriptions` | `require_auth` + `require_admin` legado | Lista inscrições e metadados de segmentação; dados sensíveis de usuários/dispositivos | `api/tests/test_push_admin_subscriptions.py`; preservar escopo administrativo |
| GET `/api/push/tablets/cleanup` | `push_tablets_cleanup` | `require_cron` | Compatibilidade legada: no-op, retorna skipped; não executa PATCH/DELETE nem altera reservas | Schedule removido na PR #642; não há motivo para chamar de rotina ativa. Ainda é contrato registrado e não deve ser removido nesta auditoria |
| GET `/api/push/check-all` | `push_check_all` | `require_cron` | Agregador de fallback; usa heartbeat Redis/QStash para evitar duplicar produtores; executa checks legados quando QStash não é owner | `.github/workflows/push-cron.yml` agenda a chamada; `api/tests/test_push_cron.py` cobre proteção e comportamento cron |

## Infraestrutura e limites de domínio

- **Core global:** subscriptions de dispositivos, deduplicação, `notification_outbox`, fila Redis Streams, dispatcher, worker, targeting/autorização compartilhados e entrega Web Push.
- **Produtores de domínio:** ReservaLab (reservas), Stock (movimentações/empréstimos), PC Care (peças/manutenções), Chamados (eventos/lembretes) e demais módulos. Cada domínio cria eventos; não implementa transporte próprio.
- **Chamados:** `chamados_workflow_outbox` permanece separada da `notification_outbox` global. A outbox de workflow não substitui a outbox global de entrega.
- **Autoridade:** o payload histórico da inscrição não concede acesso. Targeting resolve memberships ativas e Actions no servidor; falha de consulta deve continuar fail-closed.
- **Entrega:** `accepted` significa aceitação HTTP do provedor, não confirmação de exibição. `unknown` não pode ser convertido em sucesso nem provocar remoção automática de inscrição.
- **Persistência:** pg_store ainda contém contratos globais e de Chamados; o mapa específico está em `issue-413-push-pg-store-consumer-map-2026-12-19.md`.

## Operação e consumidores agendados

A documentação de operação e o workflow versionado indicam:

1. GitHub Actions `.github/workflows/push-cron.yml` executa `GET /api/push/check-all` a cada cinco minutos e permite execução manual.
2. QStash chama `POST /api/notifications/qstash/tick` a cada cinco minutos. O tick processa produtores periódicos, worker e dispatcher e grava heartbeat após conclusão bem-sucedida.
3. `check-all` usa heartbeat com janela máxima documentada de 12 minutos para não duplicar os produtores quando QStash é owner; sem heartbeat/Redis ou com owner desabilitado, mantém fallback legado.
4. `POST /api/notifications/worker` permanece fallback protegido por `CRON_SECRET`; não é substituto da outbox nem deve ser removido sem validar o workflow.
5. `GET /api/push/tablets/cleanup` não é mais agendado; seu handler permanece no-op para compatibilidade.
6. O estado remoto de schedules foi documentado em auditoria operacional anterior, mas esta rodada não consultou nem alterou QStash, Vercel, Redis ou GitHub secrets.

## Testes localizados e lacunas

| Teste | Contrato |
|---|---|
| `api/tests/test_auth_layer.py::TestPushSubscribeUntrusted` | JWT autoritativo e rejeição de metadados de identidade não confiáveis |
| `api/tests/test_push_notify.py` | envio Web Push, payload/VAPID e handler de teste do dispositivo |
| `api/tests/test_push_cron.py` | proteção CRON_SECRET e fluxo cron |
| `api/tests/test_push_admin_subscriptions.py` | leitura administrativa das inscrições |
| `api/tests/test_push_action_legacy_writes.py` | fluxo legado de ação de usuário e escrita/compensação |
| `api/tests/test_rbac_etapa6.py` | gates de Actions globais para envio administrativo |
| `api/tests/test_chamados.py`, `test_notification_dispatcher.py`, `test_notification_worker.py` | produtor Chamados e infraestrutura global de entrega |

Lacunas: a busca estática não confirma clientes externos para `/api/push/test`, `notify-loan` ou `notify-return`; não comprova todos os consumidores dinâmicos; e não substitui testes de integração com Supabase staging, Redis/QStash simulados ou validação de autorização por workspace em cada produtor.

## Decisões provisórias por rota

- **Preservar como contratos ativos:** subscribe, test-device, send, admin/subscriptions, push/action e checks periódicos, até migração com testes equivalentes.
- **Preservar por compatibilidade operacional:** tablets/cleanup (no-op, sem schedule), sem tratá-la como rotina ativa.
- **Manter protegidas e investigar consumidores:** notify-loan, notify-return e push/test. Nenhuma remoção autorizada por ausência de consumidor frontend.
- **Extrair por responsabilidade:** targeting e entrega para Core; produtores e regras específicas continuam em seus módulos; não mover todo o legado para Chamados.

## Próxima rodada

1. Fechar as rotas restantes do legado: `/api/reservas` e `/api/health`, além de revalidar as rotas Push em consumidores frontend e workflows.
2. Completar as rotas de notificações globais e `app-notifications` com tabelas/RPCs, autorização, consumidores e testes por handler.
3. Reconciliar os resultados com a matriz runtime de 58 regras, mantendo a distinção entre evidência positiva e busca negativa.
4. Fazer validação executável de bootstrap/contratos sem alterar rotas, stores, banco, secrets, schedules ou produção.

**Limite:** esta entrega não conclui a issue #413, não seleciona rota para remoção e não autoriza extração de runtime. Nenhuma alteração em código executável, banco, ambiente, Worker, QStash, Redis ou produção foi realizada.
