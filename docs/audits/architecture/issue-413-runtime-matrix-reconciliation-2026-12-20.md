# Issue #413 — reconciliação da cobertura da matriz runtime

**Data:** 20/12/2026  
**Base:** `main`, commit `b9bbbfaed5762b4515afe173ac74e49211f691db` (após a PR #672).  
**Escopo:** reconciliação documental entre o inventário runtime de 58 regras e os blocos de auditoria já integrados. Nenhuma alteração de runtime, contrato, banco, migration, secret, variável, schedule, Worker ou produção.

## 1. Resultado executivo

Os blocos documentais integrados entre as PRs #663 e #672 cobrem os grupos de rotas que compõem o inventário versionado da PR #661. A cobertura foi distribuída por domínio para evitar um documento monolítico e preservar evidências específicas de cada handler.

Esta reconciliação **não declara a matriz arquitetural concluída**. Ela demonstra onde os contratos foram analisados e separa essa cobertura documental das provas ainda ausentes: revalidação executável do inventário no HEAD atual, confirmação de consumidores externos/dinâmicos, cobertura de testes por cenário e prova de bootstrap independente.

O inventário-base contém 58 regras runtime: 57 regras sob `/api/` e a rota estática Flask `/static/<path:filename>`. O documento-base continua sendo `issue-413-runtime-route-matrix-2026-12-19.md`; esta entrega funciona como índice de reconciliação e não altera os resultados históricos daquele snapshot.

## 2. Mapa de cobertura por domínio

| Grupo | Rotas / contratos cobertos | Evidência documental |
|---|---|---|
| Admin — auditoria, backups, memberships, manager, rejeição, workspace e wipe | As 11 regras `/api/admin/*` do inventário | `issue-413-admin-route-contracts-2026-12-20.md` (PR #667) |
| Reservas e health | `GET /api/reservas`, `GET /api/health` | `issue-413-reservas-health-global-notifications-2026-12-19.md` (PR #665) |
| Notificações globais | `GET/POST /api/app-notifications`, `POST /api/notifications/worker`, `POST /api/notifications/qstash/tick` | `issue-413-reservas-health-global-notifications-2026-12-19.md` (PR #665); complementar: `issue-413-push-pg-store-consumers-2026-12-19.md` (PR #663) |
| Push legado e produtores operacionais | `POST /api/push/subscribe`, `POST /api/push/test-device`, `GET /api/push/test`, `POST /api/push/send`, `POST /api/push/action`, `GET /api/push/check`, `GET /api/push/check-overdue`, `GET /api/push/check-pcare`, `POST /api/push/notify-loan`, `POST /api/push/notify-return`, `GET /api/push/admin/subscriptions`, `GET /api/push/tablets/cleanup`, `GET /api/push/check-all` | `issue-413-legacy-push-route-contracts-2026-12-19.md` (PR #664); complementar: mapa pg_store/outbox (PR #663) |
| Chamados — domínio e acompanhamento público | Criação/listagem, detalhe e mutações de ticket, claim, timeline/eventos, feedback, retomada, transferência, auto-archive, workspaces e tracking token público | `issue-413-chamados-core-route-contracts-2026-12-20.md` (PR #668) |
| Chamados — relatórios | `GET /api/chamados/reports`, `POST /api/chamados/reports/weekly-email` | `issue-413-chamados-report-route-contracts-2026-12-20.md` (PR #669) |
| Chamados — reminders e workflow | `GET/POST /api/chamados/reminders/check`, `POST /api/chamados/workflow/outbox/dispatch`; também o callback de retomada do workflow documentado no módulo | `issue-413-chamados-workflow-qstash-contracts-2026-12-20.md` (PR #670) |
| Chamados — retenção de fotos | `POST /api/chamados/photos/purge`, `POST /api/chamados/photos/qstash/purge` | `issue-413-chamados-photo-retention-cloudinary-2026-12-20.md` (PR #671) |
| Chamados — diagnóstico Push | `POST /api/chamados/push/test`; comparação com o endpoint global por dispositivo | `issue-413-chamados-push-diagnostics-2026-12-20.md` (PR #672), em conjunto com PR #664 |
| TV | `GET /api/tv/chamados/display`, `GET /api/tv/health`, `POST /api/tv/public/request`, `GET /api/tv/public/request/context`, `GET /api/tv/request-qr` | `issue-413-tv-route-contracts-2026-12-20.md` (PR #666) |
| Static Flask | `GET /static/<path:filename>`, rota padrão da aplicação Flask | Inventário runtime da PR #661 e factory em `api/core/application.py`; não é handler de domínio da API |

A contagem de métodos deve continuar sendo obtida do `url_map`, não da quantidade de linhas desta tabela: uma regra pode aceitar mais de um método (por exemplo, GET/POST ou GET/PATCH), e o inventário contabiliza as combinações runtime.

## 3. Fronteiras arquiteturais consolidadas

### 3.1 Core global não pertence a Chamados nem ao ReservaLab

- Inscrições globais de dispositivos, targeting, deduplicação, `notification_outbox`, dispatcher, worker e entrega Push são infraestrutura transversal do Core.
- ReservaLab, Stock, PC Care, Chamados e outros domínios produzem eventos; não devem manter transportes Push paralelos.
- `chamados_workflow_outbox` é específica do workflow de Chamados e permanece separada da `notification_outbox` global.
- O tick global, heartbeat, QStash e fallback operacional não devem ser movidos para dentro de Chamados.

### 3.2 Domínios preservam suas regras e contratos

- ReservaLab continua responsável por leitura e parsing das reservas, configuração por workspace e compatibilidade da rota pública existente.
- Chamados mantém regras de ticket, autorização, tracking token, workflow, retenção de fotos e eventos de domínio.
- TV mantém o vínculo de dispositivo/workspace e o fluxo público por token HMAC.
- Admin mantém guards, Actions globais, RPCs e invariantes de banco. As operações sequenciais de restore, exclusão de workspace, rejeição e wipe não devem ser tratadas como transações atômicas quando o código não oferece essa garantia.

### 3.3 Extração de handlers não prova bootstrap independente

Os módulos Admin, Core e Chamados já contêm código parcialmente extraído. Ainda assim, `api/app.py` importa o singleton do módulo legado `src/apps/reservalab/api/app.py`, e os handlers centrais continuam compostos no mesmo objeto Flask. A documentação por domínio não altera nem refuta essa dependência.

## 4. Pendências reais após a cobertura documental

| Pendência | Por que continua aberta | Evidência necessária para fechar |
|---|---|---|
| Revalidar o inventário no HEAD atual | O JSON/matriz versionados foram gerados em snapshot anterior; documentação posterior não substitui uma nova execução do `url_map`. | Executar o gerador no SHA atual, comparar path/método/endpoint/handler com a base versionada e explicar cada delta. |
| Preencher a matriz central com referências | A matriz-base ainda contém campos `Pendente`; os documentos por domínio são evidência detalhada, mas a matriz não foi reconciliada linha a linha. | Atualizar cada combinação runtime com link para o contrato correspondente e estado explícito dos campos auth, dados, serviços, consumidores, testes e risco. |
| Consumidores externos e dinâmicos | Busca estática não exclui monitores, schedules, integrações, chamadas manuais ou consumidores fora do repositório. | Inventário de Vercel/QStash/GitHub Actions e integrações autorizadas em leitura, mais confirmação operacional dos responsáveis; sem alterar configurações. |
| Health e endpoints sem consumidor interno comprovado | `/api/health`, `/api/tv/health`, rotas de QR/pedido público e alguns endpoints Push têm consumidores externos ou frontend não confirmados. | Identificar monitores, páginas e integrações externas; ausência de referência no código não é critério de remoção. |
| Cobertura de testes por rota e cenário | Alguns documentos identificam testes indiretos, mocks ou lacunas (por exemplo, wipe parcial, concorrência real e fluxos externos). | Associar cada contrato aos testes existentes e registrar explicitamente o que é mock, integração staging, E2E ou não coberto. |
| Prova de bootstrap independente | A extração de arquivos/factory não remove o import do singleton legado nem seus efeitos colaterais. | Teste isolado de inicialização sem carregar `src/apps/reservalab/api/app.py`, mais comparação de rotas/métodos e contratos antes/depois. |
| Decisão por rota | Cobertura documental não autoriza remover nem migrar contratos. | Decisão explícita manter/extrair/migrar/depreciar, com consumidores, compatibilidade, testes e rollback comprovados. |

## 5. Riscos que devem continuar preservados

1. Não mover targeting, store global ou entrega Push para o subapp Chamados.
2. Não fundir `notification_outbox` com `chamados_workflow_outbox`.
3. Não remover cron legado, callbacks QStash, heartbeat ou fallback enquanto consumidores e schedules externos não forem reconciliados.
4. Não mudar autenticação, Actions, membership, ownership, workspace ou tokens públicos durante uma extração estrutural.
5. Não simplificar operações multi-etapas como se fossem transacionais.
6. Não remover rotas com base somente na ausência de chamadas textuais no frontend.
7. Não remover imports, shims, stores, tabelas, RPCs, migrations, secrets ou variáveis nesta auditoria.
8. Não configurar variáveis definitivas no Worker nem executar cutover Cloudflare nesta etapa.

## 6. Próxima sequência recomendada

1. Regenerar e comparar o inventário runtime no HEAD atual.
2. Reconciliar a matriz central, linha a linha, com os documentos por domínio e os testes efetivamente encontrados.
3. Completar a lista de consumidores externos/dinâmicos em leitura somente.
4. Executar a prova de bootstrap isolado sem alterar o comportamento da aplicação.
5. Publicar a conclusão da auditoria e uma proposta de extrações pequenas para autorização separada.

**Conclusão:** os grupos de rotas do inventário-base já possuem documentação de contrato por domínio, mas a reconciliação executável e a prova de independência ainda não foram feitas. A issue #413 permanece aberta. Nenhuma dependência, rota, serviço, banco, ambiente ou configuração de produção foi alterada.
