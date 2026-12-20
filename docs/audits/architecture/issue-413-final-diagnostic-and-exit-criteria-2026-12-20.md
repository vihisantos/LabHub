# Issue #413 — diagnóstico consolidado e critérios de encerramento

**Data:** 20/12/2026  
**Base:** `main` após a PR #684.  
**Natureza:** consolidação documental da auditoria; não altera código executável nem configurações remotas.

## 1. Conclusão executiva

A auditoria confirmou uma dependência estrutural real entre a API raiz e o bootstrap legado do ReservaLab: `api/app.py` amplia `sys.path`, importa `app` e helpers de `src/apps/reservalab/api/app.py`, e registra handlers adicionais no mesmo singleton Flask. O legado continua responsável por criar a aplicação via `api.core.application.create_app` e por inicializar parte da configuração, logging, Redis e stores durante a importação.

Isso **não** demonstra que todas as funcionalidades do LabHub dependam funcionalmente do ReservaLab. Demonstra que o entrypoint raiz ainda depende do caminho de inicialização e de símbolos legados. A separação dos handlers em módulos Core, Admin, Chamados e TV não tornou o bootstrap independente.

A auditoria também identificou consumidores operacionais compartilhados, em especial o pipeline global de notificações/Push, e distinguiu esse Core do workflow específico de Chamados. A matriz runtime permanece com 58 regras (57 em `/api/` e uma rota estática), sem delta na revalidação registrada. O inventário de rotas, isoladamente, não prova autorização, persistência, efeitos, consumidores ou testes suficientes.

**Decisão:** a Issue #413 ainda não pode ser encerrada e não autoriza remoção de rotas, imports, helpers, shims, stores ou compatibilidade. O documento define o que falta provar antes de iniciar o desacoplamento maior da Issue #561.

## 2. Evidências consolidadas

| Tema | Evidência registrada | O que permite concluir |
|---|---|---|
| Bootstrap Flask | `issue-413-legacy-bootstrap-boundary-2026-12-20.md` | `api/app.py` importa o singleton e símbolos do legado; a factory Core existe, mas o legado ainda controla o ciclo de vida. |
| Inventário runtime | `runtime-route-inventory-2026-12-20.json` e `issue-413-runtime-route-revalidation-2026-12-20.md` | 58 regras; comparação com a matriz-base sem adições, remoções ou mudanças de método/endpoint/handler naquela revalidação. |
| Contratos por domínio | Documentos #663–#672 e matriz runtime | Contratos analisados para Push/pg_store, Reservas/Health/notificações, TV, Admin, Chamados, relatórios, workflow/outbox, retenção de fotos e diagnóstico Push. |
| Consumidores versionados | `issue-413-external-dynamic-consumers-2026-12-20.md` e PR #684 | Workflows YAML, consumidores conhecidos e lacunas de chamadas manuais/dinâmicas foram reconciliados; configuração versionada não prova habilitação nem histórico remoto de execução. |
| QStash remoto | `issue-413-qstash-live-schedule-revalidation-2026-12-20.md` | Na leitura somente leitura de 20/12/2026, dois schedules da conta Primary/US estavam ativos e não pausados; `SUCCESS` é estado de entrega reportado, não prova de efeito funcional. |
| Push e outboxes | Documentos de Push/Chamados e matriz | `notification_outbox` é infraestrutura global Core; `chamados_workflow_outbox` é workflow específico. Não fundir nem transferir o Core para Chamados. |

### 2.1 Inventário runtime

A revalidação documentada encontrou:

- 58 regras totais;
- 57 regras sob `/api/`;
- uma rota estática;
- zero adições, remoções ou mudanças de métodos efetivos, endpoints e módulos/handlers em relação ao snapshot-base comparado.

Esse resultado é um retrato do mapa Flask no commit analisado. Antes de encerrar a issue, o inventário deve ser regenerado no HEAD que servirá de base para o desacoplamento, e a matriz legível deve continuar alinhada ao resultado.

### 2.2 Fronteira Core e domínios

- **Core global:** autenticação/segurança compartilhada, targeting de Push, inscrições, deduplicação, `notification_outbox`, entrega, dispatcher e tick periódico.
- **Chamados:** ciclo de vida do ticket, eventos, lembretes específicos e `chamados_workflow_outbox`.
- **ReservaLab:** reservas e contratos legados que ainda precisam ser separados dos serviços compartilhados.
- **Admin e TV:** módulos com rotas e contratos próprios, mas atualmente compostos sobre o mesmo objeto Flask.

A separação deve preservar isolamento por usuário/workspace, Actions/RBAC no backend, comportamento fail-closed e efeitos transacionais/condicionais já documentados.

## 3. Lacunas que impedem o encerramento

