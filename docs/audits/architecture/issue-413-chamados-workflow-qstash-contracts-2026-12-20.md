# Issue #413 — contratos do workflow de lembretes e dispatcher QStash

**Data da leitura:** 2026-12-20  
**Base auditada:** `main` após o merge da PR #669  
**Escopo:** leitura estática de código, migrations, workflows e testes. Nenhum endpoint foi acionado; nenhum banco, schedule, secret ou configuração foi alterado.

## 1. Visão geral e separação de responsabilidades

Há dois caminhos de lembrete que não devem ser confundidos:

1. **Verificação legada direta:** `GET/POST /api/chamados/reminders/check`. Percorre chamados elegíveis e executa o motor de lembretes diretamente, protegido por `CRON_SECRET`.
2. **Workflow durável por chamado:** criação elegível grava um job na `chamados_workflow_outbox`; um dispatcher publica o job no QStash; a rota assinada `/api/chamados/reminders/workflow` executa as ondas e revalida o ciclo no PostgreSQL.

A infraestrutura de wake-up e entrega de Push é compartilhada pelo Core. O tick `/api/notifications/qstash/tick` também processa a fila global de notificações e chama o dispatcher de Chamados. Isso não transforma a outbox de workflow em outbox de Push.

**Separação obrigatória:**

- `chamados_workflow_outbox`: agenda execuções duráveis de Workflow de Chamados.
- `notification_outbox`: eventos globais de notificação/Push do Core.
- `chamados_workflow_reconcile_state`: controla a janela de reconciliação da primeira outbox.
- Estado, locks e marcas de lembrete por ticket: controlam concorrência e deduplicação das ondas; não substituem nenhuma das duas outboxes.

Não fundir tabelas, RPCs, estados ou retentativas dessas filas.

## 2. Rotas e contratos observados

| Rota | Método | Proteção | Efeito e consumidor |
|---|---|---|---|
| `/api/chamados/reminders/check` | GET, POST | `require_cron` | Executa diretamente `_check_and_send_reminders()`; compatibilidade do cron legado. |
| `/api/chamados/workflow/outbox/dispatch` | POST | `require_cron` | Chama `drain_pending()`; reclama jobs persistidos e publica no QStash. |
| `/api/chamados/reminders/workflow` | POST do QStash | Assinatura QStash via `Receiver` | Só é registrada quando o Workflow está habilitado e a configuração é válida; executa as ondas de um job. |
| `/api/notifications/qstash/tick` | POST | Assinatura QStash e destino fixo | Tick do Core: processa fila global e também chama o dispatcher de Chamados. |

### 2.1 `require_cron`

O decorator lê `CRON_SECRET` e compara o token com `hmac.compare_digest`. Se a variável não existe, responde 503; token ausente ou inválido responde 401. A rota de dispatch não recebe URL, workspace, ticket ou payload controlado pelo chamador.

### 2.2 Dispatcher HTTP

`POST /api/chamados/workflow/outbox/dispatch` chama `_drain_chamado_workflow_outbox()`.

- Exceção inesperada: 503, com classe da exceção.
- Resultado com `error`: 503.
- Caso contrário: 200, incluindo `enabled`, `claimed`, `published`, `retried`, `dead`, `reconciled` e `reconcile_error`.
- Atenção: o handler verifica `result.error` para decidir o HTTP; não verifica diretamente `reconcile_error`. O tick assinado do Core, por outro lado, inclui `reconcile_error` na condição de falha e retorna 503 para permitir retry.

O valor `reconciled` exposto pelo dispatcher é preenchido com `recovery.checked` (quantidade de candidatos examinados), não com `recovery.enqueued`. Não interpretar esse contador como quantidade efetivamente inserida.

### 2.3 Rota de Workflow

A implementação canônica está em `api/modules/chamados/workflow.py`. O arquivo `src/apps/reservalab/api/chamados_workflow.py` é uma ponte de compatibilidade que redireciona para o módulo canônico e preserva a identidade do módulo para consumidores e monkeypatches antigos.

A rota é registrada por `register(app, process_one, interval_seconds=...)` somente quando `LABHUB_CHAMADOS_WORKFLOW_ENABLED` está ativa e URL/credenciais são válidas. O `Receiver` valida as chaves de assinatura atual e próxima. O destino é HTTPS e caminho fixo; em Production, o hostname permitido é `lab-hub-pi.vercel.app`. O Host recebido não determina o destino.

