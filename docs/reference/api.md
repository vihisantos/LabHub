# Referência da API

> Endpoints do backend Flask do LabHub.

## URL base

```text
Produção:  https://labhub.capybaraholding.com.br/api
Desenvolvimento local:  http://localhost:5173/api (ou porta 5000 ao rodar o Flask direto)
```

## Autenticação

A maior parte dos endpoints usa `service_role` do Supabase (somente backend). Endpoints públicos estão marcados como tal. Endpoints de cron exigem `Authorization: Bearer ${CRON_SECRET}`.

## Chamados

### POST /api/chamados

Abre um chamado (público, sem autenticação).

**Corpo:**

```json
{
  "workspace_id": "uuid (obrigatório)",
  "roomName": "texto (obrigatório)",
  "roomId": "texto (opcional)",
  "reportedBy": "texto (obrigatório)",
  "reportedByEmail": "texto (opcional)",
  "problemCategory": "texto (obrigatório)",
  "problemArea": "administrativa | academica (obrigatório)",
  "problemDescription": "texto (obrigatório)",
  "priority": "baixa | normal | alta | urgente (obrigatório)",
  "photos": "base64 ou URL do Cloudinary (opcional)"
}
```

**Resposta:** `200`

```json
{
  "ticket": {
    "id": "uuid",
    "ticketNumber": 42,
    "status": "aberto",
    "createdAt": "timestamp ISO",
    "...": "..."
  }
}
```

**Erros:**

- `400` — campos obrigatórios ausentes
- `403` — aplicação desabilitada no workspace (`MODULE_DISABLED`)
- `503` — backend não configurado

### GET /api/chamados

Lista chamados.

**Parâmetros:** `workspace_id`, `status`, `reportedBy`, `mine`, `limit`, `offset`.

Dois escopos no mesmo endpoint:

| Consulta | Autorização |
|---|---|
| sem `mine` | `ticket.view` por workspace — visão operacional da unidade |
| `?mine=true` | escopo pessoal: `reportedByUserId = g.user_id`, definido no servidor. Não exige `ticket.view` |

`?reportedByUserId=` enviado pelo cliente **não é lido** em nenhum ramo. Regras
completas em [Chamados — Referência](../apps/chamados/reference.md).

**Paginação opcional (`limit`/`offset`)** — sem esses parâmetros o contrato é
inalterado: resposta é `{ "tickets": [...] }`. Quando enviados, são repassados
ao PostgREST (`limit=.N`, `offset=.M`, `Prefer: count=exact`) e o payload passa
a incluir `pageSize`, `offset` e `hasMore` (`len(tickets) == pageSize`); `total`
só é incluído se o `Content-Range` do PostgREST puder ser lido. `limit` é
limitado a 1–200. **A filtragem server-side NÃO foi movida para esta camada**:
filtros de busca/SLA/status/prioridade continuam sendo client-side sobre a
janela carregada (ver Central do Coordenador).

### GET /api/chamados/:id

Busca um chamado pelo identificador. Exige autenticação e tem duas vias:
`ticket.view` no workspace do recurso **ou** escopo pessoal
(`reportedByUserId = g.user_id`). Regras em
[Chamados — Referência](../apps/chamados/reference.md).

### PATCH /api/chamados/:id

Atualiza o chamado. Corpo com objeto parcial do chamado: status, responsável,
prioridade, arquivamento, fotos e `statusNote`.

