# Ano Novo

Identidade sazonal da virada do ano em dourado, com banners dos personagens
de taça na mão e fagulhas douradas subindo quando os efeitos estão ligados.
O fundo e a identidade dourada ficam fixos durante o evento; a aparência
pessoal é preservada e restaurada ao fim da temporada.

## Ativação

- **Janela automática:** 27 de dezembro a 10 de janeiro, todo ano,
  no fuso `America/Sao_Paulo` (evento `anono` em
  `seasonal_theme_events`, migration 131). A preferência pessoal do admin
  absoluto mora em `profiles.seasonal_theme_preference_v2` (migration 131,
  expansão incremental: a coluna legada da 128 ficou intacta).
- O GrinchHub entrega a vez no dia 27: ele fica ativo de 1º a 26 de
  dezembro e o Ano Novo assume até 10 de janeiro.
- Como todo evento sazonal, a ativação é só pelo calendário — não há
  botão para ligar ou desligar.

## Preferências durante o evento

- A aparência fica bloqueada durante o evento para todos os usuários; o visual dourado aprovado no preview permanece fixo.
- A cor de destaque permanente fica bloqueada; o dourado #f5c451 é aplicado sem sobrescrever a preferência salva.
- Os banners de Ano Novo (principal, secundário e variante do Coordenador) permanecem ativos para todos, independentemente da aparência escolhida.
- O fundo permanece sólido, sem wallpaper de céu.
- Em 11 de janeiro, os banners voltam a acompanhar a aparência escolhida e o destaque original é restaurado.

## Visual

- Paleta dourada `#f5c451` para o destaque sazonal.
- Não há wallpaper de Ano Novo: o fundo permanece sólido e mantém a identidade dourada do evento.
- Banners da Home em `public/banners/anono/` (`principal.svg`,
  `secundario.svg` e a variante `coordenador.svg` com o botão
  "Hub do Coordenador", visível só para o Coordenador Multiunidade).
- Efeitos opt-in (fagulhas douradas subindo) em
  `SeasonalThemeEffects`, no mesmo interruptor dos efeitos sazonais.
