# ReservaLab — Arquitetura

> Agenda semanal, persistência de reservas, RBAC por workspace e notificações.

## Stack

| Camada | Tecnologia |
|--------|-----------|
| Frontend | React + Vite + TypeScript (`src/apps/reservalab/`) |
| Persistência de laboratório | Supabase PostgreSQL: `public.lab_reservations` + RLS |
| Persistência de tablets | Supabase PostgreSQL: `public.tablet_reservations` |
| Backend compartilhado | Flask — `src/apps/reservalab/api/app.py`, exposto pelo entry point `api/app.py` |
| Deploy | Vercel + GitHub Actions (crons) |

## Fontes de dados

- **Reservas de laboratório** — tabela `public.lab_reservations`, sempre vinculada a `workspace_id`. O frontend consulta e grava pelo serviço `services/labReservations.ts`; RLS valida membership, workspace habilitado e Actions `reservelab.lab.reserve` / `reservelab.lab.manage`. Técnico/NSA pode criar e alterar as próprias reservas; ADM com a Action de gestão pode administrar todas as reservas do workspace.
- **Tablets** — tabela `public.tablet_reservations`, com serviço e fluxo próprios. Não reutiliza `lab_reservations` nem participa dos conflitos de laboratório.
- **Push e notificações** — PostgreSQL (`push_subscriptions`, `notification_outbox`, `app_notifications` e tabelas auxiliares). A entrega revalida o estado atual da reserva antes de enviar o aviso.

Excel, SharePoint, `SHAREPOINT_URL`, `SPREADSHEET_URL_<SLUG>` e `workspaces.spreadsheet_url` não fazem parte do runtime do ReservaLab. `workspaces.lab_count` permanece ativo e define a quantidade de laboratórios por campus; ela é configurada no menu de três pontos do workspace.

## Fluxo de dados

```mermaid
flowchart LR
    A["Agenda semanal"] --> DB["Supabase: lab_reservations"]
    R["Lista de reservas"] --> DB
    D["Dashboard"] --> DB
    DB --> RLS["RLS + RBAC por workspace"]
    T["Tela de Tablets"] --> TB["Supabase: tablet_reservations"]
    DB --> O["Notification outbox"]
    O --> P["Push / in-app"]
```

A Agenda consulta a semana selecionada; a lista, o Dashboard e o aviso de próximas reservas consultam as reservas do workspace ativo. Criação, edição e cancelamento são operações Supabase. O cancelamento é lógico (`status = 'cancelada'`), sem DELETE físico. Tablets continuam independentes.

## Arquitetura do backend

```text
api/app.py (entry point serverless)
└── carrega src/apps/reservalab/api/app.py

Flask
├── /api/reservas        → 410 Gone (endpoint de planilha aposentado)
├── /api/health          → health check
└── /api/push/*          → inscrições, outbox, Web Push e crons
```

A leitura e a escrita de reservas de laboratório não passam pelo Flask: o cliente Supabase consulta `public.lab_reservations` e o banco aplica RLS e triggers. O backend permanece responsável pelos endpoints compartilhados de Push, notificações e crons. A rota antiga `GET /api/reservas` responde `410 Gone` para impedir que clientes antigos voltem a depender da planilha.

## Cache

Não existe cache de planilha nem cache de reservas de laboratório. A fonte autoritativa é o PostgreSQL; a separação por workspace é aplicada na consulta e reforçada por RLS. A fila de notificações e a deduplicação usam persistência no PostgreSQL.

## Rotas do frontend

| Rota | Página | Descrição |
|------|--------|-----------|
| `/reservalab` | AgendaView | Agenda semanal, régua horária e criação/edição de reservas |
| `/reservalab/reservas` | ReservasView | Lista e cards de reservas |
| `/reservalab/dashboard` | DashboardView | Indicadores de uso dos laboratórios e tablets |
| `/reservalab/tablets` | TabletsView | Gestão de tablets |

## Rotas da API

As rotas Flask ficam em `src/apps/reservalab/api/app.py` e são expostas pelo entry point `api/app.py`.