O payload aceito contém exatamente três UUIDs canônicos: `ticket_id`, `workspace_id` e `job_id`. Campos adicionais, nomes, e-mails, descrição, tracking token e segredos são rejeitados.

A função executa até `MAX_WORKFLOW_CHECKS = 10` ondas. Cada onda aguarda `REMINDER_INTERVAL_SECONDS = 120` segundos e executa a verificação dentro de `context.run()`. O processamento é encerrado se não houver candidatos, se o job deixou de ser o ciclo vigente ou se o chamado ficou inelegível. A consulta de ciclo vigente usa ticket + workspace no PostgreSQL.

**Divergência documental identificada:** `docs/operations/chamados-qstash-workflow-staging.md` ainda descreve um MVP de três checagens em um trecho, enquanto o código atual define dez checagens. `docs/operations/push-notification-ux.md` também descreve dez. O comportamento efetivo do runtime auditado é dez; a documentação operacional precisa ser reconciliada antes de qualquer ativação ou alteração de custo.

## 3. Criação do chamado e wake-ups

No caminho de criação pública, depois do INSERT bem-sucedido e da notificação imediata de novo chamado:

1. `_schedule_chamado_workflow(ticket)` tenta persistir o job durável, se o Workflow estiver habilitado e o ticket estiver `aberto` e sem responsável.
2. `_request_tick_for_created_ticket(ticket.id)` tenta publicar um wake-up assinado imediato no endpoint global do Core.
3. A falha do agendamento não desfaz a criação do chamado; a reconciliação posterior pode recuperar a ausência de job.
4. O evento imediato e o schedule periódico são mecanismos de wake-up/recuperação; nenhum deles deve ser confundido com a execução das ondas individuais.

O helper de eventos de Chamados também publica wake-ups para eventos persistidos de status, claim e atribuição, usando um identificador digest para deduplicação e sem colocar dados pessoais no QStash. A falha do wake-up não deve desfazer o evento persistido; a recuperação periódica continua necessária.

**Limite da evidência:** a leitura encontrou chamada explícita de `_schedule_chamado_workflow(ticket)` no caminho de criação pública. Não foi provado nesta rodada que todo caminho de reabertura/desatribuição invoque o mesmo helper. Isso precisa de uma busca/validação dedicada antes de afirmar cobertura integral de todos os fluxos de transição.

## 4. Dispatcher e ciclo da outbox

### 4.1 Persistência e idempotência — migrations 115/116

A tabela `public.chamados_workflow_outbox` armazena `job_id`, ticket, workspace, hash do ciclo, chave de deduplicação, estado, tentativas, disponibilidade, lease/token de lock, erro e timestamps.

- Deduplicação única por `ticket_id + cycle_key`; uma repetição devolve o job já existente.
- Estados: `pending`, `publishing`, `published`, `dead`.
- `claim` usa `FOR UPDATE SKIP LOCKED`, lote limitado a 25 e lease limitado a 600 segundos (o cliente usa lote padrão 10 e lease 120 segundos).
- `mark_published` exige o token do lease vigente.
- `release` devolve o job a `pending` com backoff ou encerra como `dead` após cinco tentativas.
- RLS habilitada e forçada; privilégios de tabela e execução das RPCs restritos a `service_role`.

O cliente QStash publica com deduplication ID estável `labhub-reminder-<job_id>`, `retries=0` e timeout de cinco segundos. O retry da publicação fica na outbox PostgreSQL, não no retry automático do SDK. Erros persistidos guardam a classe da exceção, não o texto potencialmente sensível.

A função de backoff da migration usa base de 15 segundos e fator exponencial. Como o quinto claim já esgota o limite, as falhas que retornam à fila têm atrasos de 15, 30, 60 e 120 segundos; a quinta falha torna o job `dead`.

### 4.2 Reconciliação — migrations 117/118 e 119/120

A reconciliação cobre o caso em que o chamado foi criado, mas a gravação do job falhou:

