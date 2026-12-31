# Auditoria de compatibilidade: API Flask no Cloudflare Workers

**Status:** diagnóstico inicial; nenhuma rota de API foi migrada nesta etapa.

## Decisão executiva

É tecnicamente possível executar Flask em Cloudflare Python Workers: a plataforma fornece um adaptador WSGI ('workers.wsgi.entrypoint(app)'). Isso significa que não precisamos reescrever todas as rotas para JavaScript/TypeScript.

Entretanto, **não é seguro simplesmente apontar o Worker atual para 'api/app.py'**. O backend atual foi empacotado para o runtime Python tradicional da Vercel e tem dependências, imports e comportamentos de filesystem/ambiente que precisam ser adaptados e testados. O Preview não deve deixar de depender da Vercel antes que a API Cloudflare passe nos testes e use exclusivamente recursos de staging.

## Evidências encontradas no código

### 1. O Flask é compartilhado, mas o entrypoint ainda depende do ReservaLab

- 'api/app.py' altera 'sys.path' para importar 'src/apps/reservalab/api/app.py'.
- O módulo legado importa 'api.core.application.create_app' e vários módulos auxiliares usando caminhos Python locais.
- O arquivo central também importa stores, autenticação, RBAC, notificações, módulos administrativos, Chamados, TV e outros módulos.
- Essa organização pode ser empacotada, mas precisa de um layout/import path explícito para o pacote Python do Worker. O ajuste de 'sys.path' não deve ser tratado como solução de empacotamento.

**Ação necessária:** consolidar um entrypoint Python de Preview que importe o app central sem depender do diretório legado como diretório de execução; eliminar dependências circulares/implícitas e testar os imports em build limpo.

### 2. Dependências declaradas

O 'requirements.txt' atual declara:

- 'flask'
- 'flask-cors'
- 'openpyxl'
- 'python-dotenv'
- 'python-jose[cryptography]'
- 'requests'
- 'pywebpush'
- 'qstash==3.4.0'
- 'upstash-workflow==2.0.0'

Há ainda importação condicional de 'httpx' e SDKs de QStash em caminhos de notificação.

Cloudflare Python Workers suporta pacotes Python puros e wheels Pyodide/PyEmscripten compatíveis. A existência do pacote no PyPI, isoladamente, não comprova que a wheel e todas as dependências nativas sejam compatíveis. Em especial, precisam de prova prática 'cryptography'/JWT, 'pywebpush', SDKs QStash/HTTP e o caminho de planilhas 'openpyxl'.

**Ação necessária:** adicionar dependências ao 'pyproject.toml' com PyWrangler, gerar/instalar o ambiente e executar testes de importação e testes unitários de cada integração. Não remover dependências do runtime Vercel de produção nesta PR.

### 3. Rede e chamadas externas

O código usa 'requests' em stores que acessam Supabase/PostgREST e Upstash. O backend também usa QStash, Cloudinary e serviços externos.

Python Workers têm suporte a sockets TCP através da API de sockets da plataforma, mas operações de baixo nível e bibliotecas com requisitos nativos podem divergir do CPython tradicional. Chamadas síncronas também precisam ser avaliadas em concorrência.

**Ação necessária:** validar cada cliente no runtime real do Worker. Onde houver incompatibilidade, preferir 'fetch'/integrações suportadas ou um cliente Python compatível; não assumir que 'requests' funciona integralmente apenas porque instala.

### 4. Filesystem e arquivos temporários

O código legado de ReservaLab usa 'Path.resolve()', 'tempfile.NamedTemporaryFile', 'os.replace', leitura/escrita de cache JSON e caminhos relativos ao diretório do módulo. O entrypoint também tem lógica para '/tmp' quando 'VERCEL' está definido.

O filesystem de um Worker não deve ser presumido equivalente ao filesystem persistente de uma função Python Vercel.

**Ação necessária:** localizar todos os usos de filesystem por rota e classificá-los: dados temporários/cache devem ser substituídos por cache/armazenamento apropriado ou desativados em Preview; arquivos de entrada/saída precisam de testes de APIs compatíveis; planilhas ficam fora do caminho crítico do Preview até validar leitura e origem.

### 5. Acoplamento à Vercel em notificações e tarefas

'src/apps/reservalab/api/notification_tick.py' contém dependências explícitas de 'VERCEL_ENV', 'VERCEL_URL', 'VERCEL_AUTOMATION_BYPASS_SECRET' e URLs 'lab-hub-pi.vercel.app'. O tick de produção e a limpeza de fotos têm destinos fixos de produção; o staging depende de uma combinação de variáveis Vercel e validações de Supabase.

Isso é um bloqueador de segurança para executar tarefas de notificação no Preview Cloudflare sem uma camada de ambiente própria. Não se deve simplesmente definir 'VERCEL_ENV=production' nem reaproveitar destinos/segredos de produção.

**Ação necessária:** introduzir configuração explícita por ambiente para API base URL, cron/tick e jobs. Por padrão, Preview deve desabilitar produtores, QStash e limpeza de fotos; habilitar somente após validar destino de staging, assinatura e isolamento.

### 6. Containers como alternativa

Cloudflare Containers pode executar aplicações Linux existentes e é uma opção para preservar o runtime Flask tradicional. Porém, a documentação atual informa que Worker Previews não suportam Containers gerenciados por Durable Objects. Isso impede tratar Containers como uma substituição transparente para o modelo de Preview por branch que esta PR está preparando. Além disso, Containers estão disponíveis no Workers Paid plan.

**Decisão:** não escolher Containers como solução automática para esta PR. Reavaliar somente se Python Workers não suportar alguma dependência essencial e se aceitarmos um modelo de staging separado dos previews por branch.

## Caminho de migração proposto

1. **Empacotamento:** criar um entrypoint Python dedicado a Cloudflare, adicionar 'pyproject.toml'/PyWrangler e validar os imports do app central.
2. **Compatibilidade:** testar dependências, rede, JWT, Supabase, Upstash, QStash, Cloudinary, planilhas e filesystem no runtime Python Workers.
3. **Isolamento:** configurar bindings/secrets de Preview apontando exclusivamente para Supabase e Upstash de staging. Desativar cron, QStash producers e jobs destrutivos no Preview por padrão.
4. **Smoke tests:** validar '/api/health', autenticação, RBAC, leitura e escrita controlada em staging, uploads e rotas representativas dos módulos.
5. **Corte do Preview:** só depois de tudo passar, remover o proxy para Vercel do Worker Preview. Vercel permanece inalterada para produção.
6. **Revisão de produção:** qualquer migração do backend de produção fica fora desta PR e exige plano/autorizações separados.

## Critérios para declarar a Vercel removida do Preview

- [ ] Build Python Worker reproduzível em CI.
- [ ] Testes de importação de todos os módulos centrais.
- [ ] Testes de compatibilidade das dependências críticas.
- [ ] API de Preview usa somente Supabase/Upstash de staging.
- [ ] Notificações e jobs desabilitados por padrão; nenhum destino de produção alcançável.
- [ ] Smoke tests de autenticação, RBAC e módulos críticos aprovados.
- [ ] Worker atende '/api/*' sem proxy ou fallback para qualquer domínio Vercel.
- [ ] Vercel de produção não foi alterada.

## Referências oficiais

- Flask em Python Workers: https://developers.cloudflare.com/workers/languages/python/packages/flask/
- Python Workers e pacotes: https://developers.cloudflare.com/workers/languages/python/packages/
- Python Workers: https://developers.cloudflare.com/workers/languages/python/
- Containers e limitações de Preview: https://developers.cloudflare.com/containers/guides/deploy/