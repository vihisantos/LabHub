import type { CSSProperties } from 'react'

/**
 * Decoração sazonal puramente visual. Os estilos só são ativados pelo
 * ancestral `.grinch`, portanto outros temas permanecem inalterados.
 */
export function GrinchCornerDecorations() {
  return (
    <span className="grinch-corner-decoration" aria-hidden="true">
      <img className="grinch-corner grinch-corner-tl" src="/images/grinchhub/wreath-corner.svg" alt="" />
      <img className="grinch-corner grinch-corner-tr" src="/images/grinchhub/wreath-corner.svg" alt="" />
      <img className="grinch-corner grinch-corner-bl" src="/images/grinchhub/wreath-corner.svg" alt="" />
      <img className="grinch-corner grinch-corner-br" src="/images/grinchhub/wreath-corner.svg" alt="" />
    </span>
  )
}

export function GrinchWreathFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="grinch-wreath-frame">
      <div className="grinch-wreath-frame__content">{children}</div>
    </div>
  )
}
