# Issue #413 — contratos de diagnóstico Push em Chamados

**Data da leitura:** 2026-12-20  
**Base auditada:** `main` após a PR #669  
**Escopo:** leitura estática das rotas de teste, store compartilhado, targeting, consumidores frontend e testes. Nenhuma notificação real foi enviada; nenhum dispositivo, inscrição, banco, Redis, segredo ou configuração foi alterado.

## 1. Conclusão executiva

Há três experiências distintas que não devem ser confundidas:

1. `POST /api/chamados/push/test`: rota legada do domínio Chamados que tenta enviar para **todas as inscrições elegíveis do próprio usuário** no módulo.
2. `POST /api/push/test-device`: rota atual de diagnóstico **de uma inscrição específica**, validada contra o usuário autenticado. É a rota usada pelo frontend atual.
3. `ServiceWorkerRegistration.showNotification()`: teste local do navegador/sistema operacional, sem envio ao provedor Push e sem chamada de backend.

A busca por consumidores encontrou uma divergência importante: o script `scripts/browser-verify/push-button.mjs` ainda observa `/api/chamados/push/test`, mas os componentes atuais usam `/api/push/test-device`. Não há evidência de chamada frontend atual para a rota legada `/api/chamados/push/test`; o script de browser verification não é prova de que a UI ainda a chama. Isso não autoriza remover a rota: consumidores externos/dinâmicos não foram excluídos.

## 2. Contrato de `POST /api/chamados/push/test`

### Autenticação e identidade

- Registrada em `api/app.py`, com `@require_auth`; não exige super-admin nem Action RBAC 2.0 dedicada.
- O destinatário é `g.user_id`, derivado do JWT validado no servidor. O body não escolhe destinatário, usuário, workspace ou lista de dispositivos.
- Supabase precisa estar configurado; caso contrário retorna 503.
- A rota responde 401 sem token ou com token inválido pelo contrato compartilhado de `require_auth`.

A decisão RBAC 2.0 da Etapa 7 mantém `/api/chamados/push/test` e `/api/push/test` fora do enforcement por Action específica: não existe Action literal de self-test e não se deve substituir por `reservelab.push.manage` nem `admin.notification.send`. Isso não elimina a segmentação de módulo executada pelo helper de targeting.

### Seleção de destinatários

A rota chama `_target_subs(module='chamados', user_id=g.user_id)`:

- restringe a inscrições pertencentes ao usuário autenticado;
- para usuários não super-admin, exige membership ativa e pelo menos uma Action do conjunto geral de Chamados (`ticket.create/view/edit/status/assign/comment/close/reopen/delete/qr/report`) em alguma membership;
- o bypass de super-admin é preservado;
- respeita `notify_settings.muted` e a preferência `notify_settings.apps.chamados.push`;
- não recebe `workspace_id` nem `min_level`: é um teste pessoal do módulo, não um alerta operacional de um chamado/campus;
- envia para todas as inscrições que passam pelos filtros, não apenas para o dispositivo atual.

O campo `apps` da inscrição não concede permissão: as Actions e memberships são resolvidas no servidor. O helper compartilhado está em `src/apps/reservalab/api/app.py`, junto de `_MODULE_PUSH_ACTIONS` e `_module_action_ok`.

### Efeito e resposta

- Para cada inscrição elegível, chama `push_notify` com título de teste, corpo fixo e URL `/chamados`.
- `sent` conta somente resultados normalizados como `PUSH_ACCEPTED`; `total` é o número de inscrições selecionadas.
- Sem inscrições, retorna HTTP 200, `sent: 0`, `total: 0` e orientação para ativar Push.
- Exceção não tratada na execução retorna HTTP 500; a rota não expõe detalhes internos.
- A rota não informa separadamente quantos envios foram rejeitados ou ficaram indeterminados.

## 3. Contrato de `POST /api/push/test-device`

Este é o contrato efetivamente usado pelo frontend atual.

