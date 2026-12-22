# Halloween

Tema visual preparado para a última semana de outubro: laboratório
assombrado em roxo profundo com laranja abóbora, banners com o personagem
em clima de festa fantasiada e morcegos voando quando os efeitos sazonais
estão ligados.

## Ativação

A ativação é automática de **25 a 31 de outubro**, todos os anos, no fuso
`America/Sao_Paulo`, pelo evento `halloween` da tabela
`seasonal_theme_events` (migration 132). Não há botão manual para ligar ou
desligar o evento.

## Preferências durante o evento

- A aparência e a cor de destaque ficam bloqueadas para todos os usuários.
- A preferência permanente do perfil não é sobrescrita e volta a valer em 1º de novembro.
- O visual sazonal e os banners permanecem ativos durante toda a janela.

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
