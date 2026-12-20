# Issue #413 — mapa de consumidores de Push e pg_store (19/12/2026)

**Base:** main em 589023db9470ca044ee2bd0544d517362ff45263. Auditoria estática somente leitura; busca no repositório não prova ausência de consumidores externos.

## Conclusão

O pg_store.py ainda vive em src/apps/reservalab/api, mas atende responsabilidades que atravessam ReservaLab e Chamados. Não deve ser movido inteiro para Chamados: mistura (1) infraestrutura global de notificações, (2) estado específico de Chamados e (3) compatibilidade/composição legada.

A separação correta é por contrato: cliente RPC compartilhado no Core; store de notificações globais no Core; store de lembretes e inscrições por ticket em Chamados. Manter adapters temporários até migrar testes e composição.

## 1. Mapa dos contratos do pg_store

| Grupo | Métodos | Responsabilidade | Destino provável |
|---|---|---|---|
| Lembretes | reminder_acquire/renew/release/read/write/mark_sent/is_marked/clear_marks/transition/cleanup | Lock com token, fencing, ciclo e estado | api/modules/chamados |
| Inscrições globais | push_subs_list/save/remove/expire | Inscrições de dispositivos da aplicação | api/core/notifications |
| Inscrições por ticket | chamado_subs_list/save/expire | Inscritos em um chamado | api/modules/chamados |
| Deduplicação | dedup_state/reserve/confirm/release/cleanup | Idempotência de eventos Push | api/core/notifications |
| Outbox global | notification_create_with_outbox e notification_outbox_* | Persistência, claim, publicação, entrega e retry | api/core/notifications |

O cliente HTTP/PostgREST, headers, timeout, conversão de erros e _rpc são infraestrutura compartilhada. Evitar duplicar esse contrato em dois stores independentes.

## 2. Consumidores de runtime

### Composição Flask
- src/apps/reservalab/api/app.py importa pg_store pelo nome local e cria aliases push_store e dedup_store.
- O mesmo módulo seleciona stores ativos e mantém adapters Redis-like para clientes antigos/injetados. Em produção, o caminho canônico das inscrições/dedup é PostgreSQL/Supabase.
- api/app.py adiciona src/apps/reservalab/api ao sys.path, importa pg_store sem namespace e expõe reminder_store/push_store. Isso mantém o entrypoint central acoplado ao caminho legado.
- Políticas de destinatários (_target_subs e _MODULE_PUSH_ACTIONS) e envio/dedup (_push_notify_subs_dedup e push_notify) continuam no app legado, mas servem produtores de mais de um módulo.

### Chamados
- Handlers em api/app.py usam reminder_* para lock, renovação, leitura/escrita, marcação por ciclo e transição.
- Inscrições por ticket usam chamado_subs_*. api/modules/chamados/stores.py é adapter de compatibilidade Redis-like para inscrições antigas/fakes; não substitui o store PostgreSQL.
- api/modules/chamados/workflow.py tem uma outbox própria de agendamentos. Ela é diferente da notification_outbox global e não deve ser fundida.

### Notificações compartilhadas
- api/core/notifications/dispatcher.py recebe outbox_store por injeção e chama notification_outbox_claim_for_publish, mark_queued, release_publish, claim_event, complete e retry.
- O Core do dispatcher não importa diretamente ReservaLab, mas a composição ainda injeta a implementação que está no pg_store legado.
- PostgreSQL é a fonte durável; Redis Streams é transporte. A fila Redis não substitui a outbox.

### Produtores e targeting
- Chamados é um produtor de eventos de notificação.
- _target_subs e _MODULE_PUSH_ACTIONS aplicam segmentação por módulo/workspace e Action. São política de autorização/targeting, não simples transporte. Preservar membership ativa, Actions e fail-closed.
- src/lib/buildPushUser.ts documenta que metadados do cliente não autorizam envio; a decisão é do servidor.
- notification_periodic.py atende também produtores periódicos de inventário/Stock e outros contextos. Não mover o arquivo inteiro para Chamados.
- notification_tick.py fornece assinatura, destinos e corpos do tick QStash e inclui contratos da limpeza de fotos de Chamados. Separar tick global e purge de domínio com cuidado.

