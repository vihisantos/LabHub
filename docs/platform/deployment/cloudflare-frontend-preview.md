# Preview do frontend LabHub no Cloudflare

## Objetivo

Executar o frontend React/Vite no Cloudflare Workers Static Assets, preservando a API Flask atual no Vercel durante esta etapa. O preview usa uma URL `workers.dev` e não altera o domínio nem o tráfego de produção.

## Arquitetura

- Vite gera os arquivos estáticos a partir de `index.html` e `public/`.
- Workers Static Assets entrega o frontend e aplica fallback SPA para rotas do React Router.
- O Worker encaminha somente `/api` e `/api/*` para `LABHUB_API_ORIGIN`.
- O backend continua sendo o Flask atual no Vercel. Nenhuma rota, função ou rotina do Vercel é removida nesta etapa.
- Supabase, Upstash, Cloudinary e demais integrações permanecem onde estão.

## Proteção contra acesso acidental à produção

O Worker não possui origem de API padrão. Sem `LABHUB_API_ORIGIN`, chamadas `/api/*` retornam HTTP 503 com `API_PROXY_NOT_CONFIGURED`, sem tentar acessar o Vercel.

Quando configurada, a origem precisa ser HTTPS e usar o alias Git Preview do projeto Vercel. O Vercel inclui o slug da equipe no hostname gerado; neste projeto, o sufixo real é `-deltaf59592-3090.vercel.app` (não `-vihisantos.vercel.app`). O Worker valida o prefixo `lab-hub-git-` e esse sufixo específico da equipe. Assim, aceita URLs de Preview da branch e rejeita aliases de outras equipes, hosts externos e o alias de produção conhecido, `lab-hub-pi.vercel.app`.

**Antes de configurar a variável**, confirme que o deployment Vercel escolhido é Preview e que as variáveis de ambiente dele apontam para recursos isolados de teste. Não reutilize credenciais de produção, dados reais ou recursos compartilhados. Se não existir backend Preview isolado, deixe a variável ausente: a interface e as rotas SPA ainda podem ser validadas, mas as chamadas de API permanecerão bloqueadas.

A origem é uma variável de ambiente do Worker, não um valor compilado no frontend. Configure-a somente no ambiente Preview do Worker. Não coloque tokens, chaves ou credenciais em `cloudflare.config.ts`, `vite.config.ts` ou no repositório.

## Build e preview

O Vercel define `VERCEL=1`. Nessa condição, `vite.config.ts` não ativa o plugin `@cloudflare/vite-plugin`, preservando o build estático convencional em `dist/` exigido pelo `@vercel/static-build`. Fora do ambiente Vercel, o plugin Cloudflare continua ativo para o fluxo de Workers.

O script `build:cloudflare` executa primeiro `tsc -b` e depois `cf build`, pois o CLI do Cloudflare executa diretamente o build do Vite e não chama o script `build` do projeto.

```bash
npm run build:cloudflare
```

Para criar um preview da branch atual:

```bash
npm run preview:cloudflare
```

O comando exige autenticação do Cloudflare CLI e publica um Worker Preview, não um deployment de produção. O resultado fornece a URL temporária do preview. O nome do preview é derivado da branch Git atual.

Para desenvolvimento local:

```bash
npx --yes cf@1 dev
```

## Validação funcional

1. Abrir a URL `workers.dev` e confirmar o carregamento da tela inicial.
2. Abrir diretamente uma rota interna do React Router e atualizar a página; deve retornar a aplicação, não 404.
3. Confirmar que JS, CSS, imagens, ícones e manifest são servidos.
4. Confirmar que `/sw.js` não fica preso em cache e que a instalação/atualização PWA continua funcionando.
5. Sem `LABHUB_API_ORIGIN`, confirmar que `/api/health` retorna 503 e não alcança o Vercel.
6. Confirmar que o hostname Git Preview real do projeto (`lab-hub-git-...-deltaf59592-3090.vercel.app`) é aceito e que o alias de produção continua rejeitado.
6. Somente após configurar um backend Vercel Preview isolado, testar autenticação, leitura e escrita pelas rotas `/api/*`.
7. Verificar que respostas de API não são armazenadas em cache.

## Cache

Workers Static Assets entrega os arquivos estáticos pela rede Cloudflare. O arquivo `public/_headers` preserva a revalidação do HTML e do manifest, impede cache persistente do service worker e aplica cache longo a arquivos versionados em `/assets/`. O Worker não aplica regras de cache às respostas da API.

## Rollback

Como o preview não recebe domínio de produção nem tráfego de produção, o rollback consiste em excluir o preview/deployment correspondente no Cloudflare ou simplesmente interromper seu uso. O Vercel atual permanece intacto e continua atendendo o domínio existente.

## Fora do escopo

- Alteração de DNS, nameservers, domínio ou QR Code.
- Redirecionamento ou desligamento do Vercel.
- Migração do backend Flask, Supabase, Upstash, Cloudinary ou rotinas agendadas.
- Alteração de secrets, variáveis ou dados do ambiente de produção.
