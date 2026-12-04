import { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useLocation } from 'react-router-dom'
import { useOnboardingPending, setOnboardingPending } from '../platform/Onboarding/onboardingState'
import './OnboardingTour.css'
import { buildTourSteps } from './onboardingSteps'
import { useAuth } from '../core/auth/AuthContext'
import { useTheme } from '../lib/ThemeContext'
import { useModuleVisibilities } from '../core/permissions/useModuleVisibility'
import type { ThemeVariant, Accent } from '../lib/ThemeContext'
import {
  GRINCH_ACCENT_BLOCKED_MESSAGE,
  GRINCH_SEASON_BLOCKED_MESSAGE,
  isAccentSelectable,
  isGrinchSeasonActive,
  isThemeSelectable,
} from '../core/theme/seasonal'

// ─── Theme picker step ─────────────────────────────────────────────────────────
const THEMES: { value: ThemeVariant; label: string; icon: string }[] = [
  { value: 'dark',  label: 'Dark',  icon: '🌑' },
  { value: 'dim',   label: 'Dim',   icon: '🌗' },
  { value: 'light', label: 'Light', icon: '☀️'  },
  { value: 'grinch', label: 'GrinchHub', icon: '💚' },
]

const ACCENTS: { value: Accent; label: string; color: string }[] = [
  { value: 'emerald', label: 'Esmeralda', color: '#10b981' },
  { value: 'cyan',    label: 'Ciano',     color: '#06b6d4' },
  { value: 'blue',    label: 'Azul',      color: '#3b82f6' },
  { value: 'purple',  label: 'Roxo',      color: '#a855f7' },
]

function ThemePickerStep() {
  const { theme, accent, setTheme, setAccent } = useTheme()
  const grinchSeason = isGrinchSeasonActive()
  const accentLocked = !isAccentSelectable()
  const [feedback, setFeedback] = useState<string | null>(null)

  function handleAccent(a: Accent) {
    if (accentLocked) {
      setFeedback(GRINCH_ACCENT_BLOCKED_MESSAGE)
      return
    }
    setFeedback(null)
    setAccent(a)
  }

  function handleTheme(t: ThemeVariant) {
    if (!isThemeSelectable(t)) {
      setFeedback(GRINCH_SEASON_BLOCKED_MESSAGE)
      return
    }
    setFeedback(null)
    setTheme(t)
  }

  return (
    <div className="ot-theme-picker">
      <p className="ot-theme-label">Escolha o tema:</p>
      {grinchSeason && (
        <p id="ot-grinch-season-lock-desc" className="sr-only">
          Durante dezembro o Grinch confiscou os outros temas. Apenas o GrinchHub está disponível.
        </p>
      )}
      <div className="ot-theme-row">
        {THEMES.map(t => {
          const locked = grinchSeason && t.value !== 'grinch'
          return (
            <button
              key={t.value}
              className={`ot-theme-btn ${theme === t.value ? 'active' : ''}`}
              aria-pressed={theme === t.value}
              aria-disabled={locked}
              aria-describedby={locked ? 'ot-grinch-season-lock-desc' : undefined}
              title={locked ? GRINCH_SEASON_BLOCKED_MESSAGE : undefined}
              onClick={() => handleTheme(t.value)}
              style={{
                position: 'relative',
                overflow: 'hidden',
                opacity: locked ? 0.4 : undefined,
                cursor: locked ? 'not-allowed' : undefined,
              }}
            >
              <span>{t.icon}</span>
              <span>{t.label}</span>
              {locked && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                >
                  <span className="h-0.5 w-[140%] -rotate-12 rounded-full bg-red-500" />
                </span>
              )}
            </button>
          )
        })}
      </div>
      {feedback && (
        <p role="status" className="mt-2 text-xs font-medium text-red-400">
          {feedback}
        </p>
      )}
      <p className="ot-theme-label" style={{ marginTop: 12 }}>Escolha a cor de destaque:</p>
      {accentLocked && (
        <p id="ot-grinch-accent-lock-desc" className="ot-accent-lock-desc">
          O Grinch confiscou as cores de destaque. Sua preferência original volta em janeiro.
        </p>
      )}
      <div className="ot-accent-row">
        {ACCENTS.map(a => (
          <button
            key={a.value}
            type="button"
            className={`ot-accent-btn ${accent === a.value ? 'active' : ''} ${accentLocked ? 'locked' : ''}`}
            style={{ '--accent-color': a.color } as React.CSSProperties}
            onClick={() => handleAccent(a.value)}
            aria-label={a.label}
            aria-pressed={accent === a.value}
            aria-disabled={accentLocked}
            aria-describedby={accentLocked ? 'ot-grinch-accent-lock-desc' : undefined}
            title={accentLocked ? GRINCH_ACCENT_BLOCKED_MESSAGE : a.label}
          />
        ))}
      </div>
    </div>
  )
}

