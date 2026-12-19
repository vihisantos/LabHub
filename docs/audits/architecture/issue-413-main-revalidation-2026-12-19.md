# Issue #413 — revalidação da arquitetura Flask na main

**Data:** 19/12/2026  
**Base:** `main` — `bc6be951f082fda239e8a26e69037f710a08d8ca`  
**Escopo:** auditoria somente leitura; nenhuma alteração de runtime, contratos, ambiente, banco ou produção.

## 1. Resultado executivo

A dependência estrutural permanece. O entrypoint `api/app.py` ainda importa o objeto `app` e diversos símbolos diretamente de `src/apps/reservalab/api/app.py`, após inserir o diretório legado em `sys.path`. As rotas centrais continuam sendo registradas no objeto Flask composto pelo módulo ReservaLab.

Há, porém, uma mudança importante após a PR #657: **a construção do objeto Flask foi extraída para `api/core/application.py`**. Portanto, a descrição antiga de que o legado instancia Flask diretamente com `Flask(__name__)` está desatualizada. O módulo legado ainda chama `create_app(__name__)` e mantém o singleton exportado; o entrypoint raiz continua importando esse singleton. A factory foi centralizada, mas a composição ainda depende do módulo legado.

## 2. Evidências revalidadas

### 2.1 Construção e identidade da aplicação

- `api/core/application.py` define `create_app(import_name, config=None)`, cria `Flask(import_name)`, aplica configuração opcional e inicializa CORS.
- `src/apps/reservalab/api/app.py` importa `create_app` de `api.core.application` e executa `app = create_app(__name__)`.
- `api/app.py` adiciona `src/apps/reservalab/api` ao `sys.path` e faz `from app import (app, ...)`. Assim, o entrypoint central consome a mesma instância exportada pelo módulo legado.
- O módulo legado também inicializa Redis, stores e serviços, carrega configuração e registra suas próprias rotas. A dependência, portanto, não se limita ao nome do módulo ou à factory: há efeitos colaterais de importação e inicialização que precisam ser classificados antes de separar o bootstrap.

Fluxo atual:

```text
Vercel /api/*
    |
    v
api/app.py
    |-- adiciona src/apps/reservalab/api em sys.path
    |-- importa "app" e símbolos do módulo legado
    |-- registra rotas centrais no singleton
    |
    v
src/apps/reservalab/api/app.py
    |-- importa create_app do Core
    |-- app = create_app(__name__)
    |-- inicializa Redis / pg_store / Push / configuração
    |-- registra rotas ReservaLab e Push
    |
    v
api/core/application.py
    |-- cria Flask
    |-- aplica config
    |-- configura CORS
```

### 2.2 Símbolos legados consumidos pelo entrypoint

O import explícito de `api/app.py` inclui:

- aplicação e configuração Supabase: `app`, `_SUPABASE_URL`, `_SUPABASE_SERVICE_KEY`, `_supabase_headers`;
- Push e notificações: `_target_subs`, `_push_notify_subs_dedup`, `_MODULE_PUSH_ACTIONS`, `_queue_push_event`, `_internal_push_check`, `_check_pending_users`, `push_notify`, `_push_outcome` e estados de entrega;
- infraestrutura compartilhada: `redis`, `logger`, `_cache_path`;
- planilhas e integrações externas: `_parse_spreadsheet`, `_is_safe_url`, `_ext_validate_source_url`, `_ext_fetch_source_bytes`;
- administração/segurança legada: helpers de rejeição, banimento, patch de profiles e auditoria.

Esses símbolos não podem ser removidos em bloco. Cada um precisa de consumidor, efeito colateral, contrato e teste identificados. O scanner `api/tools/audit_legacy_consumers.py` ajuda a localizar referências textuais em Python, mas não prova reachability, chamadas dinâmicas ou consumidores externos.

### 2.3 Compatibilidade de autenticação e RBAC

