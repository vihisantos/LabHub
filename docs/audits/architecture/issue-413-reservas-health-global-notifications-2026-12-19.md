# Issue #413 — contratos de Reservas, Health e notificações globais

**Base:** main, consultada em 2026-12-19.  
**Escopo:** auditoria somente leitura de código, testes, documentação e workflows. Nenhum runtime, banco, migration, secret, variável, Worker, schedule ou ambiente foi alterado.

## 1. Resumo executivo

Esta etapa confirma que as rotas de Reservas e Health ainda são registradas por src/apps/reservalab/api/app.py, enquanto a API central importa a instância Flask criada ali. Reservas não é apenas referência histórica: há consumidores frontend ativos no Dashboard, no hook de próximas reservas e na aba ReservaLab da Central do Coordenador.

GET /api/health continua registrado e possui wrapper/testes, mas a busca por chamadas reais de fetchHealth() encontrou somente a definição e os testes. A documentação operacional contém um comando manual de curl; não foi encontrado consumidor automático de monitoramento nesta busca estática. Isso não prova que o endpoint possa ser removido.

GET/POST /api/app-notifications estão em api/app.py, mas atendem ao sino global da plataforma. O hook src/core/notifications/useNotifications.ts é usado pelo Launcher, dashboards, layouts administrativos, NotificationCenter, NotificationsSheet e telas administrativas. O backend aplica autenticação, escopo de usuário/workspace e persistência durável. Esse fluxo pertence ao Core global de notificações, não ao subapp Chamados nem ao ReservaLab.

A fila, o dispatcher e o tick são infraestrutura compartilhada: o worker processa a outbox global, o tick assinado também aciona produtores de diferentes módulos e o workflow GitHub Actions funciona como recuperação/fallback. A outbox global notification_outbox continua distinta de chamados_workflow_outbox.

## 2. Matriz de rotas auditadas

| Rota | Registro / handler | Autorização observada | Dados e efeitos | Consumidores identificados | Testes / risco |
|---|---|---|---|---|---|
| GET /api/reservas | src/apps/reservalab/api/app.py, api_reservas; handler legado no inventário runtime | Sem decorator de autenticação | Resolve planilha pelo workspace, consulta configuração do workspace, lê SharePoint, parseia reservas do dia e janela futura, usa cache Redis/arquivo e retorna reservas/labs/cache_info | Dashboard.tsx, hooks/useUpcomingReservations.ts, CoordinatorReservaLabTab.tsx; serviço services/api.ts | api/tests/test_spreadsheet.py e src/apps/reservalab/services/__tests__/api.test.ts; público por contrato atual, revisar exposição e compatibilidade |
| GET /api/health | src/apps/reservalab/api/app.py, health; handler legado no inventário runtime | Público, sem decorator | Lê somente o arquivo de cache padrão local; responde status ok, TTL, timestamp e booleano url_configurada. Não verifica disponibilidade real de Supabase, Redis, SharePoint ou API externa | fetchHealth() existe em services/api.ts; busca estática não encontrou chamada de produção. Teste e documentação operacional/manual encontrados | src/apps/reservalab/services/__tests__/api.test.ts e api/tests/test_auth_layer.py::test_health_is_public; risco baixo de autorização, semântica superficial de health |
| POST /api/app-notifications | api/app.py, app_notifications_persist, root_api | require_auth + require_admin; testes verificam super-admin permitido e usuário comum 403 | Persiste app_notifications e cria evento global de outbox atomicamente via notification_create_with_outbox; retorna queued/duplicate | NotificationSendTab.tsx envia a notificação criada no painel administrativo | api/tests/test_auth_layer.py e api/tests/test_notification_outbox_store.py; mutação global, preservar atomicidade e autorização |
| GET /api/app-notifications | api/app.py, app_notifications_list, root_api | require_auth; backend filtra usuário-alvo, memberships/workspaces e super-admin; eventos periódicos passam por autorização adicional | Lê public.app_notifications via service role; snapshot limitado a 50, incremental até 100 com cursor composto; falhas retornam 503 | Hook global useNotifications; Launcher, HomeView, DashboardPage, AdminLayout, AdminDashboard, NotificationCenter, NotificationsSheet e NotificationInboxTab | api/tests/test_auth_layer.py e src/core/notifications/__tests__/useNotifications.polling.test.tsx; risco médio/alto de isolamento e continuidade |
| POST /api/notifications/worker | api/app.py, notifications_worker, root_api | require_cron | Publica eventos pendentes da outbox global na fila Redis e processa entregas; não é dispatcher exclusivo de Chamados | .github/workflows/push-cron.yml, como fallback condicionado ao heartbeat QStash | Testes de worker/dispatcher/outbox já mapeados no documento de consumidores Push; risco alto operacional |
| POST /api/notifications/qstash/tick | api/app.py, notifications_qstash_tick, root_api | Verifica destino permitido, corpo fixo e assinatura Upstash/QStash no handler | Recupera fila global e workflow Chamados; no corpo periódico habilitado executa produtores de aprovação, inventário e ReservaLab, podendo acionar worker adicional | QStash, por TICK_PATH em src/apps/reservalab/api/notification_tick.py; fallback GitHub Actions acompanha heartbeat | api/tests/test_qstash_notification_tick.py, api/tests/test_notification_worker.py e testes de produtores periódicos; risco alto operacional |

