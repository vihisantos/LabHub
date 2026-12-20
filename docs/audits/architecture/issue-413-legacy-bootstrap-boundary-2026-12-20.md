# Issue #413 — fronteira de bootstrap entre a API raiz e o legado ReservaLab

**Data:** 20/12/2026  
**Base analisada:** `main` após a PR #681 (commit `ba7af23b7ec20509d4e86ea42f3a9e4d5930ed9e`).  
**Escopo:** inspeção estática do bootstrap, imports e inicialização dos dois entrypoints. Nenhum código executável, banco, migration, secret, variável, schedule, Worker ou ambiente foi alterado.

## 1. Conclusão executiva

A dependência estrutural do legado está confirmada: `api/app.py` não constrói uma aplicação Flask independente. Antes de importar os módulos Core e de domínio, ele acrescenta `src/apps/reservalab/api` ao `sys.path` e executa `from app import (...)`. O objeto `app` e um conjunto de helpers/configurações vêm de `src/apps/reservalab/api/app.py`; as rotas raiz são então registradas nesse mesmo objeto.

A factory `api/core/application.py::create_app` já centraliza a construção do Flask e CORS, mas ainda é chamada pelo entrypoint legado. Portanto, a factory está centralizada, porém a propriedade do ciclo de vida da aplicação ainda não migrou para `api/app.py`.

A extração dos módulos Admin, Chamados, TV e Core não equivale a bootstrap independente: esses handlers continuam sendo compostos sobre o singleton criado pelo legado. Não há evidência nesta rodada de que a API raiz consiga iniciar sem importar o legado.

## 2. Evidência do caminho de inicialização

Fluxo observado nos arquivos:

```text
Vercel / execução Python
  -> vercel.json encaminha /api/* para api/app.py
  -> api/app.py insere src/apps/reservalab/api no sys.path
  -> from app import app, helpers e estado compartilhado
  -> src/apps/reservalab/api/app.py carrega ambiente e dependências
  -> legado chama api.core.application.create_app(__name__)
  -> legado inicializa Redis / pg_store / VAPID e stores
  -> api/app.py importa Core, Admin, Chamados, TV e registra handlers
  -> todas as rotas usam o objeto Flask importado do legado
```

Evidências diretas:

- `api/app.py` altera `sys.path` antes do import absoluto `from app import ...`.
- O import legado fornece o próprio objeto `app`, além de URL/chave Supabase, headers, Redis, logger e helpers de Push, planilhas, SSRF, cache e rejeição.
- `src/apps/reservalab/api/app.py` importa `create_app` de `api.core.application` e executa `app = create_app(__name__)`.
- O legado carrega `.env`, configura logging, lê VAPID, inicializa cliente Upstash Redis e obtém stores de `pg_store` durante a importação.
- `api/app.py` importa `notification_periodic` e `notification_tick` sem namespace de pacote. O primeiro caminho de busca foi ampliado pelo `sys.path` legado.
- A factory atual cria Flask e CORS, mas não recebe registro de módulos nem controla a composição das rotas.

## 3. Superfície importada do legado

O import explícito de `app` em `api/app.py` inclui:

| Grupo | Símbolos importados | Significado arquitetural |
|---|---|---|
| Aplicação | `app` | Singleton Flask no qual a API raiz registra rotas. É a dependência central do bootstrap. |
| Configuração e transporte Supabase | `_SUPABASE_URL`, `_SUPABASE_SERVICE_KEY`, `_supabase_headers` | Configuração/credencial e construção de headers compartilhadas com handlers raiz. |
| Push / targeting | `_target_subs`, `_push_notify_subs_dedup`, `_MODULE_PUSH_ACTIONS`, `_queue_push_event`, `_internal_push_check`, `push_notify`, `_push_outcome`, `PUSH_ACCEPTED`, `PUSH_REJECTED`, `PUSH_UNKNOWN` | Integração de produtores e handlers com infraestrutura global de notificações. Não transferir a propriedade do Core para Chamados. |
| Planilhas / usuários pendentes | `_parse_spreadsheet`, `_check_pending_users` | Helpers legados consumidos pela composição raiz; usos e consumidores precisam ser avaliados antes de mover/remover. |
| Estado operacional | `redis`, `logger`, `_cache_path` | Objetos inicializados no legado e compartilhados com handlers raiz. |
| SSRF / fetch externo | `_is_safe_url`, `_ext_validate_source_url`, `_ext_fetch_source_bytes` | Políticas/helpers de acesso externo que não podem ser substituídos sem preservar validação e limites. |
| Rejeição / Auth Admin | `_REJECTABLE_STATUS`, `_REJECTED_STATUS`, `_REJECT_BAN_DURATION`, `_auth_admin_ban`, `_profiles_patch`, `_log_rejection_audit` | Helpers de fluxo administrativo de identidade e compensação. |

A lista acima descreve a superfície de importação, não afirma que cada nome seja usado por cada rota, nem que o scanner textual prove reachability. O arquivo `api/tools/audit_legacy_consumers.py` identifica os nomes por AST e procura referências textuais Python; seus resultados são pistas de descoberta, não prova de chamadas, ordem de inicialização ou ausência de consumidores externos.

