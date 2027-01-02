import { useEffect, useMemo, useState } from 'react'
import { Stars } from '../../../apps/chamados/components/Stars'
import { ticketService } from '../../../apps/chamados/services/ticketService'
import type { ChamadosReport } from '../../../apps/chamados/types/report'
import type { CoordinatedUnit } from '../../../core/permissions/coordinatorService'
import { useModuleLevel } from '../../../core/permissions/useModuleVisibility'
import { icons } from '../../../lib/icons'
import { cn } from '../../../lib/components/ui/utils'
import { SkeletonRow } from './Skeletons'

export interface CoordinatorReview {
  rating: number
  comment: string
  ticketNumber: number | null
  feedbackAt?: string | null
  unitName: string
  technician: string
}

export interface CoordinatorTechnicianRank {
  name: string
  resolved: number
  rating: number | null
  ratingCount: number
  avgResolutionMinutes: number | null
}

export interface CoordinatorFeedbackSummary {
  count: number
  average: number | null
  byRating: Record<number, number>
  reviews: CoordinatorReview[]
  ranking: CoordinatorTechnicianRank[]
}

export interface CoordinatorFeedbackState {
  loading: boolean
  restricted: boolean
  failedUnits: string[]
  byUnit: Record<string, ChamadosReport | null>
  summary: CoordinatorFeedbackSummary
}

const EMPTY_SUMMARY: CoordinatorFeedbackSummary = {
  count: 0,
  average: null,
  byRating: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
  reviews: [],
  ranking: [],
}

/** Agrega somente o payload existente de relatórios, sem estimar ausências. */
export function aggregateCoordinatorFeedback(
  entries: Array<{ unitName: string; report: ChamadosReport | null }>,
): CoordinatorFeedbackSummary {
  let count = 0
  let weighted = 0
  const byRating: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  const reviews: CoordinatorReview[] = []
  const seenReviews = new Set<string>()
  const technicians = new Map<string, CoordinatorTechnicianRank & { weighted: number; minutes: number; minuteWeight: number }>()

  for (const { unitName, report } of entries) {
    if (!report) continue
    const feedbackCount = report.feedback?.count ?? 0
    count += feedbackCount
    if (report.feedback?.average != null) weighted += report.feedback.average * feedbackCount
    for (const [rating, amount] of Object.entries(report.feedback?.byRating ?? {})) {
      const key = Number(rating)
      if (key >= 1 && key <= 5) byRating[key] += amount
    }

    for (const ticket of report.tickets ?? []) {
      if (ticket.rating == null) continue
      const review: CoordinatorReview = {
        rating: ticket.rating,
        comment: ticket.comment?.trim() ?? '',
        ticketNumber: ticket.ticketNumber,
        feedbackAt: ticket.feedbackAt,
        unitName,
        technician: ticket.technician || 'Sem técnico informado',
      }
      const key = `${unitName}|${review.ticketNumber}|${review.rating}|${review.comment}`
      if (!seenReviews.has(key)) {
        seenReviews.add(key)
        reviews.push(review)
      }
    }

    for (const row of report.byTechnician ?? []) {
      const current = technicians.get(row.name) ?? {
        name: row.name,
        resolved: 0,
        rating: null,
        ratingCount: 0,
        avgResolutionMinutes: null,
        weighted: 0,
        minutes: 0,
        minuteWeight: 0,
      }
      current.resolved += row.resolved
      current.ratingCount += row.ratingCount
      if (row.rating != null) current.weighted += row.rating * row.ratingCount
      const minutes = row.avgResolutionMinutes ?? (row.avgResolutionHours != null ? row.avgResolutionHours * 60 : null)
      if (minutes != null && row.resolved > 0) {
        current.minutes += minutes * row.resolved
        current.minuteWeight += row.resolved
      }
      technicians.set(row.name, current)

      for (const item of row.reviews ?? []) {
        const review: CoordinatorReview = {
          rating: item.rating,
          comment: item.comment?.trim() ?? '',
          ticketNumber: item.ticketNumber,
          feedbackAt: item.feedbackAt,
          unitName,
          technician: row.name,
        }
        const key = `${unitName}|${review.ticketNumber}|${review.rating}|${review.comment}`
        if (!seenReviews.has(key)) {
          seenReviews.add(key)
          reviews.push(review)
        }
      }
    }
  }

  reviews.sort((a, b) => {
    const at = a.feedbackAt ? new Date(a.feedbackAt).getTime() : 0
    const bt = b.feedbackAt ? new Date(b.feedbackAt).getTime() : 0
    return bt - at
  })

  const ranking = [...technicians.values()]
    .map(({ weighted: ratingTotal, minutes, minuteWeight, ...row }) => ({
      ...row,
      rating: row.ratingCount > 0 ? ratingTotal / row.ratingCount : null,
      avgResolutionMinutes: minuteWeight > 0 ? minutes / minuteWeight : null,
    }))
    .filter((item) => item.ratingCount > 0)
    .sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1) || b.resolved - a.resolved)
    .slice(0, 5)

  return {
    count,
    average: count > 0 ? weighted / count : null,
    byRating,
    reviews,
    ranking,
  }
}

