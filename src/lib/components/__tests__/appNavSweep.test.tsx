import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactElement } from 'react'
import { renderWithProviders } from '../../../test/helpers'
import { waitFor } from '@testing-library/react'

const mockUseTickets = vi.hoisted(() => vi.fn())
const mockUseStock = vi.hoisted(() => vi.fn())
const mockUseKits = vi.hoisted(() => vi.fn())
const mockUseMovements = vi.hoisted(() => vi.fn())
const mockUseIsMobile = vi.hoisted(() => vi.fn())

vi.mock('../../../apps/chamados/hooks/useTickets', () => ({ useTickets: mockUseTickets }))
vi.mock('../../../apps/stock/hooks/useStock', () => ({ useStock: mockUseStock }))
vi.mock('../../../apps/stock/hooks/useKits', () => ({ useKits: mockUseKits }))
vi.mock('../../../apps/stock/hooks/useMovements', () => ({ useMovements: mockUseMovements }))
vi.mock('../../../apps/pcare/services/partService', () => ({
  partService: { getAll: vi.fn(() => []) },
}))
vi.mock('../../../apps/pcare/services/maintenanceService', () => ({
  maintenanceService: { getAll: vi.fn(() => []) },
}))
vi.mock('../../../core/auth/AuthContext', () => {
  const user = {
    id: 'u-1', name: 'Admin', roleId: 'admin', accent: 'indigo', avatar: null,
    is_super_admin: true, workspace_ids: ['ws-1'], notify_settings: {},
  }
  return { useAuth: () => ({ user, signOut: vi.fn() }) }
})
vi.mock('../../../core/workspaces/WorkspaceContext', () => {
  const workspace = { id: 'ws-1', name: 'Lab A', location: 'Sala 101' }
  const workspaces = [workspace]
  return { useWorkspace: () => ({ workspace, workspaces }) }
})
vi.mock('../../../core/notifications/useNotifications', () => ({
  useNotifications: () => ({ unreadCount: 0 }),
}))
// A varredura exercita a navegação entre abas, não a visibilidade. O usuário
// fictício é super admin, que na fonte nova (membership -> matriz) é `full` em
// todos os módulos; sem memberships no ambiente de teste, o nível viraria
// `none` e as abas cairiam na tela de acesso restrito.
vi.mock('../../../core/permissions/useModuleVisibility', () => {
  const nivel = { level: 'full' as const, visible: true, loading: false }
  return {
    useModuleLevel: () => nivel,
    useModuleVisibilities: () => ({ levelOf: () => nivel, isVisible: () => true, loading: false }),
  }
})
vi.mock('../../../lib/useFastSync', () => ({
  useFastSync: () => {},
}))
// O ThemeProvider assina realtime em 'profiles' quando há usuário — sem esse
// mock, o teste abre um WebSocket real do Supabase (quebra com fake timers).
vi.mock('../../../lib/useRealtimeSubscription', () => ({
  useRealtimeSubscription: () => {},
}))
vi.mock('../../../apps/reservalab/components/PushNotificationButton', () => ({
  PushNotificationButton: () => null,
}))

vi.mock('../../../core/memberships/service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../core/memberships/service')>()
  return {
    ...actual,
    membershipService: {
      ...actual.membershipService,
      can: vi.fn().mockResolvedValue(true),
    },
  }
})
vi.mock('../../../core/permissions/moduleVisibility', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../core/permissions/moduleVisibility')>()
  return {
    ...actual,
    resolveActiveSlug: vi.fn().mockResolvedValue('tec'),
  }
})

// ReservaLab Navbar
vi.mock('../../../apps/reservalab/hooks/useIsMobile', () => ({ useIsMobile: mockUseIsMobile }))

import { BottomNav as PCareBottomNav } from '../../../apps/pcare/components/BottomNav'
import { StockBottomNav } from '../../../apps/stock/components/StockBottomNav'
import { ChamadosBottomNav } from '../../../apps/chamados/components/ChamadosBottomNav'
import { AdminLayout } from '../../../apps/admin/layouts/AdminLayout'
import { Navbar as ReservaLabNavbar } from '../../../apps/reservalab/components/Navbar'

type GetActive = () => string[]

/** Abas ativas no LiquidBottomNav (classe text-indigo-500 dentro do nav). */
function activeLiquidTabTexts(): string[] {
  const texts: string[] = []
  document.querySelectorAll('nav[aria-label="Navegação principal"] button.text-indigo-500').forEach((btn) => {
    texts.push((btn.textContent || '').trim())
  })
  return texts
}

