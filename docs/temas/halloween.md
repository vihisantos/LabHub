# Halloween

Tema sazonal da última semana de outubro: laboratório assombrado em
roxo profundo com laranja abóbora, banners com o personagem em clima
de festa fantasiada e morcegos voando quando os efeitos sazonais
estão ligados.

## Ativação

- **Janela automática:** 25 a 31 de outubro, todo ano, no fuso
  `America/Sao_Paulo` (evento `halloween` em `seasonal_theme_events`,
  migration 132).
- Como todo evento sazonal, a ativação é só pelo calendário — não há
  botão para ligar ou desligar.

## Bloqueio

Enquanto o Halloween está ativo, a escolha de aparência e cor de
destaque permanente fica bloqueada para todos, com a mensagem
"DOCES OU TRAVESSURAS". A preferência salva de cada usuário é
preservada e volta sozinha no dia 1º de novembro.

## Visual

- Tokens na classe `.halloween` em `src/index.css`: fundo roxo
  `#150a24`, destaque laranja abóbora `#ff8c1a`, texto creme.
- Papel de parede do laboratório assombrado em
  `public/images/halloween/laboratorio-assombrado.webp`, com os cards
  translúcidos deixando o fundo aparecer.
- Banners da Home em `public/banners/halloween/` (`principal.svg`,
  `secundario.svg` e a variante `coordenador.svg` com o botão
  "Hub do Coordenador", visível só para o Coordenador Multiunidade).
- Efeitos opt-in (morcegos voando) em `SeasonalThemeEffects`, no
  mesmo interruptor dos efeitos sazonais.
