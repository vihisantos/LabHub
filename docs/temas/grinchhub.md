# GrinchHub — tema sazonal de Natal

> Tema sazonal do LabHub para dezembro. Documento criado a partir do código
> (branch `main`, commit `e05314f`) e de prints reais do sistema em produção
> em 06/12/2026, no workspace Anhembi Piracicaba.

## O que é

O **GrinchHub** é o visual de Natal do LabHub: papel de parede de pelo verde
do Grinch em tela cheia, cartões verde-escuros translúcidos e acento verde-limão,
com banners natalinos na página inicial. Ele é um **evento sazonal global
determinado só pelo calendário** — não há botão para ligar ou desligar, nem
flag manual em produção.

| Item | Valor |
|------|-------|
| Evento | `grinchhub` (tabela `seasonal_theme_events`) |
| Chave do tema | `grinch` (`ThemeVariant = ThemePreference \| 'grinch'`) |
| Janela | **1º a 26 de dezembro**, inclusive, em qualquer ano (no dia 27 o Ano Novo assume) |
| Fuso de referência | `America/Sao_Paulo` |
| Acento sazonal | token `grinch` (não faz parte do tipo global `Accent`) |
| Status | Ativo (`enabled: true`) |

## Como resolve

1. O evento vive na tabela `seasonal_theme_events`
   (`supabase/migrations/127_global_seasonal_themes.sql`, seed
   `('grinchhub', 'GrinchHub', 'grinch', 12, 1, 12, 31, TRUE)`), com o mesmo
   evento como padrão em `src/core/theme/seasonalThemeService.ts`
   (`DEFAULT_EVENTS`).
2. `src/core/theme/seasonalResolver.ts` decide se o evento está no calendário
   (`isSeasonalEventInCalendar`, `resolveActiveSeasonalEvent`,
   `resolveActiveSeasonalTheme`). Um tema só entra no calendário depois que
   seus tokens existem (`SeasonalVisualTheme = 'grinch'` é hoje o único
   suportado).
3. `src/core/theme/seasonal.ts` é o fallback de calendário enquanto a
   configuração global ainda não carregou: `isGrinchSeasonActive()` é
   `monthInSaoPaulo(now) === 12` e `effectiveTheme()` devolve `'grinch'` em
   dezembro, qualquer que seja a preferência salva.
4. `src/core/theme/store.ts` aplica o tema efetivo no DOM: classe `grinch` na
   raiz e `data-accent="grinch"`.

A preferência permanente do usuário (`theme_variant`) **não é alterada**
enquanto o GrinchHub está ativo e volta sozinha quando dezembro termina.

## Comportamento durante o evento

- **Nenhuma aparência permanente pode ser escolhida** em dezembro
  (`isThemeSelectable()` / `isAccentSelectable()` retornam `false`).
- Quem tenta trocar vê: “Um evento sazonal está ativo! As aparências
  permanentes voltam quando o evento terminar.”
- A cor de destaque fica bloqueada com: “A cor de destaque está bloqueada
  durante o evento sazonal. Sua preferência original será restaurada quando
  ele terminar.”
- Na tela de aparência (`src/platform/Profile/AppearanceSheet.tsx`), o
  bloqueio aparece como **“CONFISCADO PELO GRINCH”**.

### Preferência pessoal (só admin absoluto)

Existe ainda uma preferência sazonal **pessoal**, só para o admin absoluto:
`profiles.seasonal_theme_preference` (`'grinch' | null`, migration 128).
Ela nunca altera o tema global dos demais usuários. A antiga flag pessoal
`profiles.grinch_theme_enabled` (migration 126) é ignorada pelo código atual.

## Visual — tokens (`src/index.css`, `.grinch`)

Papel de parede: `url('/images/grinchhub/grinch-fur.webp')`, `cover`, fixo,
sobre `#183d20`, com um véu `rgba(9, 31, 13, 0.14)`. As telas principais
(`.bg-surface`) ficam transparentes para o pelo aparecer; os cartões são
translúcidos (`backdrop-filter: saturate(1.08)`), então as fibras aparecem
através deles.

