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

- **Agenda semanal e mobile** — régua de horários, navegação por dia no celular, reserva rápida em intervalos de 30 minutos, arrastar para mover e alça de redimensionamento (gestão); a Home oferece atalho para abrir diretamente o formulário de nova reserva
- **Aprovação** — solicitações de técnicos nascem pendentes; Apoio Acadêmico/NSA aprova ou rejeita com motivo; coordenadores multiunidades consultam sem editar
- **Disponibilidade** — sugestão de horários livres considerando duração, laboratórios, reservas ativas e solicitações pendentes
- **Recorrência** — séries semanais ou quinzenais, com limite de seis meses e criação atômica: se uma ocorrência conflitar, nenhuma é salva
- **Manutenção** — bloqueios por laboratório, intervalo e dias recorrentes; conflitos são validados no banco e criação/edição/cancelamento ficam na auditoria com autor e foto
- **Lista de espera** — solicitações por intervalo/laboratório; cancelamento próprio e aviso in-app/Push direcionado, com nova validação do intervalo no momento da entrega
- **Auditoria** — autoria com nome/foto e histórico de alterações; decisões, rejeições e reservas encerradas ficam consultáveis em painel próprio, com motivo e ator; links de notificação abrem a semana e destacam a reserva correspondente
- **Exportação** — CSV da semana consultada
- **Tempo real** — mudanças chegam por Realtime; consultas paginadas evitam truncamento em 100 linhas e não há polling da agenda de laboratórios; lembretes de próximas reservas têm link direto e dispensa persistida por workspace
- **Exportação** — CSV da semana com neutralização de conteúdo que poderia ser interpretado como fórmula por planilhas
- **Reservas de tablet** — CRUD completo no Supabase, com modal de cadastro e erros em linha
- **Dashboard** — horas ocupadas e ociosas por laboratório, ocupação por faixa horária, totais, média diária e taxa de ocupação; a visão multiunidades do coordenador resume ocupação, confirmadas e pendentes por campus
- **Notificações** — in-app e Push transacionais: solicitações pendentes para membros com `reservelab.lab.manage`, aprovação/rejeição para o solicitante e lembrete 30 minutos antes direcionado ao criador; links abrem a data/cartão da reserva e eventos obsoletos são revalidados antes do Push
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

- **API compartilhada** — `api/app.py` é a entrada WSGI da API; `src/apps/reservalab/api/app.py` ainda fornece rotas e integrações legadas do ReservaLab por compatibilidade. Não adicionar lógica de Chamados ou notificações gerais nesse módulo; a separação completa do backend é acompanhada no trabalho de arquitetura.
- **TV corporativa** — o fluxo "Criar evento na TV" (`CreateTvEventModal`) publica um evento na TV do campus, gravando em `tv_events` a TV escolhida (`device_id`)
- **Supabase** — `lab_reservations`, com RBAC NSA/Técnico e ADM de workspace; conflitos são protegidos no banco
- **Upstash Redis** — cache de reservas (legado); inscrições de push ficam no Supabase PostgreSQL
- **Supabase** — tabela `tablet_reservations`
- **Web Push (VAPID)** — lembretes de reserva
