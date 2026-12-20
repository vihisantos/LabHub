# Issue #413 — contratos das rotas restantes de TV (20/12/2026)

**Base:** `main` no commit `990eac1e7d0ad465f22798eec145e7ca7ba32828` (pós-PR #665).  
**Escopo:** auditoria somente leitura de cinco rotas TV ainda presentes no inventário runtime. Nenhuma alteração de runtime, configuração, banco ou produção.

## Resultado executivo

As cinco rotas permanecem registradas em `api/app.py` pelo entrypoint `root_api`:

- `GET /api/tv/chamados/display`
- `GET /api/tv/health`
- `POST /api/tv/public/request`
- `GET /api/tv/public/request/context`
- `GET /api/tv/request-qr`

O contrato legado de display possui consumidor frontend confirmado. As rotas de QR/pedido público formam um fluxo coerente protegido por token HMAC vinculado ao workspace; os testes confirmam isolamento entre unidades. A busca estática não encontrou consumidor frontend direto para os endpoints públicos nem para `tv/health`; isso é ausência de evidência no código pesquisado, não prova de rota morta. Nenhuma remoção é recomendada nesta auditoria.

## Matriz de contratos

| Rota | Autenticação / autorização | Dados e serviços | Consumidores comprovados | Testes / observações |
|---|---|---|---|---|
| `GET /api/tv/chamados/display` | `@require_auth`; o handler é device-only: exige sessão de dispositivo presente em `tv_devices` e workspace válido. Sessão humana/admin sem vínculo de dispositivo não satisfaz o contrato. | Lê `tv_devices` para resolver o workspace do dispositivo; consulta `chamados_tickets` sempre filtrando pelo workspace e apenas chamados não arquivados. Limite de até 100 chamados ativos; métricas usam janela explícita de 30 dias. Rate limit configurado para 240 req/h, compatível com polling a cada 30 s e margem. | **Confirmado:** `src/apps/chamados-dashboard/hooks/useChamadosDisplay.ts`, que obtém o JWT da sessão Supabase, chama a rota sem enviar workspace/device no request e faz polling de 30 s. O hook mantém o último snapshot válido em memória em falhas transitórias. | A matriz anterior já identificava esse consumidor. Revisar cobertura específica do handler na suíte TV; o contrato não pode ser removido enquanto esse dashboard depender dele. |
| `GET /api/tv/health` | Sem decorator de autenticação no handler. | Não consulta banco nem verifica disponibilidade de serviços externos. Retorna estado de configuração de `YOUTUBE_API_KEY` e `YOUTUBE_CHANNEL_ID`; é um diagnóstico de configuração legado, não health check abrangente do LabHub. | Busca estática não encontrou consumidor interno direto nem referência em workflows. O inventário histórico já marcava monitor externo como algo a confirmar; nenhum monitor externo foi comprovado nesta revisão. | Não tratar como prova de saúde da aplicação. Manter até confirmar consumidores externos e decidir se o contrato deve ser renomeado/substituído. |
| `GET /api/tv/request-qr` | `@require_auth`; além da sessão válida, exige que o usuário autenticado corresponda a um dispositivo TV registrado em `tv_devices` com workspace válido. | Consulta `tv_devices`; emite URL pública de pedido com token assinado HMAC. O token inclui workspace e bucket temporal de 5 minutos. A assinatura depende de `TV_REQUEST_SIGNING_SECRET` ou fallback atual para a chave de serviço Supabase; se não houver segredo disponível, a rota falha fechada e retorna 503. | Consumidor frontend direto não foi localizado na busca estática. O contrato é exercitado pelos testes de integração/isolation e produz a URL pública consumida pelo fluxo de pedido. | `api/tests/test_tv_public_request_isolation.py` valida vínculo do QR ao workspace do dispositivo e rejeição em outro workspace. `api/tests/test_route_once.py` cobre indisponibilidade do segredo/503. |
| `GET /api/tv/public/request/context` | Sem sessão de usuário; exige token HMAC válido na query string. O workspace é obtido exclusivamente do token verificado. | Verifica token/expiração e consulta `workspaces` para obter o nome da unidade. Não aceita workspace arbitrário fornecido separadamente pelo cliente. | Busca estática não localizou chamada direta pelo frontend atual. Integra o fluxo de pedido público e é exercitado em teste de isolamento. | `api/tests/test_tv_public_request_isolation.py::test_contexto_publico_mostra_apenas_unidade_do_token` comprova que o contexto retorna a unidade do token. `api/tests/test_tv_request_token.py` cobre assinatura, adulteração, expiração, bucket anterior e mismatch de workspace. |
| `POST /api/tv/public/request` | Sem sessão de usuário; exige token HMAC válido no body. Workspace é resolvido pelo token, nunca confiado ao body. Turnstile é verificado conforme configuração: com secret configurado exige token válido; `TURNSTILE_REQUIRED=1` sem secret falha fechado. | Consulta e grava em `tv_music_requests`; valida/canoniza URL de vídeo via helper de YouTube, verifica limite de pedidos pendentes por workspace e registra pedido como `pending`, `source=qr`, sem usuário autenticado. Usa verificação Turnstile da Cloudflare quando habilitada. | Busca estática não encontrou consumidor frontend direto nesta revisão. É o endpoint de gravação do fluxo público iniciado pela URL QR. | `api/tests/test_tv_public_request_isolation.py` cobre workspace forjado no body, token adulterado, gravação no workspace correto e cenários Turnstile ausente/inválido/válido. |

## Fluxo do pedido público

```text
Dispositivo TV autenticado
  └─ GET /api/tv/request-qr
       ├─ require_auth + vínculo tv_devices/workspace
       └─ URL /pedir-musica/<token HMAC; workspace + bucket de 5 min>
             ├─ GET /api/tv/public/request/context?token=...
             │    └─ valida assinatura/validade e lê workspaces.name
             └─ POST /api/tv/public/request
                  ├─ valida token e controles antiabuso/Turnstile
                  ├─ workspace vem do token, não do body
                  └─ grava tv_music_requests (pending, source=qr)
```

O token tem escopo de workspace e janela temporal. Não se deve substituir essa validação por um `workspace_id` enviado pelo navegador, nem remover os limites/controles antiabuso como parte de uma extração de módulo.

## Consumidores e limites da busca

- O único consumidor frontend direto confirmado neste bloco é `useChamadosDisplay.ts`.
- As rotas `request-qr`, `public/request/context` e `public/request` são ligadas pelo contrato do token/URL, mas a busca estática não identificou o componente que renderiza/consome a página pública `/pedir-musica/:token`. Essa lacuna deve permanecer explícita.
- Para `tv/health`, não foi comprovado monitor externo. Ausência de referência no repositório não permite concluir que não exista monitor configurado fora dele.
- `vercel.json` encaminha `/api/*` para `api/app.py`; portanto, essas rotas são servidas pelo entrypoint Flask atual.
- As rotas removidas pela PR #644 (ativação/provisionamento remoto, auto-advance, report-failure e fluxos antigos da galeria) não são reintroduzidas por esta auditoria.

## Decisões para desacoplamento

1. Preservar `/api/tv/chamados/display` e seu contrato até migração explícita do consumidor `useChamadosDisplay`.
2. Manter o fluxo QR como conjunto coerente: emissão autenticada por dispositivo, token assinado por workspace, contexto público e gravação pública isolada.
3. Não classificar `tv/health` como rota morta; confirmar monitor externo e alinhar sua semântica antes de qualquer alteração.
4. A extração futura deve manter TV dependente de Core/serviços compartilhados, sem transformar o Core em dependente de TV.
5. Não alterar ou remover tabelas, políticas, secrets, variáveis, endpoints, limites ou compatibilidade nesta etapa.

## Referências verificadas

- `api/app.py`: handlers `tv_chamados_display`, `tv_health`, `tv_request_qr`, `public_request_context`, `public_request_create` e helpers de token.
- `src/apps/chamados-dashboard/hooks/useChamadosDisplay.ts`: consumidor confirmado e polling de 30 s.
- `src/apps/tv/utils/apiBase.ts`: base same-origin do consumidor de display e opção `VITE_TV_API_BASE`.
- `api/tests/test_tv_public_request_isolation.py`: isolamento por workspace e Turnstile.
- `api/tests/test_tv_request_token.py`: assinatura, adulteração, expiração e escopo.
- `api/tests/test_route_once.py`: registro idempotente e falha fechada para segredo indisponível.
- `vercel.json`: encaminhamento atual de `/api/*` para `api/app.py`.
- `docs/audits/architecture/epic-route-matrix-2026-12.md`: inventário histórico e alterações da PR #644.
- `docs/audits/architecture/issue-413-runtime-route-matrix-2026-12-19.md`: matriz runtime versionada.

## Estado da auditoria #413

Este bloco fecha a análise documental das cinco rotas TV listadas acima, mas **não conclui a issue #413**. Permanecem pendentes as demais rotas da matriz, a busca por consumidores dinâmicos/externos e a validação executável de bootstrap independente. Nenhuma rota, import, serviço, tabela, migration, secret, variável, schedule, Worker ou configuração de produção foi alterada.
