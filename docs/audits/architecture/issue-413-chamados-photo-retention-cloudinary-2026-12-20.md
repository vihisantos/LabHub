# Issue #413 — contratos de retenção de fotos e Cloudinary

**Data da leitura:** 2026-12-20  
**Base auditada:** `main` após a PR #669  
**Escopo:** leitura estática do backend, módulos puros, testes, workflows e documentação operacional. Nenhuma foto foi apagada; nenhum endpoint, schedule, segredo, banco, Redis, Cloudinary ou ambiente foi acionado ou alterado.

## 1. Visão geral

O expurgo auditado pertence ao domínio de Chamados e tem dois entrypoints:

- `POST /api/chamados/photos/purge`: caminho legado/manual, protegido por `require_cron`, bloqueado em Preview e usado pelo workflow manual `.github/workflows/photos-cleanup.yml`.
- `POST /api/chamados/photos/qstash/purge`: callback assinado do QStash, com destino e corpos fixos definidos no módulo compartilhado `src/apps/reservalab/api/notification_tick.py`.

A política e os helpers já estão parcialmente extraídos em `api/modules/chamados/photo_purge_*.py` e o helper de assinatura Cloudinary está em `api/modules/core/cloudinary_destroy.py`. A composição dos handlers e a orquestração destrutiva ainda permanecem em `api/app.py`.

O job é retenção de anexos referenciados por chamados elegíveis, não uma limpeza genérica de mídia nem um coletor de órfãos.

## 2. Política de retenção observada

O cutoff é calculado como o instante atual menos **dois dias**.

| Status | Timestamp usado | Regra |
|---|---|---|
| `fechado` | `closedAt` | Elegível somente quando o timestamp ISO tem timezone e é anterior ao cutoff. |
| `indeferido` | `updatedAt` | Usa `updatedAt` como limite conservador porque o fluxo não garante `closedAt`. |
| Demais status | nenhum | Nunca elegíveis. |

Timestamp ausente, inválido ou sem timezone falha fechado. A regra está isolada em `api/modules/chamados/photo_purge.py` e coberta por `test_chamados_photo_purge_policy.py`.

## 3. Descoberta de referências e proteção contra exclusão compartilhada

O job lê somente registros que possuem referências de foto:

1. `chamados_tickets`: campo `photos` não vazio.
2. `ticket_events`: campo `photo_urls` diferente de vazio e de `[]`, com o chamado pai embutido via `ticket_events_ticket_id_fkey`.

As consultas não filtram status terminal no banco: um chamado ativo pode compartilhar o mesmo asset com um chamado antigo. A elegibilidade é aplicada depois, sobre o conjunto completo de referências encontradas.

O snapshot do pai do evento é obrigatório. Pai ausente, ID divergente ou snapshots conflitantes interrompem o processamento; não se assume elegibilidade por falta de dados.

Um asset só vira candidato se **todas** as referências encontradas apontarem para chamados elegíveis e cada linha concordar com o workspace não vazio do snapshot do chamado. Portanto, uma referência ativa, sem workspace ou inconsistente protege o asset compartilhado inteiro.

Os helpers envolvidos são:

- `photo_purge_read.py`: leitura paginada de até 500 linhas por página, até o limite de 10.000; erro HTTP, resposta não-lista ou estouro do limite interrompem o job.
- `photo_purge_parent_snapshot.py`: reconciliação fail-closed do pai embutido.
- `photo_purge_refs.py`: inclusão apenas de referências Cloudinary inequívocas da pasta `chamados/`.
- `photo_purge_candidates.py`: exige elegibilidade de todas as referências e igualdade de workspace.
- `photo_purge_parent_validation.py`: revalida o snapshot antes da exclusão.

A documentação operacional estima duas leituras paginadas para uma varredura vazia/pequena: referências de tickets e referências de eventos. Leituras extras dependem de candidatos e paginação.

## 4. Limite de escopo Cloudinary

O parser central está em `api/modules/core/cloudinary_media.py`. A aplicação fornece o Cloud Name configurado e o parser aceita somente URL canônica HTTPS do host/conta Cloudinary correspondente.

Para o expurgo de Chamados, o public ID ainda precisa corresponder exatamente ao padrão `chamados/[A-Za-z0-9_-]+`. URLs arbitrárias, outros Cloud Names, pastas de avatar/estoque, IDs ambíguos, caminhos adicionais e nomes com caracteres fora da allowlist são ignorados.

O helper compartilhado `api/modules/core/cloudinary_destroy.py` constrói os campos assinados do Upload API Destroy (`public_id`, `invalidate=true`, `timestamp`) com SHA-256 e o segredo da conta. O wrapper em `api/app.py` envia a requisição para `image/destroy` com timeout de 10 segundos. Resposta Cloudinary `ok` ou `not found` é tratada como exclusão aceita; `not found` permite retomar um caso em que a mídia foi apagada, mas a atualização do banco falhou.

