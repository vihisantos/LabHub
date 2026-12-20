# Issue #413 — contratos das rotas de relatórios do Chamados

Data da inspeção: 20/12/2026  
Base examinada: `main` no commit `3d1e0fc7c87895fa2b3fc76fec660ee1045c420e`.  
Escopo: somente leitura de código, documentação e testes. Nenhum runtime, banco, migration, secret ou configuração externa foi alterado.

## Resumo

Foram examinadas duas rotas distintas:

- `GET /api/chamados/reports`: leitura agregada autenticada, consumida pelo serviço `ticketService.getReports` em telas do Chamados e na Central de Coordenação. A documentação histórica descreve escopo por workspace e exceção de super-admin; a implementação atual e os testes precisam continuar sendo a autoridade durante a extração.
- `POST /api/chamados/reports/weekly-email`: operação com efeito externo, protegida por autenticação, administração e Action global `ticket.weeklyEmail`; monta o resumo semanal e envia via Resend.

As duas rotas estão registradas em `api/app.py`, no entrypoint Flask atualmente compartilhado. Este documento não propõe movê-las nem alterar suas políticas.

## 1. GET /api/chamados/reports

### Registro e autorização

- Registro: `api/app.py`, handler `chamados_reports`, método GET.
- Decorator observado: `@require_auth`.
- Não foi encontrado decorator `require_action_rbac` diretamente no registro da rota.
- O inventário/matriz runtime identifica o handler como `chamados_reports`, origem `root_api`.
- O teste `test_chamados_reports_requires_auth` em `api/tests/test_auth_layer.py` verifica resposta 401 sem autenticação.
- A documentação RBAC anterior descreve escopo server-side por `workspace_ids` e `is_super_admin`, e informa que o acesso a dados protegidos é mediado pela API (tabelas com privilégios diretos revogados). Tratar essa documentação como evidência histórica complementar; confirmar no corpo integral do handler antes de qualquer mudança de autorização.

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
- O uso de `workspace_id` pelo frontend não prova, isoladamente, que qualquer workspace informado seja autorizado. A verificação de membership/super-admin no handler é uma barreira que deve ser preservada e validada no código durante a extração.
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
- O handler aceita destinatário `to` no corpo; se ausente, consulta `REPORT_EMAIL_TO`.
- O envio usa o helper `_send_email_via_resend(to, subject, html)`.
- O helper lê `RESEND_API_KEY`; sem chave retorna erro explícito. Lê também `EMAIL_FROM`, com fallback `LabHub <labhub@resend.dev>`.
- O assunto inclui a contagem total do relatório; o conteúdo HTML é montado no servidor a partir do resumo.
- O provedor é acessado por API REST. A falha do helper é convertida pelo handler em resposta de erro (o teste existente espera 502 e mensagem contendo Resend).
- Variáveis relacionadas documentadas em `docs/reference/configuration.md`: `RESEND_API_KEY`, `EMAIL_FROM` e `REPORT_EMAIL_TO`. Este registro é inventário documental, não autorização para configurar ou alterar secrets.

### Consumidor frontend

- A tela `src/apps/chamados/pages/Reports.tsx` é identificada no catálogo RBAC como origem do fluxo de envio: campo `emailTo` → POST da rota.
- O catálogo `docs/architecture/rbac2.0-actions-catalog.md` classifica `ticket.weeklyEmail` como operação administrativa que envia e-mail via Resend.
- A tela de relatórios também usa `ticketService.getReports`; o envio de e-mail é um fluxo separado e não deve ser confundido com a leitura agregada.

### Riscos e limites

- O efeito externo (envio de e-mail) exige preservar autenticação, gate administrativo, Action global, validação do destinatário e tratamento de falhas do Resend.
- A Action global não deve ser reinterpretada como autorização por workspace durante a extração sem decisão explícita de produto/RBAC e testes correspondentes.
- O destinatário informado no corpo é dado controlado pelo chamador; preservar as restrições atuais e avaliar abuso/rate limit antes de qualquer mudança.
- Não foi comprovado neste levantamento se existe rate limit específico para esta rota. Não assumir sua existência nem sua ausência sem inspeção direcionada.
- Nenhuma chamada real ao Resend foi realizada nesta auditoria.

