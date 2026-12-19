import { useEffect, useState } from 'react'
import { useTheme } from '../../lib/ThemeContext'

const STORAGE_KEY = 'labhub:seasonal-effects-enabled'
const SNOW = Array.from({ length: 28 }, (_, index) => ({
  id: index,
  left: (index * 37.7) % 100,
  delay: -((index * 1.91) % 22),
  duration: 14 + ((index * 1.37) % 13),
  size: 3 + ((index * 11) % 7),
  opacity: 0.28 + ((index * 17) % 43) / 100,
  drift: ((index * 19) % 61) - 30,
}))

function readPreference() {
  try { return window.localStorage.getItem(STORAGE_KEY) === 'true' } catch { return false }
}

/** Decorative effects are opt-in and stored locally; they never call the API. */
export function SeasonalThemeEffects() {
  const { theme } = useTheme()
  const [enabled, setEnabled] = useState(readPreference)

  useEffect(() => {
    const sync = () => setEnabled(readPreference())
    const onCustomChange = (event: Event) => {
      const value = (event as CustomEvent<boolean>).detail
      setEnabled(typeof value === 'boolean' ? value : readPreference())
    }
    window.addEventListener('storage', sync)
    window.addEventListener('labhub:seasonal-effects-change', onCustomChange)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('labhub:seasonal-effects-change', onCustomChange)
    }
  }, [])

  if (!enabled || theme !== 'grinch') return null

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[60] overflow-hidden">
      <style>{`
        @keyframes labhub-seasonal-snowfall {
          0% { transform: translate3d(0, -12vh, 0); }
          50% { transform: translate3d(var(--snow-drift), 48vh, 0); }
          100% { transform: translate3d(calc(var(--snow-drift) * -0.45), 112vh, 0); }
        }
        .labhub-seasonal-snowflake {
          border-radius: 9999px;
          background: rgba(255, 255, 255, 0.96);
          filter: blur(2px);
          box-shadow: 0 0 7px rgba(255, 255, 255, 0.55);
          will-change: transform;
        }
        @media (prefers-reduced-motion: reduce) {
          .labhub-seasonal-snowflake { animation: none !important; display: none; }
        }
      `}</style>
      {SNOW.map((flake) => (
        <span
          key={flake.id}
          className="labhub-seasonal-snowflake absolute -top-4 block"
          style={{
            left: `${flake.left}%`,
            width: flake.size,
            height: flake.size,
            opacity: flake.opacity,
            ['--snow-drift' as string]: `${flake.drift}px`,
            animation: `labhub-seasonal-snowfall ${flake.duration}s linear ${flake.delay}s infinite`,
          }}
        />
      ))}
    </div>
  )
}