export function useCoordinatorFeedback(units: CoordinatedUnit[]): CoordinatorFeedbackState {
  const { visible: allowed } = useModuleLevel('chamados', { ignoreDisabledApps: true })
  const [loading, setLoading] = useState(true)
  const [byUnit, setByUnit] = useState<Record<string, ChamadosReport | null>>({})
  const [failedUnits, setFailedUnits] = useState<string[]>([])
  const unitsKey = units.map((unit) => `${unit.unitId}:${unit.unitName}`).join('|')

  useEffect(() => {
    if (!allowed || units.length === 0) {
      setLoading(false)
      setByUnit({})
      setFailedUnits([])
      return
    }
    let cancelled = false
    setLoading(true)
    const to = new Date()
    const from = new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000)
    Promise.allSettled(
      units.map((unit) =>
        ticketService.getReports({
          from: from.toISOString(),
          to: to.toISOString(),
          workspace_id: unit.unitId,
        }),
      ),
    ).then((results) => {
      if (cancelled) return
      const next: Record<string, ChamadosReport | null> = {}
      const failed: string[] = []
      results.forEach((result, index) => {
        const unit = units[index]
        if (result.status === 'fulfilled') next[unit.unitId] = result.value
        else {
          next[unit.unitId] = null
          failed.push(unit.unitName)
        }
      })
      setByUnit(next)
      setFailedUnits(failed)
    }).finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => {
      cancelled = true
    }
    // unitsKey é a identidade estável do escopo; units muda de referência a cada render do shell.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, unitsKey])

  const summary = useMemo(
    () =>
      aggregateCoordinatorFeedback(
        units.map((unit) => ({ unitName: unit.unitName, report: byUnit[unit.unitId] ?? null })),
      ),
    [units, byUnit],
  )

  return { loading, restricted: !allowed, failedUnits, byUnit, summary: allowed ? summary : EMPTY_SUMMARY }
}

function formatAverage(value: number | null): string {
  return value == null ? '—' : value.toFixed(1).replace('.', ',')
}

function formatMinutes(value: number | null): string {
  if (value == null) return 'tempo médio sem dado'
  if (value < 60) return `${Math.round(value)} min em média`
  const hours = Math.floor(value / 60)
  const minutes = Math.round(value % 60)
  return minutes > 0 ? `${hours}h${String(minutes).padStart(2, '0')} em média` : `${hours}h em média`
}

function relativeTime(value?: string | null): string {
  if (!value) return 'data não informada'
  const diff = Date.now() - new Date(value).getTime()
  if (!Number.isFinite(diff)) return 'data não informada'
  const minutes = Math.max(0, Math.floor(diff / 60000))
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `há ${hours}h`
  return `há ${Math.floor(hours / 24)}d`
}

export function CoordinatorFeedbackPanel({ state }: { state: CoordinatorFeedbackState }) {
  const [lowOnly, setLowOnly] = useState(false)
  const { summary } = state
  const reviews = summary.reviews.filter((review) => !lowOnly || review.rating <= 3).slice(0, 5)
  const lowCount = summary.reviews.filter((review) => review.rating <= 3).length
  const distributionTotal = Object.values(summary.byRating).reduce((sum, value) => sum + value, 0)

  return (
    <section
      data-testid="coordinator-feedback"
      className="overflow-hidden rounded-3xl border border-violet-300/20 bg-[#1e1433] text-white shadow-[var(--shadow-card)]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 sm:px-5">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-violet-300">Avaliações · chamados criados nos últimos 30 dias</p>
          <h2 className="mt-1 text-lg font-bold tracking-tight">Como os campi estão sendo avaliados</h2>
        </div>
        <span className="rounded-full bg-white/10 px-3 py-1 text-[11px] font-semibold text-violet-100">
          fonte: relatórios de chamados
        </span>
      </div>

      {state.restricted ? (
        <p className="px-4 py-5 text-sm leading-relaxed text-violet-100/80 sm:px-5">
          Acesso restrito ao módulo de Chamados. Nenhuma avaliação foi buscada ou estimada.
        </p>
      ) : state.loading ? (
        <div className="space-y-2 px-4 py-5 sm:px-5" role="status" aria-live="polite">
          <SkeletonRow />
          <SkeletonRow />
          <p className="text-xs text-violet-100/80">Carregando avaliações por campus…</p>
        </div>
      ) : (
        <div className="grid gap-5 px-4 py-5 sm:px-5 lg:grid-cols-[minmax(220px,0.8fr)_minmax(0,1.4fr)_minmax(220px,0.9fr)]">
          <div>
            <div className="flex items-end gap-2">
              <span className="text-5xl font-black leading-none tabular-nums">{formatAverage(summary.average)}</span>
              <span className="pb-1 text-sm text-violet-200">/ 5</span>
            </div>
            <div className="mt-2">
              <Stars value={summary.average ? Math.round(summary.average) : 0} size={20} disabled />
            </div>
            <p className="mt-2 text-xs text-violet-100/80">
              {summary.count === 0
                ? 'Nenhuma avaliação no período.'
                : `${summary.count} avaliaç${summary.count === 1 ? 'ão' : 'ões'} no escopo selecionado.`}
            </p>
            <div className="mt-4 space-y-1.5" aria-label="Distribuição das avaliações">
              {[5, 4, 3, 2, 1].map((rating) => {
                const amount = summary.byRating[rating] ?? 0
                const percent = distributionTotal > 0 ? Math.round((amount / distributionTotal) * 100) : 0
                return (
                  <div key={rating} className="flex items-center gap-2 text-[11px]">
                    <span className="w-6 shrink-0 font-semibold">{rating}★</span>
                    <span className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-white/10">
                      <span
                        className={cn('block h-full rounded-full', rating <= 2 ? 'bg-red-400' : rating === 3 ? 'bg-amber-400' : 'bg-violet-400')}
                        style={{ width: `${percent}%` }}
                      />
                    </span>
                    <span className="w-14 shrink-0 text-right tabular-nums text-violet-100/80">{amount} · {percent}%</span>
                  </div>
                )
              })}
            </div>
            {summary.count > 0 && distributionTotal === 0 && (
              <p className="mt-2 text-[11px] text-amber-200">Distribuição por nota não veio no relatório.</p>
            )}
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold">Comentários recentes</h3>
              <div className="flex rounded-full bg-white/10 p-1">
                <button
                  type="button"
                  aria-pressed={!lowOnly}
                  onClick={() => setLowOnly(false)}
                  className={cn('min-h-11 rounded-full px-3 text-xs font-semibold sm:min-h-8', !lowOnly && 'bg-white text-[#1e1433]')}
                >
                  Todas
                </button>
                <button
                  type="button"
                  aria-pressed={lowOnly}
                  onClick={() => setLowOnly(true)}
                  className={cn('min-h-11 rounded-full px-3 text-xs font-semibold sm:min-h-8', lowOnly && 'bg-red-500 text-white')}
                >
                  Nota baixa ≤3 ({lowCount})
                </button>
              </div>
            </div>
            {reviews.length === 0 ? (
              <p className="mt-3 rounded-2xl bg-white/5 px-4 py-4 text-sm text-violet-100/80">
                {lowOnly ? 'Nenhum comentário de nota baixa no período.' : 'Nenhum comentário de avaliação no período.'}
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {reviews.map((review, index) => (
                  <li
                    key={`${review.unitName}-${review.ticketNumber}-${index}`}
                    className={cn(
                      'rounded-2xl border px-4 py-3',
                      review.rating <= 3 ? 'border-red-400/40 bg-red-500/10' : 'border-white/10 bg-white/5',
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Stars value={review.rating} size={15} disabled />
                      <span className="text-xs font-bold">{review.rating},0</span>
                      <span className="text-[11px] text-violet-100/70">
                        {review.unitName} · {review.technician} · {relativeTime(review.feedbackAt)}
                        {review.ticketNumber ? ` · #${review.ticketNumber}` : ''}
                      </span>
                    </div>
                    <p className="mt-1.5 break-words text-sm leading-relaxed">
                      {review.comment || 'Avaliação sem comentário.'}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="min-w-0">
            <h3 className="text-sm font-bold">Ranking de técnicos</h3>
            {summary.ranking.length === 0 ? (
              <p className="mt-3 rounded-2xl bg-white/5 px-4 py-4 text-sm text-violet-100/80">
                Sem técnicos avaliados no período.
              </p>
            ) : (
              <ol className="mt-3 space-y-2">
                {summary.ranking.map((row, index) => (
                  <li key={row.name} className="rounded-2xl bg-white/5 px-3 py-3">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet-500/30 text-xs font-black">
                        {index + 1}º
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold">{row.name}</p>
                        <p className="truncate text-[11px] text-violet-100/70">
                          {row.resolved} resolvidos · {formatMinutes(row.avgResolutionMinutes)}
                        </p>
                      </div>
                      <span className="shrink-0 text-right text-xs font-bold">
                        ★ {formatAverage(row.rating)}
                        <span className="block text-[10px] font-medium text-violet-100/70">({row.ratingCount})</span>
                      </span>
                    </div>
                    <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-white/10">
                      <span className="block h-full rounded-full bg-violet-400" style={{ width: `${Math.min(100, ((row.rating ?? 0) / 5) * 100)}%` }} />
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <p className="mt-2 text-[10px] leading-relaxed text-violet-100/60">
              Ranking agrupado pelo nome do técnico, como o relatório atual entrega.
            </p>
          </div>
        </div>
      )}

      {state.failedUnits.length > 0 && (
        <p className="flex items-start gap-2 border-t border-white/10 px-4 py-3 text-xs text-amber-200 sm:px-5" role="alert">
          <icons.ui.alertTriangle size={14} className="mt-0.5 shrink-0" />
          Não foi possível carregar avaliações de {state.failedUnits.join(', ')}. Os demais campi seguem visíveis.
        </p>
      )}
    </section>
  )
}
