# Issue #413 — revalidação do inventário runtime (20/12/2026)

**Base analisada:** `main` no commit `194683892c45447a16bd59c9e5f8d51a32c1144e` (após PR #673).

**Snapshot atual:** [runtime-route-inventory-2026-12-20.json](./runtime-route-inventory-2026-12-20.json), gerado executando `python api/tools/audit_runtime_routes.py` no checkout limpo desse commit.

## Resultado da comparação

| Verificação | Matriz-base / snapshot #661 | Runtime em 20/12 | Diferença |
|---|---:|---:|---:|
| Regras registradas | 58 | 58 | 0 |
| Regras `/api/` | 57 | 57 | 0 |
| Rota estática | 1 | 1 | 0 |
| Regras adicionadas | — | 0 | 0 |
| Regras removidas | — | 0 | 0 |
| Mudanças de métodos efetivos | — | 0 | 0 |
| Mudanças de endpoint/handler | — | 0 | 0 |

A comparação usou `(rule, endpoint)` como identidade. Para comparar os métodos com a matriz legível, foram desconsiderados `HEAD` e `OPTIONS` automáticos do Flask; os métodos efetivos restantes foram comparados sem perda de distinção entre `GET`, `POST`, `PATCH` e `DELETE`. Também foram comparados `handler_module` e `handler_name` em cada regra. Não houve adições, remoções ou alterações nessas dimensões.

O snapshot JSON preserva a saída integral do inventariador, inclusive `HEAD` e `OPTIONS`, para permitir auditorias futuras reproduzíveis. O total permanece em 58 regras: 57 APIs e uma rota estática.

## Limites da conclusão

Esta revalidação confirma somente que o mapa runtime do Flask no HEAD atual continua igual à matriz-base #661 quanto a regra, métodos efetivos, endpoint e handler. Ela **não** comprova autenticação, autorização/RBAC, tabelas/RPCs, efeitos colaterais, consumidores dinâmicos/externos, testes por cenário ou inicialização independente do legado. Esses itens continuam pendentes conforme a reconciliação #673.

Nenhuma rota, import, serviço, tabela, migration, secret, variável, schedule, Worker ou configuração de produção foi alterada. Nenhuma rota é declarada removível. A issue #413 permanece aberta.

## Próximo passo

Continuar a matriz rota a rota, aprofundando os campos de autorização, dados, serviços/efeitos, consumidores e testes. A ausência de delta no inventário runtime não substitui essa análise.
