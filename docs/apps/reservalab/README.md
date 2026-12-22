# ReservaLab

> Gestão de reservas de laboratórios e de tablets.

**Rota:** `/reservalab`
**Cor:** `#6366f1` (índigo)
**Código:** `src/apps/reservalab`

## Propósito

O ReservaLab gerencia reservas de laboratórios e empréstimos de tablets. Reservas de laboratório são persistidas em `public.lab_reservations`, isoladas por workspace; tablets continuam no fluxo e na tabela próprios.

A agenda de laboratórios usa Postgres Changes para sincronização pontual. O módulo não deve assumir responsabilidade por Chamados, notificações gerais ou outros domínios do LabHub; a separação do backend compartilhado segue o plano de arquitetura do projeto.

## O que resolve

- Professores e coordenação consultam a ocupação dos laboratórios em um calendário semanal, sem depender de planilha aberta
- Empréstimos de tablet passam a ter registro estruturado, com status e histórico
- Lembretes automáticos reduzem esquecimento e conflito de reserva

## Principais funcionalidades

- **Agenda semanal e mobile** — régua de horários, navegação por dia no celular, reserva rápida por horário, arrastar para mover e alça de redimensionamento (gestão)
- **Aprovação** — solicitações de técnicos nascem pendentes; Apoio Acadêmico/NSA aprova ou rejeita com motivo; coordenadores multiunidades consultam sem editar
- **Disponibilidade** — sugestão de horários livres considerando duração, laboratórios, reservas ativas e solicitações pendentes
- **Recorrência** — séries semanais ou quinzenais, com limite de seis meses e criação atômica: se uma ocorrência conflitar, nenhuma é salva
- **Manutenção** — bloqueios por laboratório, intervalo e dias recorrentes; conflitos com reservas são exibidos antes de confirmar e validados novamente no banco
- **Lista de espera** — solicitações por intervalo/laboratório; aviso direcionado quando o horário fica realmente livre
- **Auditoria** — autoria com nome/foto e histórico de alterações, incluindo decisão e motivo de rejeição
- **Exportação** — CSV da semana consultada
- **Tempo real** — mudanças chegam por Realtime; consultas paginadas evitam truncamento em 100 linhas e não há polling da agenda de laboratórios
- **Reservas de tablet** — CRUD completo no Supabase, com modal de cadastro e erros em linha
- **Dashboard** — gráficos de ocupação, totais, média diária e taxa de ocupação
- **Notificações** — solicitações pendentes direcionadas ao Apoio Acadêmico/NSA; decisão direcionada ao solicitante; lembretes seguem escopados por campus
- **Laboratórios configuráveis por campus** — a quantidade é definida nas configurações do workspace (menu de três pontos), de 1 a 20; reservas podem ocupar um ou vários laboratórios simultaneamente.
- **Limpeza automática** — remoção de reservas de tablet canceladas há mais de 30 dias
- **Eventos na TV corporativa** — a partir de uma reserva, crie um evento para a TV do campus, escolhendo entre as TVs ativadas; o evento é gravado em `tv_events` (`device_id` + `is_active: true`) e aparece no display no intervalo informado

## Fontes de dados

| Dado | Fonte | Acesso |
|------|-------|--------|
| Reservas de laboratório | Supabase `lab_reservations` | Supabase JS + RLS por workspace |
| Reservas de tablet | Supabase (`tablet_reservations`) | Acesso direto do cliente |
| Cache | Upstash Redis com fallback em arquivo | API Flask |

## Telas

Capturas da verificação visual automatizada do ReservaLab, em viewport 1366×900.

![Calendário de reservas de laboratório no tema dim](../../../screenshots/e2e-reservalab-theme/06-dim-reservas.png)

Calendário de reservas de laboratório, com o status visual de cada reserva (ao vivo, em breve, encerrada).

![Dashboard de ocupação no tema escuro](../../../screenshots/e2e-reservalab-theme/04-dark-dashboard.png)

Dashboard de ocupação dos laboratórios.

![Reservas de tablet no tema escuro](../../../screenshots/e2e-reservalab-theme/01-dark-tablets.png)

Gestão de reservas de tablet.

> As imagens também demonstram que o ReservaLab acompanha o tema da aplicação principal; o conjunto completo (dark, dim e light) está em [`screenshots/e2e-reservalab-theme/`](../../../screenshots/e2e-reservalab-theme/), gerado por `scripts/e2e_theme_check.mjs`.

## Onde está a documentação

| Documento | Conteúdo |
|-----------|----------|
| [Arquitetura](architecture.md) | Backend Flask, rotas de API, cache, regras de arquitetura e variáveis de ambiente |
| [Referência](reference.md) | Tipos, contratos de resposta e testes |
| [Referência da API](../../reference/api.md) | Contrato completo dos endpoints |
| [Operações: Deploy](../../operations/deployment.md) | Publicação e rollback |

## Integrações e dependências

- **Backend Flask** — o ReservaLab é a única aplicação com backend próprio; todas as rotas `/api/*` do projeto vivem em `src/apps/reservalab/api/app.py`
- **TV corporativa** — o fluxo "Criar evento na TV" (`CreateTvEventModal`) publica um evento na TV do campus, gravando em `tv_events` a TV escolhida (`device_id`)
- **Supabase** — `lab_reservations`, com RBAC NSA/Técnico e ADM de workspace; conflitos são protegidos no banco
- **Upstash Redis** — cache de reservas (legado); inscrições de push ficam no Supabase PostgreSQL
- **Supabase** — tabela `tablet_reservations`
- **Web Push (VAPID)** — lembretes de reserva
