import { useMemo, useState } from 'react'
import { Stars } from '../../../apps/chamados/components/Stars'
import type { SlaWorkspaceSummary } from '../../../apps/chamados/services/sla'
import { TICKET_PRIORITY_LABELS, type Ticket } from '../../../apps/chamados/types'
import type {
  CoordinatedUnit,
  CoordinatorUnitOverview,
} from '../../../core/permissions/coordinatorService'
import { icons } from '../../../lib/icons'
import { cn } from '../../../lib/components/ui/utils'
import { campusPhotoFor } from './campusPhoto'
import { ErrorState } from './ErrorState'
import { SkeletonRow, SkeletonStatGrid } from './Skeletons'

type TicketFilter = 'all' | 'urgent' | 'high' | 'unassigned'
type TicketSort = 'priority' | 'recent' | 'oldest'

const PRIORITY_WEIGHT: Record<string, number> = { urgente: 4, alta: 3, normal: 2, baixa: 1 }

function timeAgo(value: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000))
  if (!Number.isFinite(minutes)) return 'tempo não informado'
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `há ${hours}h${minutes % 60 ? String(minutes % 60).padStart(2, '0') : ''}`
  return `há ${Math.floor(hours / 24)}d`
}

export interface CoordinatorCampusCardProps {
  unit: CoordinatedUnit
  overview: CoordinatorUnitOverview | null
  overviewLoading: boolean
  overviewFailed: boolean
  onRetryOverview: () => void
  sla: SlaWorkspaceSummary | null
  feedback: { average: number | null; count: number } | null
  feedbackLoading: boolean
  feedbackUnavailable?: boolean
  tickets: Ticket[]
  todayCount: number
  expanded: boolean
  onToggleExpanded: () => void
  onAssignTicket: (ticket: Ticket) => void
  onOpenTicket: ((ticketId: string) => void) | null
  pendingRequests: number
}

