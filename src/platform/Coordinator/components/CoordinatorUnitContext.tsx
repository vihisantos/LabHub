import type { CoordinatedUnit } from '../../../core/permissions/coordinatorService'
import { icons } from '../../../lib/icons'
import { cn } from '../../../lib/components/ui/utils'

/**
 * Seletor de CONTEXTO DE EXIBIÇÃO da Central do Coordenador (PR C, C1).
 *
 * Mudar aqui NÃO altera o workspace global ativo, nem cargos, nem autorização:
 * o estado é puramente visual/local à Central e as unidades listadas são
 * EXCLUSIVAMENTE as do escopo de coordenação (passadas por props pelo shell via
 * `useCoordinator`). Nunca invoca `setWorkspace()` nem dispara RPC — é um
 * componente puramente apresentacional, fail-closed: com nenhuma unidade não
 * renderiza nada e o valor ativo só considera ids do escopo informado.
 *
 * Contratos de teste:
 *   - raiz: `data-testid="coordinator-unit-context"`
 *   - opção "Todas as unidades": `data-testid="unit-context-all"`
 *   - opção por unidade: `data-testid="unit-context-{unitId}"`
 *   - estado selecionado via `aria-pressed` (false = Todas).
 */
export function CoordinatorUnitContext({
  units,
  activeUnitId,
  onSelect,
  urgentByUnit = {},
  sourceLabel,
}: {
  units: CoordinatedUnit[]
  activeUnitId: string | null
  onSelect: (unitId: string | null) => void
  urgentByUnit?: Record<string, number>
  sourceLabel?: string
}) {
  if (units.length === 0) {
    return null
  }

  const validActive = units.some((unit) => unit.unitId === activeUnitId)
  const current = validActive ? activeUnitId : null

  const base =
    'inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-3.5 py-2 text-xs font-bold text-neutral-700 transition hover:bg-neutral-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/60'
  const active = 'bg-neutral-950 text-white shadow-sm hover:bg-neutral-900 hover:text-white'
  const totalUrgent = units.reduce((sum, unit) => sum + (urgentByUnit[unit.unitId] ?? 0), 0)

  return (
    <div
      data-testid="coordinator-unit-context"
      role="group"
      aria-label="Contexto de exibição"
      className="flex w-full items-center gap-1 overflow-x-auto rounded-full border border-white/50 bg-white p-1.5 shadow-[var(--shadow-elevated)] scrollbar-none"
    >
      <button
        type="button"
        data-testid="unit-context-all"
        aria-pressed={current === null}
        onClick={() => onSelect(null)}
        className={cn(base, current === null && active)}
      >
        <icons.ui.shield size={13} className="shrink-0" />
        <span className="whitespace-nowrap">Todas as unidades</span>
        {totalUrgent > 0 && (
          <span className="rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-black text-white" aria-label={`${totalUrgent} urgentes`}>
            {totalUrgent}
          </span>
        )}
      </button>
      {units.map((unit) => {
        const isActive = current === unit.unitId
        return (
          <button
            key={unit.unitId}
            type="button"
            data-testid={`unit-context-${unit.unitId}`}
            aria-pressed={isActive}
            onClick={() => onSelect(unit.unitId)}
            className={cn(base, isActive && active)}
          >
            <span className="max-w-44 truncate">{unit.unitName}</span>
            {(urgentByUnit[unit.unitId] ?? 0) > 0 && (
              <span className="rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-black text-white" aria-label={`${urgentByUnit[unit.unitId]} urgentes`}>
                {urgentByUnit[unit.unitId]}
              </span>
            )}
          </button>
        )
      })}
      {sourceLabel && (
        <span className="ml-auto hidden shrink-0 whitespace-nowrap px-2 text-[10px] font-semibold text-neutral-500 xl:block">
          {sourceLabel}
        </span>
      )}
    </div>
  )
}