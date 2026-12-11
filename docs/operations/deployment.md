# Deploy

> Como o LabHub é publicado e como reverter uma publicação.

## Arquitetura de deploy

```mermaid
flowchart LR
    GIT["git push para main"] --> CI["GitHub Actions"]
    CI --> LINT["oxlint"]
    CI --> TEST["testes (Vitest)"]
    CI --> MIG["testes de migration (pytest)"]
    CI --> API["testes de API (pytest api/tests)"]
    LINT & TEST --> BUILD["npm run build"]
    BUILD --> VERCEL["Vercel (auto-deploy)"]
    VERCEL --> CDN["Arquivos estáticos\n(SPA React)"]
    VERCEL --> SERVERLESS["Python Serverless\n(API Flask)"]
```

## Deploy automático

O deploy acontece **automaticamente** a cada push para `main`:

1. **Lint** — `oxlint` verifica a qualidade do código
2. **Testes** — `vitest` executa a suíte do frontend; `pytest` valida o runner de migrations, a migration 039 e a suíte de API (`python -m pytest api/tests -q`)
3. **Build** — `npm run build` gera o pacote de produção quando lint e testes passam
4. **Deploy** — a Vercel publica o build e as funções serverless

A esteira de frontend está em `.github/workflows/ci.yml`; a da suíte Python da API está em `.github/workflows/ci-api.yml`.

## Configuração da Vercel

`vercel.json` define:

- **Builds** — `api/app.py` com `@vercel/python` e o frontend com `@vercel/static-build` (`dist/`)
- **Rotas** — `/api/*` encaminha para `api/app.py`; as demais rotas caem no `index.html` da SPA
- **Cabeçalhos** — cache imutável para `/assets/*` e revalidação para o manifesto PWA

## Variáveis de ambiente

Todas as variáveis de produção ficam em **Vercel → Settings → Environment Variables**. Nunca versione valores reais; use o `.env.example` como documentação.

| Variável | Ambiente |
|----------|----------|
| `SUPABASE_URL` | Produção |
| `SUPABASE_SERVICE_KEY` | Produção |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Produção |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Produção |
| `CRON_SECRET` | Produção e secrets do GitHub |
| `YOUTUBE_API_KEY` | Produção (formulário público de pedidos de música) |
| `RESEND_API_KEY` / `EMAIL_FROM` | Produção (resumo semanal de chamados) |

A lista completa está em [Referência: configuração](../reference/configuration.md).

Os secrets de CI ficam nas configurações do repositório no GitHub.

## Agendamentos (cron)

Os agendamentos abaixo foram conferidos nos arquivos versionados e, para QStash, na
configuração ativa da conta Primary / região US em 09/12/2026. Horários em UTC.

| Origem | Frequência / modo | Endpoint(s) | Propósito |
|--------|-------------------|-------------|-----------|
| GitHub Actions (`.github/workflows/push-cron.yml`) | `3-59/5 * * * *` + manual | `GET /api/push/check-all`; fallback condicional para worker e dispatcher | `check-all` usa heartbeat Redis de até 12 min: com QStash saudável, não repete worker/dispatcher; sem heartbeat recente ou sem Redis, executa o fallback. `workflow_dispatch` continua executando worker e dispatcher. |
| QStash (Primary / US) | `*/5 * * * *` | `POST /api/notifications/qstash/tick` | Tick assinado para notificações periódicas e recuperação das outboxes. |
| QStash (Primary / US) | `30 6 * * 0` | `POST /api/chamados/photos/qstash/purge` | Limpeza semanal assinada de fotos elegíveis de Chamados. |
| GitHub Actions (`.github/workflows/photos-cleanup.yml`) | Somente manual | `POST /api/chamados/photos/purge` | Recuperação manual; o workflow atual não tem schedule. |

A limpeza automática de reservas de tablet foi desativada: `vercel.json` não agenda mais `/api/push/tablets/cleanup`, e o endpoint legado é um no-op. Reservas encerradas e canceladas permanecem no banco e no histórico.

O workflow `push-cron.yml` continua agendado, além de permitir execução manual. O tick
periódico assinado grava um heartbeat no Upstash Redis somente depois de concluir
produtores, worker e dispatcher sem erro. `check-all` considera QStash saudável por até
12 minutos; sem heartbeat recente, com leitura Redis indisponível ou com flag de QStash
desabilitada, assume os produtores legados. O workflow só chama worker e dispatcher
quando o owner informado é `github_actions`; uma execução manual continua chamando
ambos mesmo com QStash saudável. A limpeza de tablets não faz parte do agregador.
Não remova nem desative nenhum caminho sem revisar outbox, locks,
deduplicação, retries, logs e plano de rollback.

Os endpoints de cron do GitHub Actions e da Vercel usam
`Authorization: Bearer ${CRON_SECRET}`; o tick e o purge do QStash validam assinatura
QStash no corpo e na URL fixa. O workflow manual de purge também usa `CRON_SECRET`.

## Checklist antes do deploy

1. Testes passando (`npm run test:run` e `python -m pytest api/tests -q`)
2. Lint limpo (`npm run lint`)
3. Tipos sem erro (`npx tsc -b --noEmit`)
4. Build funcionando (`npm run build`)
5. Nenhum dado sensível em commit
6. Migrations aplicadas no ambiente correspondente, quando houver

## Rollback

A Vercel mantém o histórico de deploys:

1. Abra a Vercel → Deployments
2. Localize o último deploy saudável
3. Clique em "Promote to Production"
4. Confirme que a aplicação voltou ao estado esperado

O rollback não afeta dados: o banco Supabase é independente do deploy do frontend.

### Estado do RBAC 2.0

O RBAC 2.0 é ON-only (F2-C): não existe feature flag e não há rollback para o
legado — autorização é sempre por Action. A variável residual `RBAC_2_ENABLED`
nas env vars da Vercel é inócua; removê-la é passo operacional de limpeza.

## Monitoramento do deploy

- **Vercel** — status do deploy, logs das funções serverless
- **Supabase** — desempenho do banco e logs de RLS
- **GitHub Actions** — status da esteira

Detalhes em [Monitoramento](monitoring.md).

## Relacionados

- [Monitoramento](monitoring.md)
- [Recuperação](recovery.md)
- [Arquitetura de backend](../platform/architecture/backend.md)
