# Plano de migração da API LabHub para Cloudflare Workers

**Decisão:** migrar também a API Flask para Cloudflare Python Workers antes do corte de produção. O Worker atual `labhub` não deve continuar publicando o Preview `labhub-epic-515` como se fosse produção.

## Arquitetura de destino

Manter dois Workers com responsabilidades separadas:

1. **`labhub` (frontend/gateway):** entrega os Static Assets e encaminha `/api/*) por Service Binding para a API. Não contém lógica de negócio nem faz proxy para Vercel depois do corte.
2. **`labhub-api` (backend):** executa a aplicação Flask real por `workers.wsgi.entrypoint(app)`, usando Cloudflare Python Workers/Pyodide.

A separação permite validar e publicar a API independentemente do frontend. O binding deve ser configurado por ambiente: Preview aponta somente para a API isolada de Preview; produção aponta para `labhub-api`. Não usar um binding de Preview que alcance a API de produção.

## Fases obrigatórias

### Fase 1 — empacotamento e imports

- Criar um pacote de execução Python para o Worker sem depender de `sys.path.insert` para importar o diretório legado do ReservaLab.
- Preservar a factory Flask e os módulos compartilhados; não duplicar a aplicação.
- Inventariar imports transitivos e dependências nativas/compatíveis com Pyodide.
- Fazer o build limpo do Python Worker no CI, sem credenciais.

### Fase 2 — compatibilidade do runtime

Validar no runtime real do Python Worker, não apenas em CPython:

- Flask/WSGI e inicialização da aplicação;
- JWT/criptografia e autenticação Supabase;
- chamadas HTTP/PostgREST e storage;
- Upstash Redis e QStash;
- Cloudinary e upload/remoção de mídia;
- leitura/geração de arquivos e todo uso de filesystem;
- limites de CPU, memória, tamanho do bundle, concorrência e timeouts.

Dependências que não funcionarem devem ser substituídas por clientes compatíveis ou isoladas atrás de adapters. Não declarar compatibilidade só porque o pacote instala.

### Fase 3 — isolamento de Preview

- Criar um Worker de API de Preview independente, sem rotas/domínios de produção.
- Usar exclusivamente Supabase Staging (`pgmetdqsdjotdcifjivu`) e credenciais próprias de Staging.
- Não disponibilizar secrets de produção no Preview.
- Desabilitar por padrão QStash producers, schedules, limpeza destrutiva de fotos e qualquer job que possa alcançar produção.
- Testar autenticação, RBAC, leitura e escrita controlada e rotas representativas de cada módulo.

### Fase 4 — gateway e Service Binding

- Substituir o proxy Vercel em `src/cloudflare/worker.ts` por Service Binding para `labhub-api-preview` no Preview e `labhub-api` em produção.
- Remover `LABHUB_API_ORIGIN`, `VERCEL_AUTOMATION_BYPASS_SECRET` e a allowlist de host Vercel quando não houver mais consumidores.
- Garantir que falha/ausência do binding resulte em erro explícito, nunca fallback silencioso para Vercel.

### Fase 5 — produção e corte

- Produção só pode apontar para o projeto Supabase de produção e secrets de produção após aprovação da matriz de testes e conferência independente dos bindings.
- Configurar Workers Builds da branch de produção para executar build e deploy reais; Preview Builds continuam isolados.
- Fazer o corte controlado do gateway para a API Cloudflare e validar login, RBAC, todos os módulos críticos, notificações, uploads, jobs e observabilidade.
- Manter rollback documentado para a API anterior durante a janela de estabilização. Não desligar Vercel nem alterar DNS/rotas antes do aceite do smoke test de produção.

## Critérios de aceite

- [ ] O Worker de API importa e executa a aplicação Flask real, não uma rota demonstrativa isolada.
- [ ] Build e testes do runtime Python passam em CI.
- [ ] Matriz de compatibilidade de dependências e integrações concluída.
- [ ] Preview usa apenas recursos e secrets de Staging.
- [ ] Jobs e tarefas destrutivas ficam desabilitados em Preview.
- [ ] Frontend Preview chama API Preview via Service Binding, sem tráfego para Vercel.
- [ ] Produção usa API Cloudflare e Supabase/segredos de produção corretos.
- [ ] Smoke test pós-corte cobre autenticação, RBAC, ReservaLab, Chamados, notificações, uploads e módulos críticos.
- [ ] Rollback testado e Vercel mantida disponível até concluir a estabilização.

## Estado desta PR

Esta PR ainda não ativa produção nem aplica mudanças em Workers Builds, bindings, DNS, Supabase ou Vercel. O protótipo existente em `cloudflare-api/` só comprova Flask mínimo/WSGI e **não** representa a API LabHub. O próximo trabalho de código é empacotar e executar a aplicação real no Python Worker, começando pela validação de imports e dependências.