Credenciais observadas pelo wrapper: Cloud Name, `CLOUDINARY_API_KEY` e `CLOUDINARY_API_SECRET`. O segredo e a API Key não devem ser expostos no bundle frontend. Nenhum valor de variável ou segredo foi lido/alterado nesta auditoria.

## 5. Ordem destrutiva, concorrência e consistência

- O modo dry-run retorna contagens e candidatos sem chamar Cloudinary nem atualizar Supabase.
- O trabalho destrutivo limita-se aos primeiros **20 public IDs** por execução; o restante fica para execuções posteriores.
- Antes de apagar cada asset, o job relê os chamados pais e exige que continuem elegíveis e idênticos ao snapshot inicial.
- Depois de uma exclusão Cloudinary aceita, atualiza as referências de tickets/eventos com filtros otimistas: ID, workspace, valor original e, para tickets, status e timestamp de retenção.
- Para eventos, a atualização também exige o `ticket_id` original e reconstrói `photo_urls` removendo somente as URLs efetivamente apagadas.
- Falhas de leitura, destruição ou atualização incrementam `failures`; o job responde 503 em vez de sinalizar sucesso parcial.
- Não há transação distribuída entre Cloudinary e Supabase. Se o destroy funcionar e o PATCH falhar, a referência permanece para retry; a resposta Cloudinary `not found` torna a repetição recuperável.

Quando a flag destrutiva está ativa, o caminho manual e o QStash compartilham um lease Upstash Redis: `SET NX`, TTL de 900 segundos e liberação por Lua somente se o owner ainda for o mesmo. Lease indisponível ou ocupado falha fechado com 503. Dry-run não toma lease destrutivo.

## 6. Contratos de entrada e agendamento

### 6.1 Rota manual/legada

`POST /api/chamados/photos/purge`:

- usa `require_cron` e `CRON_SECRET`;
- bloqueia Preview com 403;
- exige Supabase configurado;
- aceita corpo JSON opcional; `dry_run: true` força leitura sem mutação;
- continua sendo chamada pelo workflow `.github/workflows/photos-cleanup.yml`, que hoje tem somente `workflow_dispatch`, sem schedule no YAML.

### 6.2 Callback QStash

`POST /api/chamados/photos/qstash/purge`:

- só fica disponível quando `photo_purge_destination()` reconhece Production e a URL do Supabase de produção esperada;
- rejeita corpo acima de 256 bytes;
- valida `Upstash-Signature` via `Receiver`, com chave atual e próxima, contra URL fixa e corpo exato;
- aceita somente o corpo do job semanal ou o corpo explícito de dry-run; não aceita parâmetros de usuário, URL de destino ou payload variável;
- assinatura inválida retorna 401; ambiente/destino não permitido retorna 404; configuração de assinatura ou Supabase indisponível retorna 503.

A flag `LABHUB_QSTASH_PHOTO_PURGE_ENABLED` controla o corte destrutivo do caminho QStash: ausente/0 mantém o job assinado em dry-run; o corpo explícito de dry-run permanece somente leitura mesmo com a flag em 1. **A rota manual legada tem comportamento diferente:** sem `dry_run: true` no corpo, ela continua executando o expurgo destrutivo mesmo quando a flag está desligada. Nesse estado legado, ela também não adquire o lease compartilhado. Com a flag em 1, os caminhos manual e QStash usam o lease. Não tratar a flag como um kill switch global do endpoint manual.

### 6.3 Schedules e recuperação

- `src/apps/reservalab/api/notification_tick.py` declara o path, URL de produção e os dois corpos fixos do job.
- `docs/operations/chamados-photo-purge-qstash.md` registra o schedule QStash semanal `30 6 * * 0` UTC (03:30 em São Paulo), o fluxo de dry-run antes da ativação, a validação do primeiro ciclo real e o rollback.
- A matriz de auditoria registra que a consulta somente leitura de QStash em 09/12/2026 encontrou o schedule semanal ativo. Isso é evidência histórica; esta rodada não consultou nem alterou a conta QStash.
- O workflow GitHub Actions legado foi reduzido a `workflow_dispatch`; não confundir recuperação manual com schedule diário ativo.
- A orientação operacional é preservar o caminho manual como recuperação e não remover schedules/fallback até confirmar a configuração efetiva e o histórico.

O módulo de `notification_tick.py` também contém o tick global de notificações. O callback de expurgo usa helpers de assinatura/destino compartilhados, mas não é parte da `notification_outbox`, não é um produtor de Push e não deve ser fundido ao ciclo de notificações do Core.

## 7. Fotos de Estoque: fluxo separado e fora do expurgo de Chamados

