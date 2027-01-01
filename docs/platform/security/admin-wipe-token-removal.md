# Remoção do token público do reset administrativo

## Estado desta alteração

Esta alteração remove o segredo estático do fluxo de wipe do frontend e do handler Flask. Ela **não** altera variáveis no Vercel/Cloudflare, não executa wipe, não rotaciona credenciais e não toca em Production.

## Novo contrato

O endpoint `POST /api/admin/wipe` é protegido por:

1. JWT válido via `require_auth`;
2. `require_admin`, que exige super-administrador;
3. Action RBAC global `admin.system.wipe`, com resolução fail-closed.

O frontend envia somente a sessão autenticada; não compila `VITE_WIPE_TOKEN` nem envia `X-Wipe-Token`. As duas confirmações explícitas da tela e a allowlist/ordem atual de tabelas permanecem inalteradas. A limpeza local continua ocorrendo somente depois de uma resposta HTTP bem-sucedida.

## Tratamento das variáveis antigas

- `VITE_WIPE_TOKEN`: não deve voltar a ser configurada nem migrada para Cloudflare; o bundle frontend é público.
- `WIPE_TOKEN`: torna-se sem uso pelo código após esta alteração. Não remover nem rotacionar valores de ambientes por esta PR.
- Após merge e deploy validado, fazer uma etapa operacional separada para verificar que nenhum deployment antigo ainda depende do token, então rotacionar/remover o valor legado no Vercel com autorização específica. Não alterar outras variáveis nem copiar valores de Production para Preview.

## Testes de segurança

- Sem JWT: continua 401.
- Usuário autenticado sem privilégio de super-admin: continua 403.
- Super-admin: o handler pode executar sem header/token estático; teste usa FakeRequests e não alcança Supabase real.
- Nenhum teste executa wipe em Staging ou Production.

## Limites

A resposta HTTP 200 do handler continua representando o relatório por tabela, não garantia de que todas as tabelas foram apagadas. A semântica de falha parcial e a auditoria de negócio server-side não fazem parte desta alteração.
