import { useEffect, useState } from 'react'
import { useTheme } from '../../lib/ThemeContext'

const STORAGE_KEY = 'labhub:seasonal-effects-enabled'
const FLAKES = Array.from({ length: 32 }, (_, index) => ({
  id: index,
  left: (index * 37.7) % 100,
  delay: -((index * 1.73) % 18),
  duration: 12 + ((index * 1.31) % 12),
  size: 8 + ((index * 7) % 10),
  opacity: 0.35 + ((index * 13) % 55) / 100,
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
          0% { transform: translate3d(0, -8vh, 0) rotate(0deg); }
          50% { transform: translate3d(22px, 50vh, 0) rotate(180deg); }
          100% { transform: translate3d(-12px, 108vh, 0) rotate(360deg); }
        }
        @media (prefers-reduced-motion: reduce) {
          .labhub-seasonal-snowflake { animation: none !important; display: none; }
        }
      `}</style>
      {FLAKES.map((flake) => (
        <span
          key={flake.id}
          className="labhub-seasonal-snowflake absolute -top-8 select-none text-white drop-shadow-sm"
          style={{
            left: `${flake.left}%`,
            fontSize: flake.size,
            opacity: flake.opacity,
            animation: `labhub-seasonal-snowfall ${flake.duration}s linear ${flake.delay}s infinite`,
          }}
        >
          ❄
        </span>
      ))}
    </div>
  )
}