| Token | Valor |
|---|---|
| `--bg-primary` | `#183d20` |
| `--bg-secondary` | `rgba(20, 54, 27, 0.9)` |
| `--bg-card` | `rgba(13, 39, 19, 0.88)` |
| `--bg-module-card` / `--bg-quick-card` | `rgba(34, 75, 31, 0.9)` |
| `--bg-input` | `rgba(8, 29, 14, 0.78)` |
| `--border` | `rgba(183, 225, 116, 0.2)` |
| `--border-focus` / `--accent` / `--accent-strong` / `--color-chart-bar` | `#a3e635` (verde-limão) |
| `--accent-soft` | `rgba(163, 230, 53, 0.18)` |
| `--accent-ring` | `rgba(190, 242, 100, 0.38)` |
| `--on-accent` | `#18320d` |
| `--text-primary` | `#f2ffe8` |
| `--text-secondary` | `#c6e2b5` |
| `--text-muted` | `#a2c28f` |

Detalhes:

- Utilitários azuis existentes (`.bg-blue-500`, `.text-blue-500`,
  `.border-blue-500` e focos) são remapeados para o verde-limão enquanto o
  tema está ativo — é por isso que botões e links azuis ficam verdes.
- `prefers-reduced-motion: reduce` desliga animações e transições no tema.
- O vermelho aparece só na arte dos banners (gorros de Papai Noel, detalhes),
  não nos tokens: o tema é verde sobre verde.

## Banners e arte (`src/platform/Dashboard/homeBanners.ts`)

| Slot | Arquivo (tema `grinch`) |
|---|---|
| Banner principal | `/banners/grinchhub/principal.svg` |
| Banner secundário | `/banners/grinchhub/secundario.svg` |
| Laço de presente no formulário público de chamado | `/banners/grinchhub/laço.svg` (`src/apps/chamados-publico/components/GiftBow.tsx`) |

Textos dos banners (parte da arte, não de código — não aparecem em busca
por texto no repo):

- Principal: “LabHub — Seu Natal está sob nova gerência. Assin: Grinch”,
  com o Grinch e duas crianças de roupa de Papai Noel.
- Secundário: Grinch segurando uma caneca, “CAFÉEEEEEEEEEEEEEE”.

## Prints — produção, 06/12/2026 (mobile)

Capturados em https://lab-hub-pi.vercel.app, logado como Vitor Santos
(Técnico), workspace **Anhembi Piracicaba**. Arquivos em
`docs/temas/grinchhub/prints/`:

| # | Tela | Rota | O que o print mostra |
|---|---|---|---|
| 1 | Dashboard / home | `/` | Fundo de pelo verde em tela cheia; “Boa tarde, Vitor Santos”; banner principal do Grinch; ações rápidas Novo Chamado, Reservas e PC Care; Resumo por Módulo; banner secundário do café; 2 notificações não lidas. |
| 2 | Chamados | `/chamados` | Pelo verde, cartões escuros: 0 Aberto, 0 A caminho, 0 Em atendimento, 0 Em espera, 4 Resolvido, 43 Indeferido, 324 Arquivados; card verde-água “Relatórios”; “Ranking de salas problemáticas”; SLA “Sem atrasos”; satisfação 5.0 (30 avaliações). |
| 3 | ReservaLab | `/reservalab` | **Exceção ao padrão:** fundo verde-escuro sólido, sem o pelo; hero “Gestão inteligente de laboratórios”; Lab 01 e Lab 02, ambos “Nenhuma reserva encontrada”; filtros Todos / Manhã / Tarde / Noite; “Sistema de reservas atualizado ao vivo”. |
| 4 | Estoque | `/stock` | Pelo verde; “Estoque — 0 itens ativos em 0 categorias”; busca; estatísticas todas em 0; categorias em cartões claros (Máquinas, Periféricos, Escritório, Adaptadores, Equipamentos, Cabos, Outros). |
| 5 | PC Care | `/pc-care` | Pelo verde; Total de PCs 0, Limpos 0 (0%), Em andamento 0, Pendentes 0; botões Novo ativo, Relatórios, Checklists, Scanner; estado vazio “Nenhum PC cadastrado ainda — Cadastre PCs pelo app Estoque”. |
| 6 | Perfil | `/` (sheet) | Painel ProfileSheet sobre a home desfocada, com o pelo verde ao redor: foto de capa e avatar, “Vitor Santos”, e-mails `manoel.santana@animaeducacao.com.br` e `vitor.santos@labhub.com`, cartão “NO LABHUB — Anhembi Piracicaba · atual, Piracicaba - SP, Técnico”, botão “Alterar perfil”, PERSONALIZAÇÃO com “Aparência — Temas, cores e personalização”, CONTA com “Push desativado” (botão laranja “Ativar”), “Segurança — Biometria para entrar sem senha”, “Workspace — Anhembi Piracicaba · Piracicaba - SP (Trocar)” e ADMINISTRAÇÃO com “Configurações do Admin”, “Tour” e “Sair da conta”. O painel é translúcido: o conteúdo da home aparece através dele. |
| 7 | Aparência | `/` (sheet) | Painel “Aparência — Personalize o visual do LabHub” sobre o pelo verde e o banner de Natal desfocado. As quatro seções estão bloqueadas por faixas listradas “CONFISCADO PELO GRINCH”: “Aparência padrão”, “Cores de destaque”, “Temas especiais — Escolha um tema permanente para personalizar o LabHub.” e “Temas sazonais — Escolha um tema para usar na sua conta fora da temporada. O calendário global continua automático.” Nenhum tema ou cor foi tocado. |
| 8 | Notificações | `/` (sheet) | Bottom sheet sobre a home desfocada, com o pelo verde e o banner de Natal ao fundo: “Notificações”, “0 não lidas”, botão “Limpar” (não clicado), abas “Por tipo” (ativa, em âmbar) e “Por data”, estado vazio “Nenhuma notificação — Notificações aparecerão aqui”. O painel é translúcido: o conteúdo da home aparece através dele. |

