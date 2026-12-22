# Issue #413 — contratos das rotas de relatórios do Chamados

Data da inspeção: 20/12/2026
Base examinada: `main` no commit `3d1e0fc7c87895fa2b3fc76fec660ee1045c420e`.
Escopo: somente leitura de código, documentação e testes. Nenhum runtime, banco, migration, secret ou configuração externa foi alterado.

## Resumo

Foram examinadas duas rotas distintas:

- `GET /api/chamados/reports`: leitura agregada autenticada, consumida pelo serviço `ticketService.getReports` em telas do Chamados e na Central de Coordenação. O handler aplica `ticket.report` por workspace e trata super-admin separadamente.
- `POST /api/chamados/reports/weekly-email`: operação com efeito externo, protegida por autenticação, administração e Action global `ticket.weeklyEmail`; monta o resumo semanal e envia via Resend.

As duas rotas estão registradas em `api/app.py`, no entrypoint Flask atualmente compartilhado. Este documento não propõe movê-las nem alterar suas políticas.

## 1. GET /api/chamados/reports

### Registro e autorização

- Registro: `api/app.py`, handler `chamados_reports`, método GET.
- Decorator observado: `@require_auth`.
- Não foi encontrado decorator `require_action_rbac` diretamente no registro da rota.
- O inventário/matriz runtime identifica o handler como `chamados_reports`, origem `root_api`.
- O teste `test_chamados_reports_requires_auth` em `api/tests/test_auth_layer.py` verifica resposta 401 sem autenticação.
- A autorização efetiva é aplicada no handler: com `workspace_id` explícito, usuário não super-admin precisa pertencer ao workspace e passar por `ticket.report` no escopo `workspace`; super-admin ignora o gate de Action. Sem `workspace_id`, o handler agrega somente workspaces para os quais `rbac_two_can(..., 'ticket.report', 'workspace')` retorna verdadeiro. Se o usuário não tem workspaces, retorna agregação vazia; se tem workspaces, mas nenhum é reportável, retorna 403. Membership sozinha não concede `ticket.report`.

### Contrato funcional e parâmetros

- A docstring do handler descreve agregação no servidor e período via `from`/`to` em formato ISO.
- O serviço frontend `src/apps/chamados/services/ticketService.ts` expõe `getReports` com os parâmetros opcionais `from`, `to`, `workspace_id`, `technician`, `status` e `category`, serializados em query string.
- A resposta tipada no frontend é `ChamadosReport`.
- A documentação da API descreve métricas agregadas por status, prioridade, categoria, área, sala e técnico, além de indicadores de feedback. A docstring do handler também anuncia essas dimensões.
- O teste `test_reports_periodo_invalido_retorna_400` em `api/tests/test_chamados.py` cobre período inválido.
- O frontend usa a rota em:
  - `src/apps/chamados/pages/Reports.tsx`: relatório principal, período e filtros de técnico/status/categoria;
  - `src/apps/chamados/pages/Ranking.tsx`: ranking por período, incluindo workspace ativo;
  - `src/platform/Coordinator/tabs/CoordinatorReportsTab.tsx`: consultas individualizadas por unidade/workspace, com `Promise.allSettled` para isolar falha entre unidades.

### Dados, efeitos e limites

- É uma rota de leitura; não foi identificado efeito de escrita associado ao contrato de relatório.
- O domínio Chamados persiste tickets em `chamados_tickets`; o inventário de schema e os testes de backend identificam `workspace_id` como coluna de escopo.
- A resposta é agregada no servidor. Não presumir que os filtros enviados pelo cliente substituem autorização ou validação server-side.
- O filtro explícito valida membership e `ticket.report` no servidor; sem filtro, o handler calcula a lista de workspaces reportáveis e limita a consulta a essa lista. Preservar a distinção entre membership e Action na extração.
- Não foi provado por esta inspeção que todos os consumidores possíveis sejam apenas os três identificados; busca estática não exclui consumidores dinâmicos ou externos.

## 2. POST /api/chamados/reports/weekly-email

### Registro e autorização

