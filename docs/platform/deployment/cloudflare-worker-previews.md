# Cloudflare Worker Previews do LabHub

## Objetivo

Usar o modelo atual de Worker Previews: cada branch Git tem seu próprio Preview e URL, sem publicar alterações no Worker de produção. **Estado atual (transitório):** o Worker entrega os assets e encaminha `/api` para um backend Vercel Preview isolado. O objetivo aprovado é remover essa dependência dos Previews e executar a API Flask no Cloudflare, mantendo Vercel somente para produção. A auditoria técnica está em [cloudflare-flask-compatibility-audit.md](./cloudflare-flask-compatibility-audit.md).

## Fluxo

- `main`: continua sendo a referência do deploy de produção. Este workflow não publica em produção.
- Branches e PRs: o Cloudflare Workers Builds deve criar/atualizar um Preview por branch.
- GitHub Actions: executa testes, TypeScript e build do Worker; não faz deploy e não precisa de token Cloudflare.
- `npm run preview:cloudflare`: executa build protegido e cria/atualiza o Preview da branch atual manualmente. O comando de deploy separado é `npm run deploy:cloudflare-preview` e também executa o guardrail imediatamente antes de publicar.

## Migração da API Flask (em andamento)

Flask é suportado por Cloudflare Python Workers via adaptador WSGI, mas o backend atual ainda tem dependências e acoplamentos ao runtime Vercel. Não remover o proxy nem habilitar o corte antes de concluir os critérios da auditoria. Em particular, Preview deve usar exclusivamente Supabase/Upstash de staging e manter notificações/jobs desabilitados por padrão.

A etapa atual documenta e valida compatibilidade; a migração do entrypoint e das dependências será feita em commits posteriores nesta PR.

## Segurança da API

O Worker não tem fallback para o alias Vercel de produção. Sem `LABHUB_API_ORIGIN`, as chamadas de API retornam HTTP 503 e não fazem requisição externa.

Quando configurada, `LABHUB_API_ORIGIN` precisa ser HTTPS e usar o alias Git Preview deste projeto Vercel (`lab-hub-git-...-deltaf59592-3090.vercel.app`). O Worker rejeita o alias de produção `lab-hub-pi.vercel.app`, hosts de outras equipes e origens externas.

O segredo `VERCEL_AUTOMATION_BYPASS_SECRET` é usado somente no servidor para acessar deployments Vercel protegidos. Nunca colocar esse segredo em código, variáveis Vite públicas ou arquivos versionados.

**Importante:** configure `LABHUB_API_ORIGIN` somente com um backend Vercel Preview que use recursos de teste. Se não houver backend Preview isolado, mantenha a variável ausente: a interface e as rotas SPA podem ser avaliadas, mas a API responderá 503. Não aponte para o alias de produção.

## Preparação única no Cloudflare Dashboard

O Worker existente foi conectado ao modelo antigo de Builds. A mudança para Worker Previews é uma migração única e irreversível no painel:

1. Abrir Workers & Pages > `labhub` > Settings > Builds.
2. Usar **Set up Worker Previews** e revisar a confirmação antes de concluir.
3. Configurar as variáveis e secrets específicos de Preview; não copiar credenciais ou bindings de produção.
4. Confirmar que Preview Builds está habilitado para branches diferentes da branch de produção.
5. Revisar o Preview command para usar `npx wrangler preview` ou `npx cf previews deploy` (CLI `cf` 1.x).
6. Manter `main` como branch de produção. Não alterar deploy command nem domínio/rota de produção nesta etapa.

Não concluir essa migração sem revisar as configurações de Preview: após o switch não é possível voltar ao modelo antigo. O workflow do GitHub não executa essa ação no painel.

## Build local

```bash
npm ci
npm run build:cloudflare
npm run preview:cloudflare
```

O comando de Preview usa a branch Git atual como nome. Cada branch recebe uma URL própria; atualizar uma branch não sobrescreve o Preview de outra.

## Validação

1. Abrir a URL de Preview e confirmar a tela inicial.
2. Abrir diretamente uma rota interna e atualizar a página (fallback SPA).
3. Confirmar assets, manifest e service worker.
4. Sem `LABHUB_API_ORIGIN`, confirmar que `/api/health` retorna 503 sem acessar Vercel.
5. Com backend Preview isolado, validar autenticação, leitura e escrita.
6. Confirmar que `lab-hub-pi.vercel.app` continua rejeitado pelo proxy.

## Fora do escopo

- Deploy, DNS, domínio, QR Code ou tráfego de produção.
- Migração do backend Flask, Supabase, Upstash, Cloudinary ou jobs.
- Alteração de secrets ou variáveis da produção.

## Guardrail de artefatos públicos

Nunca grave bypass ou qualquer secret em `public/`, `dist/`, bundle, source map ou artifact. Em especial, comandos de build e deploy do painel não devem criar `public/.vercel-bypass-secret.json` nem `.vercel-bypass-secret.json` na raiz. O bypass transitório fica somente como secret binding server-side do Worker Preview.

Os comandos `npm run build` (Vercel) e `npm run build:cloudflare` (Cloudflare) executam o guardrail antes e depois do build. Assim, se o comando configurado no painel materializar o arquivo de bypass antes de chamar o build, a compilação falha antes da publicação. O script também verifica os nomes de secrets críticos, descobre nomes sensíveis presentes no ambiente de build (por exemplo, Resend e QStash), procura valores dessas variáveis sem imprimi-los e rejeita source maps e links simbólicos não verificáveis.

Comandos a configurar no painel, com aprovação operacional separada: build `npm run build:cloudflare`; deploy de Preview `npm run deploy:cloudflare-preview` (não usar um comando inline que escreva bypass antes de publicar); Production somente com comando oficial de produção validado, sem `previews deploy --name` de preview. Vercel segue runtime primário e Cloudflare alternativa reversível.

A CI também executa `scripts/ci/check-public-artifacts.mjs public dist`. Esse teste é uma camada adicional; não substitui a proteção incorporada aos comandos de build nem a correção dos comandos no painel. O painel deve remover as gravações do bypass, não apenas depender de uma falha do build para bloqueá-las. Esses guardrails não desativam nem aprovam deployments automáticos da Vercel: a promoção de `main` para Production precisa de controle operacional separado no painel.