1. **Matriz rota-a-rota:** revisar todas as 58 regras no mesmo HEAD, garantindo que cada linha identifique autenticação, autorização/Action, workspace, tabelas/RPCs, serviços/efeitos, consumidores, testes concretos e risco. Onde não houver evidência, registrar explicitamente “não confirmado”, sem inferir ausência.
2. **Consumidores externos e dinâmicos:** identificar responsáveis e evidências para chamadas manuais, integrações, monitores, scripts, automações e clientes que não aparecem em buscas estáticas. Ausência de referência no frontend ou no repositório não prova ausência de consumidor.
3. **Imports e símbolos legados:** completar inventário por símbolo com definição, referências executáveis, chamadas, ordem de inicialização, consumidores, testes e classificação (runtime, compatibilidade, teste ou não utilizado). Scanner AST/textual é ferramenta de descoberta, não prova isolada de reachability.
4. **Bootstrap independente:** provar em teste que a API raiz inicia sem importar `src/apps/reservalab/api/app.py`, sem alterar a semântica de configuração e sem side effects inesperados. O teste deve substituir rede/Redis/stores externos por fakes e validar registro explícito das rotas.
5. **Regressão funcional:** associar cada rota crítica aos testes específicos de sucesso, negação, isolamento de workspace, falha de dependência, efeitos colaterais e concorrência, conforme aplicável. Fakes e mocks não devem ser descritos como prova de concorrência real no banco.
6. **Consumidores operacionais:** revalidar GitHub Actions habilitados e histórico recente, além de QStash e configurações operacionais relevantes, somente leitura e imediatamente antes de qualquer mudança que os afete. Distinguir schedule cadastrado, workflow configurado, entrega HTTP e efeito funcional.
7. **Contrato de ambiente:** produzir inventário de variáveis por módulo/ambiente, classificando usadas, obsoletas, duplicadas e obrigatórias, com referências de código e sem expor valores secretos.
8. **Plano de migração e rollback:** definir ordem de extração, compatibilidade temporária, critérios de observabilidade, validação em staging e rollback por etapa.

## 4. Critérios objetivos para encerrar a Issue #413

A issue só poderá ser marcada como concluída quando todos os itens abaixo tiverem evidência revisável no repositório ou em validação operacional autorizada:

- [ ] Matriz com as 58 regras runtime reconciliada no HEAD atual, sem linhas incompletas silenciosas e com referências concretas para handlers e testes.
- [ ] Inventário de imports/símbolos legados concluído e cada dependência classificada; dependências não resolvidas permanecem explicitamente abertas.
- [ ] Consumidores internos, externos, dinâmicos e manuais conhecidos identificados ou registrados como risco residual com responsável/decisão explícita.
- [ ] Fronteira Core versus ReservaLab, Chamados, Admin e TV documentada sem atribuir infraestrutura global a um domínio.
- [ ] Teste automatizado demonstra bootstrap independente do legado e valida o contrato de rotas/métodos esperado.
- [ ] Suítes de regressão relevantes passam, com cenários de autorização, isolamento, falhas e efeitos colaterais; limites de mocks/fakes estão declarados.
- [ ] Inventário e contrato de variáveis de ambiente concluídos sem secrets/valores sensíveis.
- [ ] Plano incremental de desacoplamento, validação em staging, observabilidade e rollback aprovado.
- [ ] Nenhuma remoção de rota/import/helper/compatibilidade depende apenas de busca textual ou de ausência de consumidor no frontend.
- [ ] Evidências e decisões finais estão ligadas na própria Issue #413; só então solicitar revisão e encerramento explícito.

## 5. Sequência recomendada após a auditoria

1. Fechar as lacunas desta issue com evidência, sem antecipar refactor.
2. Publicar o inventário definitivo de variáveis e o contrato oficial de ambiente por módulo.
3. Iniciar a Issue #561 em etapas pequenas: interfaces explícitas, factory/composição, bootstrap independente, migração de imports e remoção controlada de compatibilidade.
4. Em cada etapa, comparar o inventário runtime, executar regressão e validar staging antes de avançar.
5. Manter produção, Vercel, Cloudflare, Supabase, Redis, QStash, secrets e schedules fora do escopo de mudanças sem autorização específica.

## 6. Restrições que permanecem válidas

- Não remover ou alterar rotas, imports, shims, helpers, tabelas, colunas, RPCs, migrations ou compatibilidade sem prova de todos os consumidores e cobertura de regressão.
- Não fundir `notification_outbox` com `chamados_workflow_outbox`.
- Não mover o serviço global de Push/targeting para Chamados ou ReservaLab.
- Não assumir que `SUCCESS` do QStash significa processamento funcional completo.
- Não inferir que workflows YAML estejam habilitados ou tenham executado sem consultar seu estado remoto.
- Não realizar cutover, alteração de secrets, variáveis, Worker, DNS, schedules ou produção como parte desta documentação.

## Referências principais

- [Matriz runtime](./issue-413-runtime-route-matrix-2026-12-19.md)
- [Revalidação do inventário runtime](./issue-413-runtime-route-revalidation-2026-12-20.md)
- [Fronteira de bootstrap legado](./issue-413-legacy-bootstrap-boundary-2026-12-20.md)
- [Consumidores externos e dinâmicos](./issue-413-external-dynamic-consumers-2026-12-20.md)
- [Revalidação de schedules QStash](./issue-413-qstash-live-schedule-revalidation-2026-12-20.md)
- [Reconciliação GitHub Actions e Push](./issue-413-external-dynamic-consumers-2026-12-20.md)
- [Reconciliação da matriz e cobertura](./issue-413-runtime-matrix-reconciliation-2026-12-20.md)

**Status:** documento de consolidação. A Issue #413 permanece aberta; este relatório não declara a auditoria concluída, não autoriza remoções e não inicia a Issue #561.