- `@require_auth`; a identidade vem de `g.user.id`, não do body.
- Exige store Push disponível; indisponibilidade retorna 503.
- Exige `endpoint` no JSON; ausência retorna 400.
- Procura uma inscrição cujo endpoint seja exatamente igual ao informado e cujo `sub.user.id` seja igual ao usuário autenticado.
- Endpoint não encontrado ou pertencente a outro usuário retorna 404 e não envia nada.
- Envia somente para essa inscrição; não usa endpoint administrativo de envio em massa.
- `PUSH_ACCEPTED` retorna 200 com `sent: true, status: accepted`.
- `PUSH_REJECTED` retorna 502 com `status: rejected`.
- `PUSH_UNKNOWN` retorna 503 com `status: unknown`; não é convertido em sucesso.
- O body de resposta explica o resultado sem revelar dados de outros usuários.

Ao contrário da rota de Chamados, esse endpoint não usa `_target_subs`: sua fronteira de autorização é a posse da inscrição específica pelo usuário da sessão. O teste é deliberadamente por dispositivo, não um teste de todos os dispositivos do módulo.

## 4. Consumidores frontend e teste local

| Consumidor | Comportamento observado |
|---|---|
| `src/apps/chamados/components/PushStatusCard.tsx` | Usa `usePushNotifications('/api/push/subscribe', ...)`; botão “Testar neste dispositivo” chama `testPush()`. |
| `src/lib/usePushNotifications.ts` | Lê a inscrição atual do Service Worker, obtém o access token da sessão Supabase e faz POST em `/api/push/test-device` com o endpoint atual. |
| `src/platform/Profile/ProfileSheet.tsx` | Também chama `/api/push/test-device` com o endpoint do dispositivo e JWT. |
| `src/platform/Profile/ProfileSheet.tsx` — teste local | Usa `registration.showNotification()`; não chama backend nem prova entrega Web Push. |
| `scripts/browser-verify/push-button.mjs` | Ainda escuta `/api/chamados/push/test`; diverge da rota chamada pelos componentes atuais. |
| `src/lib/__tests__/usePushNotifications.test.ts` | Confirma que `testPush` envia somente o endpoint da inscrição atual para `/api/push/test-device`. |
| `src/platform/Profile/__tests__/ProfileSheetPushTest.test.tsx` | Confirma chamada autenticada ao endpoint de teste por dispositivo e teste local separado. |

A busca não encontrou chamada frontend direta para `/api/chamados/push/test`. A ausência de chamada estática não prova ausência de consumidores externos, scripts antigos ou integrações dinâmicas.

## 5. Store e infraestrutura compartilhada

- `POST /api/push/subscribe` registra inscrição autenticada; a identidade do usuário é obtida da sessão e revalidada no servidor. Campos de identidade enviados pelo cliente não são autoridade.
- O endpoint de inscrição persiste no store global de Push via `_active_push_store().push_subs_save()`; o contrato PostgreSQL de inscrições está documentado na migration 111 e no mapa de consumidores da PR #663.
- `/api/chamados/push/test` e `/api/push/test-device` leem a mesma coleção global de inscrições; não existe store de dispositivos exclusivo de Chamados.
- `push_notify`, `_push_outcome`, `PUSH_ACCEPTED`, `PUSH_REJECTED` e `PUSH_UNKNOWN` pertencem à infraestrutura compartilhada em `src/apps/reservalab/api/app.py`.
- O Push de teste não grava `notification_outbox`, não aciona `chamados_workflow_outbox`, não cria lembrete e não é um tick de QStash.
- Uma resposta 2xx do provedor significa aceitação para entrega, não confirmação de exibição no navegador/dispositivo.
- HTTP 404/410 do provedor é evidência de inscrição expirada: `push_notify` tenta removê-la do store compartilhado, best-effort. Essa limpeza pode afetar futuros envios globais e de outros módulos.
- Timeout/queda após início da transmissão resulta em `PUSH_UNKNOWN`; não registrar como sucesso confirmado.

## 6. Limites e riscos encontrados

