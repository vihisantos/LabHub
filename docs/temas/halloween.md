# Halloween

Tema visual preparado para a última semana de outubro: laboratório
assombrado em roxo profundo com laranja abóbora, banners com o personagem
em clima de festa fantasiada e morcegos voando quando os efeitos sazonais
estão ligados.

## Ativação

A ativação no calendário global (25 a 31 de outubro, no fuso
`America/Sao_Paulo`) será entregue em uma migration posterior. Até lá,
o evento não deve ser considerado habilitado no banco de dados.

## Visual

- Tokens na classe `.halloween` em `src/index.css`: fundo roxo
  `#150a24`, destaque laranja abóbora `#ff8c1a`, texto creme.
- Papel de parede do laboratório assombrado em
  `public/images/halloween/laboratorio-assombrado.webp`, com os cards
  translúcidos deixando o fundo aparecer.
- Banners da Home em `public/banners/halloween/` (`principal.svg`,
  `secundario.svg` e a variante `coordenador.svg`).
- Efeitos opt-in (morcegos voando) em `SeasonalThemeEffects`, no
  mesmo interruptor dos efeitos sazonais.