## 3. Matriz resumida

| Rota | Auth | Autorização adicional | Dados/efeito | Consumidores identificados |
|---|---|---|---|---|
| GET `/api/chamados/reports` | `require_auth` | Escopo workspace/super-admin descrito na documentação histórica; confirmar handler e testes antes de alterar | Leitura agregada | Reports, Ranking, CoordinatorReportsTab |
| POST `/api/chamados/reports/weekly-email` | `require_auth` | `require_admin` + `ticket.weeklyEmail` global | Gera resumo de 7 dias e envia e-mail via Resend | Reports.tsx |

## 4. Testes e evidências a preservar

- `api/tests/test_auth_layer.py`: autenticação obrigatória para as duas rotas.
- `api/tests/test_chamados.py`: período inválido no relatório; weekly-email sem Supabase e falha do Resend.
- `api/tests/test_rbac_etapa6.py`: enforcement da Action `ticket.weeklyEmail`.
- `src/apps/chamados/services/__tests__/ticketService.test.ts`: contrato frontend do `getReports` e parâmetros de período/workspace.
- `src/apps/chamados/pages/__tests__/Reports.test.tsx` e `Ranking.test.tsx`: comportamento das telas com serviço mockado.
- `src/platform/Coordinator/tabs/__tests__/CoordinatorReportsTab.test.tsx`: isolamento de falha e relatórios por unidade.

Os testes frontend com mocks validam integração de UI/serviço, não autorização real. Os testes backend com requests/fakes validam os ramos simulados, mas não substituem teste integrado com PostgreSQL/Supabase nem comprovam execução de e-mail real.

## 5. Implicações para o desacoplamento

1. Manter `GET /api/chamados/reports` como leitura de domínio Chamados, com autenticação e escopo de workspace efetivamente verificado no servidor.
2. Manter `POST /api/chamados/reports/weekly-email` como operação de domínio Chamados, preservando o gate global atual até decisão formal em contrário.
3. O helper Resend e a montagem do resumo semanal são responsabilidades do fluxo de Chamados; não devem ser confundidos com o Core global de notificações Push/in-app.
4. Ao extrair as rotas, registrar explicitamente os dois contratos no módulo Chamados e preservar os decorators/ordem de autorização, serialização, status HTTP e tratamento de falhas.
5. Adicionar testes de regressão para isolamento cross-workspace do relatório e para tentativa de envio com Action ausente, destinatário inválido/ausente e falha do provedor, se ainda não estiverem cobertos.
6. Não remover os handlers atuais, helper Resend, variáveis de ambiente, tipos, serviços frontend ou testes nesta etapa.

## 6. Pendências explícitas da auditoria

- Revalidar linha a linha a lógica atual de autorização e filtragem do handler GET antes de qualquer extração runtime.
- Conferir se o frontend e o backend concordam sobre todos os filtros aceitos; a assinatura do serviço frontend, por si só, não prova que cada filtro seja aplicado pelo servidor.
- Verificar se há limites/rate limiting no envio semanal e qual camada os aplica.
- Completar busca de consumidores indiretos/dinâmicos e agendadores externos; não foi encontrado indício de schedule para weekly-email nesta inspeção.
- Validar bootstrap independente do módulo Chamados, ainda pendente na Issue #413.

## Referências examinadas

- `api/app.py`: handlers `chamados_reports`, `chamados_reports_weekly_email` e helper `_send_email_via_resend`.
- `api/tests/test_auth_layer.py`, `api/tests/test_chamados.py`, `api/tests/test_rbac_etapa6.py`.
- `src/apps/chamados/services/ticketService.ts` e `src/apps/chamados/services/__tests__/ticketService.test.ts`.
- `src/apps/chamados/pages/Reports.tsx`, `Ranking.tsx` e testes associados.
- `src/platform/Coordinator/tabs/CoordinatorReportsTab.tsx` e teste associado.
- `docs/reference/api.md`, `docs/reference/configuration.md`, `docs/architecture/rbac2.0-actions-catalog.md`, `docs/audits/architecture/runtime-route-inventory-2026-12-19.json`.

**Conclusão:** esta PR acrescenta evidência documental à Issue #413. Não altera runtime e não conclui a auditoria geral nem autoriza remoções.