**Motivo obrigatório em `em_espera`/`indeferido` (issue #367).** Para mover um
chamado ativo para `em_espera` ou `indeferido`, o corpo precisa de um
`reasonCode` de um catálogo predefinido; o servidor resolve o `reasonLabel` e
persiste `reasonCode`/`reasonLabel`/`reasonNote` (opcional, máx. 500 caracteres).
Transições inválidas (p.ex. sair de `em_espera` por status comum, ou reabrir um
`indeferido`) → `400`. Contrato e catálogos completos em
[Chamados — Referência](../apps/chamados/reference.md).

### POST /api/chamados/:id/resume

Retomada atômica de um chamado `em_espera` (`@require_auth`): move o chamado para
`em_atendimento` e torna o solicitante da ação o **novo responsável**. Exige as
Actions `ticket.status` e `ticket.claim` no workspace do chamado. A gravação é um
`PATCH` condicional (`status=eq.em_espera`): em corrida, um técnico vence e o
outro recebe `409`. Só aceita chamados em `em_espera` (caso contrário `400`).

**Erros:** `401` não autenticado · `403` fora da unidade ou sem as Actions ·
`404` chamado não encontrado · `409` conflito (outro técnico retomou) ·
`502` falha ao gravar.

### POST /api/chamados/:id/feedback

Registra a avaliação do **solicitante autenticado** (dono do chamado). Exige
`@require_auth`; o servidor confere o isolamento de unidade e `reportedByUserId == g.user_id`.
Nenhum dado de identidade, posse ou workspace vem do cliente. O chamado precisa
estar `resolvido`/`fechado` e ainda sem avaliação. É a via usada pelo
`FeedbackReminder` em Meus Chamados; não depende do `tracking_token`.

```json
{
  "rating": 4,
  "comment": "Comentário opcional (máximo de 500 caracteres)"
}
```

**Resposta:** `200 { ticket: { feedbackRating, feedbackComment, feedbackAt } }`

**Erros:**

- `400` — avaliação fora de 1 a 5
- `401` — não autenticado
- `403` — fora da unidade, não é o dono, ou chamado não `resolvido`/`fechado`
- `404` — chamado não encontrado
- `409` — já avaliado (inclusive na corrida entre dois envios)
- `502` — falha ao gravar

> A rota `POST /api/chamados/:id/feedback` **não** é mais anônima por UUID. A
> avaliação sem login usa o caminho público por token, documentado em
> [Rotas públicas](#rotas-públicas). Detalhes e as duas vias em
> [Chamados — Referência](../apps/chamados/reference.md).

### GET /api/chamados/reports

Retorna os dados agregados e os chamados resumidos do relatório. Aceita `from` e `to` (ISO),
`workspace_id`, além de filtros opcionais combináveis `technician`, `status` e `category`.
Inclui contagens mensais, distribuição das notas e tempos médios até primeira atribuição,
em atendimento e até resolução. O tempo em atendimento usa transições de status registradas;
o tempo até atribuição usa o primeiro evento `atribuicao` do chamado.

### POST /api/chamados/workspaces

Lista os campi disponíveis para o formulário público.

### POST /api/chamados/reports/weekly-email

Envia por e-mail o resumo dos chamados dos últimos 7 dias. Exige usuário autenticado,
perfil administrativo e a Action global `ticket.weeklyEmail`. Usa o serviço central
de e-mail do Core (Resend), com destinatário informado na tela ou, se omitido,
`REPORT_EMAIL_TO`. Aplica cooldown distribuído de 10 minutos por usuário,
workspace e finalidade.

O envio retorna `503` enquanto `EMAIL_SENDING_ENABLED` não for `true`, ou quando
o remetente, a chave do Resend ou o Redis de proteção estiverem indisponíveis.
Só habilite após verificar o domínio remetente no Resend. A resposta positiva
confirma aceitação pelo provedor, não entrega na caixa de entrada. O destinatário
não é restrito a domínios institucionais.

```json
{
  "workspace_id": "uuid do campus (obrigatório)",
  "to": "destinatario@email.com (opcional — usa REPORT_EMAIL_TO quando omitido)"
}
```

**Resposta:** `200 { ok: true, total: 12, sent_to: "destinatario@email.com", cooldown_seconds: 600 }`

**Erros:** `400` destinatário ausente/inválido ou configuração incompleta ·
`401` não autenticado · `403` sem permissão · `429` cooldown ou envio concorrente ·
`502` falha no provedor · `503` envio desativado ou proteção Redis indisponível.

## Notificações push

### POST /api/push/subscribe

Registra uma inscrição de push.

```json
{
  "endpoint": "https://fcm.googleapis.com/fcm/send/...",
  "keys": { "p256dh": "...", "auth": "..." },
  "user": { "id": "uuid", "name": "Nome", "role": "admin" }
}
```

O campo `user` identifica o dono do dispositivo e permite envio segmentado por cargo. Inscrições com o mesmo `endpoint` são deduplicadas.

### GET /api/push/test

Envia uma notificação de teste para todos os inscritos.

### POST /api/push/send

Envia uma notificação segmentada.

```json
{
  "title": "Novo usuário pendente",
  "body": "Maria (maria@x.com) aguarda aprovação",
  "url": "/admin/users",
  "role": "admin",
  "userId": "uuid-do-usuario-pendente",
  "module": "stock",
  "workspace_id": "uuid-do-workspace",
  "actions": [
    { "action": "approve", "title": "Aprovar" },
    { "action": "reject", "title": "Recusar" }
  ]
}
```

- `module` — envia apenas para inscrições com acesso à aplicação. Inscrições legadas, sem `apps`, continuam recebendo de todos os módulos
- `workspace_id` — envia apenas para inscrições do workspace (super admins recebem de todos). Omitido, envia para todos
- `role` — envia apenas para inscrições com esse cargo. Omitido, envia para todos
- `notify_settings` é respeitada: `muted` bloqueia tudo e o canal `push` desligado por aplicação bloqueia aquele módulo
- `actions` — botões exibidos na notificação (o Web Push suporta no máximo 2, apenas no Chrome para Android e no desktop)
- `userId` — usado pelo service worker ao tratar a ação

**Resposta:** `{ "sent": 2, "total": 3 }`

### POST /api/push/action

Aprova ou recusa um usuário pendente a partir da ação da notificação.

```json
{
  "action": "approve",
  "userId": "uuid-do-usuario-pendente",
  "role": "viewer",
  "app_access": {}
}
```

- `action` — `approve` ou `reject`
- `role` e `app_access` — opcionais, apenas no approve. Padrões: `viewer` e `{}`

Exige `SUPABASE_URL` e `SUPABASE_SERVICE_KEY` no backend; sem elas, responde 503.

**Resposta:** `{ "status": "approved", "role": "viewer" }`

### Endpoints de cron

| Endpoint | Propósito |
|----------|-----------|
| `GET /api/push/check` | Reservas próximas |
| `GET /api/push/check-overdue` | Empréstimos vencendo |
| `GET /api/push/check-pcare` | Estoque baixo e manutenções |
| `GET /api/push/tablets/cleanup` | Endpoint legado sem efeito; não apaga reservas |
| `GET /api/push/check-all` | Todos os checks em uma chamada |

**Autenticação:** `Authorization: Bearer ${CRON_SECRET}`. Com a variável configurada, os endpoints exigem o cabeçalho e devolvem `401` em qualquer outro acesso. Sem a variável, os endpoints protegidos falham fechados com `503`.

**`/api/push/check`:** busca as reservas do dia, verifica as que começam nos próximos minutos, envia push para os inscritos e deduplica por MD5 com TTL de 2 horas. Também verifica as reservas de tablet no Supabase.

**`/api/push/check-overdue`:** verifica empréstimos com devolução prevista nas próximas 12 horas.

**`/api/push/check-all`:** executa todos os checks — reservas, devoluções vencendo, PC Care, usuários pendentes e validade de itens. É o endpoint chamado pelo cron do GitHub Actions a cada 5 minutos.

## ReservaLab

### GET /api/reservas

<badge color="warning">410 Gone — endpoint aposentado</badge>

A leitura antiga por Excel/SharePoint e seu cache foram removidos. A rota permanece apenas para responder explicitamente a clientes antigos com `legacy_reservas_endpoint_retired`.

O frontend consulta `public.lab_reservations` diretamente pelo Supabase JS, sempre com `workspace_id`; RLS valida membership e Actions. Não há fallback de planilha.

### GET /api/health

Status do servidor e indicação da fonte atual de reservas de laboratório.

```json
{
  "status": "ok",
  "reservas_lab_source": "supabase",
  "reservas_lab_table": "lab_reservations"
}
```

## TV

As rotas antigas de YouTube, extração de calendário, fontes externas e exclusão de mídia Cloudinary foram removidas na PR #644. A validação de metadados de pedidos públicos de música é um fluxo separado e não representa integração do player Tauri.

| Método | Rota | Propósito |
|--------|------|-----------|
| GET | `/api/tv/health` | Status do servidor |
| GET | `/api/tv/chamados/display` | Projeção segura de chamados para a TV |

**Compatibilidade:** as rotas de ativação por código/login e provisionamento remoto foram removidas na PR #644. O LabHub TV atual ativa localmente por USB. A projeção de Chamados abaixo permanece temporariamente para `Chamados Dashboard` (`useChamadosDisplay.ts`); não faz parte do player Tauri.

### GET /api/tv/chamados/display

Retorna um recorte seguro dos chamados do workspace para exibição em tela de TV.

**Autenticação:** somente dispositivo. Exige o JWT de uma sessão de kiosk provisionada; o workspace é resolvido no servidor a partir do vínculo `tv_devices.user_id → workspace_id`. Sessões humanas de admin são rejeitadas (403), e parâmetros do cliente nunca influenciam o escopo.

**Projeção (allowlist, no servidor):** `ticketNumber`, `roomName`, `problemArea`, `problemCategory`, `priority`, `status`, `createdAt`, `resolvedAt`. Nunca retorna identidade ou e-mail do solicitante, descrição livre, patrimônio, fotos, comentários, texto de avaliação, identificadores internos ou linhas brutas. É uma projeção de leitura, sem acesso administrativo e sem escrita.

**Resposta:** `{ generatedAt, summary: { total, open, inProgress, highPriority, avgResolutionHours, satisfaction }, tickets: [...] }`

**Escopo e limites:** apenas chamados ativos (`aberto`, `a_caminho`, `em_atendimento`), não arquivados, no máximo 100 itens; métricas agregadas em janela explícita de 30 dias.

**Polling:** consultas a cada 30 a 60 segundos; limite de 240 requisições por hora por IP (acima disso, `429`).

## Rotas públicas

| Método | Rota | Propósito |
|--------|------|-----------|
| GET | `/api/public/chamados/:tracking_token` | Consulta pública do chamado |
| GET | `/api/public/chamados/:tracking_token/events` | Histórico público do chamado |
| POST | `/api/public/chamados/:tracking_token/feedback` | Avaliação pública |
| POST | `/api/public/chamados/:tracking_token/subscribe` | Inscrição pública em push |

O `tracking_token` é o identificador de acompanhamento do chamado e substitui o UUID interno no acesso público.

## Dependências Python

`flask`, `flask-cors`, `openpyxl` (parser de arquivos do módulo TV), `requests`, `python-dotenv`, `pywebpush`, `resend` (e-mails). ReservaLab não usa mais Excel/SharePoint; lembretes e Push usam Supabase.

## Relacionados

- [Arquitetura de backend](../platform/architecture/backend.md)
- [Referência do banco](database.md)
- [Referência de eventos](events.md)
- [Referência de configuração](configuration.md)
