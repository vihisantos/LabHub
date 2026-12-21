# Temas do LabHub

Documentação dos temas visuais do LabHub — o visual padrão e os temas
sazonais. Cada tema tem sua própria página nesta pasta, com tokens, regras
de ativação e prints reais do sistema.

## Temas documentados

| Tema | Página | Status |
|------|--------|--------|
| **GrinchHub** | [`grinchhub.md`](grinchhub.md) | Sazonal, ativo de 1º a 26 de dezembro |
| **Ano Novo** | [`anono.md`](anono.md) | Sazonal, ativo de 27 de dezembro a 10 de janeiro |
| **Halloween** | [`halloween.md`](halloween.md) | Visual preparado; ativação do calendário ficará em etapa posterior |

## Como funciona

Os temas sazonais são eventos globais determinados só pelo calendário
(tabela `seasonal_theme_events`), não há botão para ligar ou desligar.
Enquanto um evento está ativo, a escolha de aparência e cor de destaque
permanente fica bloqueada e a preferência salva do usuário é preservada —
ela volta sozinha quando o evento termina.

Quando um tema sazonal sai de cena, sua página fica aqui como registro, e
a página do tema da vez assume como tema documentado atual.