// ─── Arrow pointing from tooltip to element ────────────────────────────────────
function TourArrow({ rect, tipRef }: { rect: DOMRect; tipRef: React.RefObject<HTMLDivElement | null> }) {
  const [line, setLine] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null)

  useEffect(() => {
    if (!tipRef.current) return
    const update = () => {
      if (!tipRef.current) return
      const tipRect = tipRef.current.getBoundingClientRect()
      const isTipAbove = tipRect.bottom <= rect.top

      let y1: number
      let y2: number

      if (isTipAbove) {
        y1 = tipRect.bottom
        y2 = rect.top
      } else {
        y1 = tipRect.top
        y2 = rect.bottom
      }

      setLine({
        x1: Math.max(16, Math.min(window.innerWidth - 16, tipRect.left + tipRect.width / 2)),
        y1,
        x2: Math.max(16, Math.min(window.innerWidth - 16, rect.left + rect.width / 2)),
        y2,
      })
    }

    update()
    const timer = setTimeout(update, 60)
    return () => clearTimeout(timer)
  }, [rect, tipRef])

  if (!line) return null
  return (
    <svg className="ot-arrow-svg" style={{ position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 10001 }}>
      <defs>
        <marker id="arrowhead" markerWidth="8" markerHeight="6" refX="6" refY="3" orient="auto">
          <polygon points="0 0, 8 3, 0 6" fill="var(--ot-accent)" />
        </marker>
      </defs>
      <line
        x1={line.x1} y1={line.y1}
        x2={line.x2} y2={line.y2}
        stroke="var(--ot-accent)"
        strokeWidth="2"
        strokeDasharray="6 4"
        markerEnd="url(#arrowhead)"
      />
    </svg>
  )
}

// ─── Main component ─────────────────────────────────────────────────────────────
const ALL_MODULE_IDS = ['chamados', 'pc-care', 'stock', 'reservalab', 'patrimonio', 'admin'] as const

export default function OnboardingTour() {
  const { user, loading } = useAuth()
  const { pathname } = useLocation()
  const path = pathname.toLowerCase().replace(/\/+$/, '') || '/'
  // Authentication alone is not approval. Keep the tour unmounted until
  // the active user has left the approval celebration and entered the app.
  if (loading || user?.status !== 'active' || path === '/login' ||
      path === '/approval-pending' || path === '/chamados-publico' ||
      path.startsWith('/chamados-publico/')) return null

  return <ActiveOnboardingTour key={user.id} />
}

