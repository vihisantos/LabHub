# Ano Novo

Identidade sazonal da virada do ano em dourado, com banners dos personagens
de taça na mão e fagulhas douradas subindo quando os efeitos estão ligados.
O fundo permanece sólido e respeita a aparência escolhida pelo usuário.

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

- Todos os usuários podem alternar entre Escuro, Sutil e Claro normalmente.
- A cor de destaque permanente fica bloqueada; o dourado #f5c451 é aplicado sem sobrescrever a preferência salva.
- Os banners de Ano Novo (principal, secundário e variante do Coordenador) permanecem ativos para todos, independentemente da aparência escolhida.
- O fundo usa a cor sólida da aparência selecionada. O wallpaper de céu não é aplicado.
- Em 11 de janeiro, os banners voltam a acompanhar a aparência escolhida e o destaque original é restaurado.

## Visual

- Tokens na classe `.anono` em `src/index.css`: fundo azul-marinho
  `#0a1024`, destaque dourado `#f5c451`, texto creme.
- Papel de parede do céu da virada em
  `public/images/anono/ceu-ano-novo.webp`, com os cards translúcidos
  deixando o céu aparecer.
- Banners da Home em `public/banners/anono/` (`principal.svg`,
  `secundario.svg` e a variante `coordenador.svg` com o botão
  "Hub do Coordenador", visível só para o Coordenador Multiunidade).
- Efeitos opt-in (fagulhas douradas subindo) em
  `SeasonalThemeEffects`, no mesmo interruptor dos efeitos sazonais.
