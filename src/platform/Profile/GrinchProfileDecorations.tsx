import { useEffect, useState } from 'react'
import { Snowflake } from 'lucide-react'

/** Distintivo sazonal aplicado ao avatar somente durante o GrinchHub. */
export function GrinchProfileAvatarBadge() {
  return (
    <span className="grinch-profile-avatar-badge" aria-label="Distintivo especial de Natal" title="Edição especial de Natal">
      <Snowflake size={13} strokeWidth={2.4} aria-hidden="true" />
    </span>
  )
}

/** Escadinha de bolas natalinas com inclinação suave pelo sensor do aparelho. */
export function GrinchProfileBannerOrnaments() {
  const [tilt, setTilt] = useState({ x: 0, y: 0 })

  useEffect(() => {
    if (!document.querySelector('.grinch')) return

    const handleOrientation = (event: DeviceOrientationEvent) => {
      if (event.gamma == null || event.beta == null) return
      setTilt({
        x: Math.max(-10, Math.min(10, event.gamma * 0.22)),
        y: Math.max(-7, Math.min(7, (event.beta - 35) * 0.12)),
      })
    }

    window.addEventListener('deviceorientation', handleOrientation, { passive: true })
    return () => window.removeEventListener('deviceorientation', handleOrientation)
  }, [])

  return (
    <div
      className="grinch-profile-banner-ornaments"
      aria-hidden="true"
      style={{
        '--ornament-tilt-x': `${tilt.x}deg`,
        '--ornament-tilt-y': `${tilt.y}deg`,
      } as React.CSSProperties}
    >
      {Array.from({ length: 7 }, (_, index) => (
        <span key={index} className={`grinch-profile-bauble grinch-profile-bauble--${index + 1}`}>
          <span className="grinch-profile-bauble__cap" />
          <span className="grinch-profile-bauble__shine" />
        </span>
      ))}
    </div>
  )
}
