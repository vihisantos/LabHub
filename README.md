<p align="center">
  <img src="public/logo-192.png" alt="LabHub Logo" width="100" />
</p>

<h1 align="center">LabHub</h1>

<p align="center">
  <strong>Plataforma modular para a operação dos laboratórios de informática</strong>
</p>

<p align="center">
  <a href="https://labhub.capybaraholding.com.br">
    <img src="https://img.shields.io/badge/Acessar-Aplica%C3%A7%C3%A3o-10b981?style=for-the-badge&logo=vercel&logoColor=white" alt="Acessar aplicação" />
  </a>
  <a href="https://github.com/vihisantos/LabHub/actions/runs/53013343107">
    <img src="https://img.shields.io/badge/TV%20Desktop-Baixar%20para%20Windows-2F6BFF?style=for-the-badge&logo=windows&logoColor=white" alt="Baixar LabHub TV Desktop para Windows" />
  </a>
  <img src="https://img.shields.io/github/actions/workflow/status/vihisantos/LabHub/ci.yml?branch=main&style=for-the-badge&label=CI&logo=githubactions&logoColor=white" alt="CI" />
  <img src="https://img.shields.io/badge/version-2.3.0-blue?style=for-the-badge" alt="Versão 2.3.0" />
  <img src="https://img.shields.io/badge/license-All%20rights%20reserved-purple?style=for-the-badge" alt="Licença" />
</p>

---

<p align="center">
  Uma plataforma web (PWA) para inventário, estoque, reservas, patrimônio e chamados, acompanhada pelo LabHub TV Desktop para murais institucionais em Windows.
</p>

## Índice

