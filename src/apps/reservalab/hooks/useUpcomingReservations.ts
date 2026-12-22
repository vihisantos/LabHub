import { useEffect, useState } from 'react'
import { fetchLabReservations } from '../services/labReservations'
import { fetchTabletReservas } from '../services/supabase'
import type { LabReservationLike } from '../utils/upcomingReservation'
import type { TabletReserva } from '../types'

function dateKey(date: Date) {
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0')
}

function collectTodayLabs(rows: Awaited<ReturnType<typeof fetchLabReservations>>, now: Date): LabReservationLike[] {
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
 * Reservas de hoje (lab + tablet) do campus, com polling leve, para os avisos
 * de "reserva chegando". Passe workspace undefined para não buscar.
 */
export function useUpcomingReservations(workspaceId?: string) {
  const [labReservas, setLabReservas] = useState<LabReservationLike[]>([])
  const [tabletReservas, setTabletReservas] = useState<TabletReserva[]>([])

  useEffect(() => {
    if (!workspaceId) {
      setLabReservas([])
      setTabletReservas([])
      return
    }
    setLabReservas([])
    setTabletReservas([])
    let mounted = true
    let inFlight = false

    const load = async () => {
      if (inFlight) return
      inFlight = true
      try {
        const hoje = new Date()
        const [labs, tablets] = await Promise.all([
          fetchLabReservations(workspaceId, dateKey(hoje), dateKey(hoje)).catch(() => []),
          fetchTabletReservas(hoje, new Date(hoje.getTime() + 86400000), workspaceId)
            .catch(() => [] as TabletReserva[]),
        ])
        if (!mounted) return
        const inicioHoje = new Date(hoje)
        inicioHoje.setHours(0, 0, 0, 0)
        const amanha = new Date(inicioHoje)
        amanha.setDate(amanha.getDate() + 1)
        setLabReservas(collectTodayLabs(labs, hoje))
        setTabletReservas(
          tablets.filter((r) => {
            const d = new Date(r.horario_inicio)
            return d >= hoje && d < amanha
          }),
        )
      } catch {
        /* silencioso: aviso é complementar */
      } finally {
        inFlight = false
      }
    }

    void load()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load()
    }
    const timer = setInterval(onVisible, 60000)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      mounted = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [workspaceId])

  return { labReservas, tabletReservas }
}
