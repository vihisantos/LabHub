# Epic LabHub — inventário inicial do backend e preparação Cloudflare

**Data:** 09/12/2026  
**Base analisada:** `main` — `3c9a3f03ba02fed88286a0c84caaf71409e53818`  
**Escopo:** leitura arquitetural; nenhuma alteração em runtime, contratos, banco ou produção.

## 1. Resumo executivo

O backend Flask está concentrado em dois módulos de aplicação que hoje compartilham o mesmo objeto Flask:

| Arquivo | Linhas | Funções declaradas | Rotas registradas |
|---|---:|---:|---:|
| `api/app.py` | 8.671 | 199 | 57 via `_route_once` |
| `src/apps/reservalab/api/app.py` | 3.396 | 95 | 15 via `app.route` |

Os números são uma fotografia estática dos arquivos na revisão indicada. Contagens de funções incluem helpers e wrappers, não representam quantidade de endpoints nem esforço de migração.

## 2. Acoplamento de inicialização

`api/app.py` altera `sys.path` para inserir `src/apps/reservalab/api` e importa diretamente de `app.py`:

- o objeto global `app` (Flask);
- configuração e helpers Supabase;
- cliente Redis;
- funções e serviços de Push.

O módulo ReservaLab cria a aplicação com `Flask(__name__)`, configura `CORS(app)`, inicializa Redis e registra suas rotas. O módulo raiz importa esse objeto e registra nele as rotas adicionais usando `_route_once`.

**Consequência:** não é seguro mover ou recriar a aplicação isoladamente. A extração precisa preservar identidade do objeto Flask, ordem de inicialização, decorators, configuração CORS e registro idempotente de rotas. O primeiro passo de código deve ser uma fronteira explícita de composição, coberta por testes de inicialização e de rotas.

## 3. Responsabilidades observadas

### `api/app.py`

- Chamados: CRUD, eventos, ownership, feedback, tracking público, relatórios, workflow e lembretes.
- Notificações: endpoints de worker/tick, outbox, publicação e processamento.
- Administração: memberships, managers, rejeição de contas, backups e auditoria; endpoints de descrição/purge de dados da antiga TV Web removidos na PR #644.
- TV: endpoints de ativação/provisionamento, estação, projeção de Chamados e conteúdo.
- Infraestrutura transversal: rate limit, integração Supabase, Redis, QStash e Cloudinary.

### `src/apps/reservalab/api/app.py`

- ReservaLab: leitura de reservas e integração com planilhas.
- Cache de planilhas: Redis com fallback em arquivo local.
- Push: subscriptions, envio, ações, deduplicação e verificações periódicas.
- Integrações transversais: Supabase/PostgREST, Upstash Redis e Web Push.

## 4. Rotas de TV — atualização após PR #644

A implementação confirmou que o boot Tauri atual não importa o setup remoto antigo: `DesktopApp.tsx` valida a ativação USB local e segue para o player local. Foram removidos nesta PR:

- `/api/tv/activation/create` e `/api/tv/activation/redeem`;
- `/api/tv/devices/provision` e `/api/tv/devices`;
- `/api/tv/station/auto-advance`, `/api/tv/station/auto-advance/backstop` e `/api/tv/station/report-failure`;
- `SetupFlow.tsx`, `deviceService.ts`, o workflow cron de auto-advance e os testes exclusivos desses fluxos;
- endpoints de YouTube, extração de calendário, fonte externa Excel/SharePoint e exclusão Cloudinary da antiga galeria;
- rotas administrativas de descrição/purge de dados da TV Web e hooks/componentes sem consumidores runtime.

O contrato `GET /api/tv/chamados/display` foi preservado enquanto seu consumidor legado é migrado. As funções compartilhadas com ReservaLab também permanecem. As migrations e tabelas históricas não foram removidas nem alteradas.

## 5. Serviços e comportamento que precisam ser preservados

| Dependência | Uso observado | Cuidado de migração |
|---|---|---|
| Supabase/PostgREST/Auth | Perfis, memberships, RBAC, dados e RPCs | Preservar RLS, service-role somente no servidor, escopos e contratos |
| Upstash Redis | Rate limit, cache, deduplicação e estruturas de fila | Fallbacks variam por subsistema; não uniformizar sem teste |
| PostgreSQL/outbox via `pg_store` | Persistência e processamento de notificações | Preservar idempotência, claims, retries e fallback legado |
| QStash | Tick periódico, dispatch e purge | Mapear schedules, assinatura, retries e autenticação antes de substituir |
| Cloudinary | Upload/delete e limpeza de mídia | Preservar assinatura, validação de URL e permissões |
| Web Push | Entrega aos dispositivos | Preservar VAPID, subscriptions e segmentação por módulo/workspace |
| Planilhas/arquivos | ReservaLab e cache local | Considerar limites de runtime, I/O e concorrência |

