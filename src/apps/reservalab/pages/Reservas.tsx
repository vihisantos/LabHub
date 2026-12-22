import { useState, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Tablet as TabletIcon } from 'lucide-react'
import { useWorkspace } from '../../../core/workspaces/WorkspaceContext'
import { TabletReservationCard } from '../components/TabletReservationCard'
import { TabletModal } from '../components/TabletModal'
import { WeeklyCalendar } from '../components/WeeklyCalendar'
import { UpcomingReservationBanner } from '../components/UpcomingReservationBanner'
import { fetchTabletReservas } from '../services/supabase'
import { fetchLabReservations, type LabReservation } from '../services/labReservations'
import { defaultDb } from '../../../lib/supabase'
import type { LabReservationLike } from '../utils/upcomingReservation'
import { diasSemana } from '../utils/timeUtils'
import { buildWeeklyData } from '../utils/weeklyData'
import type { TabletReserva, WeekDayData } from '../types'

export function ReservasView() {
  const { workspace } = useWorkspace()
  const [tabletReservas, setTabletReservas] = useState<TabletReserva[]>([])
  const [labReservas, setLabReservas] = useState<LabReservationLike[]>([])
  const [tabletWeekData, setTabletWeekData] = useState<WeekDayData[]>([])
  const [loadingTablets, setLoadingTablets] = useState(true)
  const [selectedTablet, setSelectedTablet] = useState<TabletReserva | null>(null)

  const buscarTablets = useCallback(async () => {
    try {
      const hoje = new Date()
      hoje.setHours(0, 0, 0, 0)
      const daqui30 = new Date(hoje)
      daqui30.setDate(daqui30.getDate() + 30)

      const todayKey = hoje.getFullYear() + '-' + String(hoje.getMonth() + 1).padStart(2, '0') + '-' + String(hoje.getDate()).padStart(2, '0')
      const rows = await fetchTabletReservas(hoje, daqui30, workspace?.id)

      const ativas = rows
      const amanha = new Date(hoje)
      amanha.setDate(amanha.getDate() + 1)
      setTabletReservas(ativas.filter((r) => {
        const d = new Date(r.horario_inicio)
        return d >= hoje && d < amanha
      }))

      const grouped: Record<string, any[]> = {}
      ativas.forEach((r) => {
        const d = new Date(r.horario_inicio)
        const key = d.toLocaleDateString('pt-BR')
        if (!grouped[key]) grouped[key] = []
        grouped[key].push(r)
      })
      setTabletWeekData(
        Object.entries(grouped).map(([date, reservas]) => {
          const [dia, mes, ano] = date.split('/').map(Number)
          const d = new Date(ano, mes - 1, dia)
          return {
            date,
            dayName: diasSemana[d.getDay()],
            reservations: reservas.map((r: TabletReserva) => {
              const inicio = new Date(r.horario_inicio)
              const fim = new Date(r.horario_fim)
              const fmt = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
              return {
                tipo: 'tablet' as const,
                lab: r.sala,
                time: `${fmt(inicio)} - ${fmt(fim)}`,
                subject: r.finalidade || '',
                professor: r.professor,
                reservaFeitaPor: r.reservado_por,
                observacao: r.finalidade || '',
              }
            }),
          }
        })
      )
    } catch (err) {
      console.error('Erro ao buscar reservas de tablets:', err)
    } finally {
      setLoadingTablets(false)
    }
  }, [workspace?.id])

  useEffect(() => {
    void buscarTablets()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void buscarTablets()
    }, 60000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void buscarTablets()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [buscarTablets])

  useEffect(() => {
    if (!workspace?.id) {
      setLabReservas([])
      return
    }
    let active = true
    let loaded = false
    let inFlight = false
    let requestedAgain = false
    const buffered = new Map<string, LabReservation | null>()
    const todayKey = (() => {
      const now = new Date()
      return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0')
    })()
    const toUpcoming = (rows: LabReservation[]) => rows
      .filter((row) => row.status === 'ativa' && row.data.slice(0, 10) === todayKey)
      .map((row) => ({
        id: row.id,
        label: row.labs.map((lab) => 'Lab ' + String(Number(lab.replace('LAB', '')))).join(' + '),
        horario: row.horario_inicio.slice(0, 5) + ' - ' + row.horario_fim.slice(0, 5),
        responsavel: row.professor,
      }))
    const apply = (row: LabReservation | null, id: string) => {
      if (!row || row.status !== 'ativa' || row.data.slice(0, 10) !== todayKey) {
        setLabReservas((current) => current.filter((item) => item.id !== id))
        return
      }
      setLabReservas((current) => {
        const next = current.filter((item) => item.id !== id)
        return [...next, ...toUpcoming([row])]
      })
    }
    const sync = async () => {
      if (inFlight) {
        requestedAgain = true
        return
      }
      inFlight = true
      try {
        do {
          requestedAgain = false
          loaded = false
          const rows = await fetchLabReservations(workspace.id, todayKey, todayKey)
          if (!active) return
          setLabReservas(toUpcoming(rows))
          loaded = true
          buffered.forEach((row, id) => apply(row, id))
          buffered.clear()
        } while (requestedAgain && active)
      } catch (error) {
        console.error('Erro ao sincronizar reservas de laboratório:', error)
      } finally {
        inFlight = false
        if (requestedAgain && active) void sync()
      }
    }
    const db = defaultDb
    const channel = db
      ? db.channel(`lab-reservas-lista:${workspace.id}`)
          .on('postgres_changes', {
            event: '*', schema: 'public', table: 'lab_reservations',
            filter: `workspace_id=eq.${workspace.id}`,
          }, (payload) => {
            if (!active) return
            const next = payload.new as LabReservation | undefined
            const previous = payload.old as Partial<LabReservation> | undefined
            const id = String(next?.id || previous?.id || '')
            if (!id) return
            if (!loaded) buffered.set(id, next || null)
            else apply(next || null, id)
          })
          .subscribe((status) => {
            if (status === 'SUBSCRIBED' && loaded) void sync()
          })
      : null
    void sync()
    return () => {
      active = false
      if (channel && db) void db.removeChannel(channel)
    }
  }, [workspace?.id])

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      style={{
        maxWidth: '80rem',
        margin: '0 auto',
        paddingLeft: 'max(1.5rem, env(safe-area-inset-left))',
        paddingRight: 'max(1.5rem, env(safe-area-inset-right))',
        paddingBottom: 'calc(6rem + env(safe-area-inset-bottom))',
        paddingTop: 'calc(5rem + env(safe-area-inset-top))',
        background: 'transparent',
        minHeight: '100vh',
        color: 'var(--text-primary)',
        position: 'relative',
        zIndex: 1,
      }}
    >
      {/* Page Hero Title */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6 }}
        style={{ maxWidth: '42rem', marginBottom: '5rem' }}
      >
        <div style={{
          display: 'inline-flex', alignItems: 'center', gap: '8px',
          padding: '6px 12px', borderRadius: '9999px',
          background: 'var(--bg-card)', border: '1px solid var(--border)',
          fontSize: '14px', fontWeight: 500, marginBottom: '1.5rem',
        }}>
          <span style={{ position: 'relative', display: 'flex', width: '10px', height: '10px' }}>
            <span style={{
              position: 'absolute', width: '100%', height: '100%', borderRadius: '50%',
              background: 'var(--text-primary)', opacity: 0.75,
              animation: 'ping 1s cubic-bezier(0, 0, 0.2, 1) infinite',
            }} />
            <span style={{ position: 'relative', width: '100%', height: '100%', borderRadius: '50%', background: 'var(--text-primary)' }} />
          </span>
          Sistema de reservas atualizado ao vivo

        </div>

        <h2 className="hero-title" style={{ fontSize: 'clamp(1.5rem, 6vw, 3rem)', fontWeight: 900, letterSpacing: '-0.025em', lineHeight: 1.2, color: 'var(--text-primary)' }}>
          Reservas de tablets
        </h2>
        <p className="hero-subtitle" style={{ fontSize: 'clamp(0.875rem, 3vw, 1.125rem)', color: 'var(--text-muted)', marginTop: '1.5rem', lineHeight: 1.625 }}>
          Consulte a disponibilidade em tempo real e verifique os agendamentos. Filtre por período ou visualize toda a grade da semana.
        </p>

      </motion.div>

      <UpcomingReservationBanner
        labReservas={labReservas}
        tabletReservas={tabletReservas}
      />

      {/* Tablets Section */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        style={{ position: 'relative', width: '100%', marginBottom: '5rem' }}
      >
        <div style={{
          position: 'absolute', top: '-40px', left: 0, zIndex: 0,
          width: '100%', height: '100%', overflow: 'hidden',
          pointerEvents: 'none', userSelect: 'none',
        }}>
          <motion.h2
            initial={{ opacity: 0, x: -50 }}
            animate={{ opacity: 0.15, x: 0 }}
            transition={{ duration: 1, delay: 0.2 }}
            className="smoky-bg-text"
            style={{
              fontSize: 'clamp(3.5rem, 12vw, 10rem)', fontWeight: 900, lineHeight: 1,
              color: 'var(--text-primary)', letterSpacing: '-0.05em',
              filter: 'blur(3px)', whiteSpace: 'nowrap',
            }}
          >
            Tablets
          </motion.h2>
        </div>

        <div className="lab-header" style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: '1rem', position: 'relative', zIndex: 1, flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <h3 style={{ fontSize: 'clamp(1.25rem, 5vw, 1.875rem)', fontWeight: 700, letterSpacing: '-0.025em', marginBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.75rem', color: 'var(--text-primary)' }}>
              Reserva de Tablets
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#22c55e', display: 'block' }} />
            </h3>
            <p style={{ color: 'var(--text-muted)', fontSize: 'clamp(0.75rem, 2.5vw, 0.875rem)' }}>
              {tabletReservas.length} reserva{tabletReservas.length !== 1 ? 's' : ''} hoje
            </p>
          </div>
        </div>

        <div style={{ position: 'relative' }}>
          <div style={{ display: 'flex', gap: '1.25rem', overflowX: 'auto', paddingBottom: '2rem', paddingTop: '0.5rem' }}>
            {loadingTablets ? (
              <div style={{ padding: '2rem', color: 'var(--text-muted)' }}>Carregando...</div>
            ) : tabletReservas.length > 0 ? (
              <AnimatePresence>
                {tabletReservas.map((r) => (
                  <TabletReservationCard key={r.id} reservation={r} onClick={setSelectedTablet} />
                ))}
              </AnimatePresence>
            ) : (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                style={{
                  width: '100%', padding: '3rem', display: 'flex', flexDirection: 'column',
                  alignItems: 'center', justifyContent: 'center',
                  border: '2px dashed var(--border)', borderRadius: '1rem', color: 'var(--text-muted)',
                }}
              >
                <TabletIcon size={32} style={{ opacity: 0.5, marginBottom: '0.5rem' }} />
                <p>Nenhuma reserva de tablets hoje</p>
              </motion.div>
            )}
          </div>
        </div>
      </motion.div>

      {selectedTablet && (
        <TabletModal reservation={selectedTablet} onClose={() => setSelectedTablet(null)} />
      )}

      <WeeklyCalendar weekData={buildWeeklyData([], tabletWeekData)} />
    </motion.div>
  )
}
