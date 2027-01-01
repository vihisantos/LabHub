import { useMemo, useState } from 'react'
import type { Ticket } from '../../../apps/chamados/types'
import type { SlaWorkspaceSummary } from '../../../apps/chamados/services/sla'
import type { TicketStatsSummary } from '../../../apps/chamados/services/ticketStats'
import type {
  CoordinatorInactiveMember,
  CoordinatorRequest,
  CoordinatorRoleOption,
  CoordinatedLeader,
  CoordinatedUnit,
  CoordinatorUnitOverview,
} from '../../../core/permissions/coordinatorService'
import type { TeamMember } from '../../../core/permissions/membership'
import { icons } from '../../../lib/icons'
import { cn } from '../../../lib/components/ui/utils'
import { ResponsiveGrid } from '../../../responsive'
import { CoordinatorPanel } from '../components/CoordinatorPanel'
import { CoordinatorRecentTickets } from '../components/CoordinatorRecentTickets'
import { CoordinatorSlaPanel } from '../components/CoordinatorSlaPanel'
import { CoordinatorTicketsPanel } from '../components/CoordinatorTicketsPanel'
import { InactiveMembers } from '../components/InactiveMembers'
import { LeaderBlock } from '../components/LeaderBlock'
import { SkeletonRow } from '../components/Skeletons'
import { UnitOverview } from '../components/UnitOverview'
import { CoordinatorCampusCard } from '../components/CoordinatorCampusCard'
import {
  CoordinatorFeedbackPanel,
  useCoordinatorFeedback,
} from '../components/CoordinatorFeedbackPanel'
import { CoordinatorTicketDrawer } from '../components/CoordinatorTicketDrawer'
import { campusPhotoFor } from '../components/campusPhoto'
import type { ScopeSlaConfigs } from '../coordinatorTickets'
import type { CoordinatorTabId } from '../coordinatorTabs'

export interface CoordinatorOverviewTabProps {
  wideLayout: boolean
  units: CoordinatedUnit[]
  ticketStats: TicketStatsSummary
  slaAgg: { within: number; near: number; overdue: number }
  slaRateLabel: string
  scopeChamados: ((query?: string) => void) | null
  recentTickets: Ticket[]
  unitNameOf: (workspaceId?: string) => string
  recentOpenTicket: ((ticketId: string) => void) | undefined
  requestsByUnit: Record<string, CoordinatorRequest[]>
  requestsLoading: boolean
  requestsFailed: boolean
  onOpenApprovals: () => void
  inactiveByUnit: Record<string, CoordinatorInactiveMember[]>
  inactiveLoading: boolean
  inactiveFailed: boolean
  onRetryInactive: () => void
  overviewByUnit: Record<string, CoordinatorUnitOverview | null | undefined>
  overviewLoading: boolean
  overviewFailed: boolean
  onRetryOverview: () => void
  slaByWorkspace: Record<string, SlaWorkspaceSummary>
  onOpenChamados: (unitId: string) => ((query?: string) => void) | null
  onOpenTicket: (unitId: string) => ((ticketId: string) => void) | null
  pending: string | null
  rolesById: Map<string, CoordinatorRoleOption>
  pendingCount: number
  suspendedCount: number
  removedCount: number
  leaderCount: number
  onAssignMember: (unit: CoordinatedUnit, leader: CoordinatedLeader, member: TeamMember) => void
  onUnassign: (member: TeamMember) => void
  onManage: (member: TeamMember, unitName: string) => void
  onRequestRestore: (member: CoordinatorInactiveMember) => void
  scopeTickets: Ticket[]
  slaConfigs: ScopeSlaConfigs
  memberCount: number
  onOpenTab: (tab: CoordinatorTabId) => void
}

