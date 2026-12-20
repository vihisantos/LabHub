# Issue #413 — inventário de consumidores externos e dinâmicos (20/12/2026)

**Base:** `main`, commit `94faff8da8c8826d94108c6ea685ed744b7398ed` (merge da PR #676).
**Escopo original:** leitura de configuração versionada e documentação operacional para identificar consumidores que não aparecem como chamadas frontend diretas. A atualização desta PR incorpora a revalidação somente leitura de QStash documentada na PR #683; nenhum schedule, secret, variável, endpoint ou ambiente foi alterado.

## 1. Resultado executivo

A evidência versionada confirma consumidores operacionais fora do frontend:

- GitHub Actions `.github/workflows/push-cron.yml` agenda `GET /api/push/check-all` a cada cinco minutos e pode chamar, condicionalmente, `POST /api/notifications/worker` e `POST /api/chamados/workflow/outbox/dispatch`.
- QStash é consumidor confirmado de `POST /api/notifications/qstash/tick`: a leitura da conta Primary/US em 20/12/2026 encontrou o schedule ativo e não pausado, com última entrega reportada `SUCCESS`. Detalhes e limites estão em [revalidação QStash](./issue-413-qstash-live-schedule-revalidation-2026-12-20.md).
- QStash é consumidor confirmado de `POST /api/chamados/photos/qstash/purge`: a leitura da conta Primary/US em 20/12/2026 encontrou o schedule semanal ativo e não pausado, com última entrega reportada `SUCCESS`. Isso comprova entrega reportada pelo provedor, não o sucesso funcional integral do purge.
- GitHub Actions `.github/workflows/photos-cleanup.yml` fornece execução manual de recuperação para `POST /api/chamados/photos/purge`; o YAML documentado não possui schedule.
- `vercel.json` encaminha `/api/*` para `api/app.py`, mas não declara cron. A documentação antiga de cron Vercel para tablets não corresponde ao estado atual: a rota `/api/push/tablets/cleanup` não está agendada e seu handler é no-op.
- `GET /api/health` tem instrução de chamada manual por curl em `docs/operations/monitoring.md`; não foi comprovado monitor automático.
- Permanecem consumidores não resolvidos para `GET /api/push/test`, `POST /api/push/notify-loan` e `POST /api/push/notify-return`. A ausência de referência frontend não exclui integrações, chamadas operacionais ou consumidores fora do repositório.

**Conclusão:** a configuração versionada prova parte dos consumidores operacionais, mas não permite afirmar o estado atual de schedules remotos nem a inexistência de clientes externos. Nenhuma rota é classificada como removível.

## 1A. Revalidação operacional em 20/12/2026

A PR #683 realizou leitura somente de leitura da conta Upstash Primary / região US. Foram confirmados dois schedules QStash ativos, não pausados:
- Tick global `*/5 * * * *` UTC → `POST https://lab-hub-pi.vercel.app/api/notifications/qstash/tick`, retries 3, última entrega reportada `SUCCESS`.
- Purge Chamados `30 6 * * 0` UTC → `POST https://lab-hub-pi.vercel.app/api/chamados/photos/qstash/purge`, retries 3, última entrega reportada `SUCCESS`.

A PR #683 contém IDs, corpos fixos, horário de leitura e próximas execuções observadas. O estado QStash `SUCCESS` comprova a entrega reportada pelo provedor, não o sucesso integral do efeito de negócio.

Os arquivos `.github/workflows/push-cron.yml` e `.github/workflows/photos-cleanup.yml` foram revalidados em `main`:
- Push Cron: schedule `3-59/5 * * * *` UTC e execução manual. Faz check-all; worker global e dispatcher Chamados são condicionais a execução manual ou `periodic_owner != qstash`.
- Photos Cleanup: somente execução manual, sem schedule declarado; chama a rota manual de purge.

**Limite importante:** esta revalidação confirma o conteúdo dos YAMLs, mas não confirma se os workflows estão habilitados no GitHub nem o histórico recente de execuções. Esses itens continuam pendentes e não devem ser inferidos da existência dos arquivos. Nenhum workflow foi executado/reexecutado.

## 2. Inventário de consumidores com evidência positiva

| Consumidor | Origem / evidência | Endpoint e comportamento | Confiança e limite |
|---|---|---|---|
| GitHub Actions Push Cron | `.github/workflows/push-cron.yml` | Schedule `3-59/5 * * * *` UTC e `workflow_dispatch`; chama `GET /api/push/check-all` com `CRON_SECRET`. Lê `periodic_owner` da resposta. | Consumidor declarado no YAML versionado. A existência do schedule no arquivo não prova que o workflow esteja habilitado no GitHub nem que a última execução tenha sucesso. |
| GitHub Actions fallback do worker | Mesmo workflow | Chama `POST /api/notifications/worker` com body fixo `publish_limit=5, consume_limit=5` se a execução for manual ou `periodic_owner != qstash`; usa `CRON_SECRET`. | Condicional, não uma chamada em toda execução agendada. Preservar heartbeat e regra de owner. |
| GitHub Actions dispatcher Chamados | Mesmo workflow | Chama `POST /api/chamados/workflow/outbox/dispatch` se manual ou owner diferente de QStash; valida resposta e erros de reconciliação. | Consumidor externo ao frontend; compartilhar o cron não torna a outbox de Chamados parte da outbox global. |
| QStash tick global | `src/apps/reservalab/api/notification_tick.py`; `docs/operations/deployment.md`; contratos em PRs #663–#665; leitura QStash #683 | `POST /api/notifications/qstash/tick`, corpo fixo e assinatura; schedule `*/5 * * * *` UTC. | Schedule ativo e não pausado na leitura Primary/US de 20/12/2026; última entrega reportada `SUCCESS`. Não confundir entrega QStash com sucesso funcional dos produtores/workers. |
| QStash purge Chamados | `docs/operations/deployment.md`; contrato em `issue-413-chamados-photo-retention-cloudinary-2026-12-20.md`; leitura QStash #683 | `POST /api/chamados/photos/qstash/purge`, schedule `30 6 * * 0` UTC, callback assinado. | Schedule ativo e não pausado na leitura Primary/US de 20/12/2026; última entrega reportada `SUCCESS`. Preservar URL/body, assinatura, guards e lease. |
| GitHub Actions purge manual | `.github/workflows/photos-cleanup.yml` e documentação operacional | `POST /api/chamados/photos/purge` com `CRON_SECRET`, execução manual (`workflow_dispatch`). | YAML documentado sem schedule. Caminho de recuperação não deve ser confundido com o callback QStash automático. |
| Vercel routing | `vercel.json` | `/api/*` é encaminhado para `api/app.py`; frontend é servido como SPA. Não há propriedade `crons` no arquivo atual. | Prova o roteamento versionado, não o estado de deploy ou de domínio remoto. Não há cron Vercel declarado neste arquivo. |
| Operação / Health | `docs/operations/monitoring.md`; contrato em `issue-413-reservas-health-global-notifications-2026-12-19.md` | Comando manual `curl https://lab-hub-pi.vercel.app/api/health`. | Consumidor manual documentado. Nenhum monitor automático foi comprovado pela busca estática; não concluir que inexiste monitor externo. |

## 3. Orquestração e prevenção de duplicidade

O caminho de recuperação documentado é:

```text
QStash tick periódico
  -> produtores periódicos
  -> worker global / dispatcher Chamados
  -> heartbeat Redis após conclusão bem-sucedida

GitHub Actions push-cron (a cada 5 min)
  -> GET /api/push/check-all
  -> lê periodic_owner / heartbeat
  -> se QStash é owner saudável: não repete worker/dispatcher
  -> caso contrário: fallback worker + dispatcher
```

Limites que devem permanecer explícitos:

1. O workflow tem uma execução manual com condição própria; manualmente ele chama worker e dispatcher mesmo quando QStash é owner.
2. A janela de heartbeat documentada é de até 12 minutos. Não substituir a regra por simples comparação de horário ou por execução incondicional.
3. O worker global processa a `notification_outbox`; o dispatcher de Chamados trata `chamados_workflow_outbox`. Não fundir as duas filas/outboxes.
4. O tick global aciona produtores de vários domínios. Não movê-lo para Chamados nem para ReservaLab como responsabilidade exclusiva.
5. `GET /api/push/tablets/cleanup` não integra o schedule atual e permanece no-op por compatibilidade.

## 4. Consumidores dinâmicos ou externos ainda não comprovados

| Rota / grupo | Evidência encontrada | O que falta confirmar | Decisão segura nesta auditoria |
|---|---|---|---|
| `GET /api/health` | curl manual na documentação operacional; wrapper `fetchHealth()` e testes | Monitor externo, uptime provider, health check de plataforma ou chamada manual recorrente | Manter; não usar ausência de chamada frontend como prova de rota morta. |
| `GET /api/push/test` | Contrato de diagnóstico administrativo documentado; consumidor UI direto não confirmado | Uso manual por administradores, scripts externos ou integração operacional | Manter protegido e compatível até confirmar consumidores e finalidade. |
| `POST /api/push/notify-loan` | Handler valida sessão, workspace, módulo Stock e Action; busca frontend não encontrou chamada conclusiva em `movementEffects.ts` | Clientes externos, automações, integrações legadas ou chamada manual | Não remover nem relaxar autorização; verificar logs/consumidores autorizados em etapa operacional separada. |
| `POST /api/push/notify-return` | Mesmo contrato de autorização e produtor de evento de devolução | Mesmas fontes externas/dinâmicas de `notify-loan` | Não remover nem relaxar autorização. |
| `GET /api/push/admin/subscriptions` e `POST /api/push/send` | Contratos administrativos protegidos; não há consumidor frontend conclusivo na auditoria anterior | Ferramenta administrativa, scripts internos ou uso manual | Preservar guards, targeting e compatibilidade até comprovar todos os callers. |
| Callbacks QStash | Destinos/body/assinatura versionados e leitura somente leitura #683 | Dois schedules ativos, destinos, métodos, corpos, retries e última entrega reportados; IDs e próximos horários no documento #683 | Estado remoto confirmado no momento da leitura de 20/12/2026. Revalidar novamente antes de qualquer alteração futura; não inferir sucesso funcional apenas do `SUCCESS` QStash. |

## 5. Fontes versionadas examinadas

- `.github/workflows/push-cron.yml`
- `.github/workflows/photos-cleanup.yml`
- `vercel.json`
- `src/apps/reservalab/api/notification_tick.py`
- `docs/operations/deployment.md`
- `docs/operations/monitoring.md`
- `docs/audits/architecture/issue-413-push-pg-store-consumer-map-2026-12-19.md`
- `docs/audits/architecture/issue-413-legacy-push-route-contracts-2026-12-19.md`
- `docs/audits/architecture/issue-413-reservas-health-global-notifications-2026-12-19.md`
- `docs/audits/architecture/issue-413-chamados-workflow-qstash-contracts-2026-12-20.md`
- `docs/audits/architecture/issue-413-chamados-photo-retention-cloudinary-2026-12-20.md`

## 6. Lacunas e próximos passos

1. QStash já foi revalidado em leitura somente leitura na PR #683; repetir a consulta apenas se houver mudança operacional ou antes de alterar schedules/destinos.
2. Confirmar no GitHub Actions se os workflows estão habilitados e consultar execuções recentes; o YAML sozinho só comprova configuração no repositório.
3. Confirmar no Vercel o domínio/roteamento e se existe cron configurado fora do `vercel.json`; não alterar settings.
4. Identificar eventual monitor externo para `/api/health` e uso administrativo/manual das rotas Push incertas, com evidência do responsável ou logs autorizados.
5. Só então reconciliar a coluna Consumidores da matriz rota-a-rota e definir decisões de manter/extrair/migrar/depreciar com testes e rollback.

Esta atualização consultou somente a lista de schedules QStash da conta Primary/região US, conforme detalhado na PR #683. Não foram consultados logs privados, secrets, tokens, bancos ou dados de usuários. Não foram alterados endpoints, código executável, banco, migrations, secrets, variáveis, schedules, Worker, Redis, QStash, Vercel ou produção.

**Status da issue #413:** permanece aberta. Esta entrega reduz a incerteza sobre consumidores definidos no repositório, mas não comprova ausência de consumidores externos/dinâmicos nem autoriza remoções.
