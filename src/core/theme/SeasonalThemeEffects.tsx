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

const BATS = Array.from({ length: 9 }, (_, index) => ({
  id: index,
  top: 6 + ((index * 13.7) % 46),
  delay: -((index * 3.41) % 26),
  duration: 18 + ((index * 2.93) % 14),
  size: 26 + ((index * 9) % 22),
  opacity: 0.5 + ((index * 19) % 40) / 100,
  bob: 14 + ((index * 7) % 20),
  reverse: index % 3 === 2,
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
  const { theme, seasonalTheme } = useTheme()
  const visualTheme = seasonalTheme ?? theme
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

  if (!enabled || (visualTheme !== 'grinch' && visualTheme !== 'anono' && visualTheme !== 'halloween')) return null

  if (visualTheme === 'halloween') {
    return (
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[60] overflow-hidden">
        <style>{`
          @keyframes labhub-seasonal-bat-fly {
            0% { transform: translate3d(-14vw, 0, 0); }
            50% { transform: translate3d(50vw, var(--bat-bob), 0); }
            100% { transform: translate3d(114vw, calc(var(--bat-bob) * -0.6), 0); }
          }
          @keyframes labhub-seasonal-bat-fly-reverse {
            0% { transform: translate3d(114vw, 0, 0) scaleX(-1); }
            50% { transform: translate3d(50vw, var(--bat-bob), 0) scaleX(-1); }
            100% { transform: translate3d(-14vw, calc(var(--bat-bob) * -0.6), 0) scaleX(-1); }
          }
          @keyframes labhub-seasonal-bat-flap {
            0%, 100% { transform: scaleY(1); }
            50% { transform: scaleY(0.55); }
          }
          .labhub-seasonal-bat {
            will-change: transform;
          }
          .labhub-seasonal-bat svg {
            display: block;
            animation: labhub-seasonal-bat-flap 0.5s ease-in-out infinite;
            transform-origin: center;
          }
          @media (prefers-reduced-motion: reduce) {
            .labhub-seasonal-bat { animation: none !important; display: none; }
          }
        `}</style>
        {BATS.map((bat) => (
          <span
            key={bat.id}
            className="labhub-seasonal-bat absolute left-0 block"
            style={{
              top: `${bat.top}%`,
              opacity: bat.opacity,
              ['--bat-bob' as string]: `${bat.bob}px`,
              animation: `${bat.reverse ? 'labhub-seasonal-bat-fly-reverse' : 'labhub-seasonal-bat-fly'} ${bat.duration}s linear ${bat.delay}s infinite`,
            }}
          >
            <svg width={bat.size} height={bat.size * 0.55} viewBox="0 0 100 55" fill="rgba(20, 8, 34, 0.92)" aria-hidden="true">
              <path d="M50 22 C44 12 34 6 22 8 C14 9 6 6 2 0 C6 10 6 16 4 22 C10 18 16 18 20 24 C24 30 28 30 32 26 C36 32 42 34 50 30 C58 34 64 32 68 26 C72 30 76 30 80 24 C84 18 90 18 96 22 C94 16 94 10 98 0 C94 6 86 9 78 8 C66 6 56 12 50 22 Z" />
              <circle cx="50" cy="26" r="5" />
            </svg>
          </span>
        ))}
      </div>
    )
  }

  if (visualTheme === 'anono') {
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