- `src/apps/reservalab/api/auth.py` é um shim que redireciona para `api/core/security/auth.py`.
- `src/apps/reservalab/api/rbac.py` faz o mesmo para `api/core/security/rbac.py`.
- A extração de implementação já ocorreu parcialmente. A remoção dos shims só é segura após atualizar e testar todos os imports restantes, inclusive scripts e testes.

### 2.4 Notificações e consumidores operacionais

- O entrypoint raiz importa `notification_tick` sem namespace, graças ao `sys.path` legado.
- `notification_tick.py` define destinos, corpos fixos, validação de assinatura QStash, guards de produção/preview, wake-ups e heartbeat.
- `api/app.py` usa esses helpers nos callbacks e no processamento de Chamados.
- O workflow `.github/workflows/push-cron.yml` chama `GET /api/push/check-all`, `POST /api/notifications/worker` e o dispatcher de workflow de Chamados, com fallback condicionado ao heartbeat.
- `vercel.json` encaminha `/api/*` para `api/app.py`. O backend Python permanece parte do caminho de produção e não pode ser tratado como código isolado ou sem consumidor.

Não alterar schedules, destinos, secrets, variáveis ou serviços como parte desta auditoria.

## 3. Testes e inventário executável

A PR #658 adicionou:

- `api/tools/audit_runtime_routes.py`: percorre o `app.url_map` real e emite JSON com path, métodos, endpoint e módulo/função do handler;
- `api/tests/test_runtime_route_inventory.py`: executa a construção do inventário e verifica um piso de 50 rotas `/api/`, resolução dos handlers, ausência de combinações duplicadas e presença de `/api/reservas` e `/api/health`;
- `api/tools/audit_legacy_consumers.py`: scanner textual dos símbolos importados do legado.

O CI da PR #658 executou a suíte de API e passou. O teste comprova que o inventário pode ser construído no ambiente de CI e que os invariantes acima são respeitados. **Ele não publica nem versiona o JSON completo**, não verifica igualdade com uma lista de rotas esperadas e não preenche autorização, tabelas/RPCs, consumidores, serviços e risco por rota. O piso de 50 não deve ser confundido com uma contagem exata atual.

O loader `api/tests/_api_loader.py` usa a chave `root_api` para carregar `api/app.py` uma vez por sessão. Isso evita reexecutar o módulo e tentar registrar rotas no mesmo objeto Flask. É uma estratégia de isolamento/compatibilidade da suíte, não evidência de que produção carregue duas aplicações ou de que a arquitetura esteja desacoplada.

## 4. PR #412 e PR #657 — limites

- **PR #412:** `register_route_once` tolera o registro repetido da mesma combinação endpoint/rota e falha em colisões de endpoint com rota diferente. Não muda a origem do objeto Flask, não elimina imports legados e não isola serviços.
- **PR #657:** centraliza a factory Flask e CORS no Core e faz o módulo ReservaLab consumir a factory. Não migra a composição para `api/app.py`, não elimina o `sys.path`, não remove o import `from app import ...` e não transfere inicialização de Redis/Push/planilhas.
- **PR #658:** fornece instrumentação executável para inventário e descoberta de consumidores; não conclui a matriz arquitetural.

## 5. Estado da matriz de rotas existente

O documento `docs/audits/architecture/epic-route-matrix-2026-12.md` registra 72 declarações de rota (57 em `api/app.py` e 15 no módulo ReservaLab), mas sua base é de **09/12/2026**. Ele é útil como ponto de partida, não como fotografia garantida da `main` atual. A matriz precisa ser regenerada/validada contra o HEAD atual antes de decisões de migração.

A matriz final ainda precisa ligar, para cada combinação path/método:

1. handler e módulo proprietário;
2. autenticação efetiva, RBAC, ownership, workspace e RLS;
3. tabelas, schemas, RPCs e storage;
4. cliente frontend, Tauri, workflows, schedules e consumidores externos;
5. Redis, PostgreSQL/outbox, QStash, Cloudinary, Web Push, e-mail e planilhas;
6. efeitos colaterais, idempotência, retry, timeout e rate limit;
7. testes de contrato existentes e lacunas;
8. decisão justificada: manter, adaptar, extrair, substituir ou remover.

