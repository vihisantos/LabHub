import { useEffect, useState } from 'react'
import { defaultDb } from '../../../lib/supabase'
import { fetchLabReservations, type LabReservation } from '../services/labReservations'
import { fetchTabletReservas } from '../services/supabase'
import type { LabReservationLike } from '../utils/upcomingReservation'
import type { TabletReserva } from '../types'

function dateKey(date: Date) {
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0')
}

function collectTodayLabs(rows: LabReservation[], now: Date): LabReservationLike[] {
  return rows.filter((row) => {
    if (row.status !== 'ativa' || row.data.slice(0, 10) !== dateKey(now)) return false
    const start = new Date(`${row.data.slice(0, 10)}T${row.horario_inicio.slice(0, 8)}`)
    return start >= now
  }).map((row) => ({
    label: row.labs.map((lab) => 'Lab ' + String(Number(lab.replace('LAB', '')))).join(' + '),
    horario: row.horario_inicio.slice(0, 5) + ' - ' + row.horario_fim.slice(0, 5),
    responsavel: row.professor,
  }))
}

/**
 * Reservas de hoje (lab + tablet) do campus.
 * Laboratórios sincronizam por Realtime; somente tablets mantêm atualização periódica.
 */
export function useUpcomingReservations(workspaceId?: string) {
  const [labRows, setLabRows] = useState<LabReservation[]>([])
  const [tabletReservas, setTabletReservas] = useState<TabletReserva[]>([])

  useEffect(() => {
    let mounted = true
    let labLoaded = false
    let labSyncInFlight = false
    let labSyncAgain = false
    let tabletInFlight = false
    const buffered = new Map<string, LabReservation | null>()

    const applyLabRow = (row: LabReservation | null, id: string) => {
      const today = dateKey(new Date())
      setLabRows((current) => {
        const withoutChanged = current.filter((item) => item.id !== id)
        if (!row || row.status !== 'ativa' || row.data.slice(0, 10) !== today) return withoutChanged
        return [...withoutChanged, row]
      })
    }

    const syncLabs = async () => {
      if (!workspaceId) {
        setLabRows([])
        labLoaded = true
        return
      }
      if (labSyncInFlight) {
        labSyncAgain = true
        return
      }
      labSyncInFlight = true
      try {
        do {
          labSyncAgain = false
          labLoaded = false
          const today = dateKey(new Date())
          const rows = await fetchLabReservations(workspaceId, today, today)
          if (!mounted) return
          setLabRows(rows.filter((row) => row.status === 'ativa'))
          labLoaded = true
          buffered.forEach((row, id) => applyLabRow(row, id))
          buffered.clear()
        } while (labSyncAgain && mounted)
      } catch (error) {
        console.error('Erro ao sincronizar próximas reservas de laboratório:', error)
      } finally {
        labSyncInFlight = false
        if (labSyncAgain && mounted) void syncLabs()
      }
    }

    const syncTablets = async () => {
      if (!workspaceId || tabletInFlight) return
      tabletInFlight = true
      try {
        const now = new Date()
        const today = new Date(now)
        today.setHours(0, 0, 0, 0)
        const tomorrow = new Date(today)
        tomorrow.setDate(tomorrow.getDate() + 1)
        const [rows] = await Promise.all([
          fetchTabletReservas(now, tomorrow, workspaceId),
        ])
        if (!mounted) return
        setTabletReservas(rows.filter((row) => {
          const start = new Date(row.horario_inicio)
          return start >= now && start < tomorrow
        }))
      } catch {
        // Aviso complementar: falha não deve interromper a navegação.
      } finally {
        tabletInFlight = false
      }
    }

    const db = defaultDb
    const channel = db && workspaceId
      ? db.channel(`lab-upcoming:${workspaceId}`)
          .on('postgres_changes', {
            event: '*', schema: 'public', table: 'lab_reservations',
            filter: `workspace_id=eq.${workspaceId}`,
          }, (payload) => {
            if (!mounted) return
            const next = payload.new as LabReservation | undefined
            const previous = payload.old as Partial<LabReservation> | undefined
            const id = String(next?.id || previous?.id || '')
            if (!id) return
            if (!labLoaded) {
              buffered.set(id, next || null)
              return
            }
            applyLabRow(next || null, id)
          })
          .subscribe((status) => {
            if (status === 'SUBSCRIBED' && labLoaded) void syncLabs()
          })
      : null

    // A assinatura é aberta antes da leitura para não perder alterações concorrentes.
    void syncLabs()
    void syncTablets()
    const tabletInterval = window.setInterval(() => { void syncTablets() }, 60000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void syncLabs()
        void syncTablets()
      }
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      mounted = false
      window.clearInterval(tabletInterval)
      document.removeEventListener('visibilitychange', onVisible)
      if (channel && db) void db.removeChannel(channel)
    }
  }, [workspaceId])

  return { labReservas: collectTodayLabs(labRows, new Date()), tabletReservas }
}
