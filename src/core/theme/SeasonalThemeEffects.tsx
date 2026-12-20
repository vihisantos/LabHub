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

const SPARKS = Array.from({ length: 26 }, (_, index) => ({
  id: index,
  left: (index * 41.3) % 100,
  delay: -((index * 2.37) % 18),
  duration: 9 + ((index * 1.73) % 9),
  size: 2 + ((index * 7) % 5),
  opacity: 0.35 + ((index * 23) % 55) / 100,
  drift: ((index * 29) % 71) - 35,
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

  if (!enabled || (theme !== 'grinch' && theme !== 'anono')) return null

  if (theme === 'anono') {
    return (
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[60] overflow-hidden">
        <style>{`
          @keyframes labhub-seasonal-spark-rise {
            0% { transform: translate3d(0, 112vh, 0) scale(0.6); opacity: 0; }
            12% { opacity: var(--spark-opacity); }
            55% { transform: translate3d(var(--spark-drift), 52vh, 0) scale(1); }
            88% { opacity: var(--spark-opacity); }
            100% { transform: translate3d(calc(var(--spark-drift) * -0.5), -12vh, 0) scale(0.5); opacity: 0; }
          }
          .labhub-seasonal-spark {
            border-radius: 9999px;
            background: radial-gradient(circle, rgba(255, 240, 190, 1) 0%, rgba(245, 197, 81, 0.85) 45%, rgba(245, 197, 81, 0) 100%);
            box-shadow: 0 0 10px rgba(245, 197, 81, 0.65);
            will-change: transform, opacity;
          }
          @media (prefers-reduced-motion: reduce) {
            .labhub-seasonal-spark { animation: none !important; display: none; }
          }
        `}</style>
        {SPARKS.map((spark) => (
          <span
            key={spark.id}
            className="labhub-seasonal-spark absolute top-0 block"
            style={{
              left: `${spark.left}%`,
              width: spark.size,
              height: spark.size,
              ['--spark-opacity' as string]: spark.opacity,
              ['--spark-drift' as string]: `${spark.drift}px`,
              animation: `labhub-seasonal-spark-rise ${spark.duration}s linear ${spark.delay}s infinite`,
            }}
          />
        ))}
      </div>
    )
  }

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