| Método | Rota | Descrição |
|--------|------|-----------|
| `GET` | `/api/reservas` | `410 Gone` — endpoint legado aposentado |
| `GET` | `/api/health` | Health check |
| `POST` | `/api/push/subscribe` | Inscrever um dispositivo para Push |
| `GET` | `/api/push/test` | Enviar notificação de teste |
| `POST` | `/api/push/send` | Enviar Push com filtro por aplicação, workspace, cargo e usuário |
| `POST` | `/api/push/action` | Ação de aprovação/recusa pela notificação |
| `GET` | `/api/push/check` | Processar lembretes |
| `POST` | `/api/push/notify-loan` | Notificar novo empréstimo |
| `POST` | `/api/push/notify-return` | Notificar devolução |
| `GET` | `/api/push/check-overdue` | Verificar empréstimos próximos do vencimento |
| `GET` | `/api/push/check-pcare` | Verificar estoque baixo e manutenções |
| `GET` | `/api/push/tablets/cleanup` | Compatibilidade legada: não altera reservas |
| `GET` | `/api/push/check-all` | Cron agregado |

Os endpoints de cron (`/api/push/check*`) são protegidos por `CRON_SECRET` no cabeçalho `Authorization: Bearer ${CRON_SECRET}`.

## Fluxos de notificação

### Reservas de laboratório e tablets

- Criação e atualização de reserva de laboratório geram evento persistido no outbox; a entrega confere novamente workspace, status e versão da reserva.
- Lembretes são direcionados somente a usuários com membership ativa e Action específica no workspace da reserva.
- O lembrete periódico é descartado se a reserva foi cancelada, reagendada ou deixou de ser válida.
- O aviso de tablet usa `tablet_reservations` e permanece isolado das regras de laboratório.
- Reservas de tablet (inclusive canceladas e encerradas) são preservadas no histórico; não existe rotina de retenção ou exclusão automática.

### Aprovação de cadastro

1. **Cadastro** — `authService.signUp` grava o perfil como `pending` e dispara Push para administradores ativos.
2. **Notificação** — os botões "Aprovar" e "Recusar" chamam `POST /api/push/action`.
3. **Clique no corpo da notificação** — abre a área administrativa com o usuário pendente.
4. **Deep link** — a página de usuários identifica o registro e abre o modal de aprovação.
5. **Modal** — permite escolher o cargo e, quando aplicável, configurar o acesso por aplicação.

**Limitação:** os botões de ação dependem do suporte do navegador a notificações interativas. No iOS/Safari, a notificação abre a URL.

## Regras de arquitetura

1. **Reservas de laboratório usam exclusivamente `public.lab_reservations`.** Não reintroduzir leitura ou escrita de Excel/SharePoint.
2. **Workspace é obrigatório.** Toda consulta, gravação, edição e cancelamento deve informar o workspace; RLS é a barreira final de isolamento.
3. **RBAC é validado no banco.** Técnico/NSA atua nas próprias reservas; ADM precisa da Action `reservelab.lab.manage`; overrides prevalecem sobre grants.
4. **Conflitos são decididos no banco.** O trigger transacional serializa gravações por workspace e impede sobreposição em qualquer laboratório selecionado, inclusive reservas conjuntas.
5. **Tablets permanecem separados.** Não reutilizar `tablet_reservations` para laboratório nem alterar seu fluxo como parte desta feature.
6. **Sem cache de reservas.** O PostgreSQL é a fonte autoritativa.
7. **Cron e Push permanecem protegidos.** Nunca remover a validação de `CRON_SECRET` nem o targeting por membership/Action.
8. **No frontend, cada serviço tem responsabilidade explícita.** `labReservations.ts` atende reservas de laboratório; `supabase.ts` atende tablets.

## Estrutura de arquivos

```text
src/apps/reservalab/
├── api/app.py             # Flask compartilhado de Push, notificações e crons
├── index.tsx              # Rotas da aplicação
├── layouts/               # ReservaLabLayout
├── pages/                 # Agenda, Reservas, Dashboard e Tablets
├── components/            # Cards, modais, calendário e navbar
├── hooks/                 # Hooks de navegação e próximas reservas
├── services/
│   ├── labReservations.ts # Consulta, criação, edição e cancelamento no Supabase
│   └── supabase.ts        # Operações de tablet_reservations
├── types/                 # Tipos compartilhados
└── utils/                 # Horários, calendário e nomes dos laboratórios
```

## Relacionados

- [Visão geral](README.md)
- [Referência](reference.md)
- [Arquitetura de backend](../../platform/architecture/backend.md)
- [Referência da API](../../reference/api.md)