Observações registradas na captura:

- **A tela de login não usa o GrinchHub**: fundo claro, botão azul, sem
  verde, vermelho ou menção ao tema. O tema só aplica depois do login.
- As rotas reais são `/reservalab` e `/stock`. As URLs com hífen
  (`/reserva-lab`) e traduzida (`/estoque`) ficam em branco sem login.
- Recarregar a página limpa a seleção de workspace (“Escolha seu
  workspace”); a navegação dentro do app preserva Anhembi Piracicaba.
- Os prints 1 e 2 foram capturados em viewport estreita (500×873); os
  prints 3–5 em janela larga, mas o app renderiza o conteúdo numa coluna
  central de largura mobile.
- Os prints 6–8 (Perfil, Aparência e Notificações) são painéis/sheets
  translúcidos sobre a home: o conteúdo da home aparece através deles, o
  que é comportamento do próprio painel, não defeito do print.
- Contador de notificações: no início da sessão o sino mostrava 2 não
  lidas, mas às 17:47 o selo já não estava visível na home e o painel
  exibia “0 não lidas”. Nada foi marcado como lido nem limpo durante a
  captura — o motivo da mudança do contador não foi apurado.

## Testes

- `src/core/theme/__tests__/seasonal.test.ts` — janela do GrinchHub, fuso
  `America/Sao_Paulo`, tema efetivo em dezembro para qualquer preferência.
- `src/core/theme/__tests__/seasonalResolver.test.ts` — calendário do evento.
- `src/platform/Dashboard/__tests__/HomeBanner.test.tsx` — banners do tema
  `grinch`.
- `src/platform/Dashboard/__tests__/ModuleStats.test.tsx` — presença do
  bloco `.grinch` no CSS e do `--accent-strong`.
- `src/platform/Profile/__tests__/AppearanceSheet.test.tsx` — bloqueio
  “CONFISCADO PELO GRINCH”.
- `src/core/auth/__tests__/service.test.ts` — a antiga flag pessoal é
  ignorada e a preferência permanente é preservada.

## Como adicionar um novo tema sazonal

1. Criar os tokens em `src/index.css` (classe `.<tema>`, como `.grinch`).
2. Adicionar a chave a `SeasonalVisualTheme` e a
   `SUPPORTED_SEASONAL_THEMES` em `src/core/theme/seasonalResolver.ts`.
3. Inserir a linha do evento em `seasonal_theme_events` (migration) com
   `start_month/start_day/end_month/end_day` e `enabled = true`.
4. Adicionar os banners em `src/platform/Dashboard/homeBanners.ts`.
5. Cobrir com testes de calendário, tema efetivo e aparência, como os do
   GrinchHub acima.

## Referências no código

- `src/core/theme/seasonal.ts`, `seasonalResolver.ts`,
  `seasonalThemeService.ts`, `store.ts`
- `src/core/auth/types.ts` (`ThemeVariant`, `seasonal_theme_preference`)
- `src/index.css` (bloco `.grinch`)
- `src/platform/Dashboard/homeBanners.ts`
- `src/platform/Profile/AppearanceSheet.tsx`
- `supabase/migrations/126_add_grinchhub_theme.sql`,
  `127_global_seasonal_themes.sql`,
  `128_seasonal_personal_preference_and_calendar_only.sql`

## Créditos de arte

- Guirlanda do GrinchHub: folha, bolas de Natal e laço de
  [Vecteezy](https://www.vecteezy.com) (licença gratuita com atribuição),
  compostos no Figma.
