# ReservaLab — Referência

> Contrato atual da Agenda, persistência, permissões, notificações e testes.

## Modelo de reservas de laboratório

A fonte de verdade é `public.lab_reservations` no Supabase. Cada registro pertence a um `workspace_id` e contém:

- `professor`, `assunto`, `finalidade`, `observacoes`, `alunos`
- `data`, `horario_inicio`, `horario_fim`
- `labs`: identificadores `LAB01` até `LAB20`, limitados pela quantidade configurada no workspace
- `status`: `ativa`, `cancelada` ou `concluida`
- `created_by`, `created_at`, `updated_at`

A tabela é independente de `tablet_reservations`. Não reutilize a tabela de tablets para reservas de laboratório.

A quantidade de laboratórios é configurada por campus no mesmo local já usado para as configurações do workspace: abra o workspace, clique nos três pontos e acesse **Configurar workspace**. O campo **Quantidade de laboratórios do campus** aceita de 1 a 20 (padrão 2). A Agenda, os filtros, o formulário e o Dashboard passam a usar essa quantidade. A alteração é isolada por workspace; por exemplo, a Mooca pode usar quatro laboratórios sem alterar os demais campi. O banco rejeita IDs fora da quantidade configurada e impede reduzir o total enquanto houver reservas ativas nos laboratórios que seriam removidos.

## Operações e segurança

| Operação | Action / regra |
|----------|----------------|
| Consultar agenda | Membership ativa no workspace + RLS |
| Criar reserva | `reservelab.lab.reserve` (NSA/Técnico) ou `reservelab.lab.manage` (ADM) |
| Editar reserva | Dono: `reservelab.lab.reserve`; ADM: `reservelab.lab.manage` |
| Cancelar reserva | Dono: `reservelab.lab.reserve`; ADM: `reservelab.lab.manage` — soft update, sem DELETE físico |

O banco revalida permissões por RLS. NSA/Técnico cria e altera/cancela somente reservas próprias; ADM com `reservelab.lab.manage` pode gerenciar todas. Overrides `allow/deny` prevalecem sobre as permissões da role. O super admin mantém o bypass de plataforma já existente.

O trigger `guard_lab_reservation_conflict` serializa gravações por workspace e impede intervalos sobrepostos para qualquer laboratório em comum. Uma reserva conjunta de Lab 1 e Lab 2 bloqueia os dois; reservar Lab 1 não bloqueia Lab 2 quando os intervalos são independentes.

## Agenda e serviços

- `pages/Agenda.tsx` — calendário semanal, dias, régua horária 07h–20h, filtros por laboratório e formulário de reserva.
- `services/labReservations.ts` — consulta, criação, edição e cancelamento no Supabase.
- `pages/Dashboard.tsx` — indicadores derivados das reservas reais da semana.
- `CoordinatorReservaLabTab.tsx` — leitura por unidade na Central de coordenação.
- `useUpcomingReservations.ts` — avisos do dia; lembretes persistidos são revalidados contra `lab_reservations`.

## Notificações

O trigger `trg_lab_reservation_notification_outbox` cria a notificação in-app e o evento durável de Push na mesma transação do INSERT/UPDATE. Os contextos `lab-created` e `lab-updated` carregam workspace, reserva, status e `updated_at`; o worker revalida esses dados no Supabase antes de enviar, descartando eventos obsoletos.

O Push de laboratório exige a Action `reservelab.lab.reserve` ou `reservelab.lab.manage` (`min_level=lab`). A permissão de tablets é independente e não autoriza receber alertas de laboratório.

## Configuração por campus

- `workspaces.lab_count` — inteiro obrigatório entre 1 e 20, padrão 2.
- A configuração fica no modal **Configurar workspace**, acessado pelo menu de três pontos do workspace.
- O frontend gera `LAB01`…`LABNN` a partir dessa configuração; não existem nomes globais fixos em código.
- A migration 135 valida os IDs no banco e impede reduzir a quantidade abaixo de reservas ativas.

## Endpoint legado

### `GET /api/reservas`

Retorna `410 Gone` com `legacy_reservas_endpoint_retired`. A leitura Excel/SharePoint, o parser, o cache de planilha e o fallback global foram removidos. O frontend não chama mais esta rota.

### `GET /api/health`

Retorna o estado do servidor e identifica a fonte atual:

```json
{
  "status": "ok",
  "reservas_lab_source": "supabase",
  "reservas_lab_table": "lab_reservations"
}
```

## Variáveis de ambiente

ReservaLab não utiliza `SHAREPOINT_URL`, `SPREADSHEET_URL_<SLUG>` nem links `workspaces.spreadsheet_url`. O campo antigo `workspaces.spreadsheet_url` é legado e não deve ser lido nem atualizado. `workspaces.lab_count` é a configuração ativa da quantidade de laboratórios por campus.

As variáveis de backend ainda usadas por notificações e infraestrutura geral incluem:

| Variável | Uso |
|----------|-----|
| `SUPABASE_URL` | Projeto Supabase |
| `SUPABASE_SERVICE_KEY` | Operações internas do backend |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Web Push |
| `CRON_SECRET` | Endpoints de cron |
| `PUSH_ADVANCE_MINUTES` | Janela de aviso (padrão 30) |
| `PUSH_DEDUP_SECONDS` | Deduplicação de notificações |

## Testes

- `supabase/migrations/tests/133_lab_reservations_checks.sql` — RLS, módulo desabilitado, Actions, overrides, conflitos, janela horária, arrays, notificações/outbox, cancelamento e auditoria.
- `supabase/migrations/tests/135_workspace_lab_count_checks.sql` — quantidade por workspace, LAB04 em campus com quatro laboratórios, bloqueio de LAB05 e proteção contra redução com reservas ativas.
- `api/tests/test_qstash_notification_tick.py` — revalidação de lembretes no Supabase.
- `src/apps/reservalab/pages/__tests__/` e `src/platform/Coordinator/tabs/__tests__/` — frontend e Central.

```bash
cd api && python -m pytest tests/ -q
npm run test:run
npx tsc -b --noEmit
```

## Relacionados

- [Visão geral](README.md)
- [Arquitetura](architecture.md)
- [Referência do banco](../../reference/database.md)
- [Guia de testes](../../guides/testing.md)