/** Aba ativa no Navbar do ReservaLab (mobile: cor indigo; desktop: fontWeight 600). */
function activeReservaLabTabTexts(): string[] {
  const nav = document.querySelector('div.bottom-navbar, nav.navbar-fixed')
  if (!nav) return []
  const texts: string[] = []
  nav.querySelectorAll('button').forEach((btn) => {
    const el = btn as HTMLElement
    const color = getComputedStyle(el).color
    const weight = getComputedStyle(el).fontWeight
    if (color === 'rgb(99, 102, 241)' || weight === '600' || weight === '700') {
      texts.push((el.textContent || '').trim())
    }
  })
  return texts
}

async function runSweep(ui: ReactElement, routes: [string, string | null][], getActive: GetActive = activeLiquidTabTexts) {
  for (const [route, expected] of routes) {
    const { unmount } = renderWithProviders(ui, { initialEntries: [route] })
    await waitFor(() => {
      expect(getActive(), `rota ${route}`).toEqual(expected ? [expected] : [])
    })
    unmount()
  }
}

beforeEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
  mockUseTickets.mockReturnValue({ tickets: [] })
  mockUseStock.mockReturnValue({ items: [] })
  mockUseKits.mockReturnValue({ kits: [] })
  mockUseMovements.mockReturnValue({ movements: [] })
})

describe('varredura de rotas — aba ativa', () => {
  it('PC Care: aba ativa correta em todas as rotas', async () => {
    await runSweep(<PCareBottomNav />, [
      ['/pc-care', 'Dashboard'],
      ['/pc-care/assets', 'Ativos'],
      ['/pc-care/assets/new', 'Ativos'],
      ['/pc-care/assets/pc-1', 'Ativos'],
      ['/pc-care/assets/pc-1/edit', 'Ativos'],
      ['/pc-care/pcs', 'Ativos'],
      ['/pc-care/pcs/new', 'Ativos'],
      ['/pc-care/pcs/pc-1', 'Ativos'],
      ['/pc-care/pcs/pc-1/edit', 'Ativos'],
      ['/pc-care/parts', 'Estoque'],
      ['/pc-care/parts/consolidado', 'Consolidado'],
      ['/pc-care/maintenance', 'Manutenção'],
      ['/pc-care/reports', 'Relatórios'],
      ['/pc-care/checklists', 'Checklist'],
      ['/pc-care/checklists/t-1/execute', 'Checklist'],
      ['/pc-care/qr', 'QR Code'],
      ['/pc-care/settings', 'Config'],
    ])
  })

  it('Estoque: aba ativa correta em todas as rotas (incl. /general-stock)', async () => {
    await runSweep(<StockBottomNav />, [
      ['/stock', 'Dashboard'],
      ['/stock/items', 'Materiais'],
      ['/stock/items/i-1', 'Materiais'],
      ['/stock/entry-exit', 'Ent/Sai'],
      ['/stock/movements', 'Mov.'],
      ['/stock/inventory', 'Invent.'],
      ['/stock/inventory/i-1', 'Invent.'],
      ['/stock/maintenance', 'Manut.'],
      ['/general-stock', 'Dashboard'],
      ['/general-stock/items', 'Materiais'],
    ])
  })

  it('Chamados: aba ativa correta em todas as rotas', async () => {
    await runSweep(<ChamadosBottomNav />, [
      ['/chamados', 'Dashboard'],
      ['/chamados/sla', 'Dashboard'],
      ['/chamados/reports', 'Relatórios'],
      ['/chamados/tickets', 'Chamados'],
      ['/chamados/tickets/t-1', 'Chamados'],
      ['/chamados/meus', 'Meus Chamados'],
      ['/chamados/settings', 'Config'],
    ])
  })

  it('Admin: aba ativa correta em todas as rotas', async () => {
    await runSweep(<AdminLayout />, [
      ['/admin', 'Início'],
      ['/admin/users', 'Pessoas'],
      ['/admin/requests', 'Pessoas'],
      ['/admin/users/u-1', 'Pessoas'],
      ['/admin/roles', 'Acesso'],
      ['/admin/workspaces', 'Mais'],
      ['/admin/notifications', 'Alertas'],
      ['/admin/logs', 'Alertas'],
      ['/admin/settings', 'Mais'],
      ['/admin/backups', 'Mais'],
      ['/admin/profile', 'Mais'],
    ])
  })

  it('ReservaLab: aba ativa correta em todas as rotas (mobile e desktop)', async () => {
    mockUseIsMobile.mockReturnValue(true)
    await runSweep(<ReservaLabNavbar />, [
      ['/reservalab', 'Agenda'],
      ['/reservalab/dashboard', 'Dashboard'],
      ['/reservalab/tablets', 'Tablets'],
      ['/reservalab/reservas', 'Reservas'],
    ], activeReservaLabTabTexts)

    mockUseIsMobile.mockReturnValue(false)
    await runSweep(<ReservaLabNavbar />, [
      ['/reservalab', 'Agenda'],
      ['/reservalab/dashboard', 'Dashboard'],
      ['/reservalab/tablets', 'Tablets'],
    ], activeReservaLabTabTexts)
  })

})