function ActiveOnboardingTour() {
  const { user } = useAuth()
  const { accent } = useTheme()
  const { isVisible } = useModuleVisibilities(ALL_MODULE_IDS)

  const accessibleModuleIds = useMemo(() => {
    return ALL_MODULE_IDS.filter((id) => user?.is_super_admin || isVisible(id))
  }, [user?.is_super_admin, isVisible])

  const steps = useMemo(() => {
    return buildTourSteps(accessibleModuleIds, user?.is_super_admin)
  }, [accessibleModuleIds, user?.is_super_admin])

  const [current, setCurrent] = useState(0)
  const show = useOnboardingPending(user?.id)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [viewport, setViewport] = useState({
    width: typeof window !== 'undefined' ? window.innerWidth : 1024,
    height: typeof window !== 'undefined' ? window.innerHeight : 768,
  })
  // Interactive mode: waiting for user to click the highlighted element
  const [waitingClick, setWaitingClick] = useState(false)
  const tipRef = useRef<HTMLDivElement>(null)

  // Track viewport resize
  useEffect(() => {
    const handleResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight })
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  // Derive CSS accent variable from app accent
  const accentColor: Record<Accent, string> = {
    emerald: '#10b981',
    cyan:    '#06b6d4',
    blue:    '#3b82f6',
    purple:  '#a855f7',
  }

  // Compute highlighted element rect
  useEffect(() => {
    if (!show) return
    const step = steps[current]
    if (step.selector === '__theme__') { setRect(null); return }

    const updateRect = () => {
      const el = document.querySelector(step.selector) as HTMLElement | null
      if (el) {
        setRect(el.getBoundingClientRect())
      } else {
        setRect(null)
      }
    }

    const el = document.querySelector(step.selector) as HTMLElement | null
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      const timer = setTimeout(updateRect, 300)
      setWaitingClick(!!step.interactive)
      window.addEventListener('resize', updateRect)
      window.addEventListener('scroll', updateRect, true)
      return () => {
        clearTimeout(timer)
        window.removeEventListener('resize', updateRect)
        window.removeEventListener('scroll', updateRect, true)
      }
    } else {
      setRect(null)
    }
  }, [current, show])

  // Listen for click on highlighted element in interactive mode
  useEffect(() => {
    if (!waitingClick || !rect) return
    const step = steps[current]
    const el = document.querySelector(step.selector) as HTMLElement | null
    if (!el) return

    const handler = () => {
      setWaitingClick(false)
      setTimeout(() => goNext(), 200)
    }
    el.addEventListener('click', handler, { once: true })
    return () => el.removeEventListener('click', handler)
  }, [waitingClick, rect, current])

  const goNext = useCallback(() => {
    setCurrent(c => (c < steps.length - 1 ? c + 1 : c))
  }, [steps.length])

  const goPrev = useCallback(() => setCurrent(c => (c > 0 ? c - 1 : c)), [])

  const finish = useCallback(() => {
    if (user) setOnboardingPending(user.id, false)
  }, [user])

  /** Called from Profile – resets tour */
  // Exposed globally so ProfileSheet can trigger it
  useEffect(() => {
    const restart = () => {
      setCurrent(0)
      if (user) setOnboardingPending(user.id, true)
    }
    const host = window as Window & { __restartOnboardingTour?: () => void }
    host.__restartOnboardingTour = restart
    return () => {
      if (host.__restartOnboardingTour === restart) delete host.__restartOnboardingTour
    }
  }, [user])

  if (!show) return null

  const step = steps[current]
  const isThemeStep = step.selector === '__theme__'
  const isLast = current === steps.length - 1
  const accentVar = accentColor[accent]
  const isMobile = viewport.width < 640

  // On mobile, if element is in bottom half of screen, anchor tooltip to top; otherwise bottom
  const placeAtTopOnMobile = rect ? rect.top > viewport.height / 2 : false

  const tipStyle: React.CSSProperties = isMobile
    ? {
        left: 12,
        right: 12,
        width: 'calc(100% - 24px)',
        maxWidth: 420,
        margin: '0 auto',
        ...(placeAtTopOnMobile
          ? { top: Math.max(12, Math.min(rect ? rect.top - 240 : 16, 24)) }
          : { bottom: 16 }
        )
      }
    : {
        top: (rect && (rect.bottom + 250 > viewport.height && rect.top > 260))
          ? Math.max(16, rect.top - 250 - 16)
          : Math.min(rect ? rect.bottom + 16 : 100, viewport.height - 250),
        left: Math.max(16, Math.min(rect ? rect.left : 100, viewport.width - 340)),
        maxWidth: 320,
      }

  return (
    <div className="ot-backdrop" style={{ '--ot-accent': accentVar } as React.CSSProperties}>
      {/* Recorte do elemento com box-shadow de 9999px (Spotlight - item 2) */}
      <AnimatePresence>
        {rect && (
          <motion.div
            key="spotlight-cutout"
            className="ot-spotlight"
            initial={{ opacity: 0 }}
            animate={{
              opacity: 1,
              top: rect.top - 6,
              left: rect.left - 6,
              width: rect.width + 12,
              height: rect.height + 12,
            }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
          />
        )}
      </AnimatePresence>

      {/* Overlay escuro de fallback apenas quando NÃO há elemento destacado (ex: passo de tema) */}
      {!rect && <div className="ot-overlay" />}

      {/* Arrow */}
      {rect && <TourArrow rect={rect} tipRef={tipRef} />}

      {/* Centered Modal for Theme Step or fallback when no element */}
      <AnimatePresence mode="wait">
        {(isThemeStep || !rect) ? (
          <div className="ot-modal-wrapper" key="modal-wrapper">
            <motion.div
              key={`modal-${current}`}
              ref={tipRef}
              className="ot-tooltip ot-modal"
              initial={{ opacity: 0, scale: 0.94, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: -12 }}
              transition={{ duration: 0.28, ease: 'easeOut' }}
            >
              {/* Progress dots */}
              <div className="ot-dots">
                {steps.map((_, i) => (
                  <span key={i} className={`ot-dot ${i === current ? 'active' : ''}`} />
                ))}
              </div>

              <h3 className="ot-title">{step.title}</h3>
              <p className="ot-desc">{step.description}</p>

              {/* Theme picker rendered inline */}
              {isThemeStep && <ThemePickerStep />}

              <div className="ot-controls">
                {current > 0 && (
                  <button className="ot-btn secondary" onClick={goPrev}>← Anterior</button>
                )}
                <button
                  className="ot-btn primary"
                  onClick={isLast ? finish : goNext}
                >
                  {isThemeStep ? 'Começar Tour →' : isLast ? '✅ Concluir' : 'Próximo →'}
                </button>
                <button className="ot-btn ghost" onClick={finish}>Pular</button>
              </div>
            </motion.div>
          </div>
        ) : (
          /* Floating Tooltip pointing to highlighted element */
          <motion.div
            key={`tooltip-${current}`}
            ref={tipRef}
            className={`ot-tooltip ot-target-tip ${isMobile ? 'ot-mobile-tip' : ''}`}
            style={tipStyle}
            initial={{ opacity: 0, y: isMobile ? (placeAtTopOnMobile ? -12 : 12) : 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: isMobile ? (placeAtTopOnMobile ? -8 : 8) : -8 }}
            transition={{ duration: 0.28, ease: 'easeOut' }}
          >
            {/* Progress dots */}
            <div className="ot-dots">
              {steps.map((_, i) => (
                <span key={i} className={`ot-dot ${i === current ? 'active' : ''}`} />
              ))}
            </div>

            <h3 className="ot-title">{step.title}</h3>
            <p className="ot-desc">{step.description}</p>

            {/* Interactive hint */}
            {waitingClick && (
              <p className="ot-interactive-hint">👆 Clique no elemento destacado para continuar!</p>
            )}

            <div className="ot-controls">
              {current > 0 && (
                <button className="ot-btn secondary" onClick={goPrev}>← Anterior</button>
              )}
              <button
                className="ot-btn primary"
                onClick={isLast ? finish : goNext}
                disabled={waitingClick}
              >
                {isLast ? '✅ Concluir' : 'Próximo →'}
              </button>
              <button className="ot-btn ghost" onClick={finish}>Pular</button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
