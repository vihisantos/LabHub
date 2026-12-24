import { useSuppressStartupPrompts } from '../../../platform/Onboarding/onboardingState'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { Bell, Monitor, X } from 'lucide-react'
import { useModuleLevel } from '../../../core/permissions/useModuleVisibility'
import { useWorkspace } from '../../../core/workspaces/WorkspaceContext'
import { useUpcomingReservations } from '../hooks/useUpcomingReservations'
import { pickUpcomingReservation } from '../utils/upcomingReservation'

/**
 * Pop-up da tela inicial avisando que uma reserva do campus está chegando.
 *
 * Regras:
 *  - só aparece para quem tem acesso `full` ao ReservaLab (super admin incluso);
 *  - janela de 30 min, igual ao push;
 *  - uma vez dispensado, o mesmo aviso não reaparece (chave por reserva).
 */
export function UpcomingReservationPopup() {
  const suppressStartupPrompts = useSuppressStartupPrompts()
  const navigate = useNavigate()
  const { workspace } = useWorkspace()
  // RBAC 2.0 (F2-D-L): `full` continua sendo o requisito — `read`/`dash` não
  // consultam reservas. O nível vem da nova fonte (mesmo `getLevel` puro de antes).
  const { level } = useModuleLevel('reservalab', { ignoreDisabledApps: true })
  const canSee = level === 'full'

  const { labReservas, tabletReservas } = useUpcomingReservations(
    canSee ? workspace?.id : undefined,
  )

  const [dismissedKeys, setDismissedKeys] = useState<string[]>([])
  const [dismissalsLoaded, setDismissalsLoaded] = useState(false)
  const dismissalStorageKey = workspace?.id ? `labhub:reservelab:upcoming-dismissed:${workspace.id}` : null

  useEffect(() => {
    setDismissalsLoaded(false)
    if (!dismissalStorageKey) {
      setDismissedKeys([])
      setDismissalsLoaded(true)
      return
    }
    try {
      const stored = localStorage.getItem(dismissalStorageKey)
      const parsed: unknown = stored ? JSON.parse(stored) : []
      setDismissedKeys(Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string').slice(-100) : [])
    } catch {
      setDismissedKeys([])
    } finally {
      setDismissalsLoaded(true)
    }
  }, [dismissalStorageKey])
  const next = canSee ? pickUpcomingReservation(labReservas, tabletReservas, 30) : null
  const open = dismissalsLoaded && !suppressStartupPrompts && !!next && !dismissedKeys.includes(next!.key)

  const dismiss = () => {
    if (!next) return
    setDismissedKeys((prev) => {
      const updated = prev.includes(next.key) ? prev : [...prev, next.key].slice(-100)
      try {
        if (dismissalStorageKey) localStorage.setItem(dismissalStorageKey, JSON.stringify(updated))
      } catch {
        // A dispensa continua válida na sessão mesmo se o armazenamento local estiver indisponível.
      }
      return updated
    })
  }

  const goToReservas = () => {
    dismiss()
    if (next?.kind === 'lab' && next.id) {
      const now = new Date()
      const date = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0')
      navigate(`/reservalab?reservationId=${encodeURIComponent(next.id)}&date=${date}`)
      return
    }
    navigate('/reservalab/tablets')
  }

  return (
    <AnimatePresence>
      {open && next && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={dismiss}
          role="dialog"
          aria-label="Reserva chegando"
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 400, padding: '1rem',
          }}
        >
          <motion.div
            initial={{ scale: 0.92, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.92, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
            style={{
              background: 'var(--bg-card)', borderRadius: '1rem', padding: '1.5rem',
              maxWidth: '400px', width: '100%',
              boxShadow: 'var(--shadow-elevated)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
              <div style={{
                width: '2.75rem', height: '2.75rem', borderRadius: '0.75rem', flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: 'var(--accent-soft)', color: 'var(--accent)',
              }}>
                {next.kind === 'tablet' ? <Monitor size={20} /> : <Bell size={20} />}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                  Reserva chegando {next.startsIn === 0 ? 'agora' : `em ${next.startsIn} min`}
                </p>
                <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                  {next.label} · {next.timeLabel}
                  {next.professor ? ` · ${next.professor}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={dismiss}
                aria-label="Fechar"
                style={{
                  border: 'none', background: 'var(--bg-input)', cursor: 'pointer',
                  borderRadius: '0.5rem', padding: '6px', color: 'var(--text-muted)',
                  display: 'flex', flexShrink: 0,
                }}
              >
                <X size={16} />
              </button>
            </div>

            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1.25rem' }}>
              <button
                type="button"
                onClick={dismiss}
                style={{
                  flex: 1, padding: '0.65rem', borderRadius: '0.6rem',
                  border: '1px solid var(--border)', background: 'transparent',
                  color: 'var(--text-secondary)', fontWeight: 600,
                  fontSize: '0.85rem', cursor: 'pointer',
                }}
              >
                Dispensar
              </button>
              <button
                type="button"
                onClick={goToReservas}
                style={{
                  flex: 1, padding: '0.65rem', borderRadius: '0.6rem', border: 'none',
                  background: 'var(--accent)', color: '#fff', fontWeight: 600,
                  fontSize: '0.85rem', cursor: 'pointer',
                }}
              >
                Ver reservas
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