## 4. Inicialização e efeitos colaterais identificados

A importação do legado atualmente combina mais de uma responsabilidade:

1. **Configuração de processo:** procura e carrega `.env` e lê variáveis VAPID.
2. **Logging:** configura `logging.basicConfig` e formata handlers.
3. **Aplicação HTTP:** instancia Flask via factory Core e configura CORS.
4. **Redis:** tenta criar cliente Upstash; em falha define `redis = None` e mantém fallbacks ou falhas fechadas por subsistema.
5. **Persistência:** importa `pg_store` e obtém stores globais de Push e deduplicação.
6. **Registro compartilhado:** fornece o objeto Flask que a API raiz usa para registrar rotas.

A ordem importa: `api/app.py` só importa os módulos Core/rotas depois de executar o import legado. Alterar a ordem ou mover inicialização sem contratos explícitos pode mudar configuração, disponibilidade de dependências, logging, stores e comportamento de fallback.

## 5. Outros acoplamentos de resolução de módulos

Além de `from app import ...`, a API raiz importa módulos com nomes sem namespace, incluindo `pg_store`, `notification_periodic` e `notification_tick`. O `sys.path` legado torna esses imports resolvíveis no bootstrap atual.

Os shims `auth.py` e `rbac.py` do legado também fazem parte do histórico de compatibilidade, enquanto a API raiz já importa diretamente `core.security.auth` e `core.security.rbac`. A existência de imports diretos não prova que todos os consumidores antigos foram migrados.

A análise deve distinguir:
- dependência de import para inicialização;
- dependência de símbolo usado em execução;
- dependência de rota/consumidor;
- compatibilidade de testes/fakes;
- consumidor externo ou agendador remoto.

Não tratar uma busca textual vazia como prova de que a dependência pode ser removida.

## 6. O que esta evidência prova — e o que não prova

**Comprovado nesta rodada:**

- `api/app.py` depende do caminho de importação legado e do objeto Flask criado por ele.
- O legado executa inicialização de ambiente, logging, Flask, Redis e stores durante a importação.
- A factory Core já existe, mas não é o entrypoint proprietário da composição completa.
- A API raiz importa helpers do legado além do singleton Flask.
- A extração dos handlers em módulos não eliminou o acoplamento de bootstrap.

**Ainda não comprovado:**

- Quais símbolos importados podem ser substituídos por interfaces Core sem alteração de comportamento.
- Se todos os símbolos importados têm uso executável atual ou se algum é apenas compatibilidade/teste.
- Se módulos sem namespace têm colisões reais de nomes; o risco de resolução ambígua precisa ser validado, não presumido.
- Se o bootstrap consegue subir isoladamente com configuração mínima, sem rede e sem side effects do legado.
- Se consumidores externos, scripts manuais ou schedules ainda dependem dos handlers e helpers.
- Se a ordem atual de registro e inicialização é necessária para todos os testes e consumidores.

## 7. Plano seguro de validação e desacoplamento

1. Gerar inventário AST de todos os imports e referências dos símbolos legados, mantendo resultados separados de chamadas confirmadas.
2. Para cada símbolo, associar arquivo/linha de definição, consumidores executáveis, testes e responsabilidade de domínio/Core.
3. Definir interfaces explícitas para configuração Supabase, stores, Redis, Push, planilhas, fetch externo e Auth Admin; não compartilhar objetos globais por import.
4. Fazer a factory Core receber configuração e registrar blueprints/módulos por composição explícita, sem importar subapps.
5. Criar teste de bootstrap isolado com dependências externas substituídas por fakes e verificar rotas/métodos esperados.
6. Comparar inventário runtime antes/depois e executar regressão por domínio, incluindo workflows e consumidores conhecidos.
7. Só então mover a propriedade do Flask para `api/app.py`, retirar `sys.path` e remover imports/shims um a um, com evidência de que não há consumidores.

## 8. Limites de segurança e decisões

- Não remover o singleton, `sys.path`, helpers, shims, rotas ou inicializações nesta etapa.
- Não mover targeting/entrega de Push para Chamados; o Core de notificações é global.
- Não fundir `notification_outbox` com `chamados_workflow_outbox`.
- Não alterar o contrato público de `/api/reservas` ou `/api/health`.
- Não alterar Vercel, Cloudflare, Supabase, Redis, QStash, secrets, variáveis ou schedules.
- A Issue #413 permanece aberta: a prova de bootstrap independente e a matriz completa de consumidores/testes continuam pendentes.

## Referências

- `api/app.py`
- `src/apps/reservalab/api/app.py`
- `api/core/application.py`
- `api/tools/audit_legacy_consumers.py`
- `docs/audits/architecture/issue-413-main-revalidation-2026-12-19.md`
- `docs/audits/architecture/issue-413-legacy-push-route-contracts-2026-12-19.md`
- `docs/audits/architecture/issue-413-reservas-health-global-notifications-2026-12-19.md`

**Resultado:** esta é uma análise documental do acoplamento de bootstrap. Não conclui a auditoria, não autoriza extração e não declara qualquer rota ou helper removível.