1. **Sem rate limit explícito nas rotas de diagnóstico:** ambas têm `require_auth`, mas não há decorator/limite específico visível no handler. A rota `/api/chamados/push/test` pode percorrer todas as inscrições elegíveis do usuário.
2. **Sem timeout explícito nos dois handlers:** ambos chamam `push_notify` sem passar `timeout`; a função tem default `None`. O limite de 20 segundos (`PUSH_BULK_TIMEOUT_SECONDS`) é usado por outros callers em massa, mas não por estes dois testes.
3. **Resposta agregada da rota Chamados:** `sent/total` não distingue rejeição de resultado desconhecido; uma contagem menor que o total não explica a causa.
4. **Sem confirmação de exibição:** até `accepted` confirma somente resposta 2xx do serviço Push.
5. **Script de browser verification desatualizado:** observa a rota antiga, enquanto o frontend atual usa `/api/push/test-device`; isso pode gerar falso negativo/ausência de captura no diagnóstico automatizado.
6. **Decisão RBAC intencional:** a Etapa 7 mantém os self-tests sem Action literal. Não adicionar `reservelab.push.manage` ou `admin.notification.send` por conveniência; qualquer mudança exige decisão explícita e teste de propriedade/escopo.
7. **Sem prova E2E atual nesta leitura:** os testes usam mocks/fakes e o script de browser depende de ambiente/credenciais de teste. Não foi enviado Push real nesta auditoria.

## 7. Testes e força das evidências

| Teste/arquivo | Contrato coberto | Limite |
|---|---|---|
| `api/tests/test_auth_layer.py` | `/api/chamados/push/test` exige autenticação. | Não prova envio real. |
| `api/tests/test_chamados.py` | Sem inscrições; usuário não super-admin; filtro por `user_id` e `module='chamados'`; corpo/URL e contagem accepted. | O helper de targeting é substituído por mock nos testes da rota. |
| `api/tests/test_push_notify.py` | `/api/push/test-device` envia apenas à inscrição do usuário, rejeita inscrição de terceiro e distingue rejected/unknown. | Store e provedor simulados. |
| `api/tests/test_push_targeting_rbac2.py` | Membership ativa + Action; payload `apps` não concede; membership/Action/workspace e preferências. | Exercita o helper, não a rota de Chamados inteira com Supabase real. |
| `src/lib/__tests__/usePushNotifications.test.ts` | Hook usa endpoint atual e mostra mensagem de aceitação. | Fetch e Service Worker simulados. |
| `src/platform/Profile/__tests__/ProfileSheetPushTest.test.tsx` | Teste remoto por dispositivo e teste local separados. | APIs e navegador simulados. |
| `src/apps/chamados/components/__tests__/PushStatusCard.test.tsx` | Estado e botão do card. | Não comprova transporte de rede real. |
| `scripts/browser-verify/push-button.mjs` | Fluxo browser manual/automatizado. | Listener procura rota legada; atualizar antes de confiar no resultado do endpoint. |

## 8. Próximos passos seguros

1. Atualizar o script de browser verification para observar `POST /api/push/test-device` e validar status/resultado sem imprimir endpoints ou tokens.
2. Decidir se `POST /api/chamados/push/test` permanece como compatibilidade, recebe depreciação formal ou é removido após busca de consumidores externos/dinâmicos e janela de observação.
3. Avaliar rate limit por usuário/dispositivo e timeout explícito nos dois handlers; preservar semântica accepted/rejected/unknown.
4. Melhorar a resposta agregada do endpoint Chamados sem expor dados de inscrição nem transformar unknown em sucesso.
5. Manter teste local de `showNotification` separado do teste remoto do provedor.
6. Na extração futura, mover o handler de domínio Chamados para seu módulo; manter inscrição, store, targeting compartilhado e entrega Web Push no Core. O Core não deve depender de Chamados.

## 9. Itens que não podem ser removidos/alterados nesta etapa

Não remover as duas rotas, `require_auth`, ownership por `user_id`/endpoint, filtro de módulo/Action, preferências de notificação, store global, tratamento de inscrição expirada, contrato accepted/rejected/unknown, testes, UI atual, nem a distinção entre teste local e remoto. Não mudar RBAC, enviar Push real, alterar VAPID, Redis/PostgreSQL, schedules, QStash, Supabase, secrets, Vercel ou Cloudflare.

**Conclusão:** o diagnóstico usado atualmente pela UI é o teste por dispositivo do Core (`/api/push/test-device`), enquanto `/api/chamados/push/test` permanece como endpoint pessoal legado de módulo, sem consumidor frontend direto comprovado. Ambos compartilham a infraestrutura global de inscrições e entrega. A futura separação deve mover somente o handler de domínio, sem duplicar store, targeting ou transporte no subapp Chamados.
