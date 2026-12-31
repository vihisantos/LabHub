# Referência de configuração

> Arquivos de configuração, variáveis de ambiente e chaves locais.

## Variáveis de ambiente

### Frontend (Vite)

| Variável | Obrigatória | Padrão | Descrição |
|----------|-------------|--------|-----------|
| `VITE_SUPABASE_URL` | Não | — | URL do projeto Supabase |
| `VITE_SUPABASE_ANON_KEY` | Não | — | Chave anônima do Supabase |
| `VITE_APP_VERSION` | Não | — | Versão exibida nas configurações |
| `VITE_RESERVALAB_API_URL` | Não | `/api` | URL base da API Flask |
| `VITE_VAPID_PUBLIC_KEY` | Não | — | Chave pública de Web Push |
| `VITE_CLOUDINARY_CLOUD_NAME` | Não | — | Nome da conta Cloudinary |
| `VITE_CLOUDINARY_UPLOAD_PRESET` | Não | — | Preset de upload do Cloudinary |
| `VITE_TURNSTILE_SITE_KEY` | Não | — | Chave **pública** do Cloudflare Turnstile (site key). Renderiza o desafio no formulário público `/pedir-musica/:token`; sem ela o formulário envia sem token e a política é decidida pelo backend |

> Sem as variáveis do Supabase, a aplicação roda em modo somente local.

### Backend (Flask)

| Variável | Obrigatória | Descrição |
|----------|-------------|-----------|
| `SUPABASE_URL` | Sim | URL do projeto Supabase |
| `SUPABASE_SERVICE_KEY` | Sim | Chave de serviço (ignora RLS) |
| `UPSTASH_REDIS_REST_URL` | Não | Legado/opcional: apenas cache e rate-limit distribuídos. **Não é usado por lembretes nem Push.** |
| `UPSTASH_REDIS_REST_TOKEN` | Não | Legado/opcional: token do Redis para cache/rate-limit. |
| `VAPID_PUBLIC_KEY` | Não | Chave pública de Web Push |
| `VAPID_PRIVATE_KEY` | Não | Chave privada de Web Push |
| `CRON_SECRET` | Sim | Protege os endpoints de cron |
| `YOUTUBE_API_KEY` | Sim (pedidos públicos de música) | YouTube Data API v3; usado para validar metadados de pedidos públicos, não pelo player Tauri |
| `TURNSTILE_SECRET_KEY` | Não (TV) | Chave **secreta** do Cloudflare Turnstile (par com `VITE_TURNSTILE_SITE_KEY`). Com ela, o `turnstile_token` do POST `/api/tv/public/request` é obrigatório e validado no siteverify; ausente/inválido => 400 |
| `TURNSTILE_REQUIRED` | Não (TV) | `1` = fail-closed quando `TURNSTILE_SECRET_KEY` estiver ausente (produção que exige o desafio). Sem ela, sem secret = fail-open com aviso em log (desenvolvimento/testes) |
| `PUSH_ADVANCE_MINUTES` | Não | Janela de aviso de reserva (padrão 30) |
| `PUSH_DEDUP_SECONDS` | Não | Janela de deduplicação de push (padrão 7200) |
| `EMAIL_SENDING_ENABLED` | Não | Deve ser `true` para liberar envios; ausente ou diferente mantém o serviço desativado |
| `RESEND_API_KEY` | Não | Chave do Resend para o serviço central de e-mail do Core |
| `EMAIL_FROM` | Não | Deve ser `LabHub <labhub@capybaraholding.com.br>`; remetente institucional oficial do produto |
| `REPORT_EMAIL_TO` | Não | Destinatário padrão opcional do resumo semanal; a tela permite informar um destinatário |

### Templates de e-mail (Resend)\n\nO Core disponibiliza `send_template_email` com os aliases `reservation_received`, `reservation_approved`, `reservation_rejected` e `reservation_reminder`. Os templates ficam hospedados no Resend; seus IDs são mantidos em `api/core/email/service.py`. Eles permanecem em rascunho até revisão visual e publicação explícita no Resend. `EMAIL_SENDING_ENABLED` continua desativado por padrão.\n\n## Arquivos de configuração

### TypeScript

| Arquivo | Propósito |
|---------|-----------|
| `tsconfig.json` | Configuração raiz, com referências |
| `tsconfig.app.json` | Código da aplicação |
| `tsconfig.node.json` | Ferramentas de build |

### Build e deploy

| Arquivo | Propósito |
|---------|-----------|
| `vite.config.ts` | Configuração principal do Vite |
| `vite.desktop.config.ts` | Configuração do build do desktop |
| `vercel.json` | Builds, rotas, cabeçalhos e cron do deploy |

### Qualidade

| Arquivo | Propósito |
|---------|-----------|
| `.oxlintrc.json` | Configuração do oxlint |
| `.github/workflows/ci.yml` | Esteira de integração contínua |

### PWA

| Arquivo | Propósito |
|---------|-----------|
| `public/manifest.webmanifest` | Manifesto da PWA |
| `src/sw.ts` | Service worker da aplicação, incluindo o tratamento de eventos `push` e `notificationclick` |

## Chaves no localStorage

| Chave | Conteúdo |
|-------|----------|
| `labhub_pcs` | Dados do PC Care |
| `labhub_parts` | Peças do PC Care |
| `labhub_stock_items` | Itens do Estoque |
| `labhub_stock_movements` | Movimentações do Estoque |
| `labhub_chamados` | Cache de chamados |
| `labhub_workspaces` | Dados de workspaces |
| `labhub_dirty_collections` | Coleções com sincronização pendente |
| `labhub_deleted_ids` | Tombstones para propagação |
| `labhub_sync_log` | Histórico de sincronizações |
| `pcare_theme` | Tema do PC Care |
| `stock_theme` | Tema do Estoque |
| `tv_theme` | Tema da TV |
| `*_workspace_id` | Workspace ativo por aplicação |

## Relacionados

- [Configuração do ambiente](../guides/setup.md)
- [Deploy](../operations/deployment.md)
- [Arquitetura de backend](../platform/architecture/backend.md)