## 3. Fluxo de Reservas

Dashboard / useUpcomingReservations / CoordinatorReservaLabTab
→ src/apps/reservalab/services/api.ts
→ GET /api/reservas
→ src/apps/reservalab/api/app.py (Flask compartilhado)
→ configuração do workspace + SharePoint/XLSX
→ cache Redis / arquivo local
→ resposta JSON de reservas.

Observações:
- A rota é pública no código e nos testes atuais. Não alterar o contrato de autenticação nesta auditoria.
- O parâmetro workspace escolhe a configuração da planilha; a resposta contém dados operacionais de reservas.
- A rota usa lógica de ReservaLab, mas sua remoção do módulo legado depende de extrair funções/configurações que ela consome e preservar o contrato HTTP.
- A Central do Coordenador também consome fetchReservas, então a dependência não está limitada à tela isolada do ReservaLab.

## 4. Fluxo de Health

Monitor/manual curl ou futuro consumidor
→ GET /api/health
→ src/apps/reservalab/api/app.py::health
→ arquivo local do cache padrão
→ status=ok + TTL + timestamp + url_configurada.

Achados:
- fetchHealth() encapsula a chamada, mas a busca por fetchHealth( no repositório retornou somente a definição e os testes.
- docs/operations/monitoring.md documenta um curl manual para o endpoint.
- O handler retorna status: ok sem executar probes dos serviços externos e define cache.ativo: true mesmo quando não há arquivo de cache. Logo, não deve ser interpretado como health/readiness completo.
- Não remover nem mudar o endpoint com base na ausência de consumidor automático; primeiro decidir se ele será mantido como liveness simples ou evoluirá para probes separados e seguros.

## 5. Fluxo de notificações globais

Produtores de módulos (ReservaLab, Stock, aprovação, inventário e outros)
→ Core de notificações / persistência
→ app_notifications + notification_outbox
→ GET /api/app-notifications → useNotifications
→ Launcher, dashboards, layouts e Notification Center.

Em paralelo:
notification_outbox → Redis Streams / dispatcher / worker → Web Push / entrega.
QStash tick assinado → recuperação + dispatcher + produtores periódicos.
GitHub Actions → fallback quando heartbeat QStash não está saudável.

### 5.1 API e autorização

- POST exige sessão autenticada e require_admin; o teste de contrato rejeita usuário comum com 403.
- GET exige sessão autenticada. Para usuários comuns, o backend obtém memberships atuais e filtra workspace, usuário-alvo e sinalização de super-admin; eventos com prefixo periodic: passam por autorização adicional.
- O frontend não é autoridade de autorização. notificationAppliesTo controla visibilidade de apresentação, mas o backend já precisa impedir que dados não autorizados cheguem na resposta.
- A tabela public.app_notifications tem RLS habilitada/forçada e não concede leitura/escrita direta a authenticated; o acesso é pelo backend com service role.
- A RPC notification_create_with_outbox existe para evitar a janela entre inserir a notificação e inserir o evento na outbox. A migration 113 revoga execução de PUBLIC/anon/authenticated e concede a service_role.
- A leitura incremental usa cursor composto (created_at,id); snapshot e incremental possuem limites distintos.

### 5.2 Consumidores frontend

useNotifications mantém um runtime compartilhado por aba, com referência global para evitar que cada instância do hook crie seu próprio polling. O código:
- faz snapshot inicial autenticado;
- usa GET incremental quando recebe invalidação;
- mantém recuperação periódica quando Realtime não está conectado e reconciliação periódica quando conectado;
- assina tópico privado de invalidação por usuário, sem transportar conteúdo da notificação;
- descarta respostas antigas quando a identidade da sessão muda;
- mantém cache, leitura e dismiss localmente no namespace da conta/dispositivo.

Consumidores diretos identificados de useNotifications:
- src/platform/Launcher/Launcher.tsx
- src/platform/Dashboard/HomeView.tsx
- src/platform/Dashboard/DashboardPage.tsx
- src/apps/admin/layouts/AdminLayout.tsx
- src/apps/admin/pages/AdminDashboard.tsx
- src/platform/NotificationCenter/NotificationCenter.tsx
- src/platform/NotificationCenter/NotificationsSheet.tsx
- src/apps/admin/components/NotificationInboxTab.tsx
- src/apps/admin/components/NotificationSendTab.tsx

A tela de envio administrativo chama POST /api/app-notifications com a sessão atual. O Core local cria a identidade da notificação; o backend persiste a linha e o evento de outbox. A tela de inbox consome o mesmo hook compartilhado.

### 5.3 Limites de domínio

- notification_outbox é global e atende produtores de vários módulos.
- chamados_workflow_outbox é exclusiva do fluxo de eventos/workflow de Chamados.
- Não fundir as duas outboxes.
- api/core/notifications/queue.py e dispatcher.py são infraestrutura Core; não devem depender de api/modules/chamados.
- O dispatcher pode receber/adaptar o store legado hoje; isso é dependência de composição a tratar em etapa própria, não motivo para mover o Core para Chamados.
- notification_tick.py também contém contratos do tick e lógica de limpeza de fotos; separar essas responsabilidades exige auditoria própria e não pode quebrar os dois consumidores.
- push-cron.yml chama /api/push/check-all e, quando QStash não é o owner saudável, chama o worker global e o dispatcher de Chamados. A execução manual tem condição própria; não remover o workflow sem substituto validado.

## 6. Testes e evidências localizadas

| Área | Evidência |
|---|---|
| ReservaLab API | api/tests/test_spreadsheet.py cobre parsing, janela de datas, cache e contrato da rota; api/tests/test_auth_layer.py confirma que Reservas e Health são públicos |
| Serviço frontend | src/apps/reservalab/services/__tests__/api.test.ts cobre fetchReservas e fetchHealth, incluindo falhas HTTP |
| Health | docs/operations/monitoring.md registra chamada manual; nenhuma chamada automática de fetchHealth() foi localizada |
| Persistência do sino | api/tests/test_auth_layer.py cobre POST, super-admin, rejeição de usuário comum e GET/cursor |
| Outbox global | api/tests/test_notification_outbox_store.py cobre a chamada atômica notification_create_with_outbox |
| Polling/Realtime frontend | src/core/notifications/__tests__/useNotifications.polling.test.tsx cobre compartilhamento de polling, invalidação e reconciliação |
| Tick/worker | api/tests/test_qstash_notification_tick.py, api/tests/test_notification_worker.py, api/tests/test_notification_dispatcher.py e api/tests/test_notification_outbox_store.py; detalhes adicionais em issue-413-push-pg-store-consumer-map-2026-12-19.md |

## 7. Discrepâncias e riscos que permanecem

1. **Health superficial:** o nome sugere uma verificação de saúde mais ampla do que o handler realmente executa. Não é prova de que Redis, Supabase ou SharePoint estejam saudáveis.
2. **Consumidor Health não comprovado:** helper e testes existem, mas não foi encontrado uso de produção. O endpoint permanece por compatibilidade/documentação até decisão explícita.
3. **Reservas ainda no legado:** rota ativa, sem auth por contrato, consumida por múltiplas telas; sua extração exige preservar leitura por workspace, cache, SSRF, formato JSON e falhas.
4. **Notificações globais ainda compostas em api/app.py:** embora o frontend e partes da infraestrutura já estejam em Core, as rotas e parte da composição/store ainda estão no entrypoint raiz e no legado. Separar arquivos não significa desacoplar o contrato.
5. **Comentário do POST:** a docstring menciona envio junto com /api/push/send, mas o caminho atual do painel persiste a notificação e cria o evento de outbox atômico; o worker faz a entrega assíncrona. Revisar a documentação futura, sem alterar comportamento nesta etapa.
6. **Health e cache:** a rota lê somente o cache de arquivo padrão, não o cache Redis nem as chaves por workspace; isso limita seu valor como diagnóstico.

## 8. Plano incremental recomendado

1. Completar consumidores de Reservas: pesquisar referências externas, TV/telão, dashboards e workflows; registrar o contrato de resposta e todos os helpers importados.
2. Decidir formalmente o contrato de Health: liveness simples ou probes independentes. Se não houver consumidor de produção, ainda preservar a rota até validar referências externas e documentação.
3. Formalizar interfaces de Core Notifications: store global/outbox, targeting, dispatcher e tick devem ser injetados; Core não importa subapps.
4. Separar notification_tick.py de limpeza de fotos e produtores periódicos, preservando assinatura, body, destino, locks, heartbeat e fallback.
5. Extrair Reservas como módulo ReservaLab com registro explícito na factory, mantendo endpoint público e contrato; validar cache Redis/arquivo, SharePoint, SSRF e multi-workspace.
6. Migrar rotas app-notifications para api/core/notifications somente depois de contrato de autorização, RPC/outbox e testes de integração equivalentes.
7. Remover imports/sys.path/singleton do legado apenas após inventário completo de helpers, consumidores e testes e após comprovar que a factory sobe cada módulo independentemente.

## 9. O que não pode ser removido agora

- GET /api/reservas, GET /api/health e seus contratos públicos.
- fetchReservas, consumidores do Dashboard, useUpcomingReservations e Central do Coordenador.
- Cache de reservas, resolução de planilha por workspace, parser, proteção SSRF e serialização.
- GET/POST /api/app-notifications, tabela app_notifications, RPC notification_create_with_outbox e notification_outbox.
- Hook useNotifications, invalidação Realtime, polling de recuperação e namespaces locais de leitura/dismiss.
- Queue, dispatcher, worker, tick assinado, heartbeat e fallback push-cron.yml.
- chamados_workflow_outbox, que continua separada da outbox global.
- Qualquer compatibilidade/import do legado que ainda forneça dependências para esses fluxos.

## 10. Conclusão desta etapa

A hipótese de dependência estrutural do legado continua confirmada para Reservas e Health: ambas são registradas pelo módulo legado e compartilham o objeto Flask usado pela API central. Reservas tem consumidores reais identificados; Health tem contrato e documentação, mas nenhum consumidor automático de produção foi encontrado nesta busca.

As notificações in-app são um contrato global e transversal. A auditoria confirma consumidores distribuídos pela plataforma, autorização backend, persistência durável e integração com o pipeline global de entrega. O módulo Chamados participa como produtor/consumidor de seu workflow próprio, mas não é dono da infraestrutura geral de notificações.

Esta entrega amplia a matriz de consumidores/contratos, mas **não conclui a issue #413**: ainda faltam matriz completa das demais rotas, validação executável de bootstrap independente e inventário completo de consumidores externos/dinâmicos. Nenhuma dependência foi removida.
