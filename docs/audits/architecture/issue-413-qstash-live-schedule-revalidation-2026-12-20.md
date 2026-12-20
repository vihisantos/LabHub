# Issue #413 — revalidação somente leitura dos schedules QStash (20/12/2026)

**Ambiente consultado:** conta Upstash Primary, região US (QStash).
**Momento da leitura:** 20/12/2026, aproximadamente 20:55 UTC.
**Escopo:** leitura da lista de schedules remotos. Nenhum schedule foi criado, pausado, retomado, editado ou excluído; nenhum token, secret, endpoint, banco, Worker ou configuração foi alterado.

## Resultado observado

A conta retornou dois schedules ativos, ambos sem pausa:

| Schedule | Cron (UTC) | Destino | Método | Retries | Última execução reportada | Próxima execução reportada | Estado QStash |
|---|---|---|---|---:|---|---|---|
| Notificações periódicas globais | `*/5 * * * *` | `POST /api/notifications/qstash/tick` | POST | 3 | 20/12/2026 20:55:00 UTC | 20/12/2026 21:00:00 UTC | `SUCCESS` |
| Purge de fotos Chamados | `30 6 * * 0` | `POST /api/chamados/photos/qstash/purge` | POST | 3 | 20/12/2026 06:30:00 UTC | 27/12/2026 06:30:00 UTC | `SUCCESS` |

Os dois destinos apontam para `https://lab-hub-pi.vercel.app`. Os corpos observados foram:

- Tick global: `{"job":"labhub-notifications-periodic","version":1}`
- Purge Chamados: `{"job":"labhub-chamados-photos-purge","version":1}`

IDs observados na conta consultada:

- Tick global: `scd_5i69LyhPtLo9X9V6BJrqJ9ET9uzX`
- Purge Chamados: `scd_5eNNwdKJgsMLVH3tYYp1MieM1atT`

## Interpretação e limites

1. **Evidência atual positiva:** os dois schedules estão cadastrados e não pausados no momento da leitura; QStash reporta `SUCCESS` para a última entrega de cada um.
2. **Não é prova de sucesso funcional:** `SUCCESS` é o estado de entrega reportado pelo QStash. Não comprova, isoladamente, que todos os efeitos de negócio, produtores, workers, e-mails ou notificações foram concluídos corretamente.
3. **Tick global:** continua sendo um consumidor operacional compartilhado. Seu destino e frequência são compatíveis com o contrato versionado de `notification_tick.py`; manter o tick como infraestrutura Core, não como responsabilidade exclusiva de ReservaLab ou Chamados.
4. **Purge Chamados:** o schedule semanal permanece ativo. A rota callback deve preservar assinatura QStash, validação de ambiente, corpo/URL fixos, allowlist de assets, lease e demais guardas documentados.
5. **GitHub Actions:** esta leitura não consultou habilitação, execuções recentes ou logs de `.github/workflows/push-cron.yml` e `.github/workflows/photos-cleanup.yml`. O YAML versionado continua sendo evidência de configuração no repositório, não de execução remota.
6. **Rotas Push incertas:** a leitura de schedules não identifica consumidores externos de `GET /api/push/test`, `POST /api/push/notify-loan` ou `POST /api/push/notify-return`. A ausência de um schedule QStash para essas rotas não prova ausência de chamadas manuais, integrações ou outros consumidores.

## Reconciliação com a auditoria

A leitura confirma o estado atual dos dois schedules QStash que antes estavam documentados apenas por evidência histórica de 09/12/2026. Ela atualiza a confiança da coluna de consumidores operacionais, mas não substitui a revisão de GitHub Actions, monitoramento externo, chamadas dinâmicas nem os testes funcionais dos handlers.

## Próximos passos

- Consultar somente leitura o estado e as execuções recentes dos workflows GitHub Actions que fazem fallback/recuperação.
- Revalidar a matriz runtime com as evidências atuais, mantendo explícita a diferença entre schedule cadastrado, entrega HTTP e efeito funcional.
- Manter em aberto a confirmação de consumidores externos para as rotas Push administrativas/legadas.
- Não alterar nem remover schedules, rotas, handlers ou compatibilidade nesta auditoria.

**Status da issue #413:** permanece aberta. Esta entrega é uma revalidação operacional parcial; não conclui a auditoria nem autoriza mudanças de runtime.