- Um tick atômico no PostgreSQL limita a reconciliação a uma execução por intervalo (padrão 900 segundos).
- Janela padrão de 24 horas, com limite configurável de até sete dias.
- Lote padrão de 20 candidatos, com limite de 50.
- A migration 119 adiciona índice parcial para chamados abertos sem responsável e seleciona ciclos ausentes na outbox, em ordem FIFO por `updatedAt` e ID.
- O hash SQL é construído para coincidir com a normalização da aplicação; o enqueue continua deduplicando por chamado+ciclo.
- A consulta não usa cursor persistente; ciclos já enfileirados deixam de ocupar os lotes seguintes.

**Risco operacional:** a capacidade padrão é de até 20 candidatos por janela de 15 minutos, limitados à janela de 24 horas. Backlog excepcional pode ultrapassar a janela antes de ser recuperado. Monitorar pendências, jobs `dead`, tentativas e `last_error`; não aumentar limites sem medir custo/pressão no banco.

## 5. QStash e integração com o Core global

`POST /api/notifications/qstash/tick` valida corpo e assinatura contra destino fixo. O corpo de evento e o corpo periódico são constantes diferentes.

- Tick de evento: após validação, processa até cinco eventos da fila global e chama o dispatcher de Chamados com limite cinco.
- Tick periódico: quando `periodic_producers_enabled()` permite, despacha primeiro o workflow de Chamados, processa a fila global e executa produtores periódicos compartilhados (aprovação, ReservaLab e inventário, conforme elegibilidade). Só grava heartbeat periódico após sucesso completo.
- Se um subsistema falha, o outro ainda é tentado; a resposta 503 permite retry e evita heartbeat de sucesso parcial.
- O schedule de cinco minutos documentado pertence ao Core global; não é um schedule por chamado. O wake-up imediato reduz latência, enquanto o tick periódico oferece recuperação.

O arquivo `src/apps/reservalab/api/notification_tick.py` contém o contrato de destino, corpos assinados, validação, publicação de wake-ups e heartbeat. Embora esteja no caminho legado do ReservaLab, o endpoint é consumido por vários produtores do LabHub e é infraestrutura global; não deve ser extraído como dependência funcional do ReservaLab.

### 5.1 Flag documental sem consumidor de runtime encontrado

A documentação operacional cita `LABHUB_CHAMADOS_WORKFLOW_DISPATCH_ENABLED`, mas a busca no código atual não encontrou leitura dessa variável. O controle efetivo observado em `workflow.py` é `LABHUB_CHAMADOS_WORKFLOW_ENABLED`, que condiciona agendamento, registro da rota e dispatcher. Tratar a flag `...DISPATCH_ENABLED` como configuração ativa seria incorreto sem nova evidência; revisar a documentação e o inventário de variáveis em etapa própria. Nenhuma variável foi alterada nesta PR.

## 6. Cron legado e possíveis consumidores

A rota `/api/chamados/reminders/check` continua registrada independentemente do Workflow QStash. Ela chama o motor de lembretes sem parâmetros de ticket e usa store PostgreSQL, locks, fencing, histórico, dedup por destinatário/ciclo/onda e limite `REMINDER_MAX_COUNT = 10`.

A docstring da rota afirma que o intervalo de dois minutos não é garantido pelo Vercel Cron e espera um cron externo. A busca estática nesta rodada encontrou a rota e seus testes de autenticação, mas não provou um consumidor automatizado ativo para essa rota. Isso não prova que esteja morta: schedule externo, chamada operacional ou integração dinâmica precisam ser verificados separadamente.

Não remover essa rota nem o cron legado com base somente na ausência de consumidor no repositório.

## 7. Testes e força das evidências

