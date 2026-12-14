import type { ReactNode } from 'react'

export function GrinchWreathFrame({ children }: { children: ReactNode }) {
  return (
    <div className="grinch-wreath-frame">
      <div className="grinch-wreath-frame__content">{children}</div>
      <div className="grinch-wreath-frame__ornaments" aria-hidden="true">
        <span className="grinch-wreath-frame__ornament grinch-wreath-frame__ornament--tl" />
        <span className="grinch-wreath-frame__ornament grinch-wreath-frame__ornament--tr" />
        <span className="grinch-wreath-frame__ornament grinch-wreath-frame__ornament--bl" />
        <span className="grinch-wreath-frame__ornament grinch-wreath-frame__ornament--br" />
      </div>
    </div>
  )
}