/**
 * Aba "Visão Geral" da Central (PR C). Conteúdo extraído INTEGRALMENTE do que o
 * shell (`CoordinatorHome`) já renderizava inline — nenhuma regra nova, nenhum
 * refactor estrutural: mesma ordem, mesmos `data-testid`, mesmos callbacks e o
 * mesmo comportamento de loading/erro/fail-closed da Visão Geral existente.
 *
 * A fila de solicitações pendentes (com Aprovar/Rejeitar) mudou para a aba
 * "Aprovações"; aqui fica um resumo compacto honesto (contagem real do escopo)
 * e um CTA que navega para lá via `onOpenApprovals` — a decisão tem spinner e
 * confirmação próprias da aba.
 *
 * Puramente apresentacional: recebe por props os dados já calculados (KPIs,
 * SLA, recentes, pendências, grade de unidades, rail de escopo) e os callbacks
 * de ação/navegação. Não faz fetch, não lê cache, não decide autorização e não
 * chama RPCs — o shell continua a fonte de dados única.
 */
export function CoordinatorOverviewTab({
  wideLayout,
  units,
  ticketStats,
  slaAgg,
  slaRateLabel,
  scopeChamados,
  recentTickets,
  unitNameOf,
  recentOpenTicket,
  requestsByUnit,
  requestsLoading,
  requestsFailed,
  onOpenApprovals,
  inactiveByUnit,
  inactiveLoading,
  inactiveFailed,
  onRetryInactive,
  overviewByUnit,
  overviewLoading,
  overviewFailed,
  onRetryOverview,
  slaByWorkspace,
  onOpenChamados,
  onOpenTicket,
  pending,
  rolesById,
  pendingCount,
  suspendedCount,
  removedCount,
  leaderCount,
  onAssignMember,
  onUnassign,
  onManage,
  onRequestRestore,
  scopeTickets,
  slaConfigs,
  memberCount,
  onOpenTab,
}: CoordinatorOverviewTabProps) {
  const feedbackState = useCoordinatorFeedback(units)
  const [expandedUnitId, setExpandedUnitId] = useState<string | null>(null)
  const [drawerTicket, setDrawerTicket] = useState<Ticket | null>(null)
  const todayKey = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
  const activeTicketsByUnit = useMemo(() => {
    const map: Record<string, Ticket[]> = {}
    for (const ticket of scopeTickets) {
      if (!ticket.workspace_id || ticket.archived || !['aberto','a_caminho','em_atendimento'].includes(ticket.status)) continue
      ;(map[ticket.workspace_id] ??= []).push(ticket)
    }
    return map
  }, [scopeTickets])
  const todayByUnit = useMemo(() => {
    const map: Record<string, number> = {}
    for (const ticket of scopeTickets) {
      if (!ticket.workspace_id) continue
      const created = new Date(ticket.createdAt)
      if (Number.isNaN(created.getTime())) continue
      const key = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(created)
      if (key === todayKey) map[ticket.workspace_id] = (map[ticket.workspace_id] ?? 0) + 1
    }
    return map
  }, [scopeTickets, todayKey])
  const urgentTotal = units.reduce((sum, unit) => sum + (overviewByUnit[unit.unitId]?.tickets.urgent ?? 0), 0)
  const unassignedTotal = units.reduce((sum, unit) => sum + (overviewByUnit[unit.unitId]?.tickets.unassigned ?? 0), 0)
  const criticalUnit = units.find((unit) => (overviewByUnit[unit.unitId]?.tickets.urgent ?? 0) > 0) ?? units[0]
  const heroPhoto = criticalUnit ? campusPhotoFor(criticalUnit.unitName) : undefined

  const campusPanel = (
    <div className="mb-6">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-violet-600 dark:text-violet-400">Campus por campus</p>
          <h2 className="text-lg font-black tracking-tight text-fg">Onde precisa de ação hoje</h2>
        </div>
        <p className="max-w-sm text-[11px] leading-relaxed text-fg-muted">
          Contadores principais da RPC por unidade. Hoje, SLA e lista expandida leem o cache local autorizado.
        </p>
      </div>
      <ResponsiveGrid minWidth={380} maxWidth={560} data-testid="coordinator-units-grid" gap={14}>
        {units.map((unit) => {
          const report = feedbackState.byUnit[unit.unitId]
          return (
            <div key={unit.unitId} className="min-w-0">
              <CoordinatorCampusCard
                unit={unit}
                overview={overviewByUnit[unit.unitId] ?? null}
                overviewLoading={overviewLoading}
                overviewFailed={overviewFailed}
                onRetryOverview={onRetryOverview}
                sla={slaByWorkspace[unit.unitId] ?? null}
                feedback={report ? { average: report.feedback.average, count: report.feedback.count } : null}
                feedbackLoading={feedbackState.loading}
                feedbackUnavailable={feedbackState.restricted || feedbackState.failedUnits.includes(unit.unitName)}
                tickets={activeTicketsByUnit[unit.unitId] ?? []}
                todayCount={todayByUnit[unit.unitId] ?? 0}
                expanded={expandedUnitId === unit.unitId}
                onToggleExpanded={() => setExpandedUnitId((current) => current === unit.unitId ? null : unit.unitId)}
                onAssignTicket={setDrawerTicket}
                onOpenTicket={onOpenTicket(unit.unitId)}
                pendingRequests={(requestsByUnit[unit.unitId] ?? []).length}
              />
              <div className="mt-2 overflow-hidden rounded-2xl border border-line bg-card">
                <UnitOverview
                  overview={overviewByUnit[unit.unitId] ?? null}
                  loading={overviewLoading}
                  failed={overviewFailed}
                  onRetry={onRetryOverview}
                  sla={slaByWorkspace[unit.unitId] ?? null}
                  onOpenChamados={onOpenChamados(unit.unitId)}
                  onOpenTicket={onOpenTicket(unit.unitId)}
                />
              </div>
            </div>
          )
        })}
      </ResponsiveGrid>
    </div>
  )

  const peoplePanel = (
    <ResponsiveGrid minWidth={340} maxWidth={560} gap={14} className="mb-6">
      {units.map((unit) => (
        <section key={unit.unitId} className="overflow-hidden rounded-2xl border border-line bg-card shadow-[var(--shadow-card)]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 pt-4">
            <p className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">Equipe · {unit.unitName}</p>
            <span className="rounded-full bg-input px-2.5 py-0.5 text-[10px] font-semibold text-fg-dim">
              {unit.leaders.length} liderança{unit.leaders.length !== 1 ? 's' : ''}
            </span>
          </div>
          <InactiveMembers
            members={inactiveByUnit[unit.unitId] ?? []}
            loading={inactiveLoading}
            failed={inactiveFailed}
            pending={pending}
            onRetry={onRetryInactive}
            onRequestRestore={onRequestRestore}
          />
          {unit.leaders.length === 0 ? (
            <p className="border-t border-line px-4 py-3 text-[11px] leading-relaxed text-fg-muted">
              Nenhuma liderança subordinada nesta unidade ainda.
            </p>
          ) : (
            <div className="border-t border-line px-4 pb-4 pt-3">
              <ResponsiveGrid minWidth={256} gap={12}>
                {unit.leaders.map((leader) => (
                  <LeaderBlock
                    key={leader.leadership.id}
                    leader={leader}
                    rolesById={rolesById}
                    disabled={pending !== null}
                    onAssign={(member) => onAssignMember(unit, leader, member)}
                    onUnassign={onUnassign}
                    onManage={(member) => onManage(member, unit.unitName)}
                  />
                ))}
              </ResponsiveGrid>
            </div>
          )}
        </section>
      ))}
    </ResponsiveGrid>
  )

  const infoPanel = (
    <div className="rounded-2xl border border-dashed border-line bg-card px-5 py-5 text-center">
      <p className="text-[11px] leading-relaxed text-fg-muted">
        Nesta tela você aprova/rejeita solicitações, ajusta cargo (nunca adm ou coordinator) e o
        status das memberships da unidade, além de vincular membros a um gestor. A criação de
        memberships segue restrita ao administrador; o Postgres valida cada operação.
      </p>
    </div>
  )

  const scopeRail = (
    <div className="overflow-hidden rounded-2xl border border-line bg-card shadow-[var(--shadow-card)]">
      <p className="flex items-center gap-2 border-b border-line px-4 pb-3 pt-4 text-[10px] font-semibold uppercase tracking-wide text-fg-muted">
        <span aria-hidden="true" className="h-3.5 w-1 shrink-0 rounded-full bg-violet-500/70" />
        Resumo do escopo
      </p>
      <ul className="flex flex-col gap-1 px-4 py-3">
        <li className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1.5">
          <span className="flex min-w-0 items-center gap-2 text-[11px] text-fg-muted">
            <icons.ui.clock size={13} className="shrink-0" />
            Solicitações pendentes
          </span>
          <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
            {pendingCount}
          </span>
        </li>
        <li className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1.5">
          <span className="flex min-w-0 items-center gap-2 text-[11px] text-fg-muted">
            <icons.ui.alertTriangle size={13} className="shrink-0 text-amber-600 dark:text-amber-400" />
            Suspensos
          </span>
          <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
            {suspendedCount}
          </span>
        </li>
        <li className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1.5">
          <span className="flex min-w-0 items-center gap-2 text-[11px] text-fg-muted">
            <icons.ui.close size={13} className="shrink-0 text-red-500" />
            Removidos
          </span>
          <span className="shrink-0 rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-semibold text-red-500">
            {removedCount}
          </span>
        </li>
        <li className="flex items-center justify-between gap-2 rounded-lg px-1.5 py-1.5">
          <span className="flex min-w-0 items-center gap-2 text-[11px] text-fg-muted">
            <icons.ui.shield size={13} className="shrink-0" />
            Lideranças diretas
          </span>
          <span className="shrink-0 rounded-full bg-input px-2 py-0.5 text-[10px] font-semibold text-fg-dim">
            {leaderCount}
          </span>
        </li>
      </ul>
    </div>
  )

  const overviewPanels = (
    <>
      <CoordinatorTicketsPanel
        stats={ticketStats}
        sla={{ within: slaAgg.within, near: slaAgg.near, overdue: slaAgg.overdue }}
        onOpenChamados={scopeChamados ?? undefined}
      />

      <ResponsiveGrid minWidth={400} gap={12} className="mb-6">
        <CoordinatorRecentTickets
          tickets={recentTickets}
          resolveUnitName={unitNameOf}
          onOpenTicket={recentOpenTicket}
        />

        <CoordinatorSlaPanel
          within={slaAgg.within}
          near={slaAgg.near}
          overdue={slaAgg.overdue}
          rateLabel={slaRateLabel}
          onOpenChamados={scopeChamados ?? undefined}
        />
      </ResponsiveGrid>

      <CoordinatorPanel
        title="Aprovações"
        description={
          pendingCount > 0
            ? `${pendingCount} solicitação(ões) de acesso pendente(s). Use a aba Aprovações para revisar e decidir cada pedido.`
            : 'Solicitações de acesso às suas unidades aparecem aqui quando chegarem.'
        }
        className="mb-6"
        data-testid="overview-approvals"
        action={
          <button
            type="button"
            data-testid="overview-open-approvals"
            onClick={onOpenApprovals}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-violet-500/15 px-3 py-1.5 text-[11px] font-semibold text-violet-600 transition-colors hover:bg-violet-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/40 dark:text-violet-400"
          >
            <icons.ui.checkCircle size={12} />
            Ver aprovações
          </button>
        }
      >
        {requestsLoading ? (
          <div className="space-y-2">
            <SkeletonRow />
            <SkeletonRow />
          </div>
        ) : requestsFailed ? (
          <p className="text-[11px] leading-relaxed text-red-600 dark:text-red-400">
            Não foi possível carregar as solicitações. Abra a aba Aprovações para tentar novamente.
          </p>
        ) : pendingCount === 0 ? (
          <p className="text-[11px] leading-relaxed text-fg-muted">
            Nenhuma solicitação pendente. Quando alguém solicitar acesso a uma unidade do seu
            escopo, o pedido aparece na aba Aprovações para decidir.
          </p>
        ) : (
          <p className="text-[11px] leading-relaxed text-fg-muted">
            {pendingCount} solicitação{pendingCount !== 1 ? 'ões' : ''} aguardando decisão. Aprovar
            ativa a membership na unidade; o vínculo a uma equipe é ajustado depois pelo gestor da
            unidade.
          </p>
        )}
      </CoordinatorPanel>
    </>
  )

  const hero = (
    <section className="relative mb-5 overflow-hidden rounded-3xl bg-[#120e1f] text-white shadow-[var(--shadow-card)]">
      {heroPhoto && (
        <img src={heroPhoto} alt="" aria-hidden="true" className="absolute inset-y-0 right-0 hidden h-full w-2/5 object-cover opacity-80 sm:block" />
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-[#120e1f] via-[#120e1f]/92 to-transparent" />
      <div className="relative max-w-2xl p-5 sm:p-7">
        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-violet-300">Coordenação multiunidade</p>
        <h2 className="mt-2 text-2xl font-black leading-tight tracking-tight sm:text-3xl">
          {overviewLoading
            ? 'Carregando urgentes por campus'
            : overviewFailed
              ? 'Urgentes indisponíveis agora'
              : urgentTotal > 0
                ? `${urgentTotal} urgente${urgentTotal === 1 ? '' : 's'} pedindo decisão hoje`
                : 'Nenhum urgente no escopo agora'}
        </h2>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-violet-100/85">
          Veja por campus, atribua sem sair da aba e acompanhe a avaliação de quem foi atendido.
          {unassignedTotal > 0 ? ` ${unassignedTotal} chamado${unassignedTotal === 1 ? '' : 's'} sem responsável.` : ''}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => criticalUnit && setExpandedUnitId(criticalUnit.unitId)}
            className="min-h-11 rounded-full bg-red-500 px-4 text-sm font-black text-white hover:bg-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            Ver chamados do campus crítico
          </button>
          <button
            type="button"
            onClick={() => onOpenTab('tickets')}
            className="min-h-11 rounded-full border border-white/30 px-4 text-sm font-black text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            Abrir aba Chamados
          </button>
        </div>
      </div>
    </section>
  )

  const summaryStrip = (
    <div className="mb-6 grid grid-cols-2 gap-2 lg:grid-cols-4" data-testid="coordinator-summary-strip">
      {[
        { label: 'Aprovações pendentes', value: String(pendingCount), detail: 'decidir na aba', tab: 'approvals' as const },
        { label: 'Pessoal e equipes', value: String(memberCount), detail: `${leaderCount} lideranças diretas`, tab: 'people' as const },
        { label: 'ReservaLab', value: 'Abrir', detail: 'ocupação e reservas na aba', tab: 'reservalab' as const },
        { label: 'Ecossistema', value: 'Abrir', detail: 'status dos módulos na aba', tab: 'ecosystem' as const },
      ].map((item) => (
        <button
          key={item.label}
          type="button"
          onClick={() => onOpenTab(item.tab)}
          className="min-h-24 rounded-3xl border border-violet-300/20 bg-[#1e1433] p-4 text-left text-white transition hover:bg-[#281a45] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          <span className="block text-[10px] font-black uppercase tracking-[0.14em] text-violet-300">{item.label}</span>
          <span className="mt-1 block text-2xl font-black">{item.value}</span>
          <span className="mt-0.5 block text-[11px] leading-snug text-violet-100/75">{item.detail}</span>
        </button>
      ))}
    </div>
  )

  return (
    <>
      {hero}
      <div className="mb-6">
        <CoordinatorFeedbackPanel state={feedbackState} />
      </div>
      {campusPanel}
      {summaryStrip}
      {overviewPanels}
      {peoplePanel}

      {wideLayout ? (
        <div className="mb-6 flex items-start gap-4">
          <aside data-testid="coordinator-side-info" className="flex w-full flex-col gap-4 lg:sticky lg:top-24">
            {scopeRail}
            {infoPanel}
          </aside>
        </div>
      ) : (
        <div className={cn('mb-6 flex flex-col gap-4')}>
          {infoPanel}
        </div>
      )}

      <CoordinatorTicketDrawer
        ticket={drawerTicket}
        unitName={drawerTicket ? unitNameOf(drawerTicket.workspace_id) : ''}
        slaConfigs={slaConfigs}
        openOperational={
          drawerTicket?.workspace_id && onOpenTicket(drawerTicket.workspace_id)
            ? () => onOpenTicket(drawerTicket.workspace_id!)?.(drawerTicket.id)
            : null
        }
        onClose={() => setDrawerTicket(null)}
        onAssigned={setDrawerTicket}
      />
    </>
  )
}
