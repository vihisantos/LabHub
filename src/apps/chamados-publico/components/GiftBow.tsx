import './GiftBow.css'

interface GiftBowProps {
  /** Classes extras para posicionar o laço em contextos diferentes. */
  className?: string
}

/**
 * Caminho do laço oficial do GrinchHub.
 *
 * O asset fica em `public/` e tem acento no nome. `encodeURI` garante que o
 * navegador peça a URL percent-encoded (`la%C3%A7o.svg`), que é resolvida
 * corretamente tanto pelo dev server quanto pelo build de produção.
 */
const BOW_SRC = encodeURI('/banners/grinchhub/laço.svg')

/**
 * Laço de fita usado como detalhe natalino nos botões selecionáveis do
 * formulário público de abertura de chamados.
 *
 * É puramente decorativo: `aria-hidden`, sem foco e com `pointer-events: none`,
 * para nunca alterar o nome acessível nem bloquear o clique do botão.
 */
export function GiftBow({ className = '' }: GiftBowProps) {
  return (
    <span className={`gift-bow ${className}`.trim()} aria-hidden="true" data-testid="gift-bow">
      <img src={BOW_SRC} alt="" draggable={false} decoding="async" />
    </span>
  )
}