- [Sobre o LabHub](#sobre-o-labhub)
- [Demonstração](#demonstração)
- [Aplicações](#aplicações)
- [LabHub TV Desktop para Windows](#labhub-tv-desktop-windows)
- [Plataforma](#plataforma)
- [Arquitetura](#arquitetura)
- [Stack](#stack)
- [Segurança e isolamento](#segurança-e-isolamento)
- [Qualidade e automação](#qualidade-e-automação)
- [Documentação](#documentação)
- [Desenvolvimento](#desenvolvimento)
- [Licença](#licença)

## Sobre o LabHub

Equipes de TI de laboratórios universitários convivem com ferramentas fragmentadas: planilhas para reservas, checklists em papel, sistemas separados para estoque e para chamados. O resultado é dado espalhado, coordenação manual e pouca visibilidade da operação.

O LabHub reúne toda essa operação em uma plataforma única, modular e **offline-first**, pensada para o dia a dia de campi com múltiplas unidades.

**Princípios da plataforma**

- **Modular** — cada aplicação tem rotas, serviços e tema próprios, carregados sob demanda.
- **Offline-first** — o `localStorage` é a fonte de verdade; o Supabase sincroniza em segundo plano.
- **Isolado por workspace** — todo dado é escopado por campus/unidade, com RLS e RBAC.
- **Progressivo** — PWA instalável em celular, tablet e desktop; murais de TV usam um aplicativo Windows independente.
- **Multi-tenant** — uma pessoa pode participar de vários workspaces com cargos diferentes.

## Demonstração

**1. Chamados em uso** — abertura pública, acompanhamento e painel de TI.

<p align="center">
  <img src="docs/assets/gifs/chamados-demo.gif" alt="Demonstração do aplicativo Chamados em uso" width="600" />
</p>

**2. Deixa que a gente resolve** — a plataforma cuidando da operação dos laboratórios.

<p align="center">
  <img src="docs/assets/gifs/deixa-que-a-gente-resolve.gif" alt="LabHub — deixa que a gente resolve" width="520" />
</p>

## Aplicações

| Aplicação | Rota | O que faz |
|-----------|------|-----------|
| **Chamados** | `/chamados` · `/chamados/meus` · `/chamados-publico` | Abertura pública e gestão de chamados técnicos, com SLA, push e avaliação |
| **PC Care** | `/pc-care` | Inventário, limpeza e manutenção preventiva de computadores |
| **Estoque** | `/stock` | Materiais, movimentações, kits e inventário cíclico |
| **ReservaLab** | `/reservalab` | Reservas de laboratório e tablets, com dashboard e lembretes |
| **LabHub TV Desktop** | Aplicativo Windows (Tauri 2) | Murais institucionais com mídia local sincronizada pelo Google Drive e ativação USB |
| **Patrimônio** | `/patrimonio` | Acervo institucional de TI com custódia e histórico de movimentações |

Cada aplicação é habilitada por workspace e respeita o cargo do usuário. A documentação detalhada de cada uma está em [`docs/apps/`](docs/apps/README.md).

### Chamados

> Chamados técnicos e ordens de serviço para os laboratórios de informática.  
> **Cor:** âmbar · **Código:** `src/apps/chamados`, `src/apps/chamados-publico`, `src/apps/chamados-dashboard`

O Chamados conecta professores que relatam problemas aos técnicos que os resolvem, acompanhando todo o ciclo de vida da solicitação e monitorando prazos de SLA.

- **Abertura pública** — formulário por QR Code ou link, sem exigir login do professor; foto opcional via Cloudinary (até 600 KB).
- **Painel de TI** — fila com filtros por status, prioridade, campus e responsável, atribuição, comentários e operações em lote.
- **SLA** — prazos de resposta e resolução por prioridade, com estados de **em espera** e **indeferimento** sempre motivados.
- **Meus Chamados** — área autenticada do solicitante, com os chamados que ele abriu.
- **Acompanhamento e avaliação** — consulta pública pelo link, atualizações em tempo real e avaliação de 1 a 5 estrelas.
- **Notificações push** — avisos de novo chamado e de mudança de status.
- **Relatórios** — exportação em CSV, XLSX e PDF, com agregação por técnico.

Fluxo de atendimento:

```mermaid
flowchart LR
    A["Abertura pública"] --> B["Triagem e atribuição"]
    B --> C["Em atendimento"]
    C --> D["Em espera"]
    D --> C
    C --> E["Resolvido"]
    B --> F["Indeferido"]
    C --> F
    E --> G["Avaliação do solicitante"]
```

**Dados:** API Flask (`/api/chamados*`), Supabase e Supabase Realtime. As fotos ficam no Cloudinary. A aplicação não importa código de outras aplicações.

[Documentação do Chamados →](docs/apps/chamados/README.md)

### PC Care

> Inventário, limpeza e manutenção de computadores.  
> **Cor:** violeta · **Rota:** `/pc-care` · **Código:** `src/apps/pcare`

O PC Care acompanha o ciclo de vida completo das máquinas dos laboratórios, do inventário à manutenção preventiva.

- **Inventário de PCs** — especificações de hardware e software, configuração, fotos e localização por máquina.
- **Controle de peças** — vínculo entre peças e computadores, com histórico de substituições.
- **Checklists** — templates configuráveis e registro de execução de limpeza e restauração.
- **Manutenção preventiva** — agendamento, calendário e acompanhamento de conclusão.
- **QR Codes** — geração para impressão e leitura pela câmera.
- **Relatórios e operações em lote** — exportação em CSV, XLSX e PDF, com gráficos.
- **Consolidado de estoque por laboratório**.

**Dados:** `localStorage` com sincronização para o Supabase, no schema `pcare`.

[Documentação do PC Care →](docs/apps/pc-care/README.md)

### Estoque

> Materiais e suprimentos dos laboratórios de informática.  
> **Cor:** esmeralda · **Rota:** `/stock` (alias `/general-stock`) · **Código:** `src/apps/stock`

O Estoque controla níveis de inventário, movimentações, kits e contagens cíclicas de cabos, adaptadores, periféricos, material de escritório e peças.

- **Seções de material** com subcategorias.
- **Movimentações** — entrada, saída, empréstimo, devolução e transferência, com histórico por item.
- **Kits** — agrupamento de itens com checklist de conferência e status de completude.
- **Inventário cíclico** — contagens periódicas com comparação contra o sistema e destaque de divergências.
- **Entrada e saída rápida** — fluxo simplificado de movimentação.
- **Manutenção preventiva** — agendamento para equipamentos.
- **QR Codes** — geração para impressão, incluindo etiquetas, e leitura pela câmera.
- **Integração com o Patrimônio** — equipamentos compartilham o Registro Global de Ativos.

**Dados:** `localStorage` com sincronização para o Supabase, no schema `stock`.

[Documentação do Estoque →](docs/apps/stock/README.md)

### ReservaLab

> Gestão de reservas de laboratórios e de tablets.  
> **Cor:** índigo · **Rota:** `/reservalab` · **Código:** `src/apps/reservalab`

O ReservaLab reúne a ocupação dos laboratórios e o empréstimo de tablets em um calendário único. As reservas de laboratório são gerenciadas no Supabase, isoladas por workspace e protegidas por RLS; as de tablet mantêm fluxo e persistência próprios.

- **Reservas de laboratório** — visualização por dia e por semana.
- **Reservas de tablet** — CRUD completo, com modal de cadastro e erros em linha.
- **Dashboard de ocupação** — totais, média diária e taxa de ocupação.
- **Notificações push** — lembretes configuráveis antes do início da reserva (padrão de 30 minutos).
- **Agenda de laboratórios** — Lab 1 e Lab 2, com reservas individuais ou conjuntas por workspace.
- **Limpeza automática** — remoção de reservas de tablet canceladas há mais de 30 dias.

**Dados:** Supabase PostgreSQL (reservas de laboratório, tablets, inscrições, notificações e lembretes), API Flask compartilhada do Core e Upstash Redis opcional para operações distribuídas legadas. O ReservaLab consome o runtime Flask compartilhado; o Core é responsável pelas rotas gerais `/api/*`.

[Documentação do ReservaLab →](docs/apps/reservalab/README.md)

### LabHub TV Desktop (Windows)

> Player institucional independente para TVs dos laboratórios.  
> **Tecnologia:** Tauri 2 · React · Rust · NSIS · **Código:** `src/tv-desktop/`, `src-tauri/`

O **LabHub TV** agora é um aplicativo Windows separado do PWA: a antiga rota `/tv`, os pedidos de música e o painel web de administração da TV foram retirados. O player executa a programação institucional diretamente de arquivos sincronizados no computador, sem login Supabase nem acesso aos Chamados no Desktop.

- **Programação acadêmica** — cursos e conteúdos embaralhados sem reposição, com vinheta antes de cada conteúdo.
- **Conteúdos fixos e informativos** — alternância com conteúdos acadêmicos; slides de horário e clima.
- **Google Drive para computador** — leitura da pasta local sincronizada, retomada da programação e recuperação de falhas.
- **Ativação por pendrive USB autorizado** — validação local, armazenamento protegido no Windows e reativação quando necessária.
- **Instalador Windows** — pacote NSIS personalizado com a identidade **LabHub TV · by Vihisantos** e autostart configurável.

**[⬇️ Baixar build assinado de teste do LabHub TV 2.5.0 (ZIP)](https://github.com/vihisantos/LabHub/actions/runs/53013343107)**

- **Arquivo:** `LabHub-TV-2.5.0-x64-setup.exe` (26,5 MB).
- **Release:** [`tv-v2.5.0-rc.1` — pré-lançamento](https://github.com/vihisantos/LabHub/releases/tag/tv-v2.5.0-rc.1).
- **SHA-256:** `e1e5e34641074f6a1c536f8c97696be9bf9b893a8801ca25f700ffd031f9456c`.

O link abre a execução do build assinado no GitHub Actions. Na seção **Artifacts**, baixe `labhub-tv-signed-release` e extraia o ZIP para obter o instalador `.exe` e os arquivos de atualização assinada. Este artefato de teste fica disponível por 14 dias. Para reconstruir o instalador, utilize o [workflow manual de build assinado](https://github.com/vihisantos/LabHub/actions/workflows/desktop-signed-release.yml).

> **Atenção:** este pacote é um build assinado de teste gerado após o merge da PR #631. Instale o `.exe` manualmente para homologação; o atualizador só conseguirá buscar uma atualização quando a Release estável `tv-v2.5.0` for publicada com o instalador e o manifesto `latest.json` correspondentes. O artefato temporário do Actions expira em 14 dias. Para ativar o LabHub TV, é necessário um pendrive USB autorizado. Os instaladores Electron antigos não correspondem a esta versão.

### Patrimônio

> Acervo institucional de bens de TI, com custódia e histórico auditável.  
> **Rota:** `/patrimonio` · **Código:** `src/apps/patrimonio`, `src/core/patrimonio`

O Patrimônio registra os bens de TI da unidade, quem é responsável por cada um e onde estão. A custódia só muda por movimentação registrada — nunca por edição direta do ativo.

- **Acervo de bens** — busca, filtros por status, condição e local, com paginação.
- **Cadastro e edição** — nome, tipo de equipamento, tombo, número de série, fabricante, modelo, condição física e notas.
- **Locais e responsáveis** — diretórios por unidade; o responsável é institucional e não exige conta no LabHub.
- **Movimentações** — transferência, troca de responsável, empréstimo, devolução, manutenção, baixa, inventário e correção.
- **Histórico append-only** — cada movimento é imutável e fica vinculado ao bem.
- **Custódia atômica** — local, responsável e status mudam apenas via `asset_movements`; a trigger do banco aplica o efeito na mesma transação.
- **Status e condição independentes** — “danificado” é condição física, não um status de custódia.

```mermaid
flowchart LR
    A["Bem cadastrado"] --> B["Movimentação<br/>transferência · responsável · empréstimo · devolução · manutenção · baixa · inventário · correção"]
    B --> C[("asset_movements<br/>append-only")]
    C --> D["Trigger aplica a custódia<br/>na mesma transação"]
    D --> E["Bem atualizado<br/>local · responsável · status"]
```

**Dados:** leitura e escrita diretas no Supabase, sempre frescas e escopadas por workspace via RLS. O módulo fica **fora** do motor de sincronização local-first.

[Camada de dados do Patrimônio →](docs/patrimonio/data-layer.md)

## Plataforma

Recursos compartilhados por todas as aplicações:

| Recurso | O que oferece |
|---------|---------------|
| **Dashboard** | Métricas e atividade da plataforma |
| **Administração** | Usuários, workspaces, permissões, regras de notificação, backups e solicitações |
| **Liderança e coordenação** | Áreas próprias para líderes de equipe e coordenação |
| **Onboarding** | Tour guiado com destaque individual dos módulos permitidos |
| **Notificações** | Central de notificações e Web Push (VAPID) |
| **Busca** | Paleta de comandos para navegação rápida |
| **Temas** | Claro, escuro e dim, aplicados também aos sub-apps |
| **Novidades** | Changelog integrado à plataforma |

## Arquitetura

O LabHub reúne um PWA React (com autenticação, autorização, workspaces, sincronização e notificações) e um player Windows independente para a TV institucional. O Desktop usa ativação USB e arquivos locais sincronizados pelo Google Drive; a reprodução não depende das rotas do PWA.

```mermaid
flowchart LR
    subgraph PLAT["Plataforma"]
        AUTH["Autenticação e aprovação"]
        RBAC["Autorização (RBAC 2.0)"]
        WS["Workspaces e memberships"]
        SYNC["Engine de sincronização"]
        NOTIF["Notificações"]
    end

    subgraph APPS["Aplicações"]
        CH["Chamados"]
        PC["PC Care"]
        ST["Estoque"]
        RL["ReservaLab"]
        PT["Patrimônio"]
    end

    subgraph SVC["Serviços"]
        SB[("Supabase<br/>PostgreSQL + RLS")]
        FL["API Flask"]
        RD[("Upstash Redis")]
        CLD[("Cloudinary")]
    end

    PLAT --> APPS
    CH --> FL
    CH --> CLD
    RL --> FL
    PC --> SYNC
    ST --> SYNC
    SYNC --> SB
    PT --> SB
    FL --> SB
    FL --> RD
    NOTIF --> RD

    subgraph TVDESKTOP["TV institucional — Windows"]
        USBAUTH["Pendrive USB autorizado"]
        TVPLAYER["LabHub TV — Tauri 2"]
        GDLOCAL["Google Drive local sincronizado"]
        USBAUTH --> TVPLAYER
        GDLOCAL --> TVPLAYER
    end
```

### Padrões de fluxo de dados

| Padrão | Aplicações | Caminho |
|--------|------------|---------|
| **Local-first com sincronização** | PC Care, Estoque | Interface → serviço → `localStorage` → engine de sync → Supabase |
| **Mediado pela API** | Chamados e operações públicas do ReservaLab | Interface → API Flask compartilhada → Supabase |
| **Acesso remoto direto** | Tablets do ReservaLab, Patrimônio | Interface → cliente Supabase → RLS |
| **Reservas de laboratório** | ReservaLab | Interface → Supabase PostgreSQL → RLS por workspace |
| **Mídia institucional local** | LabHub TV Desktop | Google Drive para computador → pasta sincronizada → player Tauri 2 |

### Sincronização offline-first

```mermaid
sequenceDiagram
    autonumber
    participant U as Usuário
    participant UI as Interface
    participant LS as localStorage
    participant SY as Engine de sync
    participant SB as Supabase

    U->>UI: Edita um item
    UI->>LS: Grava localmente (fonte de verdade)
    LS->>SY: Marca a coleção como dirty
    SY->>SB: Envia alterações pendentes
    SB-->>SY: Confirma a gravação
    SY->>LS: Limpa o estado dirty
    Note over U,SB: Sem internet, a operação continua local e sincroniza quando a conexão voltar.
```

### Decisões de projeto

- **`localStorage` como fonte de verdade** — API simples, acesso síncrono e volume suficiente para o escopo.
- **Flask para Chamados e integrações** — permite validações no servidor, push e acesso a fontes externas.
- **RLS no Patrimônio e nos dados compartilhados** — isolamento por workspace garantido pelo banco.
- **Carregamento sob demanda** — cada aplicação é um chunk separado, carregado quando necessário.

## Stack

<table>
  <tr>
    <td><strong>Frontend</strong></td>
    <td>React 19 · TypeScript · Vite · Tailwind CSS v4 · Radix UI</td>
  </tr>
  <tr>
    <td><strong>Dados</strong></td>
    <td>localStorage (offline-first) · Supabase PostgreSQL · IndexedDB</td>
  </tr>
  <tr>
    <td><strong>Backend</strong></td>
    <td>Flask (Python) · Vercel Serverless · Supabase PostgreSQL (Upstash Redis opcional, apenas cache legado)</td>
  </tr>
  <tr>
    <td><strong>TV Desktop</strong></td>
    <td>Tauri 2 · Rust · WebView2 · NSIS · Google Drive local · ativação USB</td>
  </tr>
  <tr>
    <td><strong>Realtime</strong></td>
    <td>Supabase Realtime (WebSocket) · Web Push (VAPID)</td>
  </tr>
  <tr>
    <td><strong>Qualidade</strong></td>
    <td>Vitest · Testing Library · oxlint · GitHub Actions</td>
  </tr>
  <tr>
    <td><strong>Deploy</strong></td>
    <td>Vercel (automático em push para <code>main</code>)</td>
  </tr>
</table>

## Segurança e isolamento

O acesso é resolvido em camadas: a autenticação identifica a pessoa, a membership define a unidade ativa, o cargo determina as Actions permitidas e o banco aplica RLS sobre cada workspace.

```mermaid
flowchart LR
    U["Usuário autenticado"] --> M["Membership ativa<br/>no workspace"]
    M --> R["Cargo / roles"]
    R --> ACT["Actions do catálogo RBAC"]
    ACT --> MOD["Módulos e telas visíveis"]
    ACT --> RLS["Políticas RLS no banco"]
    MOD --> UI["Interface"]
    RLS --> DATA["Dados isolados por unidade"]
```

- **RBAC 2.0** — permissões declaradas como Actions e agrupadas por cargo.
- **RLS** — o banco é a última linha de defesa; nenhuma permissão é reimplementada no cliente.
- **Workspaces** — todo dado é escopado por unidade, com módulos habilitados por campus.
- **Aprovação de acesso** — novos usuários passam pelo fluxo de aprovação antes de entrar.
- **Sessão e JWT** — operações sensíveis usam o token da sessão, nunca `service_role`.
- **Sem cópia entre unidades** — consultas e escritas exigem workspace ativo (fail-closed).

Detalhes em [Autenticação](docs/platform/security/authentication.md), [Autorização](docs/platform/security/authorization.md) e [RBAC 2.0](docs/platform/rbac/README.md).

## Qualidade e automação

| Comando | O que faz |
|---------|-----------|
| `npm run dev` | Inicia o frontend em modo de desenvolvimento |
| `npm run dev:api` | Inicia a API Flask localmente |
| `npm run test:run` | Executa a suíte de testes uma vez |
| `npm run test:coverage` | Gera cobertura de testes |
| `npm run lint` | Analisa o código com oxlint |
| `npm run build` | Checagem de tipos e build de produção |
| `npm run preview` | Pré-visualiza o build de produção |
| `npm run analyze` | Analisa o tamanho do bundle |
| `npm run release` | Gera versão e changelog com standard-version |

O CI roda em GitHub Actions a cada push e pull request para `main`.

## Documentação

A documentação completa fica em [`docs/`](docs/README.md):

| Seção | Conteúdo |
|-------|----------|
| [Plataforma](docs/platform/README.md) | Arquitetura, conceitos, segurança, RBAC e decisões |
| [Aplicações](docs/apps/README.md) | Documentação por aplicação |
| [Patrimônio](docs/patrimonio/data-layer.md) | Camada de dados e auditoria do acervo |
| [Guias](docs/guides/README.md) | Setup, desenvolvimento, testes e migrações |
| [Referência](docs/reference/README.md) | API, banco de dados, eventos, tipos e configuração |
| [Auditorias](docs/audits/README.md) | Análises e validações datadas |
| [Operações](docs/operations/deployment.md) | Deploy, monitoramento e recuperação |

## Desenvolvimento

O código-fonte está disponível neste repositório. Instalações e ativações do LabHub TV são controladas separadamente por pendrive autorizado.

**Pré-requisitos:** Node.js 20.19+ (ou 22.12+), npm e Python 3.10+ para a API Flask.

```bash
# Instalar dependências
npm install

# Configurar variáveis de ambiente
# Copie .env.example para .env e preencha as credenciais do Supabase
Copy-Item .env.example .env

# Iniciar o frontend
npm run dev

# Em outro terminal, iniciar a API Flask
npm run dev:api
```

Consulte o [Guia de setup](docs/guides/setup.md) para a configuração completa do ambiente e das variáveis.

## Licença

Proprietária — todos os direitos reservados. Consulte [LICENSE](LICENSE).

---

<p align="center">
  <sub>Desenvolvido com dedicação para laboratórios de informática universitários.</sub>
</p>