- Registro: `api/app.py`, handler `chamados_reports_weekly_email`, método POST.
- Decorators observados, nesta ordem: `@require_auth`, `@require_admin` e `@require_action_rbac('ticket.weeklyEmail', scope='global')`.
- A Action exigida tem escopo **global**, não workspace.
- A matriz runtime identifica o handler como `chamados_reports_weekly_email`, origem `root_api`.
- `api/tests/test_auth_layer.py` cobre 401 sem token.
- `api/tests/test_rbac_etapa6.py` cobre a exigência da Action `ticket.weeklyEmail`, incluindo cenários de permissão concedida/negada.
- `api/tests/test_chamados.py` cobre ausência de Supabase (503), ausência de token (401) e falha do provedor Resend (502).

### Entrada, dados e envio externo

- A docstring descreve envio do resumo semanal dos chamados, considerando os últimos sete dias.
- O handler aceita `workspace_id` e `to` no corpo. Se `workspace_id` for informado, valida membership do usuário (salvo super-admin), tenta obter o nome do workspace e restringe a consulta de tickets a esse workspace. Se `workspace_id` for omitido, a consulta não recebe filtro de workspace e o resumo abrange os tickets de todos os workspaces. O destinatário `to` é opcional e, se ausente, usa `REPORT_EMAIL_TO`.
- O envio usa o helper `_send_email_via_resend(to, subject, html)`.
- O helper lê `RESEND_API_KEY`; sem chave retorna erro explícito. Lê também `EMAIL_FROM`, com fallback `LabHub <labhub@resend.dev>`.
- O assunto inclui a contagem total do relatório; o conteúdo HTML é montado no servidor a partir do resumo.
- O provedor é acessado por API REST. A falha do helper é convertida pelo handler em resposta de erro (o teste existente espera 502 e mensagem contendo Resend).
- Variáveis relacionadas documentadas em `docs/reference/configuration.md`: `RESEND_API_KEY`, `EMAIL_FROM` e `REPORT_EMAIL_TO`. Este registro é inventário documental, não autorização para configurar ou alterar secrets.

### Consumidor frontend

- O código atual de `src/apps/chamados/pages/Reports.tsx` **não chama** esta rota: o bloco “Enviar resumo semanal por email” está temporariamente desativado e o botão apenas abre um aviso informando que o relatório não foi enviado e que a configuração do remetente está pendente.
- O catálogo `docs/architecture/rbac2.0-actions-catalog.md` ainda registra `Reports.tsx`/`emailTo` como consumidor, mas essa referência está desatualizada em relação ao componente atual. A busca estática pelo endpoint encontrou o handler, documentação e testes, mas nenhum chamador frontend ativo.
- `Reports.tsx` continua consumindo `ticketService.getReports` para a leitura agregada; isso não é consumidor da rota de envio semanal.

### Riscos e limites

- O efeito externo (envio de e-mail) exige preservar autenticação, gate administrativo, Action global, validação do destinatário e tratamento de falhas do Resend.
- A Action global não deve ser reinterpretada como autorização por workspace durante a extração sem decisão explícita de produto/RBAC e testes correspondentes. Separadamente, o handler valida membership quando recebe `workspace_id`, mas não chama `ticket.report`; quando o campo é omitido, o resumo pode abranger todos os workspaces. Isso decorre do contrato atual combinado com `require_admin` e `ticket.weeklyEmail` global e deve ser preservado/documentado ou deliberadamente revisto com decisão de produto e testes.
- O destinatário informado no corpo é dado controlado pelo chamador; preservar as restrições atuais e avaliar abuso/rate limit antes de qualquer mudança.
- Não foi comprovado neste levantamento se existe rate limit específico para esta rota. Não assumir sua existência nem sua ausência sem inspeção direcionada.
- Nenhuma chamada real ao Resend foi realizada nesta auditoria.

## 3. Matriz resumida

| Rota | Auth | Autorização adicional | Dados/efeito | Consumidores identificados |
|---|---|---|---|---|
| GET `/api/chamados/reports` | `require_auth` | `ticket.report` por workspace; super-admin bypass; membership validada quando workspace explícito | Leitura agregada apenas dos workspaces reportáveis | Reports, Ranking, CoordinatorReportsTab |
| POST `/api/chamados/reports/weekly-email` | `require_auth` | `require_admin` + `ticket.weeklyEmail` global; membership validada se `workspace_id` informado | Gera resumo de 7 dias; sem workspace explícito, consulta todos | Nenhum chamador frontend ativo identificado; UI atual desativada |

## 4. Testes e evidências a preservar

