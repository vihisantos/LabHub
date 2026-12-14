import type { ReactNode } from 'react'

export function GrinchWreathFrame({ children }: { children: ReactNode }) {
  return (
    <div className="grinch-wreath-frame">
      <div className="grinch-wreath-frame__content">{children}</div>
    </div>
  )
}