`src/apps/stock/services/stockPhotoService.ts` mantém URLs/base64 no `localStorage` do cliente. O upload tenta Cloudinary na pasta `stock` e cai para compressão base64 quando falha. `removeAt`, `deleteAll` e `cleanupOrphans` alteram somente o registro local; `cleanupOrphans` remove IDs sem item correspondente do armazenamento local.

Não há evidência nesse serviço de que essas operações apaguem o asset remoto no Cloudinary. Isso é um possível tema de auditoria separado, mas **não** autoriza incluir a pasta `stock/` no job de Chamados. O expurgo atual deve permanecer restrito à pasta `chamados/`; fotos de perfil, Estoque e outras áreas ficam fora do escopo.

## 8. Testes e força das evidências

| Teste/arquivo | Contrato coberto | Limite |
|---|---|---|
| `test_chamados_photo_purge_policy.py` | Status, timestamp, timezone e cutoff de retenção. | Testa política pura; não mede relógio/execução real. |
| `test_chamados_photo_purge_refs.py` | Cloudinary canônico, allowlist de pasta/public ID e agrupamento de referências compartilhadas. | Parser e referências simulados. |
| `test_chamados_photo_purge_candidates.py` | Todas as referências elegíveis e workspace consistente. | Seleção pura. |
| `test_chamados_photo_purge_parent_snapshot.py` | Pai embutido obrigatório e snapshots consistentes. | Dados sintéticos. |
| `test_chamados_photo_purge_parent_validation.py` | Revalidação antes da exclusão e falha fechada. | Validação pura; sem concorrência real PostgreSQL. |
| `test_chamados_photo_purge_update.py` | Filtros otimistas para tickets/eventos e timestamp correspondente ao status. | Constrói parâmetros; não executa PATCH real. |
| `test_chamados.py` | Rota manual, dry-run, proteção de referências ativas, Cloudinary destroy assinado e falhas/retries. | Requests/Supabase/Cloudinary são fakes. |
| `test_qstash_notification_tick.py` | Assinatura fixa, ambiente Production, flag, dry-run, lease e concorrência entre caminhos manual/QStash. | Receiver, Redis e worker são simulados. |
| `test_cloudinary_destroy_signature.py` | Campos e assinatura determinísticos do destroy. | Não faz chamada externa. |

Os testes comprovam contratos locais e cenários simulados; não comprovam a execução do schedule, a exclusão de mídia real nem a consistência entre Cloudinary e Supabase em produção. O documento operacional recomenda observar o primeiro ciclo real e seus logs.

## 9. Riscos, pendências e plano seguro

1. Confirmar novamente, em leitura somente, schedule QStash, status, destino, cron e último resultado antes de qualquer cutover; a evidência encontrada nesta rodada é documental/histórica.
2. Verificar o estado efetivo da flag destrutiva sem expor valores sensíveis e sem alterá-la. Não ativar a flag nesta auditoria.
3. Confirmar que o primeiro dry-run assinado registrou zero falhas e contagens coerentes antes de qualquer ativação.
4. Medir a duração real e o backlog; 20 public IDs por execução e 900 segundos de lease são limites atuais, não metas de capacidade.
5. Observar falhas após destroy bem-sucedido e PATCH falho; a recuperação por `not found` é intencional, mas deve aparecer nos logs.
6. Manter a rota manual e o workflow_dispatch até haver evidência suficiente de operação e rollback do schedule QStash.
7. Fazer auditoria separada das fotos de Estoque/base64 e de outros consumidores Cloudinary; não ampliar a allowlist de Chamados.
8. Na extração futura, mover composição/handlers de `api/app.py` para o módulo Chamados sem mover o tick global do Core para ReservaLab e sem alterar assinatura, paths, flags, política de retenção, limite, lease ou contrato externo.

## 10. Itens que não podem ser removidos/alterados nesta etapa

Não remover as duas rotas, `require_cron`, assinatura QStash, URL/corpos fixos, flag de ativação, dry-run, workflow_dispatch, schedule semanal, lease Redis, limite de 20 assets, cutoff de dois dias, filtros de workspace/status/timestamp, revalidação de pais, allowlist `chamados/`, parser Cloudinary, PATCH condicional, tratamento `not found`, testes ou logs. Não presumir que a flag QStash bloqueia o endpoint manual legado. Não incluir fotos de Estoque/perfil, não apagar órfãos, não alterar variáveis, secrets, QStash, Redis, Supabase, Cloudinary, Vercel ou Cloudflare.

**Conclusão:** o expurgo de fotos de Chamados tem política e helpers de domínio parcialmente extraídos, mas os handlers e a orquestração permanecem no entrypoint legado. O desenho protege referências compartilhadas e usa validação/releitura antes do destroy, porém depende de consistência eventual entre Cloudinary e Supabase e de observabilidade do schedule. A próxima extração deve preservar o Core como dono dos contratos globais de assinatura/wake-up, mantendo o expurgo como responsabilidade de domínio de Chamados.