## 3. Consumidores operacionais versionados

- .github/workflows/push-cron.yml é consumidor real: chama endpoints de verificação/worker e executa dispatcher periódico de Chamados. Não renomear/remover rotas sem atualizar e validar o workflow e schedules correspondentes.
- .github/workflows/photos-cleanup.yml chama POST /api/chamados/photos/purge com CRON_SECRET.
- QStash chama POST /api/notifications/qstash/tick com assinatura; path, corpo e verificação fazem parte do contrato.
- POST /api/notifications/worker é fallback protegido por segredo e referenciado pelo workflow.
- GET /api/push/check-all participa do heartbeat/fallback; não é rota morta por ausência de chamada no frontend.
- Configuração remota e estado exato de schedules ativos devem ser validados separadamente; esta auditoria não os altera.

## 4. Testes/contratos encontrados

| Teste | Cobertura |
|---|---|
| api/tests/test_chamados_reminders.py | Fluxo de lembretes, locks e estado |
| api/tests/test_postgres_reminders_integration.py | RPCs reais de lembretes, inscrições e dedup PostgreSQL |
| api/tests/test_notification_outbox_store.py | Contrato do pg_store para enqueue/claim/complete/retry |
| api/tests/test_notification_dispatcher.py | Claim, publicação, consumo, ACK e retry |
| api/tests/test_notification_worker.py | Composição do worker, seleção e envio |
| api/tests/test_notification_audit_p0.py | Persistência de eventos/outbox e targeting |
| api/tests/test_qstash_notification_tick.py | Tick, wake-up, worker e dispatcher Chamados |
| api/tests/test_push_isolation.py | Isolamento/seleção de inscrições |
| api/tests/test_push_cron.py | Contratos de rotinas periódicas e fakes |
| api/tests/test_push_notify.py | Entrega Web Push |
| api/tests/test_chamados_stores.py | Adapter de inscrições legadas por chamado |

test_notification_outbox_store.py carrega pg_store.py diretamente via importlib por caminho. Testes que monkeypatcham atributos do módulo legado também precisarão migrar coordenadamente; isso não justifica manter o import legado indefinidamente.

## 5. Invariantes e riscos

1. Não fundir notification_outbox (Push compartilhado) com chamados_workflow_outbox (agendamentos Chamados).
2. Preservar reserva/confirmação/liberação/TTL da deduplicação e falha inconclusiva; erro RPC não significa “não enviado”.
3. Preservar targeting por membership ativa, Actions, workspace e fail-closed.
4. Preservar token fencing, renovação, geração/transição e ciclo dos lembretes.
5. Preservar assinatura, path, corpo, heartbeat, wake-up e fallback QStash.
6. Tratar adapters Redis-like e shims como compatibilidade a investigar; não remover sem prova de ausência de consumidores externos.
7. pg_store lê SUPABASE_URL e SUPABASE_SERVICE_KEY no import. Não criar novas variáveis nem alterar contrato de ambiente nesta etapa.

## 6. Próxima sequência técnica

1. Criar interfaces/stores com testes de contrato sem mudar handlers ou rotas.
2. Extrair cliente RPC e notificações globais para api/core/notifications, mantendo adapter legado temporário.
3. Extrair lembretes e inscrições por ticket para api/modules/chamados.
4. Extrair targeting/entrega Push compartilhados para Core sem dependência Core → Chamados.
5. Separar tick QStash genérico da limpeza de fotos e dos produtores periódicos de outros módulos.
6. Migrar composição de api/app.py para imports namespaced; remover sys.path/import legado só depois de mapear os demais helpers.
7. Validar contratos, integração PostgreSQL em staging, QStash simulado e suíte completa antes de qualquer mudança operacional.

## Limites

Este documento fecha o mapa estático dos consumidores versionados encontrados para pg_store, Push e QStash. Não prova inexistência de consumidores externos nem confirma schedules remotos. Não completa a matriz rota-a-rota da issue #413. Não autoriza remover pg_store.py, adapters, rotas, shims, variáveis ou workflows.

Nenhum código runtime, rota, migration, tabela, secret, variável, Worker, schedule, QStash, Redis ou produção foi alterado.