export function CoordinatorCampusCard({
  unit,
  overview,
  overviewLoading,
  overviewFailed,
  onRetryOverview,
  sla,
  feedback,
  feedbackLoading,
  feedbackUnavailable = false,
  tickets,
  todayCount,
  expanded,
  onToggleExpanded,
  onAssignTicket,
  onOpenTicket,
  pendingRequests,
}: CoordinatorCampusCardProps) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<TicketFilter>('all')
  const [sort, setSort] = useState<TicketSort>('priority')
  const [visibleCount, setVisibleCount] = useState(5)
  const photo = campusPhotoFor(unit.unitName)
  const stats = overview?.tickets
  const urgent = stats?.urgent ?? 0
  const unassigned = stats?.unassigned ?? 0
  const high = stats?.high_priority ?? 0
  const status = !stats
    ? { label: 'SEM DADO', className: 'bg-white/15 text-white' }
    : urgent > 0 || (sla?.overdue ?? 0) > 0
      ? { label: 'CRÍTICO', className: 'bg-red-500 text-white' }
      : unassigned > 0 || high > 0 || (sla?.near ?? 0) > 0
        ? { label: 'ATENÇÃO', className: 'bg-amber-400 text-amber-950' }
        : { label: 'SAUDÁVEL', className: 'bg-emerald-400 text-emerald-950' }
  const slaRate = sla && sla.total > 0 ? Math.round((sla.within / sla.total) * 100) : null

  const visibleTickets = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    return tickets
      .filter((ticket) => {
        if (filter === 'urgent' && ticket.priority !== 'urgente') return false
        if (filter === 'high' && ticket.priority !== 'alta') return false
        if (filter === 'unassigned' && ticket.assignedToUserId) return false
        if (!normalized) return true
        return [ticket.ticketNumber, ticket.problemCategory, ticket.assetName, ticket.roomName, ticket.assignedTo]
          .join(' ')
          .toLowerCase()
          .includes(normalized)
      })
      .sort((a, b) => {
        if (sort === 'recent') return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        if (sort === 'oldest') return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        return (
          (PRIORITY_WEIGHT[b.priority ?? ''] ?? 0) - (PRIORITY_WEIGHT[a.priority ?? ''] ?? 0) ||
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        )
      })
  }, [tickets, query, filter, sort])

  const chips: Array<{ id: TicketFilter; label: string }> = [
    { id: 'all', label: 'Todos' },
    { id: 'urgent', label: `Urgentes ${urgent}` },
    { id: 'high', label: `Alta ${high}` },
    { id: 'unassigned', label: `Sem responsável ${unassigned}` },
  ]

  return (
    <section
      data-testid={`coordinator-campus-${unit.unitId}`}
      className={cn(
        'overflow-hidden rounded-3xl border bg-[#1e1433] text-white shadow-[var(--shadow-card)]',
        expanded ? 'border-violet-300/50 ring-2 ring-violet-400/30' : 'border-violet-300/20',
      )}
    >
      <div className="relative min-h-36 overflow-hidden">
        {photo ? (
          <img
            src={photo}
            alt={`Foto do campus ${unit.unitName}`}
            className="absolute inset-0 h-full w-full object-cover"
            loading="lazy"
            decoding="async"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-violet-700 via-[#2a1b4d] to-[#120e1f]" aria-label={`Sem foto cadastrada para ${unit.unitName}`} />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#120e1f] via-[#120e1f]/55 to-transparent" />
        <div className="relative flex min-h-36 flex-col justify-end p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('rounded-full px-2.5 py-1 text-[10px] font-black tracking-wide', status.className)}>{status.label}</span>
            {expanded && <span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-black text-[#1e1433]">EXPANDIDO</span>}
            {pendingRequests > 0 && (
              <span className="rounded-full bg-amber-400 px-2.5 py-1 text-[10px] font-black text-amber-950">
                {pendingRequests} aprovação{pendingRequests === 1 ? '' : 'ões'}
              </span>
            )}
            {!photo && <span className="rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-semibold">sem foto cadastrada</span>}
          </div>
          <h3 className="mt-2 break-words text-2xl font-black leading-tight tracking-tight">{unit.unitName}</h3>
          <p className="text-xs font-medium text-violet-100/85">
            {unit.leaders.length} liderança{unit.leaders.length === 1 ? '' : 's'} · campus sob coordenação
          </p>
        </div>
      </div>

      <div className="p-4 sm:p-5">
        {overviewLoading ? (
          <div role="status" aria-live="polite">
            <SkeletonStatGrid />
            <div className="mt-3"><SkeletonRow /></div>
            <p className="mt-2 text-xs text-violet-100/75">Carregando chamados do campus…</p>
          </div>
        ) : overviewFailed ? (
          <ErrorState message="Não foi possível carregar os chamados deste campus." onRetry={onRetryOverview} />
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-violet-300">Chamados criados hoje</p>
                <p className="text-5xl font-black leading-none tabular-nums">{todayCount}</p>
                <p className="mt-1 text-[10px] text-violet-100/65">pelo cache local autorizado</p>
              </div>
              <div className="text-right">
                {feedbackLoading ? (
                  <p className="text-xs text-violet-100/75">Carregando avaliação…</p>
                ) : feedback && feedback.count > 0 ? (
                  <>
                    <Stars value={feedback.average ? Math.round(feedback.average) : 0} size={18} disabled />
                    <p className="mt-1 text-sm font-black">
                      {feedback.average?.toFixed(1).replace('.', ',')} <span className="font-medium text-violet-100/70">({feedback.count})</span>
                    </p>
                  </>
                ) : (
                  <p className="max-w-36 text-xs leading-relaxed text-violet-100/75">{feedbackUnavailable ? 'Avaliação indisponível para este campus' : 'Sem avaliação de chamados criados nos últimos 30 dias'}</p>
                )}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: 'Abertos agora', value: (stats?.open ?? 0) + (stats?.in_progress ?? 0), tone: 'bg-white/10' },
                { label: 'Sem responsável', value: unassigned, tone: unassigned > 0 ? 'bg-amber-400 text-amber-950' : 'bg-white/10' },
                { label: 'Alta prioridade', value: high, tone: high > 0 ? 'bg-orange-500/25' : 'bg-white/10' },
                { label: 'Urgentes', value: urgent, tone: urgent > 0 ? 'bg-red-500' : 'bg-white/10' },
              ].map((metric) => (
                <div key={metric.label} className={cn('rounded-2xl px-3 py-3', metric.tone)}>
                  <p className="text-2xl font-black leading-none tabular-nums">{metric.value}</p>
                  <p className="mt-1 text-[11px] font-semibold leading-tight opacity-85">{metric.label}</p>
                </div>
              ))}
            </div>

            <div className="mt-4">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold">SLA dentro do prazo</span>
                <span className="font-black tabular-nums">{slaRate == null ? 'sem dado' : `${slaRate}%`}</span>
              </div>
              <div className="mt-1.5 h-3 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={slaRate ?? undefined} aria-valuemin={0} aria-valuemax={100} aria-label={`SLA de ${unit.unitName}`}>
                <div
                  className={cn('h-full rounded-full', slaRate == null ? 'bg-white/20' : slaRate >= 90 ? 'bg-emerald-400' : slaRate >= 75 ? 'bg-amber-400' : 'bg-red-400')}
                  style={{ width: `${slaRate ?? 0}%` }}
                />
              </div>
              <p className="mt-1 text-[10px] text-violet-100/65">
                {sla ? `${sla.within} dentro · ${sla.near} perto · ${sla.overdue} vencidos, pelo cache local` : 'Sem chamados com SLA aplicável no cache local.'}
              </p>
            </div>
          </>
        )}

        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggleExpanded}
          className={cn(
            'mt-4 flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70',
            expanded ? 'bg-white text-[#1e1433]' : 'bg-violet-500 text-white hover:bg-violet-400',
          )}
        >
          {expanded ? 'Ocultar chamados de hoje' : 'Ver chamados de hoje'}
          <icons.ui.chevronRight size={16} className={cn('transition-transform', expanded ? '-rotate-90' : 'rotate-90')} />
        </button>

        {expanded && (
          <div className="mt-4 rounded-2xl border border-white/10 bg-[#120e1f]/70 p-3 sm:p-4">
            <div className="flex flex-col gap-2 sm:flex-row">
              <label className="relative min-w-0 flex-1">
                <icons.ui.search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-violet-200/70" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => { setQuery(event.target.value); setVisibleCount(5) }}
                  placeholder="Buscar chamado, técnico ou sala…"
                  aria-label={`Buscar chamados de ${unit.unitName}`}
                  className="min-h-11 w-full rounded-xl border border-white/15 bg-white/10 py-2 pl-9 pr-3 text-sm text-white placeholder:text-violet-100/55 focus:outline-none focus:ring-2 focus:ring-violet-400"
                />
              </label>
              <label className="flex min-h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 text-xs font-semibold">
                Ordenar
                <select
                  value={sort}
                  onChange={(event) => setSort(event.target.value as TicketSort)}
                  aria-label="Ordenar chamados"
                  className="min-h-11 bg-transparent font-bold text-white focus:outline-none [&>option]:text-black"
                >
                  <option value="priority">Prioridade</option>
                  <option value="recent">Mais recentes</option>
                  <option value="oldest">Mais antigos</option>
                </select>
              </label>
            </div>

            <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
              {chips.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={filter === chip.id}
                  onClick={() => { setFilter(chip.id); setVisibleCount(5) }}
                  className={cn(
                    'min-h-11 shrink-0 rounded-full px-3 text-xs font-bold',
                    filter === chip.id ? 'bg-white text-[#1e1433]' : 'bg-white/10 text-violet-100',
                  )}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {visibleTickets.length === 0 ? (
              <p className="mt-3 rounded-xl bg-white/5 px-4 py-4 text-sm text-violet-100/80">
                Nenhum chamado ativo corresponde a este filtro no cache local.
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {visibleTickets.slice(0, visibleCount).map((ticket) => (
                  <li key={ticket.id} className="rounded-2xl border border-white/10 bg-white/5 p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm font-bold">
                          #{ticket.ticketNumber} {ticket.problemCategory || ticket.assetName || ticket.roomName}
                        </p>
                        <p className="mt-0.5 break-words text-xs text-violet-100/70">
                          {ticket.roomName || 'Sala não informada'} · {ticket.assignedTo || 'Sem responsável'} · {timeAgo(ticket.createdAt)}
                        </p>
                      </div>
                      <span className={cn(
                        'shrink-0 rounded-full px-2.5 py-1 text-[10px] font-black',
                        ticket.priority === 'urgente' ? 'bg-red-500 text-white' : ticket.priority === 'alta' ? 'bg-amber-400 text-amber-950' : 'bg-white/15 text-white',
                      )}>
                        {ticket.priority ? TICKET_PRIORITY_LABELS[ticket.priority] : 'Sem prioridade'}
                      </span>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => onAssignTicket(ticket)}
                        className="min-h-11 rounded-xl bg-violet-500 px-3 text-xs font-black text-white hover:bg-violet-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                      >
                        Atribuir
                      </button>
                      <button
                        type="button"
                        disabled={!onOpenTicket}
                        onClick={() => onOpenTicket?.(ticket.id)}
                        className="min-h-11 rounded-xl border border-white/20 px-3 text-xs font-black text-white disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                      >
                        Escalar
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-violet-100/75">
              <span>Mostrando {Math.min(visibleCount, visibleTickets.length)} de {visibleTickets.length} no cache local</span>
              {visibleCount < visibleTickets.length && (
                <button type="button" onClick={() => setVisibleCount((value) => value + 5)} className="min-h-11 rounded-full bg-white/10 px-4 font-bold text-white">
                  Mostrar mais
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