Não inferir autorização pela ausência/presença isolada de decorator. A análise deve incluir validações internas do handler e serviços chamados.

## 6. Impacto e limites de isolamento

A dependência estrutural é confirmada, mas isso não significa que todas as funcionalidades de LabHub sejam implementadas pelo ReservaLab. Significa que o bootstrap central ainda depende de importar o módulo legado, que inicializa recursos e registra rotas antes/de forma compartilhada com o restante da API.

Separar Blueprints ou arquivos não garante isolamento contra falha de processo. Para que Chamados sobreviva à indisponibilidade de ReservaLab, a sequência é: remover dependências de importação/inicialização cruzadas; definir contratos e adaptadores independentes; testar falhas de cada integração; e, se o requisito incluir falha de processo/deploy, executar os domínios em processos ou serviços separados.

A TV Tauri atual é majoritariamente local; isso não autoriza remover rotas compartilhadas remanescentes como `/api/tv/chamados/display` sem confirmar seu consumidor e plano de migração.

## 7. Plano incremental proposto

| Etapa | Trabalho | Critério de saída |
|---|---|---|
| A | Regenerar inventário do `url_map` na main e publicar JSON versionado como artefato da auditoria | Inventário completo e determinístico, com diff revisável |
| B | Completar matriz de auth/RBAC, dados, serviços e consumidores por rota | Nenhuma rota sem classificação ou pendência explicitamente justificada |
| C | Extrair adaptadores/serviços puros ainda importados do legado, um por PR | Testes unitários/contrato e nenhuma mudança de comportamento |
| D | Mover inicialização de Redis, Push, planilhas e serviços para módulos proprietários neutros | Imports do root não dependem do pacote ReservaLab para inicializar |
| E | Fazer `api/app.py` compor a aplicação sem importar `src/apps/reservalab/api/app.py` | Teste de import isolado prova ausência do pacote legado em `sys.modules` |
| F | Migrar rotas ReservaLab para registro explícito e compatibilidade testada | Mesmos contratos, métodos, auth, payloads e resultados |
| G | Remover shims e código comprovadamente sem consumidor | Busca estática + testes + revisão de integrações externas + observabilidade |

### Testes obrigatórios antes de cada extração

- bootstrap de cada domínio em processo isolado;
- teste de import sem side effects e sem circular import;
- snapshot/diff de paths, métodos e endpoints;
- contratos HTTP (status, headers, payloads e erros);
- auth, RBAC, ownership, workspace e RLS;
- stores e integrações com falhas simuladas;
- idempotência, concorrência, retries e recuperação de outbox;
- testes específicos de Push, ReservaLab, Chamados e consumidor TV;
- suíte API completa e regressão frontend/Tauri quando houver dependência compartilhada.

## 8. O que não pode ser removido agora

- singleton Flask e composição atual, até existir substituto com bootstrap/contrato comprovados;
- imports do legado listados nesta auditoria, até cada símbolo ter consumidor e destino mapeados;
- `notification_tick.py`, callbacks, schedules e guards QStash;
- Redis/pg_store/Push e fallbacks operacionais sem teste de equivalência;
- shims `auth.py` e `rbac.py` enquanto existirem imports compatíveis;
- rotas ReservaLab/Push, Chamados e TV preservadas por contrato ou consumidores;
- tabelas, colunas, RPCs, migrations, secrets e configurações de ambiente.

## 9. Relação com #376 e conclusão

A #376 trata do isolamento de testes. A #413 trata da dependência estrutural e da composição da aplicação. `root_api` é evidência de uma mitigação da suíte para evitar reexecução do módulo; não substitui a auditoria de bootstrap nem deve ser repetido como escopo.

**Conclusão desta rodada:** dependência estrutural confirmada; factory centralizada parcialmente pela #657; inventário executável e scanner adicionados pela #658; matriz rota-a-rota atualizada e mapa completo de consumidores ainda pendentes. A #413 permanece aberta. Nenhuma dependência foi removida e nenhuma alteração em runtime, banco, ambiente ou produção foi realizada.