| Evidência | O que cobre | Limite |
|---|---|---|
| `api/tests/test_chamados_qstash_workflow.py` | Configuração, payload UUID, enqueue, dedup, publish/ack, backoff, dead, falha de claim, ciclo antigo, interrupção e assinatura com SDK fake. | Transporte e banco simulados; não prova QStash real. |
| `api/tests/test_chamados_workflow_real_sdk.py` | SDKs oficiais, assinatura real gerada em teste, falha dentro de `context.run`, URL fixa, bypass de Preview e transporte substituído. | Não faz chamada externa real. |
| `api/tests/test_116_chamados_workflow_outbox_contract.py` | Contrato somente leitura da migration 116 contra objetos da 115. | Verificação estática de SQL/contrato. |
| `api/tests/test_119_chamados_workflow_outbox_reconcile_priority_contract.py` | Índice, hash, prioridade, FIFO e contrato 120; harness SQL. | Harness SQL precisa ser considerado junto do runner PostgreSQL. |
| `api/tests/test_chamados_reminders.py` | Motor legado, lock, estado, limite, isolamento e autenticação da rota /check. | Fakes de store/Push em muitos cenários. |
| `api/tests/test_qstash_notification_tick.py` | Assinatura, destino, event tick, periodic tick, dispatcher, worker e heartbeat. | Workers e transporte são fakes. |
| `scripts/ci/chamados_workflow_e2e_staging.py` e workflow manual `staging-reminders-integration.yml` | E2E opt-in que cria workspace/ticket sintéticos no Staging, publica no QStash e observa retomadas; aplicação de migrations somente Staging com confirmação e allowlist. | Só prova execução quando o workflow manual é realmente executado no SHA/ambiente correspondente. |

Os documentos operacionais registram resultados históricos de validações reais no Staging e medições QStash. Esses registros são evidência histórica, não uma nova execução feita nesta auditoria.

## 8. Consumidores e dependências que precisam permanecer

- Criação pública do chamado: `_schedule_chamado_workflow` e wake-up imediato.
- Eventos persistidos de Chamados: wake-up digestado via helper global.
- `POST /api/chamados/workflow/outbox/dispatch`: operação/manual e smoke de Preview.
- `POST /api/notifications/qstash/tick`: QStash global, evento e schedule periódico.
- `/api/chamados/reminders/workflow`: chamadas assinadas do QStash em cada retomada.
- Workflow manual `staging-reminders-integration.yml`: validação real isolada em Staging.
- `push-cron.yml` e fallback global: manter até confirmar a matriz operacional completa; não criar outro schedule nem assumir que o fallback é exclusivo de Chamados.
- `api/modules/chamados/workflow.py`, `workflow_policies.py`, bridge legada, `pg_store.reminder_store`, `pg_store.push_store`, RPCs 115–120 e stores de estado/locks.
- QStash SDK/Workflow SDK, assinatura atual/próxima, destino fixo e bypass apenas para Preview protegida.

## 9. Riscos, perguntas abertas e plano seguro

1. Resolver divergência de três vs. dez ondas na documentação operacional.
2. Confirmar por evidência se todo caminho de reabertura/desatribuição agenda novo ciclo; o caminho de criação pública está provado, cobertura total ainda não.
3. Identificar cron externo/consumidor real da rota legada `/api/chamados/reminders/check`; não presumir que não existe.
4. Corrigir inventário de variáveis: confirmar a ausência de uso de `LABHUB_CHAMADOS_WORKFLOW_DISPATCH_ENABLED` e registrar somente variáveis efetivamente lidas.
5. Documentar/monitorar a diferença entre HTTP 200 do dispatch e `reconcile_error`; a rota individual pode responder 200 apesar de erro de reconciliação, enquanto o tick global retorna 503.
6. Validar os consumidores de QStash e o fallback global no inventário externo/dinâmico, incluindo a configuração efetiva de schedule sem ler ou alterar contas durante esta auditoria.
7. Só depois da matriz completa, planejar extração runtime: mover workflow e rotas para o módulo Chamados com registro explícito, mantendo o Core como dono do tick, fila global, Push e heartbeat.

## 10. Itens que não podem ser removidos nesta etapa

Não remover/renomear rotas, bridge legada, RPCs, migrations, tabela, índices, estados, locks, token fencing, assinatura, headers encaminhados de Preview, wake-ups, schedule global, fallback, cron legado, stores, variáveis ou testes. Não fundir `chamados_workflow_outbox` com `notification_outbox`. Não alterar QStash, Supabase, Redis, Vercel, Cloudflare ou produção.

**Conclusão:** o Workflow de Chamados já tem implementação canônica em `api/modules/chamados`, mas seu registro HTTP e composição ainda acontecem em `api/app.py`; o tick e a fila de entrega são Core global. A separação futura precisa preservar essa direção de dependência e os dois mecanismos de lembrete até que consumidores e schedules externos estejam comprovados.