- `api/tests/test_auth_layer.py`: autenticação obrigatória para as duas rotas.
- `api/tests/test_chamados.py`: período inválido e falha Supabase no relatório; weekly-email sem Supabase, token ausente/inválido, ausência de `RESEND_API_KEY`, ausência de destinatário, envio bem-sucedido, filtro por workspace e falha do Resend.
- `api/tests/test_rbac_etapa6.py`: enforcement da Action `ticket.weeklyEmail` (nega Action ausente e permite super-admin com Action concedida).
- `src/apps/chamados/services/__tests__/ticketService.test.ts`: contrato frontend do `getReports` e parâmetros de período/workspace.
- `src/apps/chamados/pages/__tests__/Reports.test.tsx` e `Ranking.test.tsx`: comportamento das telas; no estado atual, a UI de envio semanal exibe o aviso de desativação.
- `src/platform/Coordinator/tabs/__tests__/CoordinatorReportsTab.test.tsx`: isolamento de falha e relatórios por unidade.

Os testes frontend com mocks validam integração de UI/serviço, não autorização real. Os testes backend com requests/fakes validam os ramos simulados, mas não substituem teste integrado com PostgreSQL/Supabase nem comprovam execução de e-mail real.

## 5. Implicações para o desacoplamento

1. Manter `GET /api/chamados/reports` como leitura de domínio Chamados, com autenticação e escopo de workspace efetivamente verificado no servidor.
2. Manter `POST /api/chamados/reports/weekly-email` como operação de domínio Chamados, preservando o gate global atual até decisão formal em contrário.
3. O helper Resend e a montagem do resumo semanal são responsabilidades do fluxo de Chamados; não devem ser confundidos com o Core global de notificações Push/in-app.
4. Ao extrair as rotas, registrar explicitamente os dois contratos no módulo Chamados e preservar os decorators/ordem de autorização, serialização, status HTTP e tratamento de falhas.
5. Adicionar testes de regressão para isolamento cross-workspace e `ticket.report` no GET; para weekly-email, cobrir tentativa com `workspace_id` fora da membership e deixar explícita a decisão esperada para envio sem `workspace_id` (todos os workspaces). Os testes atuais cobrem destinatário ausente, Action ausente e falha do provedor; não foi identificado teste específico para destinatário malformado.
6. Não remover os handlers atuais, helper Resend, variáveis de ambiente, tipos, serviços frontend ou testes nesta etapa.

## 6. Pendências explícitas da auditoria

- Decidir formalmente se o resumo semanal sem `workspace_id` deve continuar agregando todos os workspaces; hoje isso ocorre para quem passa por `require_admin` e `ticket.weeklyEmail` global.
- Adicionar teste de rejeição do weekly-email para `workspace_id` fora da membership e testes específicos de `ticket.report`/isolamento para GET, caso não existam em outra suíte.
- Conferir se o frontend e o backend concordam sobre todos os filtros aceitos; a assinatura do serviço frontend, por si só, não prova que cada filtro seja aplicado pelo servidor.
- Verificar se há limites/rate limiting no envio semanal e qual camada os aplica.
- Completar busca de consumidores indiretos/dinâmicos e agendadores externos; não foi encontrado chamador frontend ativo nem indício de schedule para weekly-email nesta inspeção.
- Atualizar o catálogo `docs/architecture/rbac2.0-actions-catalog.md` em trabalho documental futuro: a referência `Reports.tsx:225 (emailTo)` não corresponde à UI atual, que desativa o envio.
- Validar bootstrap independente do módulo Chamados, ainda pendente na Issue #413.

## Referências examinadas

- `api/app.py`: handlers `chamados_reports`, `chamados_reports_weekly_email` e helper `_send_email_via_resend`.
- `api/tests/test_auth_layer.py`, `api/tests/test_chamados.py`, `api/tests/test_rbac_etapa6.py`.
- `src/apps/chamados/services/ticketService.ts` e `src/apps/chamados/services/__tests__/ticketService.test.ts`.
- `src/apps/chamados/pages/Reports.tsx`, `Ranking.tsx` e testes associados.
- `src/platform/Coordinator/tabs/CoordinatorReportsTab.tsx` e teste associado.
- `docs/reference/api.md`, `docs/reference/configuration.md`, `docs/architecture/rbac2.0-actions-catalog.md`, `docs/audits/architecture/runtime-route-inventory-2026-12-19.json`.

**Conclusão:** esta PR acrescenta evidência documental à Issue #413. Não altera runtime e não conclui a auditoria geral nem autoriza remoções.