Há diferenças importantes de tolerância a falhas: algumas operações Redis têm fallback em memória/arquivo; outras dependem de PostgreSQL e podem falhar fechadas. A migração não deve transformar falha de infraestrutura em autorização ou sucesso implícito.

## 6. Compatibilidade Cloudflare — avaliação preliminar

A migração deve ser por camada, não uma troca direta de hospedagem:

1. **Frontend:** avaliar Workers + Static Assets para servir o SPA.
2. **API:** decidir entre reimplementar handlers em Workers (preferencialmente TypeScript para compatibilidade nativa) ou manter temporariamente o backend Python em runtime compatível/containerizado, se a disponibilidade e o custo forem confirmados. Não assumir que Flask e todas as dependências Python funcionam sem adaptação no runtime Workers.
3. **Banco:** manter Supabase inicialmente; Hyperdrive só faz sentido se houver conexão PostgreSQL direta a partir de Workers, não como substituto automático de PostgREST.
4. **Filas e agendamentos:** mapear QStash/Redis/outbox para Queues, Workflows e Cron Triggers conforme garantias necessárias. Não substituir sem equivalência de entrega, deduplicação e retry.
5. **Cache e estado:** avaliar Workers Cache/KV apenas para casos compatíveis com suas garantias de consistência; manter estado transacional no PostgreSQL.
6. **Mídia:** manter Cloudinary no primeiro estágio; avaliar R2 apenas com plano de migração e preservação de URLs/ACLs.
7. **Endereço:** usar o hostname `workers.dev` gerado pela Cloudflare para validação. A Vercel permanece ativa e só passa a redirecionar quando o destino estiver validado. Redirecionamento HTTP não é proxy e muda o host visível ao navegador; validar CORS, cookies, OAuth/retornos, Push e Service Worker antes de ativar.

Não foram criados recursos Cloudflare, domínios, secrets ou configurações de produção nesta etapa.

## 7. Riscos e invariantes

- Isolamento entre workspaces/campi e usuários.
- RBAC 2.0, ownership e RLS; sempre fail-closed.
- Contratos HTTP existentes: paths, métodos, payloads, status e mensagens.
- Idempotência de outbox, deduplicação e retries.
- Chamados em tempo real e recuperação após reconexão.
- Funcionamento offline e sincronização posterior.
- Agendamentos externos, autenticação de callbacks e proteção contra replay.
- Não compartilhar recursos ou credenciais de Preview com Production.
- Não alterar produção durante extrações arquiteturais.

## 8. Sequência de trabalho recomendada

### Etapa A — fechar o mapa (sem alterar runtime)
- Inventariar todas as rotas por módulo, método, decorators e dependências.
- Mapear consumidores frontend, Tauri, workflows e crons para cada rota.
- Mapear imports cruzados e dependências circulares.
- Relacionar testes existentes e lacunas por contrato.

### Etapa B — fundação de composição
- Formalizar criação/configuração da aplicação e registro de rotas sem mudar o objeto Flask observado pelos testes.
- Isolar adaptadores de infraestrutura atrás de interfaces pequenas.
- Adicionar testes de bootstrap, inventário de rotas e compatibilidade dos contratos.
- Fazer a primeira extração em uma PR pequena e independente.

### Etapa C — extração progressiva
- Separar rotas por domínio, começando por módulos com fronteiras e testes mais claros.
- Extrair serviços puros antes de mover handlers com efeitos colaterais.
- Preservar os contratos e comparar resultados entre implementação antiga e extraída.

### Etapa D — validação Cloudflare
- Provar um endpoint sem estado em Worker de teste.
- Validar autenticação, acesso ao Supabase, latência e observabilidade.
- Validar filas, cron, callbacks e CORS em ambiente isolado.
- Só então escolher a estratégia final para o backend Python e planejar o redirecionamento.

## 9. Próxima auditoria técnica

A próxima entrega deve ser uma matriz rota-a-rota contendo: path/método, handler, módulo de negócio, decorators/autorização, tabelas/RPCs acessadas, serviços externos, consumidores, testes e risco de migração. Esta matriz será a base para selecionar a primeira extração de código com menor risco.

**Status desta revisão:** inventário estrutural inicial concluído; mapa rota-a-rota e validação executável ainda pendentes.
